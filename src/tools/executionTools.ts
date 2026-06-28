import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { OrderRequest, Side } from "../domain/types.js";
import type { ServerContext } from "../server/context.js";
import { needConfirmation, ok, guard } from "./result.js";
import * as S from "./schemas.js";

/**
 * Registers the 10 mutating tools (4 position writes, 6 order writes). Every
 * one routes through the policy guard: scope -> hard limits -> confirmation ->
 * session cap -> broker call -> audit.
 */
export function registerExecutionTools(server: McpServer, ctx: ServerContext): void {
  const { adapter: a, policy } = ctx;

  /** Estimate order notional in account currency for limit checks. `units` are
   * base units of the instrument, so notional is simply units * price. */
  async function notionalOf(symbol: string, units: number, price?: number): Promise<number> {
    let px = price;
    if (px === undefined) {
      const q = await a.getQuote(symbol);
      px = (q.bid + q.ask) / 2;
    }
    return units * px;
  }

  // ---------------- order execution ----------------

  async function placeOrderTool(
    tool: string,
    args: {
      accountId: string;
      symbol: string;
      side: Side;
      units: number;
      price?: number;
      stopLoss?: number;
      takeProfit?: number;
      timeInForce?: OrderRequest["timeInForce"];
      expiry?: string;
      clientTag?: string;
      confirm?: string;
    },
    type: OrderRequest["type"],
  ) {
    policy.requireScope("orders:write", tool, args.accountId);
    const notional = await notionalOf(args.symbol, args.units, args.price);
    policy.checkOrderLimits(tool, args.accountId, args.units, notional);

    // a market order opens a new position; enforce the open-position cap
    if (type === "market") {
      const open = (await a.listPositions(args.accountId)).length;
      policy.checkOpenPositions(tool, args.accountId, open);
    }

    const conf = policy.checkConfirmation(tool, {
      actionKey: `${tool}:${args.accountId}:${args.symbol}:${args.units}`,
      providedToken: args.confirm,
      notional,
    });
    if (!conf.confirmed) return needConfirmation(conf.message, conf.token);

    policy.consumeAction(tool, args.accountId);
    const order = await a.placeOrder({
      accountId: args.accountId,
      symbol: args.symbol,
      side: args.side,
      type,
      units: args.units,
      price: args.price,
      stopLoss: args.stopLoss,
      takeProfit: args.takeProfit,
      timeInForce: args.timeInForce,
      expiry: args.expiry,
      clientTag: args.clientTag,
    });
    policy.allowed(tool, args.accountId, { orderId: order.id, notional });
    const fill = order.status === "filled" ? ` filled @ ${order.averageFillPrice}` : " (pending)";
    return ok(`${order.side} ${order.units} ${order.symbol} ${type} order ${order.id}${fill}.`, order);
  }

  server.registerTool(
    "place_market_order",
    {
      title: "Place market order",
      description: "Open a position at the current market price. Requires the 'orders:write' scope.",
      inputSchema: S.placeMarketOrderSchema,
    },
    guard((args) => placeOrderTool("place_market_order", args, "market")),
  );

  server.registerTool(
    "place_limit_order",
    {
      title: "Place limit order",
      description: "Rest a limit order at a chosen price. Requires the 'orders:write' scope.",
      inputSchema: S.placeLimitOrderSchema,
    },
    guard((args) => placeOrderTool("place_limit_order", args, "limit")),
  );

  server.registerTool(
    "place_stop_order",
    {
      title: "Place stop order",
      description: "Rest a stop order at a trigger price. Requires the 'orders:write' scope.",
      inputSchema: S.placeStopOrderSchema,
    },
    guard((args) => placeOrderTool("place_stop_order", args, "stop")),
  );

  server.registerTool(
    "modify_order",
    {
      title: "Modify order",
      description: "Change price, size, attached SL/TP or expiry of a pending order.",
      inputSchema: S.modifyOrderSchema,
    },
    guard(async ({ accountId, orderId, units, price, stopLoss, takeProfit, expiry }) => {
      policy.requireScope("orders:write", "modify_order", accountId);
      policy.consumeAction("modify_order", accountId);
      const order = await a.modifyOrder(accountId, orderId, {
        units,
        price,
        stopLoss,
        takeProfit,
        expiry,
      });
      policy.allowed("modify_order", accountId, { orderId });
      return ok(`Order ${orderId} updated.`, order);
    }),
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel order",
      description: "Cancel a single pending order.",
      inputSchema: S.cancelOrderSchema,
    },
    guard(async ({ accountId, orderId }) => {
      policy.requireScope("orders:write", "cancel_order", accountId);
      policy.consumeAction("cancel_order", accountId);
      await a.cancelOrder(accountId, orderId);
      policy.allowed("cancel_order", accountId, { orderId });
      return ok(`Order ${orderId} cancelled.`, { orderId, cancelled: true });
    }),
  );

  server.registerTool(
    "cancel_all_orders",
    {
      title: "Cancel all orders",
      description: "Cancel every pending order on an account. Bulk action — needs confirmation.",
      inputSchema: S.cancelAllOrdersSchema,
    },
    guard(async ({ accountId, confirm }) => {
      policy.requireScope("orders:write", "cancel_all_orders", accountId);
      const conf = policy.checkConfirmation("cancel_all_orders", {
        actionKey: `cancel_all:${accountId}`,
        providedToken: confirm,
        bulk: true,
      });
      if (!conf.confirmed) return needConfirmation(conf.message, conf.token);
      policy.consumeAction("cancel_all_orders", accountId);
      const ids = await a.cancelAllOrders(accountId);
      policy.allowed("cancel_all_orders", accountId, { count: ids.length });
      return ok(`Cancelled ${ids.length} order(s) on ${accountId}.`, { cancelled: ids });
    }),
  );

  // ---------------- position management ----------------

  server.registerTool(
    "modify_position",
    {
      title: "Modify position",
      description: "Set or adjust stop-loss / take-profit on an open position.",
      inputSchema: S.modifyPositionSchema,
    },
    guard(async ({ accountId, positionId, stopLoss, takeProfit }) => {
      policy.requireScope("positions:write", "modify_position", accountId);
      policy.consumeAction("modify_position", accountId);
      const p = await a.modifyPosition(accountId, positionId, { stopLoss, takeProfit });
      policy.allowed("modify_position", accountId, { positionId });
      return ok(`Position ${positionId} updated (SL ${p.stopLoss ?? "-"}, TP ${p.takeProfit ?? "-"}).`, p);
    }),
  );

  server.registerTool(
    "close_position",
    {
      title: "Close position",
      description: "Fully close an open position.",
      inputSchema: S.closePositionSchema,
    },
    guard(async ({ accountId, positionId }) => {
      policy.requireScope("positions:write", "close_position", accountId);
      policy.consumeAction("close_position", accountId);
      const r = await a.closePosition(accountId, positionId);
      policy.allowed("close_position", accountId, { positionId, realizedPnl: r.realizedPnl });
      return ok(`Closed ${r.closedUnits} units of ${positionId} @ ${r.closePrice}, P&L ${r.realizedPnl}.`, r);
    }),
  );

  server.registerTool(
    "partial_close_position",
    {
      title: "Partial close position",
      description: "Close part of an open position.",
      inputSchema: S.partialClosePositionSchema,
    },
    guard(async ({ accountId, positionId, units }) => {
      policy.requireScope("positions:write", "partial_close_position", accountId);
      if (!a.capabilities.partialClose) {
        const { BrokerError } = await import("../domain/adapter.js");
        throw new BrokerError(`Partial close not supported by '${a.name}'`, "not_supported");
      }
      policy.consumeAction("partial_close_position", accountId);
      const r = await a.closePosition(accountId, positionId, units);
      policy.allowed("partial_close_position", accountId, { positionId, units });
      return ok(`Closed ${r.closedUnits} units of ${positionId}; ${r.remainingUnits} remaining.`, r);
    }),
  );

  server.registerTool(
    "close_all_positions",
    {
      title: "Close all positions",
      description: "Flatten every open position on an account. Bulk action — needs confirmation.",
      inputSchema: S.closeAllPositionsSchema,
    },
    guard(async ({ accountId, confirm }) => {
      policy.requireScope("positions:write", "close_all_positions", accountId);
      const conf = policy.checkConfirmation("close_all_positions", {
        actionKey: `close_all:${accountId}`,
        providedToken: confirm,
        bulk: true,
      });
      if (!conf.confirmed) return needConfirmation(conf.message, conf.token);
      policy.consumeAction("close_all_positions", accountId);
      const results = await a.closeAllPositions(accountId);
      const pnl = results.reduce((s, r) => s + r.realizedPnl, 0);
      policy.allowed("close_all_positions", accountId, { count: results.length, pnl });
      return ok(`Closed ${results.length} position(s) on ${accountId}, total P&L ${pnl.toFixed(2)}.`, results);
    }),
  );
}
