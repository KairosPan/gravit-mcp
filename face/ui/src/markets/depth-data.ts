import type { Quote } from "./fixtures";
import { cents, numeric } from "./model.ts";

// Snapshot sizes and relative price offsets are shared by the offline examples.
const bids = [0.1864, 0.42, 0.0732, 0.8125, 0.318, 0.1292, 0.0812, 0.5544, 0.44, 0.29];
const asks = [0.304, 0.138, 0.5724, 0.2425, 0.6031, 0.1184, 0.451, 0.018, 0.4496, 0.7];
const bidOffsets = [4, 7, 12, 14, 22, 27, 37, 52, 55, 58];
const askOffsets = [0, 3, 8, 10, 14, 18, 22, 28, 33, 48];

// Seconds in the 15:59 ET minute, taker, size, BTC spot discount in cents.
const prints = [
  [59, "Buy", 0.0289, 0], [55, "Sell", 0.12, 4], [52, "Sell", 0.0052, 7],
  [48, "Buy", 0.082, 1], [46, "Buy", 0.1034, 2], [43, "Sell", 0.0328, 5],
  [41, "—", 0.0529, 6], [38, "Buy", 0.092, 4], [33, "Sell", 0.0523, 8],
  [30, "Sell", 0.0104, 12], [29, "Buy", 0.0158, 10], [27, "Sell", 0.0754, 16],
  [26, "Buy", 0.0061, 13], [22, "Buy", 0.027, 14], [19, "Sell", 0.112, 26],
  [17, "Buy", 0.07, 23], [14, "Sell", 0.0409, 30], [12, "Sell", 0.0135, 31],
  [9, "Buy", 0.0498, 28], [4, "Buy", 0.0852, 29],
] as const;

function tickSize(q: Quote) {
  if (q.tab === "macro") return q.source === "Kalshi" ? 1 : 0.5;
  if (q.id === "BTC-PERP") return 1;
  if (q.tab === "commodities" && q.close > 1000) return 0.1;
  return 10 ** -q.digits;
}

export function snapshot(q: Quote) {
  const tick = tickSize(q);
  const btc = q.id === "BTC";
  const event = q.tab === "macro";
  const price = (n: number) => event ? cents(n) : numeric(n, q.digits);
  const size = (n: number) => {
    if (event) return Math.round(n * 1200);
    if (q.tab === "fx") return Math.round(n * 100_000 / q.close);
    if (q.tab === "preipo") return Math.max(1, Math.round(n * 100_000 / q.close));
    return n;
  };
  const sizeDigits = ["macro", "preipo", "fx"].includes(q.tab) ? 0 : 4;
  const levels = bids.map((bid, i) => ({
    bidSize: size(bid), askSize: size(asks[i]),
    bid: price(q.close - (btc ? bidOffsets[i] : i + 1) * tick),
    ask: price(q.close + (btc ? askOffsets[i] : i) * tick),
  }));
  const trades = prints.map(([seconds, taker, amount, offset]) => {
    const value = q.close - (btc ? offset : Number(taker !== "Buy")) * tick;
    return {
      time: "15:59:" + String(seconds).padStart(2, "0"), taker, price: price(value),
      quantity: size(amount), notional: numeric(value * size(amount) / (event ? 100 : 1)),
    };
  });
  const difference = (btc ? 4 : 1) * tick;
  const sizeLabel = q.tab === "crypto" ? `Size (${q.symbol})` : "Size";
  return {
    levels, trades, sizeLabel, formatSize: (n: number) => numeric(n, sizeDigits),
    spread: (event ? "" : "$") + price(difference), difference,
  };
}

type Venue = {
  name: string; pair: string; price: number; bid?: number; ask?: number;
  access: "Paper" | "Connected" | "Public" | "Sample";
};

export function venueQuotes(q: Quote, spread: number): Venue[] {
  const pair = q.form.startsWith("Perp") ? q.symbol + "-PERP" : q.symbol + "/USD";
  const primary: Venue = {
    name: q.source, pair, price: q.close, bid: q.close - spread, ask: q.close,
    access: q.symbol === "BTC" ? "Connected" : "Sample",
  };
  if (q.id === "BTC") return [
    primary,
    { name: "Momentum", pair, price: 88120.11, bid: 88120.09, ask: 88120.14, access: "Paper" },
    { name: "Binance", pair: "BTC/USDT", price: 88121.57, bid: 88121.56, ask: 88121.57, access: "Public" },
    { name: "OKX", pair: "BTC/USDT", price: 88119.64, bid: 88119.6, ask: 88119.7, access: "Public" },
    { name: "Coinbase", pair, price: 88120.11, access: "Public" },
  ];
  if (q.id === "BTC-PERP") return [
    primary,
    { name: "Momentum", pair, price: 88132.5, bid: 88132.1, ask: 88132.9, access: "Paper" },
  ];
  return [primary];
}

type Holding = {
  position: string; value: string; basis: string; total: string; order: string;
  agent: string; owner: string;
};

export const holdings: Partial<Record<string, Holding>> = {
  BTC: {
    position: "0.04 BTC", value: "$3,524.80", basis: "$86,250.00", total: "$3,450.00",
    order: "0.01 BTC at $85,000.00", agent: "0.01 BTC at $87,000.00", owner: "0.03 BTC at $86,000.00",
  },
  "BTC-PERP": {
    position: "Long 0.15 BTC", value: "$13,219.80", basis: "$86,333.33", total: "+$269.80",
    order: "0.05 BTC at $85,000.00", agent: "0.05 BTC at $87,000.00", owner: "0.10 BTC at $86,000.00",
  },
  NVDA: {
    position: "20 NVDA", value: "$2,550.60", basis: "$121.48", total: "$2,429.60",
    order: "5 NVDA at $119.00", agent: "5 NVDA at $121.42", owner: "15 NVDA at $121.50",
  },
};

export const fundingRates = [0.0013, 0.0019, -0.0009, 0.0014, 0.0021, -0.0016, 0.001, 0.0018, 0.0017, -0.0009];

export const sessions: Partial<Record<string, {
  open: string; high: string; low: string; extra: Record<string, string>;
}>> = {
  "600519": {
    open: "¥1,476.20", high: "¥1,489.25", low: "¥1,472.63",
    extra: {
      "Previous close": "¥1,478.10", "Turnover rate": "0.21%", "Market cap": "¥1.86万亿", "P/E (TTM)": "22.46",
      "Limit up": "¥1,625.91", "Limit down": "¥1,330.29", Volume: "269万股", Amplitude: "1.12%",
    },
  },
  "hk:00700": {
    open: "HK$396.00", high: "HK$402.40", low: "HK$394.20",
    extra: { "Previous close": "HK$395.00", Volume: "18.2M shares", Session: "Closed", Source: "Tencent" },
  },
  "kr:005930": {
    open: "₩71,800", high: "₩72,100", low: "₩71,200",
    extra: { "Previous close": "₩72,000", Volume: "16.7M shares", Session: "Closed", Source: "Naver" },
  },
  "tw:2330": {
    open: "NT$1,020.00", high: "NT$1,030.00", low: "NT$1,010.00",
    extra: { "Previous close": "NT$1,015.00", Volume: "34.4M shares", Session: "Closed", Source: "TWSE" },
  },
};
