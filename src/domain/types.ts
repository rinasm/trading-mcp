/**
 * Broker-agnostic domain types.
 *
 * Every adapter converts its broker's native shapes into these. The MCP tool
 * layer only ever sees these types — never a broker's raw payloads.
 *
 * Conventions:
 *  - Monetary amounts are numbers in the account's currency unless noted.
 *  - Sizes are expressed in `units` (base units of the instrument). Adapters
 *    convert to/from lots as their broker requires.
 *  - Timestamps are ISO 8601 strings (UTC).
 */

export type Side = "buy" | "sell";

export type OrderType = "market" | "limit" | "stop";

export type OrderStatus =
  | "pending"
  | "filled"
  | "partially_filled"
  | "cancelled"
  | "rejected"
  | "expired";

export type TimeInForce = "GTC" | "GTD" | "IOC" | "FOK";

export type Timeframe =
  | "M1"
  | "M5"
  | "M15"
  | "M30"
  | "H1"
  | "H4"
  | "D1"
  | "W1"
  | "MN";

export type AssetClass =
  | "forex"
  | "indices"
  | "commodities"
  | "crypto"
  | "shares"
  | "metals"
  | "other";

export type MarketState = "open" | "closed" | "pre_open" | "post_close";

export interface Instrument {
  symbol: string;
  displayName: string;
  assetClass: AssetClass;
  baseCurrency?: string;
  quoteCurrency?: string;
  contractSize: number;
  minTradeSize: number;
  tradeSizeStep: number;
  pricePrecision: number;
  marginRate?: number; // fraction, e.g. 0.0333 for 30:1 leverage
  longSwapRate?: number;
  shortSwapRate?: number;
}

export interface Quote {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  timestamp: string;
}

export interface Candle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface DepthLevel {
  price: number;
  size: number;
}

export interface MarketDepth {
  symbol: string;
  bids: DepthLevel[];
  asks: DepthLevel[];
  timestamp: string;
}

export interface MarketStatus {
  symbol: string;
  state: MarketState;
  nextOpen?: string;
  nextClose?: string;
}

export interface Position {
  id: string;
  accountId: string;
  symbol: string;
  side: Side;
  units: number;
  averagePrice: number;
  currentPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  unrealizedPnl: number;
  swap: number;
  openedAt: string;
}

export interface OrderRequest {
  accountId: string;
  symbol: string;
  side: Side;
  type: OrderType;
  units: number;
  /** required for limit/stop orders */
  price?: number;
  stopLoss?: number;
  takeProfit?: number;
  timeInForce?: TimeInForce;
  /** ISO timestamp, required when timeInForce = GTD */
  expiry?: string;
  clientTag?: string;
}

export interface Order {
  id: string;
  accountId: string;
  symbol: string;
  side: Side;
  type: OrderType;
  units: number;
  price?: number;
  stopLoss?: number;
  takeProfit?: number;
  status: OrderStatus;
  timeInForce: TimeInForce;
  expiry?: string;
  createdAt: string;
  filledUnits?: number;
  averageFillPrice?: number;
}

export interface CloseResult {
  positionId: string;
  closedUnits: number;
  closePrice: number;
  realizedPnl: number;
  remainingUnits: number;
}

export interface AccountSummary {
  accountId: string;
  alias?: string;
  type: "live" | "demo";
  currency: string;
  balance: number;
  equity: number;
  usedMargin: number;
  freeMargin: number;
  marginLevel: number; // percentage; equity / usedMargin * 100
  unrealizedPnl: number;
  openPositions: number;
  pendingOrders: number;
  marginCall: boolean;
}

export interface Transaction {
  id: string;
  accountId: string;
  type: "fill" | "fee" | "swap" | "adjustment" | "dividend";
  symbol?: string;
  amount: number;
  units?: number;
  price?: number;
  timestamp: string;
  description?: string;
}

export interface Range {
  from?: string; // ISO
  to?: string; // ISO
  limit?: number;
}
