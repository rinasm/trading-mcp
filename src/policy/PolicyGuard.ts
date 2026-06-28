import { randomUUID } from "node:crypto";
import { AuditLog } from "./audit.js";
import type { PolicyConfig, Scope } from "./config.js";

/** Thrown when a policy rule blocks an action outright. */
export class PolicyError extends Error {
  constructor(
    message: string,
    readonly code:
      | "scope_denied"
      | "limit_exceeded"
      | "session_limit"
      | "too_many_positions" = "scope_denied",
  ) {
    super(message);
    this.name = "PolicyError";
  }
}

interface PendingConfirmation {
  actionKey: string;
  expiresAt: number;
}

const CONFIRMATION_TTL_MS = 120_000;

export interface ConfirmationCheck {
  /** Stable key identifying the exact action, e.g. "close_all:DEMO-1". */
  actionKey: string;
  /** Token the caller echoed back, if any. */
  providedToken?: string;
  /** True for bulk/destructive actions (close_all, cancel_all). */
  bulk?: boolean;
  /** Notional of the action, for the size-based confirmation threshold. */
  notional?: number;
}

export type ConfirmationOutcome =
  | { confirmed: true }
  | { confirmed: false; token: string; message: string };

/**
 * Central policy layer. Every mutating tool routes through here before it
 * touches the broker: scope check, hard limits, session cap, and (for risky
 * actions) a confirmation handshake. All decisions are audited.
 */
export class PolicyGuard {
  private actionCount = 0;
  private readonly pending = new Map<string, PendingConfirmation>();

  constructor(
    readonly config: PolicyConfig,
    readonly audit: AuditLog = new AuditLog(),
  ) {}

  hasScope(scope: Scope): boolean {
    return this.config.scopes.has(scope);
  }

  /** Throws PolicyError if the scope is not granted. */
  requireScope(scope: Scope, tool: string, accountId?: string): void {
    if (!this.hasScope(scope)) {
      this.audit.record({
        tool,
        accountId,
        decision: "blocked",
        reason: `missing scope ${scope}`,
      });
      throw new PolicyError(
        `Action requires the '${scope}' scope, which has not been granted. ` +
          `Grant it via the SCOPES env var to allow this.`,
        "scope_denied",
      );
    }
  }

  /** Per-order hard limits. */
  checkOrderLimits(
    tool: string,
    accountId: string,
    units: number,
    notional: number,
  ): void {
    if (units > this.config.maxOrderUnits) {
      this.block(tool, accountId, `units ${units} > max ${this.config.maxOrderUnits}`);
      throw new PolicyError(
        `Order size ${units} exceeds the per-order limit of ${this.config.maxOrderUnits} units.`,
        "limit_exceeded",
      );
    }
    if (notional > this.config.maxOrderNotional) {
      this.block(
        tool,
        accountId,
        `notional ${notional} > max ${this.config.maxOrderNotional}`,
      );
      throw new PolicyError(
        `Order notional ${notional.toFixed(2)} exceeds the per-order limit of ${this.config.maxOrderNotional}.`,
        "limit_exceeded",
      );
    }
  }

  /** Reject opening beyond the max open-position count. */
  checkOpenPositions(tool: string, accountId: string, current: number): void {
    if (current >= this.config.maxOpenPositions) {
      this.block(
        tool,
        accountId,
        `open positions ${current} >= max ${this.config.maxOpenPositions}`,
      );
      throw new PolicyError(
        `Account already has ${current} open positions (max ${this.config.maxOpenPositions}).`,
        "too_many_positions",
      );
    }
  }

  /** Count one successful mutating action against the session cap. */
  consumeAction(tool: string, accountId?: string): void {
    if (this.actionCount >= this.config.maxActionsPerSession) {
      this.block(tool, accountId, `session action cap ${this.config.maxActionsPerSession} reached`);
      throw new PolicyError(
        `Session limit of ${this.config.maxActionsPerSession} actions reached. Start a new session to continue.`,
        "session_limit",
      );
    }
    this.actionCount++;
  }

  /**
   * Confirmation handshake. If the action needs confirmation and no valid token
   * was supplied, returns a fresh token for the caller to echo back. A matching
   * token confirms and is consumed.
   */
  checkConfirmation(tool: string, check: ConfirmationCheck): ConfirmationOutcome {
    const needs =
      (check.bulk === true && this.config.requireConfirmationForBulk) ||
      (check.notional !== undefined &&
        check.notional >= this.config.confirmationNotionalThreshold);

    if (!needs) return { confirmed: true };

    this.purgeExpired();

    if (check.providedToken) {
      const rec = this.pending.get(check.providedToken);
      if (rec && rec.actionKey === check.actionKey && rec.expiresAt > Date.now()) {
        this.pending.delete(check.providedToken);
        return { confirmed: true };
      }
    }

    const token = randomUUID().slice(0, 8);
    this.pending.set(token, {
      actionKey: check.actionKey,
      expiresAt: Date.now() + CONFIRMATION_TTL_MS,
    });
    this.audit.record({
      tool,
      decision: "confirmation_required",
      reason: check.actionKey,
      details: { token },
    });
    return {
      confirmed: false,
      token,
      message:
        `This action needs confirmation. Re-call '${tool}' with the same arguments ` +
        `plus confirm: "${token}" to proceed. Token expires in 2 minutes.`,
    };
  }

  /** Record an allowed action after it succeeds. */
  allowed(tool: string, accountId?: string, details?: Record<string, unknown>): void {
    this.audit.record({ tool, accountId, decision: "allowed", details });
  }

  private block(tool: string, accountId: string | undefined, reason: string): void {
    this.audit.record({ tool, accountId, decision: "blocked", reason });
  }

  private purgeExpired(): void {
    const now = Date.now();
    for (const [k, v] of this.pending) if (v.expiresAt <= now) this.pending.delete(k);
  }
}
