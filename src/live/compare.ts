/** ONE NAME FOR ONE THING, and the shapes the market's reads share with the comparison the account makes across a user's connected venues.
 *
 * Each venue calls the same thing by its own name: `BTC/USDT` at an exchange, `BTC-USD` at Robinhood Crypto, `WBTC/USDC@Arbitrum` from a
 * wallet. `normalBase` gives one name to one thing, from the market's own `base` (never by guessing at a symbol where a base is at hand).
 *
 * The comparison itself (where a buy costs least and a sell fetches most) is the account's, which holds the connections it asks. Here are
 * the name and what the explore reads (explore.ts) carry of it: a venue's place rule, a venue left out and why, a refusal's reach.
 */
// Copy of account/src/portfolio/live/compare.ts at 20ead850 (account split, plan A1): the market's own from here.
import type { Refusal } from "../core/errors.ts";
import { inDollars } from "./trade.ts";

/** the same thing under another name: a venue's own spelling (Kraken's XBT), a wrapped or bridged token that is redeemed one for one */
const ALIAS: Readonly<Record<string, string>> = {
  XBT: "BTC",
  XXBT: "BTC",
  WBTC: "BTC",
  CBBTC: "BTC",
  BTCB: "BTC",
  "BTC.B": "BTC",
  "WBTC.E": "BTC",
  WETH: "ETH",
  "WETH.E": "ETH",
  "USDC.E": "USDC",
  USDBC: "USDC",
  "USDT.E": "USDT",
  USDT0: "USDT",
  "USD₮0": "USDT",
  "USD₮": "USDT",
  XDG: "DOGE",
  XXDG: "DOGE",
  WBNB: "BNB",
  WPOL: "POL",
  WAVAX: "AVAX",
  WSOL: "SOL",
};

/** One name for one thing. From a market's `base` where there is one (`WBTC`, `XBT`, `cbBTC` → `BTC`; `WETH` → `ETH`; `USDC.e` → `USDC`);
 * from a symbol where there is not (`BTC/USDT`, `BTC/USDT:USDT`, `BTC-USD`, `WBTC/USDC@Arbitrum` → `BTC`). A stock's ticker is as it is
 * (`AAPL`, `BRK.B`). An event contract is not one thing anywhere else: its name is "" */
export function normalBase(symbolOrBase: string, kind: string): string {
  if (kind === "event") return "";
  const s = symbolOrBase.trim();
  if (!s) return "";
  if (kind === "stock") return s.toUpperCase();
  // HIP-3's explicit namespace is part of a contract's identity; it is not CCXT's settlement suffix after a slash.
  const qualified = /^([a-z][a-z0-9]{0,15}):([A-Za-z0-9]{1,20})(?:-PERP)?(?:\/[^/]+)?$/i.exec(s);
  if (qualified) return `${qualified[1]!.toUpperCase()}:${qualified[2]!.toUpperCase()}`;
  // CCXT names trade.xyz positions XYZ-NVDA/USDC:USDC, while public reads use xyz:NVDA-PERP.
  // Restrict this alias to xyz; a native coin may itself contain a dash.
  const xyz = kind === "perp" ? /^XYZ-([A-Za-z0-9]{1,20})\/[^/]+$/i.exec(s) : null;
  if (xyz) return `XYZ:${xyz[1]!.toUpperCase()}`;
  // a wallet's market names its chain after @; an exchange's pair its quote after / (and a contract's settlement after :)
  let base = s.split("@")[0]!.split(/[/:]/)[0]!.trim();
  // Robinhood Crypto and Coinbase write BTC-USD: the part after the last dash is cut only when it is a dollar quote
  const dash = base.lastIndexOf("-");
  if (dash > 0 && inDollars(base.slice(dash + 1))) base = base.slice(0, dash);
  const up = base.toUpperCase();
  return ALIAS[up] ?? up;
}

/** A trading venue's own place rule for this user's network, as the account judged it just now from the venue's answer to that network
 * (the service's verdict for the connection; never what a builder's machine was answered): `closed`, it takes no order from here, so its
 * row is never ready and never best; `close-only`, it takes only orders that close what is held (Polymarket's rule for some places), so a
 * buy is not ready and a sell is. `words` are the rule's own, with no place and no address in them. It holds back nothing the venue's
 * order door would not refuse anyway */
export interface PlaceRule {
  rule: "closed" | "close-only";
  words: string;
}

export interface CompareMissing {
  venue: string;
  venueName: string;
  /** why it is not compared: the venue's own refusal, no market for it, no price, or no answer in time */
  why: string;
  /** the refusal's code, when the venue refused */
  code?: string;
  /** a place rule that is not the venue's line for the whole network: one product's, the leverage's, or close-only (positions may be closed) */
  scope?: string | undefined;
}

/** a refusal's reach, when it is a place rule for less than the whole network */
export const scopeOf = (r: Refusal): string | undefined => {
  const s = (r.detail as { scope?: unknown } | undefined)?.scope;
  if (typeof s === "string") return s;
  return (r.native as { closeOnly?: unknown } | undefined)?.closeOnly === true ? "close-only" : undefined;
};
