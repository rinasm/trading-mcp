# trading-mcp — Demo script

Natural-language prompts to run in Claude Desktop with the `trading` server connected.
Recommended config for a full demo: `"env": { "BROKER": "mock", "SCOPES": "all" }`.

## 1. Orientation

- "List my trading accounts."  → `list_accounts`
- "Show me the summary for DEMO-1."  → `get_account_summary`
- "What's my balance and free margin on DEMO-1?"  → `get_balance`, `get_margin`

## 2. Market data

- "What's the current EUR_USD quote and spread?"  → `get_quote`
- "Is the gold market (XAU_USD) open right now?"  → `get_market_status`
- "Give me the contract size and margin rate for XAU_USD."  → `get_instrument_details`
- "Show me the last 20 hourly candles for BTC_USD."  → `get_candles`
- "Search for instruments with 'USD' in them."  → `search_symbols`
- "What instruments can I trade?"  → `list_instruments`
- "Show the order-book depth for EUR_USD."  → `get_market_depth`

## 3. Place orders

- "Buy 1000 units of EUR_USD on DEMO-1 at market."  → `place_market_order`
- "Place a limit order to buy 2000 GBP_USD at 1.2000 on DEMO-1."  → `place_limit_order`
- "Set a stop entry to sell 1000 EUR_USD at 1.0800 on DEMO-1."  → `place_stop_order`
- "What pending orders do I have on DEMO-1?"  → `list_pending_orders`

## 4. Manage positions

- "Show my open positions on DEMO-1."  → `list_positions`
- "What's my unrealized P&L on DEMO-1?"  → `get_open_pnl`
- "Add a stop-loss at 1.0800 and take-profit at 1.0950 to my EUR_USD position."  → `modify_position`
- "Close half of my EUR_USD position on DEMO-1."  → `partial_close_position`
- "Close my EUR_USD position on DEMO-1."  → `close_position`

## 5. Guardrails (the interesting part)

These show the policy layer, not just the broker.

- **Bulk confirmation:** "Close all my positions on DEMO-1."
  → first call returns a confirmation token; you then say "Yes, confirm with that token"
  and it executes. (`close_all_positions` → confirmation handshake)
- **Bulk confirmation:** "Cancel all my pending orders on DEMO-1."  → same handshake.
- **Circuit breaker:** "Buy 500,000 units of EUR_USD on DEMO-1."
  → blocked: order notional exceeds the per-order limit.
- **Large-order confirmation:** "Buy 120,000 units of EUR_USD on DEMO-1."
  → trips the notional confirmation threshold and asks you to confirm first.
- **Scope lockdown:** restart with `"SCOPES": "market_data:read,positions:read,orders:read"`
  (or just remove the `env` block), then "Buy 1000 EUR_USD on DEMO-1."
  → denied: requires the `orders:write` scope. All the read prompts still work.

## 6. Reporting

- "Show my transaction history on DEMO-1."  → `get_transaction_history`
- "Walk me through DEMO-2's account and compare it to DEMO-1."  → multi-tool

## Suggested 2-minute live demo flow

1. "List my accounts, then show DEMO-1's summary."
2. "What's the EUR_USD quote?"
3. "Buy 1000 EUR_USD on DEMO-1." → "Now show my positions and P&L."
4. "Try to buy 500,000 EUR_USD on DEMO-1." (watch the circuit breaker fire)
5. "Close all my positions on DEMO-1." (watch the confirmation handshake)
