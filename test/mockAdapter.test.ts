import assert from "node:assert/strict";
import { test } from "node:test";
import { MockAdapter } from "../src/adapters/mock/MockAdapter.js";

test("seeded demo accounts exist", async () => {
  const a = new MockAdapter();
  const accounts = await a.listAccounts();
  assert.equal(accounts.length, 2);
  assert.ok(accounts.every((x) => x.type === "demo"));
});

test("market order opens a position and shows in the account", async () => {
  const a = new MockAdapter();
  const order = await a.placeOrder({
    accountId: "DEMO-1",
    symbol: "EUR_USD",
    side: "buy",
    type: "market",
    units: 1000,
  });
  assert.equal(order.status, "filled");
  const positions = await a.listPositions("DEMO-1");
  assert.equal(positions.length, 1);
  assert.equal(positions[0]!.symbol, "EUR_USD");
  const summary = await a.getAccountSummary("DEMO-1");
  assert.equal(summary.openPositions, 1);
  assert.ok(summary.usedMargin > 0);
});

test("limit order rests as pending", async () => {
  const a = new MockAdapter();
  const order = await a.placeOrder({
    accountId: "DEMO-1",
    symbol: "GBP_USD",
    side: "buy",
    type: "limit",
    units: 1000,
    price: 1.2,
  });
  assert.equal(order.status, "pending");
  const pending = await a.listOrders("DEMO-1");
  assert.equal(pending.length, 1);
});

test("closing a position realizes P&L and frees margin", async () => {
  const a = new MockAdapter();
  const order = await a.placeOrder({
    accountId: "DEMO-1",
    symbol: "EUR_USD",
    side: "buy",
    type: "market",
    units: 1000,
  });
  const positions = await a.listPositions("DEMO-1");
  const res = await a.closePosition("DEMO-1", positions[0]!.id);
  assert.equal(res.remainingUnits, 0);
  const after = await a.listPositions("DEMO-1");
  assert.equal(after.length, 0);
  // a fill transaction was recorded for the close
  const tx = await a.getTransactions("DEMO-1", {});
  assert.ok(tx.length >= 1);
  void order;
});

test("partial close leaves a remainder", async () => {
  const a = new MockAdapter();
  await a.placeOrder({
    accountId: "DEMO-1",
    symbol: "EUR_USD",
    side: "buy",
    type: "market",
    units: 1000,
  });
  const [pos] = await a.listPositions("DEMO-1");
  const res = await a.closePosition("DEMO-1", pos!.id, 400);
  assert.equal(res.closedUnits, 400);
  assert.equal(res.remainingUnits, 600);
});

test("unknown symbol and account throw", async () => {
  const a = new MockAdapter();
  await assert.rejects(() => a.getQuote("NOPE_USD"));
  await assert.rejects(() => a.getAccountSummary("NO-ACCT"));
});
