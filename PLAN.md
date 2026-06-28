# Build Plan: Trading MCP Server

A plan to build an open trading MCP server exposing **26 tools** spanning market data, position management, order execution, and account information — built on a **broker-agnostic adapter layer** in **TypeScript/Node**, so the same tool surface can sit on top of any broker.

## 1. What we're building

A Model Context Protocol server that lets an AI assistant (Claude, or any MCP host) check positions, place and manage orders, read market data, and inspect account state for a CFD / forex brokerage account. Its defining traits:

- **26 tools** across four domains: market data, position management, order execution, account information.
- **Scopes / permissions system** — the user grants the AI granular rights (e.g. analysis-only vs. execution), and can revoke execution entirely. Funds movement (deposits/withdrawals) is never exposed.
- **Circuit breakers / hard limits** — the AI cannot commit the whole account on a single trade; per-order and per-session caps exist by design.
- **Stateless w.r.t. user data** — the server brokers calls but does not retain trading data after a session.

The value of this build is the *capability surface and safety model* on top of a broker-agnostic adapter abstraction, so the same MCP tools work against any broker.

## 2. Architecture

```
AI client (Claude / any MCP host)
        │  MCP (stdio or streamable HTTP)
        ▼
┌─────────────────────────────────────┐
│  MCP Server (TypeScript)            │
│  ├─ Tool registry (26 tools)        │
│  ├─ Scope/permission guard          │
│  ├─ Risk/circuit-breaker layer      │
│  ├─ Validation (zod schemas)        │
│  └─ Broker adapter interface  ──────┼──► Adapter: OANDA
└─────────────────────────────────────┘    Adapter: cTrader / Spotware
                                            Adapter: Alpaca
                                            Adapter: Mock (paper sim)
```

Three layers, cleanly separated:

1. **MCP transport + tool layer** — registers the 26 tools, validates inputs, formats outputs. Knows nothing about any specific broker.
2. **Policy layer** — scope checks, risk limits, circuit breakers, and audit logging. Every execution tool passes through here.
3. **Adapter layer** — a `BrokerAdapter` interface that each broker implements (REST/WebSocket plumbing, auth, symbol mapping, unit conversions). Ships with a **Mock adapter** so the full surface runs end-to-end before any real broker is wired.

### The adapter interface (the core contract)

A single TypeScript interface every broker must satisfy, e.g.:

```ts
interface BrokerAdapter {
  // market data
  listInstruments(): Promise<Instrument[]>;
  getQuote(symbol: string): Promise<Quote>;
  getCandles(symbol: string, tf: Timeframe, range: Range): Promise<Candle[]>;
  // positions
  listPositions(accountId: string): Promise<Position[]>;
  modifyPosition(id: string, sl?: number, tp?: number): Promise<Position>;
  closePosition(id: string, units?: number): Promise<CloseResult>;
  // orders
  placeOrder(req: OrderRequest): Promise<Order>;
  listOrders(accountId: string): Promise<Order[]>;
  cancelOrder(id: string): Promise<void>;
  // account
  getAccountSummary(accountId: string): Promise<AccountSummary>;
  getTransactions(accountId: string, range: Range): Promise<Transaction[]>;
  // ...etc
}
```

The MCP tools call only this interface. Swapping brokers = writing one new adapter, zero tool changes.

## 3. The 26 tools

A proposed mapping (7 + 6 + 7 + 6 = 26). Names are illustrative; finalize during design.

**Market data (7)**
1. `list_instruments` — searchable list of tradable symbols + metadata
2. `get_quote` — current bid/ask/spread for a symbol
3. `get_candles` — OHLCV history for a symbol/timeframe
4. `get_market_depth` — order-book / depth snapshot
5. `get_instrument_details` — contract size, margin rate, swap, trading hours
6. `get_market_status` — open/closed + session info
7. `search_symbols` — fuzzy lookup by name or asset class

**Position management (6)**
8. `list_positions` — all open positions w/ unrealized P&L
9. `get_position` — detail for one position
10. `modify_position` — set/adjust stop-loss & take-profit
11. `close_position` — full close
12. `partial_close_position` — close N units/lots
13. `close_all_positions` — flatten (guarded by scope + confirmation)

**Order execution (7)**
14. `place_market_order`
15. `place_limit_order`
16. `place_stop_order`
17. `list_pending_orders`
18. `modify_order` — price / size / expiry / attached SL-TP
19. `cancel_order`
20. `cancel_all_orders`

**Account information (6)**
21. `list_accounts` — live + demo accounts on the login
22. `get_account_summary` — balance, equity, margin, free margin, margin level
23. `get_balance`
24. `get_margin` — used/available margin, margin call status
25. `get_open_pnl` — aggregate unrealized P&L
26. `get_transaction_history` — fills, fees, swaps over a date range

## 4. Safety model

This is the part that matters most for a trading server and should be built before execution tools are exposed.

- **Scopes.** Config-driven permission set: `market_data:read`, `positions:read`, `orders:read`, `orders:write`, `positions:write`. Read-only by default; execution scopes opt-in. Surface current scopes via a `get_permissions`-style read so the model knows its own limits.
- **No funds movement.** Deposit/withdraw/transfer endpoints are never adapter methods and never tools — structurally impossible to call.
- **Circuit breakers.** Per-order max notional / max % of equity, max open positions, max orders per session, and a daily loss kill-switch. Enforced in the policy layer, broker-independent.
- **Confirmation gates.** Destructive/bulk tools (`close_all_positions`, `cancel_all_orders`, oversized orders) require an explicit confirmation token or a two-step pattern.
- **Audit log.** Append-only local log of every execution attempt (allowed/blocked + reason). No retention of user data beyond the session.
- **Demo-first default.** Server defaults to the demo/paper account; promoting to live requires explicit config.

## 5. Tech stack

- **Language:** TypeScript on Node (LTS).
- **MCP SDK:** official `@modelcontextprotocol/sdk`.
- **Transport:** stdio for local/desktop clients; optional streamable HTTP for hosted use.
- **Validation:** `zod` for every tool's input schema (also generates the JSON schema MCP exposes).
- **HTTP/WS:** `undici`/`ws` (or the adapter SDK's own client).
- **Auth/secrets:** broker credentials via env / OS keychain, never in tool args.
- **Testing:** `vitest` for unit + the Mock adapter for full integration tests.
- **Tooling:** ESLint + Prettier, `tsup`/`tsx` for build/dev.

## 6. Build phases

**Phase 0 — Scaffold (½ day).** Repo, TS config, MCP SDK hello-world server exposing one trivial tool, stdio transport verified in an MCP client.

**Phase 1 — Contracts & types (1 day).** Define domain types (Instrument, Quote, Position, Order, AccountSummary…) and the `BrokerAdapter` interface. Define all 26 tool input/output zod schemas. No logic yet.

**Phase 2 — Mock adapter + read tools (2 days).** Implement the Mock/paper adapter with deterministic data and an in-memory book. Wire all **read-only** tools (market data, list/get positions, account info). Fully usable in Claude at this point.

**Phase 3 — Policy layer (1–2 days).** Scopes, circuit breakers, confirmation gates, audit log. Unit-test the guards hard — this gates everything risky.

**Phase 4 — Execution tools (2 days).** Order placement/modify/cancel, position modify/close, all routed through the policy layer, validated against the Mock adapter's simulated fills.

**Phase 5 — First real adapter (2–3 days).** Pick one broker with a clean public API (e.g. OANDA v20 or Spotware/cTrader Open API) and implement the adapter. Symbol mapping, unit/lot conversion, auth, rate limits. Validate against a **demo** account only.

**Phase 6 — Hardening & docs (1–2 days).** Error normalization across adapters, retries/timeouts, README + setup guide (install in Claude in <2 min), example prompts, and a security note.

**Phase 7 (optional) — Second adapter + hosted mode.** Prove the abstraction with a second broker; add streamable-HTTP transport and per-user credential handling for hosted deployment.

## 7. Key decisions to lock before coding

- **First real broker.** OANDA (simple REST, strong docs, free demo) vs. cTrader/Spotware (already in the MCP-trading space) vs. Alpaca (equities, not CFDs). Recommend OANDA demo for Phase 5 to de-risk.
- **Lot vs. unit convention.** Normalize internally (e.g. base units) and convert per-adapter, since brokers differ.
- **Confirmation UX.** Token-in-args vs. two-call handshake for destructive actions.
- **Distribution.** npm package + `npx` runner, mirroring how MCP servers are typically installed.

## 8. Risks & notes

- **Regulatory/liability.** A server that can place live CFD trades carries real risk. Keep live trading opt-in, demo-default, and ship clear disclaimers. (This is information, not legal advice — consult a professional before any public release that touches live accounts.)
- **Broker variation.** Broker APIs differ in fields, units, and supported order types, so tool semantics are designed generically; expect to refine the surface once a real broker adapter reveals practical constraints.
- **Broker parity gaps.** Not every broker supports every tool (e.g. market depth). Adapters should advertise capabilities so unsupported tools return a clean "not supported by this broker" rather than failing opaquely.

## 9. Suggested first step

Approve the tool list and the first-broker choice, then I scaffold Phase 0–1 (repo, types, adapter interface, all 26 zod schemas) so the contract is reviewable before any broker logic is written.
