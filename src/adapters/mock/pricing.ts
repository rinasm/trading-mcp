import { BASE_PRICES, HALF_SPREADS } from "./data.js";

/**
 * Deterministic pseudo-price engine. Prices are a function of (symbol, time)
 * so the mock is reproducible within a run but still "moves". No real
 * randomness — a hash of symbol+minute drives a small sinusoidal walk.
 */

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 2 ** 32; // 0..1
}

export function midPrice(symbol: string, at: Date = new Date()): number {
  const base = BASE_PRICES[symbol];
  if (base === undefined) return 100;
  const minute = Math.floor(at.getTime() / 60000);
  // two offset waves give a non-trivial but deterministic path
  const a = hash(`${symbol}:${minute}`) - 0.5;
  const b = hash(`${symbol}:${Math.floor(minute / 7)}`) - 0.5;
  const drift = (a * 0.6 + b * 0.4) * base * 0.0025; // ~0.25% band
  return round(base + drift, precisionFor(symbol));
}

export function quoteFor(symbol: string, at: Date = new Date()) {
  const mid = midPrice(symbol, at);
  const half = HALF_SPREADS[symbol] ?? mid * 0.0001;
  const p = precisionFor(symbol);
  return {
    bid: round(mid - half, p),
    ask: round(mid + half, p),
    spread: round(half * 2, p),
  };
}

export function precisionFor(symbol: string): number {
  switch (symbol) {
    case "EUR_USD":
    case "GBP_USD":
      return 5;
    case "XAU_USD":
    case "BTC_USD":
      return 2;
    case "US500":
      return 1;
    default:
      return 2;
  }
}

export function round(n: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}
