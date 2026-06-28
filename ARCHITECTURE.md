# Architecture

Three cleanly separated layers. The tool layer never imports a broker; the
broker layer never imports the MCP SDK.

```
AI client (Claude / any MCP host)
        │  MCP over stdio
        ▼
  src/index.ts ............ selects adapter, builds policy guard, registers tools
        │
  Tool layer (src/tools/) . 26 tools; validates input (zod), formats output
        │
  Policy layer (src/policy/) scopes · circuit breakers · confirmation · audit
        │
  BrokerAdapter (src/domain/adapter.ts)  ◄── the single contract
        ├─ src/adapters/mock/   in-memory paper broker
        └─ src/adapters/oanda/  OANDA v20 REST
```

## Directory map

| Path | Role |
| --- | --- |
| `src/index.ts` | Entry point. `selectAdapter()`, policy config, tool registration, stdio transport. |
| `src/domain/types.ts` | Broker-agnostic domain types (Instrument, Quote, Position, Order, AccountSummary, …). |
| `src/domain/adapter.ts` | `BrokerAdapter` interface + `BrokerError`. The contract every broker implements. |
| `src/tools/schemas.ts` | zod input schemas for all 26 tools. |
| `src/tools/readTools.ts` | The 16 read-only tools. |
| `src/tools/executionTools.ts` | The 10 mutating tools, each routed through the policy guard. |
| `src/tools/result.ts` | `ok` / `fail` / `needConfirmation` result helpers + the error-catching `guard` wrapper. |
| `src/policy/config.ts` | `PolicyConfig` + env loading (scopes, limits). |
| `src/policy/PolicyGuard.ts` | Scope checks, hard limits, confirmation handshake, session cap. |
| `src/policy/audit.ts` | Append-only audit log. |
| `src/adapters/mock/` | Paper broker: deterministic pricing engine + in-memory book. |
| `src/adapters/oanda/` | OANDA v20 adapter (defaults to the practice environment). |
| `test/` | `node:test` suites: policy unit tests, mock adapter, and a full SDK-client integration test. |

## Key conventions

- **Units are base units** of the instrument (e.g. 1000 = 1000 EUR for EUR_USD).
  Notional = `units × price`; adapters convert to/from lots as their broker needs.
- **Timestamps** are ISO 8601 UTC strings throughout.
- **Capabilities.** Each adapter declares `capabilities` (e.g. `marketDepth`),
  so tools can return a clean "not supported by this broker" instead of failing
  opaquely.
- **Errors.** Adapters throw `BrokerError` with a code; the policy layer throws
  `PolicyError`. The `guard` wrapper converts both into clean MCP tool errors
  (`isError: true`) rather than crashing the server.

## Execution request lifecycle

For a mutating tool such as `place_market_order`:

1. `requireScope("orders:write")` — blocked unless granted.
2. Compute notional → `checkOrderLimits` (per-order unit + notional caps).
3. Market orders also pass `checkOpenPositions` (max open positions).
4. `checkConfirmation` — if over the notional threshold (or a bulk action),
   return a one-time token; the caller re-invokes with `confirm: "<token>"`.
5. `consumeAction` — counts against the per-session cap.
6. Call `adapter.placeOrder(...)`.
7. `audit.allowed(...)` records the outcome.

Steps 1–5 are broker-independent, so the same guarantees hold for every adapter.
