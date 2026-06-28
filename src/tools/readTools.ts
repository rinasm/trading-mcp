import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../server/context.js";
import { ok, guard } from "./result.js";
import * as S from "./schemas.js";

/**
 * Registers the 16 read-only tools (7 market data, 2 position reads, 1 order
 * read, 6 account). No mutation, so these never pass through the policy layer.
 */
export function registerReadTools(server: McpServer, ctx: ServerContext): void {
  const a = ctx.adapter;

  // ---- market data ----

  server.registerTool(
    "list_instruments",
    {
      title: "List instruments",
      description: "List tradable instruments, optionally filtered by search text or asset class.",
      inputSchema: S.listInstrumentsSchema,
    },
    guard(async ({ search, assetClass }) => {
      const items = await a.listInstruments(search, assetClass);
      return ok(`${items.length} instrument(s).`, items);
    }),
  );

  server.registerTool(
    "get_quote",
    {
      title: "Get quote",
      description: "Current bid/ask/spread for a symbol.",
      inputSchema: S.getQuoteSchema,
    },
    guard(async ({ symbol }) => {
      const q = await a.getQuote(symbol);
      return ok(`${symbol}: bid ${q.bid} / ask ${q.ask} (spread ${q.spread}).`, q);
    }),
  );

  server.registerTool(
    "get_candles",
    {
      title: "Get candles",
      description: "Historical OHLCV candles for a symbol and timeframe.",
      inputSchema: S.getCandlesSchema,
    },
    guard(async ({ symbol, timeframe, from, to, limit }) => {
      const candles = await a.getCandles(symbol, timeframe, { from, to, limit });
      return ok(`${candles.length} ${timeframe} candle(s) for ${symbol}.`, candles);
    }),
  );

  server.registerTool(
    "get_market_depth",
    {
      title: "Get market depth",
      description: "Order-book depth snapshot (top bids/asks) for a symbol.",
      inputSchema: S.getMarketDepthSchema,
    },
    guard(async ({ symbol }) => {
      if (!a.capabilities.marketDepth) {
        const { BrokerError } = await import("../domain/adapter.js");
        throw new BrokerError(`Market depth not supported by '${a.name}'`, "not_supported");
      }
      const depth = await a.getMarketDepth(symbol);
      return ok(`Depth for ${symbol}: ${depth.bids.length} bid / ${depth.asks.length} ask levels.`, depth);
    }),
  );

  server.registerTool(
    "get_instrument_details",
    {
      title: "Get instrument details",
      description: "Contract size, margin rate, swap rates and precision for a symbol.",
      inputSchema: S.getInstrumentDetailsSchema,
    },
    guard(async ({ symbol }) => {
      const inst = await a.getInstrument(symbol);
      return ok(`${inst.displayName} (${inst.symbol}), ${inst.assetClass}.`, inst);
    }),
  );

  server.registerTool(
    "get_market_status",
    {
      title: "Get market status",
      description: "Whether a symbol's market is currently open or closed.",
      inputSchema: S.getMarketStatusSchema,
    },
    guard(async ({ symbol }) => {
      const st = await a.getMarketStatus(symbol);
      return ok(`${symbol} is ${st.state}.`, st);
    }),
  );

  server.registerTool(
    "search_symbols",
    {
      title: "Search symbols",
      description: "Fuzzy search instruments by symbol or display name.",
      inputSchema: S.searchSymbolsSchema,
    },
    guard(async ({ query }) => {
      const items = await a.listInstruments(query);
      return ok(`${items.length} match(es) for '${query}'.`, items);
    }),
  );

  // ---- position reads ----

  server.registerTool(
    "list_positions",
    {
      title: "List positions",
      description: "All open positions for an account with unrealized P&L.",
      inputSchema: S.listPositionsSchema,
    },
    guard(async ({ accountId }) => {
      const positions = await a.listPositions(accountId);
      return ok(`${positions.length} open position(s) on ${accountId}.`, positions);
    }),
  );

  server.registerTool(
    "get_position",
    {
      title: "Get position",
      description: "Detail for a single open position.",
      inputSchema: S.getPositionSchema,
    },
    guard(async ({ accountId, positionId }) => {
      const p = await a.getPosition(accountId, positionId);
      return ok(`${p.side} ${p.units} ${p.symbol} @ ${p.averagePrice}, P&L ${p.unrealizedPnl}.`, p);
    }),
  );

  // ---- order reads ----

  server.registerTool(
    "list_pending_orders",
    {
      title: "List pending orders",
      description: "All working (pending) orders for an account.",
      inputSchema: S.listPendingOrdersSchema,
    },
    guard(async ({ accountId }) => {
      const orders = await a.listOrders(accountId);
      return ok(`${orders.length} pending order(s) on ${accountId}.`, orders);
    }),
  );

  // ---- account ----

  server.registerTool(
    "list_accounts",
    {
      title: "List accounts",
      description: "All accounts (live and demo) available to this login.",
      inputSchema: S.listAccountsSchema,
    },
    guard(async () => {
      const accounts = await a.listAccounts();
      return ok(`${accounts.length} account(s).`, accounts);
    }),
  );

  server.registerTool(
    "get_account_summary",
    {
      title: "Get account summary",
      description: "Balance, equity, margin and exposure summary for an account.",
      inputSchema: S.getAccountSummarySchema,
    },
    guard(async ({ accountId }) => {
      const s = await a.getAccountSummary(accountId);
      return ok(
        `${accountId}: balance ${s.balance} ${s.currency}, equity ${s.equity}, free margin ${s.freeMargin}.`,
        s,
      );
    }),
  );

  server.registerTool(
    "get_balance",
    {
      title: "Get balance",
      description: "Cash balance for an account.",
      inputSchema: S.getBalanceSchema,
    },
    guard(async ({ accountId }) => {
      const s = await a.getAccountSummary(accountId);
      return ok(`${accountId} balance: ${s.balance} ${s.currency}.`, {
        accountId,
        balance: s.balance,
        currency: s.currency,
      });
    }),
  );

  server.registerTool(
    "get_margin",
    {
      title: "Get margin",
      description: "Used margin, free margin and margin level for an account.",
      inputSchema: S.getMarginSchema,
    },
    guard(async ({ accountId }) => {
      const s = await a.getAccountSummary(accountId);
      return ok(
        `${accountId}: used ${s.usedMargin}, free ${s.freeMargin}, level ${s.marginLevel}%${s.marginCall ? " (MARGIN CALL)" : ""}.`,
        {
          accountId,
          usedMargin: s.usedMargin,
          freeMargin: s.freeMargin,
          marginLevel: s.marginLevel,
          marginCall: s.marginCall,
        },
      );
    }),
  );

  server.registerTool(
    "get_open_pnl",
    {
      title: "Get open P&L",
      description: "Aggregate unrealized profit/loss across open positions.",
      inputSchema: S.getOpenPnlSchema,
    },
    guard(async ({ accountId }) => {
      const s = await a.getAccountSummary(accountId);
      return ok(`${accountId} unrealized P&L: ${s.unrealizedPnl} ${s.currency}.`, {
        accountId,
        unrealizedPnl: s.unrealizedPnl,
        currency: s.currency,
      });
    }),
  );

  server.registerTool(
    "get_transaction_history",
    {
      title: "Get transaction history",
      description: "Fills, fees and swaps for an account over a date range.",
      inputSchema: S.getTransactionHistorySchema,
    },
    guard(async ({ accountId, from, to, limit }) => {
      const tx = await a.getTransactions(accountId, { from, to, limit });
      return ok(`${tx.length} transaction(s) on ${accountId}.`, tx);
    }),
  );
}
