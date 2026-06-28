import { randomUUID } from "node:crypto";
import {
  BrokerError,
  type AdapterCapabilities,
  type BrokerAdapter,
} from "../../domain/adapter.js";
import type {
  AccountSummary,
  Candle,
  CloseResult,
  Instrument,
  MarketDepth,
  MarketStatus,
  Order,
  OrderRequest,
  Position,
  Quote,
  Range,
  Timeframe,
  Transaction,
} from "../../domain/types.js";
import { INSTRUMENTS } from "./data.js";
import { midPrice, precisionFor, quoteFor, round } from "./pricing.js";

interface AccountState {
  summary: Omit<
    AccountSummary,
    | "equity"
    | "usedMargin"
    | "freeMargin"
    | "marginLevel"
    | "unrealizedPnl"
    | "openPositions"
    | "pendingOrders"
    | "marginCall"
  >;
  positions: Map<string, Position>;
  orders: Map<string, Order>;
  transactions: Transaction[];
}

const TF_MINUTES: Record<Timeframe, number> = {
  M1: 1,
  M5: 5,
  M15: 15,
  M30: 30,
  H1: 60,
  H4: 240,
  D1: 1440,
  W1: 10080,
  MN: 43200,
};

/**
 * In-memory paper-trading broker. Implements the full BrokerAdapter so every
 * one of the 26 tools runs end-to-end with no external dependency. Market
 * orders fill instantly at the current quote; limit/stop orders rest as pending.
 */
export class MockAdapter implements BrokerAdapter {
  readonly name = "mock";
  readonly capabilities: AdapterCapabilities = {
    marketDepth: true,
    partialClose: true,
    modifyOrder: true,
    stopOrders: true,
    limitOrders: true,
  };

  private accounts = new Map<string, AccountState>();

  constructor() {
    this.seedAccount("DEMO-1", "demo", 100000, "USD");
    this.seedAccount("DEMO-2", "demo", 25000, "USD");
  }

  private seedAccount(
    id: string,
    type: "live" | "demo",
    balance: number,
    currency: string,
  ) {
    this.accounts.set(id, {
      summary: { accountId: id, alias: `Paper ${id}`, type, currency, balance },
      positions: new Map(),
      orders: new Map(),
      transactions: [],
    });
  }

  private acct(accountId: string): AccountState {
    const a = this.accounts.get(accountId);
    if (!a) throw new BrokerError(`Unknown account '${accountId}'`, "not_found");
    return a;
  }

  private instrument(symbol: string): Instrument {
    const i = INSTRUMENTS.find((x) => x.symbol === symbol);
    if (!i) throw new BrokerError(`Unknown symbol '${symbol}'`, "not_found");
    return i;
  }

  // ---- market data ----

  async listInstruments(search?: string, assetClass?: string): Promise<Instrument[]> {
    let out = INSTRUMENTS.slice();
    if (assetClass) out = out.filter((i) => i.assetClass === assetClass);
    if (search) {
      const q = search.toLowerCase();
      out = out.filter(
        (i) =>
          i.symbol.toLowerCase().includes(q) ||
          i.displayName.toLowerCase().includes(q),
      );
    }
    return out;
  }

  async getInstrument(symbol: string): Promise<Instrument> {
    return this.instrument(symbol);
  }

  async getQuote(symbol: string): Promise<Quote> {
    this.instrument(symbol);
    const q = quoteFor(symbol);
    return { symbol, ...q, timestamp: new Date().toISOString() };
  }

  async getCandles(symbol: string, timeframe: Timeframe, range: Range): Promise<Candle[]> {
    this.instrument(symbol);
    const stepMs = TF_MINUTES[timeframe] * 60000;
    const count = Math.min(range.limit ?? 200, 5000);
    const end = range.to ? new Date(range.to).getTime() : Date.now();
    const candles: Candle[] = [];
    for (let i = count - 1; i >= 0; i--) {
      const t = new Date(end - i * stepMs);
      const o = midPrice(symbol, new Date(t.getTime() - stepMs));
      const c = midPrice(symbol, t);
      const hi = Math.max(o, c) * 1.0008;
      const lo = Math.min(o, c) * 0.9992;
      const p = precisionFor(symbol);
      candles.push({
        time: t.toISOString(),
        open: round(o, p),
        high: round(hi, p),
        low: round(lo, p),
        close: round(c, p),
        volume: 1000 + Math.floor((o * 1000) % 5000),
      });
    }
    return candles;
  }

  async getMarketDepth(symbol: string): Promise<MarketDepth> {
    this.instrument(symbol);
    const { bid, ask } = quoteFor(symbol);
    const p = precisionFor(symbol);
    const tick = 1 / 10 ** p;
    const levels = (start: number, dir: number) =>
      Array.from({ length: 5 }, (_, i) => ({
        price: round(start + dir * tick * i * 2, p),
        size: 250000 * (i + 1),
      }));
    return {
      symbol,
      bids: levels(bid, -1),
      asks: levels(ask, 1),
      timestamp: new Date().toISOString(),
    };
  }

  async getMarketStatus(symbol: string): Promise<MarketStatus> {
    const inst = this.instrument(symbol);
    // crypto trades 24/7; everything else "open" on weekdays in this mock
    const day = new Date().getUTCDay();
    const weekend = day === 0 || day === 6;
    const open = inst.assetClass === "crypto" || !weekend;
    return { symbol, state: open ? "open" : "closed" };
  }

  // ---- positions ----

  private refreshPosition(pos: Position): Position {
    const { bid, ask } = quoteFor(pos.symbol);
    const price = pos.side === "buy" ? bid : ask;
    const dir = pos.side === "buy" ? 1 : -1;
    // `units` are base units of the instrument, so P&L is price-move * units.
    const pnl = (price - pos.averagePrice) * dir * pos.units;
    pos.currentPrice = price;
    pos.unrealizedPnl = round(pnl, 2);
    return pos;
  }

  async listPositions(accountId: string): Promise<Position[]> {
    return [...this.acct(accountId).positions.values()].map((p) =>
      this.refreshPosition(p),
    );
  }

  async getPosition(accountId: string, positionId: string): Promise<Position> {
    const p = this.acct(accountId).positions.get(positionId);
    if (!p) throw new BrokerError(`Unknown position '${positionId}'`, "not_found");
    return this.refreshPosition(p);
  }

  async modifyPosition(
    accountId: string,
    positionId: string,
    changes: { stopLoss?: number; takeProfit?: number },
  ): Promise<Position> {
    const p = await this.getPosition(accountId, positionId);
    if (changes.stopLoss !== undefined) p.stopLoss = changes.stopLoss;
    if (changes.takeProfit !== undefined) p.takeProfit = changes.takeProfit;
    return p;
  }

  async closePosition(
    accountId: string,
    positionId: string,
    units?: number,
  ): Promise<CloseResult> {
    const acct = this.acct(accountId);
    const p = await this.getPosition(accountId, positionId);
    const closeUnits = units ?? p.units;
    if (closeUnits <= 0 || closeUnits > p.units) {
      throw new BrokerError(
        `Cannot close ${closeUnits} units of a ${p.units}-unit position`,
        "invalid_request",
      );
    }
    const dir = p.side === "buy" ? 1 : -1;
    const realized = round(
      (p.currentPrice - p.averagePrice) * dir * closeUnits,
      2,
    );
    const remaining = round(p.units - closeUnits, 8);
    acct.summary.balance = round(acct.summary.balance + realized, 2);
    acct.transactions.push({
      id: randomUUID(),
      accountId,
      type: "fill",
      symbol: p.symbol,
      amount: realized,
      units: closeUnits,
      price: p.currentPrice,
      timestamp: new Date().toISOString(),
      description: `Close ${closeUnits} ${p.symbol}`,
    });
    if (remaining <= 0) acct.positions.delete(positionId);
    else p.units = remaining;
    return {
      positionId,
      closedUnits: closeUnits,
      closePrice: p.currentPrice,
      realizedPnl: realized,
      remainingUnits: remaining,
    };
  }

  async closeAllPositions(accountId: string): Promise<CloseResult[]> {
    const ids = [...this.acct(accountId).positions.keys()];
    const out: CloseResult[] = [];
    for (const id of ids) out.push(await this.closePosition(accountId, id));
    return out;
  }

  // ---- orders ----

  private openPosition(req: OrderRequest, fillPrice: number): Position {
    const acct = this.acct(req.accountId);
    const pos: Position = {
      id: randomUUID(),
      accountId: req.accountId,
      symbol: req.symbol,
      side: req.side,
      units: req.units,
      averagePrice: fillPrice,
      currentPrice: fillPrice,
      stopLoss: req.stopLoss,
      takeProfit: req.takeProfit,
      unrealizedPnl: 0,
      swap: 0,
      openedAt: new Date().toISOString(),
    };
    acct.positions.set(pos.id, pos);
    return pos;
  }

  async placeOrder(req: OrderRequest): Promise<Order> {
    const acct = this.acct(req.accountId);
    const inst = this.instrument(req.symbol);
    if (req.units < inst.minTradeSize) {
      throw new BrokerError(
        `Below minimum trade size (${inst.minTradeSize}) for ${req.symbol}`,
        "invalid_request",
      );
    }
    const { bid, ask } = quoteFor(req.symbol);
    const now = new Date().toISOString();
    const order: Order = {
      id: randomUUID(),
      accountId: req.accountId,
      symbol: req.symbol,
      side: req.side,
      type: req.type,
      units: req.units,
      price: req.price,
      stopLoss: req.stopLoss,
      takeProfit: req.takeProfit,
      status: "pending",
      timeInForce: req.timeInForce ?? "GTC",
      expiry: req.expiry,
      createdAt: now,
    };

    if (req.type === "market") {
      const fill = req.side === "buy" ? ask : bid;
      const pos = this.openPosition(req, fill);
      order.status = "filled";
      order.filledUnits = req.units;
      order.averageFillPrice = fill;
      acct.transactions.push({
        id: randomUUID(),
        accountId: req.accountId,
        type: "fill",
        symbol: req.symbol,
        amount: 0,
        units: req.units,
        price: fill,
        timestamp: now,
        description: `Open ${req.side} ${req.units} ${req.symbol} (pos ${pos.id})`,
      });
    } else {
      if (req.price === undefined) {
        throw new BrokerError(`${req.type} order requires a price`, "invalid_request");
      }
      acct.orders.set(order.id, order);
    }
    return order;
  }

  async listOrders(accountId: string): Promise<Order[]> {
    return [...this.acct(accountId).orders.values()].filter(
      (o) => o.status === "pending",
    );
  }

  async getOrder(accountId: string, orderId: string): Promise<Order> {
    const o = this.acct(accountId).orders.get(orderId);
    if (!o) throw new BrokerError(`Unknown order '${orderId}'`, "not_found");
    return o;
  }

  async modifyOrder(
    accountId: string,
    orderId: string,
    changes: Partial<Pick<OrderRequest, "units" | "price" | "stopLoss" | "takeProfit" | "expiry">>,
  ): Promise<Order> {
    const o = await this.getOrder(accountId, orderId);
    if (o.status !== "pending") {
      throw new BrokerError(`Order '${orderId}' is not modifiable`, "invalid_request");
    }
    Object.assign(o, changes);
    return o;
  }

  async cancelOrder(accountId: string, orderId: string): Promise<void> {
    const o = await this.getOrder(accountId, orderId);
    o.status = "cancelled";
    this.acct(accountId).orders.delete(orderId);
  }

  async cancelAllOrders(accountId: string): Promise<string[]> {
    const ids = [...this.acct(accountId).orders.keys()];
    for (const id of ids) await this.cancelOrder(accountId, id);
    return ids;
  }

  // ---- account ----

  private summarize(state: AccountState): AccountSummary {
    const positions = [...state.positions.values()].map((p) =>
      this.refreshPosition(p),
    );
    const unrealized = round(
      positions.reduce((s, p) => s + p.unrealizedPnl, 0),
      2,
    );
    const usedMargin = round(
      positions.reduce((s, p) => {
        const inst = this.instrument(p.symbol);
        return s + p.units * p.currentPrice * (inst.marginRate ?? 0.05);
      }, 0),
      2,
    );
    const equity = round(state.summary.balance + unrealized, 2);
    const freeMargin = round(equity - usedMargin, 2);
    const marginLevel = usedMargin > 0 ? round((equity / usedMargin) * 100, 2) : 0;
    return {
      ...state.summary,
      equity,
      usedMargin,
      freeMargin,
      marginLevel,
      unrealizedPnl: unrealized,
      openPositions: positions.length,
      pendingOrders: [...state.orders.values()].filter((o) => o.status === "pending")
        .length,
      marginCall: usedMargin > 0 && marginLevel < 50,
    };
  }

  async listAccounts(): Promise<AccountSummary[]> {
    return [...this.accounts.values()].map((s) => this.summarize(s));
  }

  async getAccountSummary(accountId: string): Promise<AccountSummary> {
    return this.summarize(this.acct(accountId));
  }

  async getTransactions(accountId: string, range: Range): Promise<Transaction[]> {
    let tx = this.acct(accountId).transactions.slice().reverse();
    if (range.from) tx = tx.filter((t) => t.timestamp >= range.from!);
    if (range.to) tx = tx.filter((t) => t.timestamp <= range.to!);
    if (range.limit) tx = tx.slice(0, range.limit);
    return tx;
  }
}
