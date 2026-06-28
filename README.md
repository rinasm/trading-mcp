# trading-mcp

A broker-agnostic **trading MCP server** starter kit — 26 tools across market data, position management, order execution, and account information — on top of a pluggable adapter layer. Point it at the built-in paper-trading mock, OANDA's v20 API, or your own broker adapter, with the same tool surface and the same safety model (scopes, circuit breakers, confirmation gates, audit log).

Built in TypeScript on the official MCP SDK. Works with Claude or any MCP-compatible assistant.

## Quick start (mock broker, read-only)

```bash
npm install
npm run build
node dist/index.js     # speaks MCP over stdio
```

By default it runs the **mock** broker (two seeded demo accounts, deterministic prices) with **read-only** scopes, so nothing can be traded until you opt in.

### Add to Claude Desktop

In your MCP client config:

```json
{
  "mcpServers": {
    "trading": {
      "command": "node",
      "args": ["/absolute/path/to/trading-mcp/dist/index.js"],
      "env": { "BROKER": "mock", "SCOPES": "all" }
    }
  }
}
```

Then ask: *"List my accounts", "What's the EUR/USD quote?", "Buy 1000 units of EUR_USD", "Close all my positions."*

## The 26 tools

**Market data (7):** `list_instruments`, `get_quote`, `get_candles`, `get_market_depth`, `get_instrument_details`, `get_market_status`, `search_symbols`

**Position management (6):** `list_positions`, `get_position`, `modify_position`, `close_position`, `partial_close_position`, `close_all_positions`

**Order execution (7):** `place_market_order`, `place_limit_order`, `place_stop_order`, `list_pending_orders`, `modify_order`, `cancel_order`, `cancel_all_orders`

**Account information (6):** `list_accounts`, `get_account_summary`, `get_balance`, `get_margin`, `get_open_pnl`, `get_transaction_history`

## Safety model

Enforced in a broker-independent policy layer that every mutating tool passes through:

- **Scopes.** Read-only by default. Execution requires granting `orders:write` / `positions:write` via `SCOPES`. Set `SCOPES=all` to grant everything.
- **No funds movement.** Deposit/withdraw/transfer are not methods on the adapter interface and are not tools — they can't be called by construction.
- **Circuit breakers.** Per-order unit and notional caps, a max open-position count, and a per-session action cap (`MAX_*` env vars).
- **Confirmation gates.** Bulk/destructive actions (`close_all_positions`, `cancel_all_orders`) and oversized single orders return a one-time token the caller must echo back via `confirm` to proceed.
- **Audit log.** Every mutating attempt (allowed / blocked / confirmation-required) is logged to stderr, and to `AUDIT_FILE` if set.

See `.env.example` for all settings.

## Architecture

The server is built in three layers with strict, one-directional dependencies. The **tool layer never imports a broker**, and the **broker layer never imports the MCP SDK**. The `BrokerAdapter` interface is the seam between them, which is what makes brokers swappable.

```
        AI client (Claude / any MCP host)
                     │  MCP over stdio
                     ▼
┌───────────────────────────────────────────────┐
│  src/index.ts                                  │  selects adapter, builds
│                                                │  policy, registers tools
├───────────────────────────────────────────────┤
│  Tool layer        src/tools/                  │  26 tools; zod input
│  read + execution  validate → format result    │  validation, output shape
├───────────────────────────────────────────────┤
│  Policy layer      src/policy/                  │  scopes · circuit breakers
│                                                │  · confirmation · audit
├───────────────────────────────────────────────┤
│  BrokerAdapter     src/domain/adapter.ts        │  ◄── the contract
│       ├─ src/adapters/mock/    in-memory paper  │
│       └─ src/adapters/oanda/   OANDA v20 REST   │
└───────────────────────────────────────────────┘
```

**1. Tool layer (`src/tools/`).** Each of the 26 tools is registered on the MCP server with a zod input schema (`schemas.ts`). Read tools (`readTools.ts`) call the adapter directly; execution tools (`executionTools.ts`) route through the policy layer first. Every handler is wrapped by `guard()` (`result.ts`), which turns thrown `BrokerError`/`PolicyError` into clean MCP tool errors instead of crashing the server, and formats results via `ok()` / `fail()` / `needConfirmation()`.

**2. Policy layer (`src/policy/`).** Broker-independent enforcement that every mutating tool passes through: scope checks, per-order and per-session limits, the confirmation handshake, and the audit log. Because it sits above the adapter, the same guarantees hold for every broker.

**3. Adapter layer (`src/domain/adapter.ts` + `src/adapters/*`).** A single interface every broker implements. The tools depend only on this interface, so adding a broker is one new file with zero tool changes.

### Request lifecycle (a mutating tool)

For `place_market_order`, the handler runs these steps in order — steps 1–5 are broker-independent:

1. `policy.requireScope("orders:write")` — blocked unless the scope is granted.
2. Compute notional, then `policy.checkOrderLimits()` — per-order unit + notional caps.
3. Market orders also run `policy.checkOpenPositions()` — max open positions.
4. `policy.checkConfirmation()` — if over the notional threshold (or a bulk action), return a one-time token; the caller re-invokes with `confirm: "<token>"`.
5. `policy.consumeAction()` — counts against the per-session cap.
6. `adapter.placeOrder(...)` — the only broker-specific call.
7. `policy.allowed(...)` — records the outcome in the audit log.

### Tool result shape

Tools return both a human-readable summary **and** the full data, serialized into the MCP text content block, plus the same data under `structuredContent`. This matters: not every MCP client surfaces `structuredContent` to the model, so putting actionable data only there can leave a client seeing a bare summary (e.g. `"2 account(s)."`) with no IDs to act on. Always returning data in the text block keeps the server usable across clients.

### Project layout

| Path | Role |
| --- | --- |
| `src/index.ts` | Entry point: `selectAdapter()`, policy config, tool registration, request logging, stdio transport. |
| `src/domain/types.ts` | Broker-agnostic domain types (Instrument, Quote, Position, Order, AccountSummary, …). |
| `src/domain/adapter.ts` | `BrokerAdapter` interface, `AdapterCapabilities`, and `BrokerError`. |
| `src/tools/schemas.ts` | zod input schemas for all 26 tools. |
| `src/tools/readTools.ts` | The 16 read-only tools. |
| `src/tools/executionTools.ts` | The 10 mutating tools, each routed through the policy guard. |
| `src/tools/result.ts` | `ok` / `fail` / `needConfirmation` helpers + the error-catching `guard` wrapper. |
| `src/policy/PolicyGuard.ts` | Scope checks, hard limits, confirmation handshake, session cap. |
| `src/policy/config.ts` | `PolicyConfig` + env loading. |
| `src/policy/audit.ts` | Append-only audit log. |
| `src/server/logger.ts` | Per-call request/outcome logging to stderr. |
| `src/adapters/mock/` | Paper broker: deterministic pricing + in-memory book. |
| `src/adapters/oanda/` | OANDA v20 adapter. |

### Conventions every adapter honors

- **Units are base units** of the instrument (e.g. `1000` = 1000 EUR for `EUR_USD`). Notional is `units × price`; convert to/from lots inside the adapter if the broker needs it.
- **Timestamps** are ISO 8601 UTC strings throughout.
- **Capabilities.** Each adapter declares an `AdapterCapabilities` object (e.g. `marketDepth: false`) so tools can return a clean "not supported by this broker" instead of failing opaquely.
- **Errors.** Throw `BrokerError(message, code)` for predictable failures; the `guard` wrapper converts it to an MCP tool error. Never let raw exceptions escape.

## Brokers

| `BROKER` | Description | Credentials |
| --- | --- | --- |
| `mock` | In-memory paper trading. Deterministic prices, two demo accounts. | none |
| `oanda` | OANDA v20 REST. Defaults to the **practice** (demo) environment. | `OANDA_TOKEN` |

### Using OANDA

```bash
BROKER=oanda OANDA_TOKEN=xxxx OANDA_ENV=practice SCOPES=all node dist/index.js
```

Market depth is not offered by OANDA v20, so `get_market_depth` reports "not supported" — adapters advertise their `capabilities` so unsupported tools fail cleanly.

## Writing a broker adapter

A new broker is one new file implementing `BrokerAdapter` plus one line in `selectAdapter()`. No tool, schema, or policy code changes. Here's the full process.

### 1. Implement the interface

Create `src/adapters/<broker>/<Broker>Adapter.ts` and implement every method of `BrokerAdapter` (`src/domain/adapter.ts`). The interface is grouped into four areas:

```ts
interface BrokerAdapter {
  readonly name: string;
  readonly capabilities: AdapterCapabilities;
  init?(): Promise<void>;   // optional: open sockets, refresh tokens
  close?(): Promise<void>;  // optional: teardown

  // market data
  listInstruments(search?, assetClass?): Promise<Instrument[]>;
  getInstrument(symbol): Promise<Instrument>;
  getQuote(symbol): Promise<Quote>;
  getCandles(symbol, timeframe, range): Promise<Candle[]>;
  getMarketDepth(symbol): Promise<MarketDepth>;
  getMarketStatus(symbol): Promise<MarketStatus>;

  // positions
  listPositions(accountId): Promise<Position[]>;
  getPosition(accountId, positionId): Promise<Position>;
  modifyPosition(accountId, positionId, { stopLoss?, takeProfit? }): Promise<Position>;
  closePosition(accountId, positionId, units?): Promise<CloseResult>;
  closeAllPositions(accountId): Promise<CloseResult[]>;

  // orders
  placeOrder(req: OrderRequest): Promise<Order>;
  listOrders(accountId): Promise<Order[]>;
  getOrder(accountId, orderId): Promise<Order>;
  modifyOrder(accountId, orderId, changes): Promise<Order>;
  cancelOrder(accountId, orderId): Promise<void>;
  cancelAllOrders(accountId): Promise<string[]>;

  // account
  listAccounts(): Promise<AccountSummary[]>;
  getAccountSummary(accountId): Promise<AccountSummary>;
  getTransactions(accountId, range): Promise<Transaction[]>;
}
```

Your job in each method is to call the broker's API and **map its native shapes onto the domain types** in `src/domain/types.ts`. Note there is deliberately **no** deposit / withdraw / transfer method — funds movement can never become a tool.

### 2. Declare capabilities and honor conventions

```ts
readonly capabilities: AdapterCapabilities = {
  marketDepth: false,   // broker has no depth endpoint → get_market_depth returns "not supported"
  partialClose: true,
  modifyOrder: true,
  stopOrders: true,
  limitOrders: true,
};
```

Honor the conventions the rest of the system assumes:

- **Units are base units**; return P&L and notional accordingly.
- **Timestamps** as ISO 8601 UTC strings.
- **Throw `BrokerError(message, code)`** for predictable failures (`not_found`, `not_supported`, `invalid_request`, `rejected`, `auth`, `rate_limited`, `upstream`). Don't let raw fetch/JSON errors escape.

### 3. Skeleton

```ts
import {
  BrokerError,
  type AdapterCapabilities,
  type BrokerAdapter,
} from "../../domain/adapter.js";
import type { /* the domain types you use */ } from "../../domain/types.js";

export interface MyBrokerConfig { token: string; environment?: "demo" | "live"; }

export class MyBrokerAdapter implements BrokerAdapter {
  readonly name = "mybroker";
  readonly capabilities: AdapterCapabilities = {
    marketDepth: false, partialClose: true, modifyOrder: true,
    stopOrders: true, limitOrders: true,
  };

  constructor(private cfg: MyBrokerConfig) {
    if (!cfg.token) throw new BrokerError("MYBROKER_TOKEN is required", "auth");
  }

  async getQuote(symbol: string): Promise<Quote> {
    const raw = await this.api(`/quotes/${symbol}`);          // broker call
    return { symbol, bid: raw.bid, ask: raw.ask,              // → domain type
             spread: raw.ask - raw.bid, timestamp: raw.ts };
  }

  // ...implement the remaining methods the same way...
}
```

The `MockAdapter` (`src/adapters/mock/`) is the reference implementation of all 26 methods; the `OandaAdapter` shows real REST mapping, auth headers, and error normalization.

### 4. Register it

Add one case in `selectAdapter()` in `src/index.ts`:

```ts
case "mybroker":
  return new MyBrokerAdapter({
    token: process.env.MYBROKER_TOKEN ?? "",
    environment: (process.env.MYBROKER_ENV as "demo" | "live") ?? "demo",
  });
```

Then run with `BROKER=mybroker MYBROKER_TOKEN=… node dist/index.js`. Document the env vars in `.env.example`.

### 5. Test it

Adapters are plain classes, so you can unit-test them directly (see `test/mockAdapter.test.ts`), or run the full server through a real MCP client (see `test/integration.test.ts`). Because the tools and policy layer are unchanged, passing those proves your adapter conforms to the contract.

## Development

```bash
npm run dev        # run from source with reload (tsx)
npm run typecheck  # tsc --noEmit
npm test           # node:test via tsx
npm run build      # compile to dist/ (tsc)
```

Architecture notes are in `ARCHITECTURE.md`; the original build plan is in `PLAN.md`.

## Disclaimer

This software can place live orders when configured against a live broker account and granted execution scopes. That carries real financial risk. It defaults to a demo/practice environment and read-only scopes for a reason — keep it that way until you have tested thoroughly, and never grant more scope than you need. This is not financial advice. Use at your own risk.

**Not affiliated.** This is an independent, open-source starter kit and is not affiliated with or endorsed by any broker. "OANDA" and any other broker names are trademarks of their respective owners; adapters here are independent integrations against publicly documented APIs.
