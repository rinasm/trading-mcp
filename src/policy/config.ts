/** Permission scopes the AI may be granted. Read scopes gate nothing today
 * (reads are always allowed); they exist so hosted deployments can restrict
 * even reads if desired. Write scopes gate every mutating tool. */
export type Scope =
  | "market_data:read"
  | "positions:read"
  | "orders:read"
  | "orders:write"
  | "positions:write";

export interface PolicyConfig {
  /** Granted scopes. Default is read-only — no execution. */
  scopes: Set<Scope>;
  /** Hard cap on units for a single order. */
  maxOrderUnits: number;
  /** Hard cap on notional (units * contractSize * price) for a single order. */
  maxOrderNotional: number;
  /** Max simultaneous open positions per account. */
  maxOpenPositions: number;
  /** Max mutating actions allowed in one server session. */
  maxActionsPerSession: number;
  /** Bulk/destructive actions (close_all, cancel_all) require confirmation. */
  requireConfirmationForBulk: boolean;
  /** Single orders at or above this notional require confirmation. */
  confirmationNotionalThreshold: number;
}

const DEFAULT_WRITE_DISABLED: Scope[] = [
  "market_data:read",
  "positions:read",
  "orders:read",
];

function parseScopes(raw: string | undefined): Set<Scope> {
  if (!raw) return new Set(DEFAULT_WRITE_DISABLED);
  if (raw.trim().toLowerCase() === "all") {
    return new Set<Scope>([
      "market_data:read",
      "positions:read",
      "orders:read",
      "orders:write",
      "positions:write",
    ]);
  }
  const parsed = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean) as Scope[];
  return new Set(parsed.length ? parsed : DEFAULT_WRITE_DISABLED);
}

function num(raw: string | undefined, fallback: number): number {
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** Build a PolicyConfig from environment variables (with safe defaults). */
export function loadPolicyConfig(env: NodeJS.ProcessEnv = process.env): PolicyConfig {
  return {
    scopes: parseScopes(env.SCOPES),
    maxOrderUnits: num(env.MAX_ORDER_UNITS, 100000),
    maxOrderNotional: num(env.MAX_ORDER_NOTIONAL, 250000),
    maxOpenPositions: num(env.MAX_OPEN_POSITIONS, 20),
    maxActionsPerSession: num(env.MAX_ACTIONS_PER_SESSION, 50),
    requireConfirmationForBulk:
      (env.REQUIRE_CONFIRMATION ?? "true").toLowerCase() !== "false",
    confirmationNotionalThreshold: num(env.CONFIRM_NOTIONAL_THRESHOLD, 100000),
  };
}
