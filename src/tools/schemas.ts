import { z } from "zod";

/**
 * Input schemas for all 26 tools, grouped by domain. These are the raw zod
 * shapes registered with the MCP server (they also generate the JSON Schema
 * the client sees). Output formatting lives in the tool handlers.
 */

const symbol = z.string().min(1).describe("Instrument symbol, e.g. 'EUR_USD' or 'XAU_USD'");
const accountId = z.string().min(1).describe("Target account id");
const units = z
  .number()
  .positive()
  .describe("Trade size in base units of the instrument (adapter converts to lots)");

const timeframe = z
  .enum(["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1", "MN"])
  .describe("Candle timeframe");

const side = z.enum(["buy", "sell"]);
const timeInForce = z.enum(["GTC", "GTD", "IOC", "FOK"]);

/** A short token the user/AI echoes back to confirm a destructive/bulk action. */
const confirm = z
  .string()
  .optional()
  .describe(
    "Confirmation token. Destructive or bulk actions are rejected unless this matches the token the server issued in its previous response.",
  );

// ---------------- Market data (7) ----------------

export const listInstrumentsSchema = {
  search: z.string().optional().describe("Filter by name/symbol substring"),
  assetClass: z
    .enum(["forex", "indices", "commodities", "crypto", "shares", "metals", "other"])
    .optional(),
};

export const getQuoteSchema = { symbol };

export const getCandlesSchema = {
  symbol,
  timeframe,
  from: z.string().optional().describe("ISO start time"),
  to: z.string().optional().describe("ISO end time"),
  limit: z.number().int().positive().max(5000).optional().describe("Max candles"),
};

export const getMarketDepthSchema = { symbol };

export const getInstrumentDetailsSchema = { symbol };

export const getMarketStatusSchema = { symbol };

export const searchSymbolsSchema = {
  query: z.string().min(1).describe("Free-text search across symbol and display name"),
};

// ---------------- Position management (6) ----------------

export const listPositionsSchema = { accountId };

export const getPositionSchema = { accountId, positionId: z.string().min(1) };

export const modifyPositionSchema = {
  accountId,
  positionId: z.string().min(1),
  stopLoss: z.number().positive().optional().describe("New stop-loss price; omit to leave unchanged"),
  takeProfit: z.number().positive().optional().describe("New take-profit price; omit to leave unchanged"),
};

export const closePositionSchema = { accountId, positionId: z.string().min(1) };

export const partialClosePositionSchema = {
  accountId,
  positionId: z.string().min(1),
  units: units.describe("Number of units to close (must be < open size)"),
};

export const closeAllPositionsSchema = { accountId, confirm };

// ---------------- Order execution (7) ----------------

export const placeMarketOrderSchema = {
  accountId,
  symbol,
  side,
  units,
  stopLoss: z.number().positive().optional(),
  takeProfit: z.number().positive().optional(),
  clientTag: z.string().optional(),
  confirm,
};

export const placeLimitOrderSchema = {
  accountId,
  symbol,
  side,
  units,
  price: z.number().positive().describe("Limit price"),
  stopLoss: z.number().positive().optional(),
  takeProfit: z.number().positive().optional(),
  timeInForce: timeInForce.optional(),
  expiry: z.string().optional().describe("ISO expiry, required when timeInForce='GTD'"),
  clientTag: z.string().optional(),
  confirm,
};

export const placeStopOrderSchema = {
  accountId,
  symbol,
  side,
  units,
  price: z.number().positive().describe("Stop trigger price"),
  stopLoss: z.number().positive().optional(),
  takeProfit: z.number().positive().optional(),
  timeInForce: timeInForce.optional(),
  expiry: z.string().optional().describe("ISO expiry, required when timeInForce='GTD'"),
  clientTag: z.string().optional(),
  confirm,
};

export const listPendingOrdersSchema = { accountId };

export const modifyOrderSchema = {
  accountId,
  orderId: z.string().min(1),
  units: z.number().positive().optional(),
  price: z.number().positive().optional(),
  stopLoss: z.number().positive().optional(),
  takeProfit: z.number().positive().optional(),
  expiry: z.string().optional(),
};

export const cancelOrderSchema = { accountId, orderId: z.string().min(1) };

export const cancelAllOrdersSchema = { accountId, confirm };

// ---------------- Account information (6) ----------------

export const listAccountsSchema = {};

export const getAccountSummarySchema = { accountId };

export const getBalanceSchema = { accountId };

export const getMarginSchema = { accountId };

export const getOpenPnlSchema = { accountId };

export const getTransactionHistorySchema = {
  accountId,
  from: z.string().optional().describe("ISO start time"),
  to: z.string().optional().describe("ISO end time"),
  limit: z.number().int().positive().max(1000).optional(),
};
