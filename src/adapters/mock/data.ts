import type { Instrument } from "../../domain/types.js";

/** A small, deterministic instrument universe for the mock adapter. */
export const INSTRUMENTS: Instrument[] = [
  {
    symbol: "EUR_USD",
    displayName: "Euro / US Dollar",
    assetClass: "forex",
    baseCurrency: "EUR",
    quoteCurrency: "USD",
    contractSize: 100000,
    minTradeSize: 1,
    tradeSizeStep: 1,
    pricePrecision: 5,
    marginRate: 0.0333,
    longSwapRate: -0.12,
    shortSwapRate: 0.04,
  },
  {
    symbol: "GBP_USD",
    displayName: "British Pound / US Dollar",
    assetClass: "forex",
    baseCurrency: "GBP",
    quoteCurrency: "USD",
    contractSize: 100000,
    minTradeSize: 1,
    tradeSizeStep: 1,
    pricePrecision: 5,
    marginRate: 0.0333,
    longSwapRate: -0.18,
    shortSwapRate: 0.02,
  },
  {
    symbol: "XAU_USD",
    displayName: "Gold / US Dollar",
    assetClass: "metals",
    baseCurrency: "XAU",
    quoteCurrency: "USD",
    contractSize: 100,
    minTradeSize: 1,
    tradeSizeStep: 1,
    pricePrecision: 2,
    marginRate: 0.05,
    longSwapRate: -0.25,
    shortSwapRate: -0.05,
  },
  {
    symbol: "US500",
    displayName: "S&P 500 Index",
    assetClass: "indices",
    quoteCurrency: "USD",
    contractSize: 1,
    minTradeSize: 1,
    tradeSizeStep: 1,
    pricePrecision: 1,
    marginRate: 0.05,
    longSwapRate: -0.3,
    shortSwapRate: -0.3,
  },
  {
    symbol: "BTC_USD",
    displayName: "Bitcoin / US Dollar",
    assetClass: "crypto",
    baseCurrency: "BTC",
    quoteCurrency: "USD",
    contractSize: 1,
    minTradeSize: 0.01,
    tradeSizeStep: 0.01,
    pricePrecision: 1,
    marginRate: 0.5,
    longSwapRate: 0,
    shortSwapRate: 0,
  },
];

/** Anchor mid prices the mock walks a deterministic random path around. */
export const BASE_PRICES: Record<string, number> = {
  EUR_USD: 1.0850,
  GBP_USD: 1.2720,
  XAU_USD: 2340.5,
  US500: 5430.0,
  BTC_USD: 67250.0,
};

/** Typical half-spreads per instrument (in price units). */
export const HALF_SPREADS: Record<string, number> = {
  EUR_USD: 0.00006,
  GBP_USD: 0.00009,
  XAU_USD: 0.15,
  US500: 0.4,
  BTC_USD: 12.5,
};
