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

### Adding a broker

Implement the `BrokerAdapter` interface (`src/domain/adapter.ts`) — the MCP tools call only that interface, so a new broker is one new file with **zero** tool changes. Register it in `selectAdapter()` in `src/index.ts`.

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
