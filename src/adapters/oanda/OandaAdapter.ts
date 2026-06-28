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
  Side,
  Timeframe,
  Transaction,
} from "../../domain/types.js";

export interface OandaConfig {
  token: string;
  /** "practice" (demo) or "live". Defaults to practice. */
  environment?: "practice" | "live";
}

const GRANULARITY: Record<Timeframe, string> = {
  M1: "M1",
  M5: "M5",
  M15: "M15",
  M30: "M30",
  H1: "H1",
  H4: "H4",
  D1: "D",
  W1: "W",
  MN: "M",
};

/**
 * OANDA v20 REST adapter. Maps the broker-agnostic interface onto OANDA's v20
 * API (https://developer.oanda.com/rest-live-v20/introduction/).
 *
 * NOTE: requires a real OANDA token to exercise. Defaults to the practice
 * (demo) environment for safety. Market depth is not offered by v20, so that
 * capability is disabled and the corresponding tool returns "not supported".
 */
export class OandaAdapter implements BrokerAdapter {
  readonly name = "oanda";
  readonly capabilities: AdapterCapabilities = {
    marketDepth: false,
    partialClose: true,
    modifyOrder: true,
    stopOrders: true,
    limitOrders: true,
  };

  private readonly base: string;
  private readonly headers: Record<string, string>;

  constructor(cfg: OandaConfig) {
    if (!cfg.token) throw new BrokerError("OANDA_TOKEN is required", "auth");
    this.base =
      (cfg.environment ?? "practice") === "live"
        ? "https://api-fxtrade.oanda.com"
        : "https://api-fxpractice.oanda.com";
    this.headers = {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    };
  }

  private async req<T>(
    path: string,
    init?: { method?: string; body?: unknown; query?: Record<string, string | number | undefined> },
  ): Promise<T> {
    const url = new URL(this.base + path);
    if (init?.query) {
      for (const [k, v] of Object.entries(init.query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }
    let res: Response;
    try {
      res = await fetch(url, {
        method: init?.method ?? "GET",
        headers: this.headers,
        body: init?.body ? JSON.stringify(init.body) : undefined,
      });
    } catch (err) {
      throw new BrokerError(`OANDA network error: ${String(err)}`, "upstream");
    }
    if (res.status === 401 || res.status === 403) {
      throw new BrokerError("OANDA rejected the token (auth)", "auth");
    }
    if (res.status === 429) throw new BrokerError("OANDA rate limit", "rate_limited");
    const text = await res.text();
    const json = text ? (JSON.parse(text) as unknown) : {};
    if (!res.ok) {
      const msg =
        (json as { errorMessage?: string }).errorMessage ?? `HTTP ${res.status}`;
      throw new BrokerError(`OANDA: ${msg}`, res.status === 404 ? "not_found" : "rejected");
    }
    return json as T;
  }

  // ---- market data ----

  async listInstruments(search?: string, assetClass?: string): Promise<Instrument[]> {
    // v20 lists instruments per account; use the first account.
    const accountId = await this.firstAccountId();
    const data = await this.req<{ instruments: OandaInstrument[] }>(
      `/v3/accounts/${accountId}/instruments`,
    );
    let out = data.instruments.map(mapInstrument);
    if (assetClass) out = out.filter((i) => i.assetClass === assetClass);
    if (search) {
      const q = search.toLowerCase();
      out = out.filter(
        (i) => i.symbol.toLowerCase().includes(q) || i.displayName.toLowerCase().includes(q),
      );
    }
    return out;
  }

  async getInstrument(symbol: string): Promise<Instrument> {
    const all = await this.listInstruments();
    const found = all.find((i) => i.symbol === symbol);
    if (!found) throw new BrokerError(`Unknown symbol '${symbol}'`, "not_found");
    return found;
  }

  async getQuote(symbol: string): Promise<Quote> {
    const accountId = await this.firstAccountId();
    const data = await this.req<{ prices: OandaPrice[] }>(
      `/v3/accounts/${accountId}/pricing`,
      { query: { instruments: symbol } },
    );
    const p = data.prices[0];
    if (!p) throw new BrokerError(`No price for '${symbol}'`, "not_found");
    const bid = Number(p.bids[0]?.price ?? p.closeoutBid);
    const ask = Number(p.asks[0]?.price ?? p.closeoutAsk);
    return {
      symbol,
      bid,
      ask,
      spread: Number((ask - bid).toFixed(6)),
      timestamp: p.time,
    };
  }

  async getCandles(symbol: string, timeframe: Timeframe, range: Range): Promise<Candle[]> {
    const data = await this.req<{ candles: OandaCandle[] }>(
      `/v3/instruments/${symbol}/candles`,
      {
        query: {
          granularity: GRANULARITY[timeframe],
          count: range.limit ?? 200,
          from: range.from,
          to: range.to,
          price: "M",
        },
      },
    );
    return data.candles.map((c) => ({
      time: c.time,
      open: Number(c.mid.o),
      high: Number(c.mid.h),
      low: Number(c.mid.l),
      close: Number(c.mid.c),
      volume: c.volume,
    }));
  }

  async getMarketDepth(): Promise<MarketDepth> {
    throw new BrokerError("OANDA v20 does not expose market depth", "not_supported");
  }

  async getMarketStatus(symbol: string): Promise<MarketStatus> {
    const accountId = await this.firstAccountId();
    const data = await this.req<{ prices: OandaPrice[] }>(
      `/v3/accounts/${accountId}/pricing`,
      { query: { instruments: symbol } },
    );
    const p = data.prices[0];
    const tradeable = p?.tradeable ?? false;
    return { symbol, state: tradeable ? "open" : "closed" };
  }

  // ---- positions (OANDA "trades" map to our per-position model) ----

  async listPositions(accountId: string): Promise<Position[]> {
    const data = await this.req<{ trades: OandaTrade[] }>(
      `/v3/accounts/${accountId}/openTrades`,
    );
    return data.trades.map((t) => mapTrade(accountId, t));
  }

  async getPosition(accountId: string, positionId: string): Promise<Position> {
    const data = await this.req<{ trade: OandaTrade }>(
      `/v3/accounts/${accountId}/trades/${positionId}`,
    );
    return mapTrade(accountId, data.trade);
  }

  async modifyPosition(
    accountId: string,
    positionId: string,
    changes: { stopLoss?: number; takeProfit?: number },
  ): Promise<Position> {
    const body: Record<string, unknown> = {};
    if (changes.stopLoss !== undefined)
      body.stopLoss = { price: String(changes.stopLoss) };
    if (changes.takeProfit !== undefined)
      body.takeProfit = { price: String(changes.takeProfit) };
    await this.req(`/v3/accounts/${accountId}/trades/${positionId}/orders`, {
      method: "PUT",
      body,
    });
    return this.getPosition(accountId, positionId);
  }

  async closePosition(
    accountId: string,
    positionId: string,
    units?: number,
  ): Promise<CloseResult> {
    const body = units ? { units: String(units) } : { units: "ALL" };
    const res = await this.req<{ orderFillTransaction?: OandaFill }>(
      `/v3/accounts/${accountId}/trades/${positionId}/close`,
      { method: "PUT", body },
    );
    const fill = res.orderFillTransaction;
    const closed = Math.abs(Number(fill?.units ?? units ?? 0));
    return {
      positionId,
      closedUnits: closed,
      closePrice: Number(fill?.price ?? 0),
      realizedPnl: Number(fill?.pl ?? 0),
      remainingUnits: 0,
    };
  }

  async closeAllPositions(accountId: string): Promise<CloseResult[]> {
    const positions = await this.listPositions(accountId);
    const out: CloseResult[] = [];
    for (const p of positions) out.push(await this.closePosition(accountId, p.id));
    return out;
  }

  // ---- orders ----

  async placeOrder(req: OrderRequest): Promise<Order> {
    const signedUnits = req.side === "buy" ? req.units : -req.units;
    const order: Record<string, unknown> = {
      type: req.type.toUpperCase(),
      instrument: req.symbol,
      units: String(signedUnits),
      timeInForce: req.timeInForce ?? (req.type === "market" ? "FOK" : "GTC"),
    };
    if (req.type !== "market") order.price = String(req.price);
    if (req.expiry) order.gtdTime = req.expiry;
    if (req.stopLoss !== undefined)
      order.stopLossOnFill = { price: String(req.stopLoss) };
    if (req.takeProfit !== undefined)
      order.takeProfitOnFill = { price: String(req.takeProfit) };

    const res = await this.req<{
      orderCreateTransaction?: { id: string; time: string };
      orderFillTransaction?: OandaFill;
    }>(`/v3/accounts/${req.accountId}/orders`, { method: "POST", body: { order } });

    const id = res.orderFillTransaction?.id ?? res.orderCreateTransaction?.id ?? "unknown";
    const filled = Boolean(res.orderFillTransaction);
    return {
      id,
      accountId: req.accountId,
      symbol: req.symbol,
      side: req.side,
      type: req.type,
      units: req.units,
      price: req.price,
      stopLoss: req.stopLoss,
      takeProfit: req.takeProfit,
      status: filled ? "filled" : "pending",
      timeInForce: req.timeInForce ?? "GTC",
      expiry: req.expiry,
      createdAt: res.orderCreateTransaction?.time ?? new Date().toISOString(),
      filledUnits: filled ? req.units : undefined,
      averageFillPrice: res.orderFillTransaction
        ? Number(res.orderFillTransaction.price)
        : undefined,
    };
  }

  async listOrders(accountId: string): Promise<Order[]> {
    const data = await this.req<{ orders: OandaOrder[] }>(
      `/v3/accounts/${accountId}/orders`,
      { query: { state: "PENDING" } },
    );
    return data.orders.map((o) => mapOrder(accountId, o));
  }

  async getOrder(accountId: string, orderId: string): Promise<Order> {
    const data = await this.req<{ order: OandaOrder }>(
      `/v3/accounts/${accountId}/orders/${orderId}`,
    );
    return mapOrder(accountId, data.order);
  }

  async modifyOrder(
    accountId: string,
    orderId: string,
    changes: Partial<Pick<OrderRequest, "units" | "price" | "stopLoss" | "takeProfit" | "expiry">>,
  ): Promise<Order> {
    // v20 replaces orders rather than patching them; fetch, merge, re-create.
    const existing = await this.getOrder(accountId, orderId);
    const order: Record<string, unknown> = {
      type: existing.type.toUpperCase(),
      instrument: existing.symbol,
      units: String(
        (existing.side === "buy" ? 1 : -1) * (changes.units ?? existing.units),
      ),
      price: String(changes.price ?? existing.price),
      timeInForce: existing.timeInForce,
    };
    if (changes.expiry ?? existing.expiry) order.gtdTime = changes.expiry ?? existing.expiry;
    const res = await this.req<{ orderCreateTransaction?: { id: string } }>(
      `/v3/accounts/${accountId}/orders/${orderId}`,
      { method: "PUT", body: { order } },
    );
    return this.getOrder(accountId, res.orderCreateTransaction?.id ?? orderId);
  }

  async cancelOrder(accountId: string, orderId: string): Promise<void> {
    await this.req(`/v3/accounts/${accountId}/orders/${orderId}/cancel`, {
      method: "PUT",
    });
  }

  async cancelAllOrders(accountId: string): Promise<string[]> {
    const orders = await this.listOrders(accountId);
    for (const o of orders) await this.cancelOrder(accountId, o.id);
    return orders.map((o) => o.id);
  }

  // ---- account ----

  private async firstAccountId(): Promise<string> {
    const data = await this.req<{ accounts: { id: string }[] }>("/v3/accounts");
    const id = data.accounts[0]?.id;
    if (!id) throw new BrokerError("No OANDA accounts on this token", "not_found");
    return id;
  }

  async listAccounts(): Promise<AccountSummary[]> {
    const data = await this.req<{ accounts: { id: string }[] }>("/v3/accounts");
    return Promise.all(data.accounts.map((a) => this.getAccountSummary(a.id)));
  }

  async getAccountSummary(accountId: string): Promise<AccountSummary> {
    const data = await this.req<{ account: OandaAccount }>(
      `/v3/accounts/${accountId}/summary`,
    );
    return mapAccount(data.account);
  }

  async getTransactions(accountId: string, range: Range): Promise<Transaction[]> {
    const data = await this.req<{ transactions?: OandaTransaction[] }>(
      `/v3/accounts/${accountId}/transactions`,
      { query: { from: range.from, to: range.to } },
    );
    const tx = (data.transactions ?? []).map((t) => mapTransaction(accountId, t));
    return range.limit ? tx.slice(-range.limit) : tx;
  }
}

// ---------------- mapping helpers + raw shapes ----------------

interface OandaInstrument {
  name: string;
  displayName: string;
  type: string;
  marginRate: string;
  pipLocation: number;
  minimumTradeSize?: string;
}
function mapInstrument(i: OandaInstrument): Instrument {
  const assetClass =
    i.type === "CURRENCY"
      ? "forex"
      : i.type === "METAL"
        ? "metals"
        : i.type === "CFD"
          ? "indices"
          : "other";
  const [base, quote] = i.name.includes("_") ? i.name.split("_") : [undefined, undefined];
  return {
    symbol: i.name,
    displayName: i.displayName,
    assetClass,
    baseCurrency: base,
    quoteCurrency: quote,
    contractSize: 1,
    minTradeSize: Number(i.minimumTradeSize ?? 1),
    tradeSizeStep: 1,
    pricePrecision: Math.abs(i.pipLocation) + 1,
    marginRate: Number(i.marginRate),
  };
}

interface OandaPrice {
  time: string;
  tradeable?: boolean;
  bids: { price: string }[];
  asks: { price: string }[];
  closeoutBid: string;
  closeoutAsk: string;
}

interface OandaCandle {
  time: string;
  volume: number;
  mid: { o: string; h: string; l: string; c: string };
}

interface OandaTrade {
  id: string;
  instrument: string;
  price: string;
  currentUnits: string;
  unrealizedPL: string;
  openTime: string;
  stopLossOrder?: { price: string };
  takeProfitOrder?: { price: string };
}
function mapTrade(accountId: string, t: OandaTrade): Position {
  const units = Number(t.currentUnits);
  const side: Side = units >= 0 ? "buy" : "sell";
  return {
    id: t.id,
    accountId,
    symbol: t.instrument,
    side,
    units: Math.abs(units),
    averagePrice: Number(t.price),
    currentPrice: Number(t.price),
    stopLoss: t.stopLossOrder ? Number(t.stopLossOrder.price) : undefined,
    takeProfit: t.takeProfitOrder ? Number(t.takeProfitOrder.price) : undefined,
    unrealizedPnl: Number(t.unrealizedPL),
    swap: 0,
    openedAt: t.openTime,
  };
}

interface OandaOrder {
  id: string;
  type: string;
  instrument: string;
  units: string;
  price?: string;
  state: string;
  timeInForce: string;
  gtdTime?: string;
  createTime: string;
}
function mapOrder(accountId: string, o: OandaOrder): Order {
  const units = Number(o.units);
  return {
    id: o.id,
    accountId,
    symbol: o.instrument,
    side: units >= 0 ? "buy" : "sell",
    type: (o.type.toLowerCase() as Order["type"]) ?? "limit",
    units: Math.abs(units),
    price: o.price ? Number(o.price) : undefined,
    status: o.state === "PENDING" ? "pending" : "filled",
    timeInForce: (o.timeInForce as Order["timeInForce"]) ?? "GTC",
    expiry: o.gtdTime,
    createdAt: o.createTime,
  };
}

interface OandaAccount {
  id: string;
  alias?: string;
  currency: string;
  balance: string;
  NAV: string;
  marginUsed: string;
  marginAvailable: string;
  unrealizedPL: string;
  openTradeCount: number;
  pendingOrderCount: number;
  marginCallPercent?: string;
}
function mapAccount(a: OandaAccount): AccountSummary {
  const equity = Number(a.NAV);
  const used = Number(a.marginUsed);
  return {
    accountId: a.id,
    alias: a.alias,
    type: "demo",
    currency: a.currency,
    balance: Number(a.balance),
    equity,
    usedMargin: used,
    freeMargin: Number(a.marginAvailable),
    marginLevel: used > 0 ? Number(((equity / used) * 100).toFixed(2)) : 0,
    unrealizedPnl: Number(a.unrealizedPL),
    openPositions: a.openTradeCount,
    pendingOrders: a.pendingOrderCount,
    marginCall: Number(a.marginCallPercent ?? 0) >= 1,
  };
}

interface OandaFill {
  id: string;
  units: string;
  price: string;
  pl: string;
}

interface OandaTransaction {
  id: string;
  type: string;
  instrument?: string;
  units?: string;
  price?: string;
  pl?: string;
  financing?: string;
  amount?: string;
  time: string;
}
function mapTransaction(accountId: string, t: OandaTransaction): Transaction {
  const type: Transaction["type"] =
    t.type === "ORDER_FILL"
      ? "fill"
      : t.type === "DAILY_FINANCING"
        ? "swap"
        : t.financing
          ? "swap"
          : "adjustment";
  const amount = Number(t.pl ?? t.financing ?? t.amount ?? 0);
  return {
    id: t.id,
    accountId,
    type,
    symbol: t.instrument,
    amount,
    units: t.units ? Math.abs(Number(t.units)) : undefined,
    price: t.price ? Number(t.price) : undefined,
    timestamp: t.time,
    description: t.type,
  };
}
