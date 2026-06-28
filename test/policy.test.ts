import assert from "node:assert/strict";
import { test } from "node:test";
import { PolicyGuard, PolicyError } from "../src/policy/PolicyGuard.js";
import { AuditLog } from "../src/policy/audit.js";
import type { PolicyConfig } from "../src/policy/config.js";

function cfg(overrides: Partial<PolicyConfig> = {}): PolicyConfig {
  return {
    scopes: new Set(["market_data:read", "positions:read", "orders:read"]),
    maxOrderUnits: 100000,
    maxOrderNotional: 250000,
    maxOpenPositions: 20,
    maxActionsPerSession: 50,
    requireConfirmationForBulk: true,
    confirmationNotionalThreshold: 100000,
    ...overrides,
  };
}

function guard(overrides: Partial<PolicyConfig> = {}) {
  // silence audit stderr noise during tests
  const audit = new AuditLog();
  return new PolicyGuard(cfg(overrides), audit);
}

test("read-only default denies order execution scope", () => {
  const g = guard();
  assert.equal(g.hasScope("orders:write"), false);
  assert.throws(() => g.requireScope("orders:write", "place_market_order"), PolicyError);
});

test("granting orders:write allows execution", () => {
  const g = guard({ scopes: new Set(["orders:write"]) });
  assert.doesNotThrow(() => g.requireScope("orders:write", "place_market_order"));
});

test("per-order unit limit is enforced", () => {
  const g = guard({ scopes: new Set(["orders:write"]), maxOrderUnits: 1000 });
  assert.throws(
    () => g.checkOrderLimits("place_market_order", "DEMO-1", 5000, 100),
    /exceeds the per-order limit/,
  );
});

test("per-order notional limit is enforced", () => {
  const g = guard({ maxOrderNotional: 50000 });
  assert.throws(
    () => g.checkOrderLimits("place_market_order", "DEMO-1", 1, 60000),
    /notional/,
  );
});

test("open-position cap blocks new positions", () => {
  const g = guard({ maxOpenPositions: 2 });
  assert.throws(() => g.checkOpenPositions("place_market_order", "DEMO-1", 2), PolicyError);
  assert.doesNotThrow(() => g.checkOpenPositions("place_market_order", "DEMO-1", 1));
});

test("session action cap is enforced", () => {
  const g = guard({ maxActionsPerSession: 2 });
  g.consumeAction("place_market_order");
  g.consumeAction("place_market_order");
  assert.throws(() => g.consumeAction("place_market_order"), /Session limit/);
});

test("bulk action requires confirmation then succeeds with token", () => {
  const g = guard();
  const first = g.checkConfirmation("close_all_positions", {
    actionKey: "close_all:DEMO-1",
    bulk: true,
  });
  assert.equal(first.confirmed, false);
  assert.ok(!first.confirmed && first.token.length > 0);
  const token = !first.confirmed ? first.token : "";

  const second = g.checkConfirmation("close_all_positions", {
    actionKey: "close_all:DEMO-1",
    bulk: true,
    providedToken: token,
  });
  assert.equal(second.confirmed, true);
});

test("confirmation token is single-use", () => {
  const g = guard();
  const first = g.checkConfirmation("cancel_all_orders", {
    actionKey: "cancel_all:DEMO-1",
    bulk: true,
  });
  const token = !first.confirmed ? first.token : "";
  g.checkConfirmation("cancel_all_orders", {
    actionKey: "cancel_all:DEMO-1",
    bulk: true,
    providedToken: token,
  });
  // reusing the consumed token should require confirmation again
  const third = g.checkConfirmation("cancel_all_orders", {
    actionKey: "cancel_all:DEMO-1",
    bulk: true,
    providedToken: token,
  });
  assert.equal(third.confirmed, false);
});

test("large single order trips the notional confirmation threshold", () => {
  const g = guard({ confirmationNotionalThreshold: 100000 });
  const out = g.checkConfirmation("place_market_order", {
    actionKey: "order:DEMO-1:EUR_USD",
    notional: 150000,
  });
  assert.equal(out.confirmed, false);
});

test("small order below threshold needs no confirmation", () => {
  const g = guard({ confirmationNotionalThreshold: 100000 });
  const out = g.checkConfirmation("place_market_order", {
    actionKey: "order:DEMO-1:EUR_USD",
    notional: 5000,
  });
  assert.equal(out.confirmed, true);
});
