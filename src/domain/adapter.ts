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
} from "./types.js";

/**
 * Capabilities a given broker adapter supports. Tools consult this so an
 * unsupported feature returns a clean "not supported by this broker" message
 * instead of an opaque failure.
 */
export interface AdapterCapabilities {
  marketDepth: boolean;
  partialClose: boolean;
  modifyOrder: boolean;
  stopOrders: boolean;
  limitOrders: boolean;
}

/**
 * The single contract every broker implements. The MCP tool layer calls only
 * these methods — swapping brokers means writing one new adapter, with zero
 * changes to the tools.
 *
 * Methods that move funds (deposit / withdraw / transfer) deliberately do NOT
 * exist here, so they can never be exposed as tools.
 */
export interface BrokerAdapter {
  readonly name: string;
  readonly capabilities: AdapterCapabilities;

  /** Optional setup (open sockets, refresh tokens). */
  init?(): Promise<void>;
  /** Optional teardown. */
  close?(): Promise<void>;

  // ---- market data ----
  listInstruments(search?: string, assetClass?: string): Promise<Instrument[]>;
  getInstrument(symbol: string): Promise<Instrument>;
  getQuote(symbol: string): Promise<Quote>;
  getCandles(symbol: string, timeframe: Timeframe, range: Range): Promise<Candle[]>;
  getMarketDepth(symbol: string): Promise<MarketDepth>;
  getMarketStatus(symbol: string): Promise<MarketStatus>;

  // ---- positions ----
  listPositions(accountId: string): Promise<Position[]>;
  getPosition(accountId: string, positionId: string): Promise<Position>;
  modifyPosition(
    accountId: string,
    positionId: string,
    changes: { stopLoss?: number; takeProfit?: number },
  ): Promise<Position>;
  closePosition(
    accountId: string,
    positionId: string,
    units?: number,
  ): Promise<CloseResult>;
  closeAllPositions(accountId: string): Promise<CloseResult[]>;

  // ---- orders ----
  placeOrder(req: OrderRequest): Promise<Order>;
  listOrders(accountId: string): Promise<Order[]>;
  getOrder(accountId: string, orderId: string): Promise<Order>;
  modifyOrder(
    accountId: string,
    orderId: string,
    changes: Partial<
      Pick<OrderRequest, "units" | "price" | "stopLoss" | "takeProfit" | "expiry">
    >,
  ): Promise<Order>;
  cancelOrder(accountId: string, orderId: string): Promise<void>;
  cancelAllOrders(accountId: string): Promise<string[]>;

  // ---- account ----
  listAccounts(): Promise<AccountSummary[]>;
  getAccountSummary(accountId: string): Promise<AccountSummary>;
  getTransactions(accountId: string, range: Range): Promise<Transaction[]>;
}

/** Thrown by adapters/tools for predictable, user-facing failures. */
export class BrokerError extends Error {
  constructor(
    message: string,
    readonly code:
      | "not_supported"
      | "not_found"
      | "invalid_request"
      | "rejected"
      | "auth"
      | "rate_limited"
      | "upstream" = "invalid_request",
  ) {
    super(message);
    this.name = "BrokerError";
  }
}
