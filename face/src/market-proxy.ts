// face/src/market-proxy.ts
/** The face's in-process reads of the Market (the service in the repo's `market/`, 127.0.0.1:4821, `FACE_MARKET_URL`):
 * each read's query names, TTL and abort, and a cached reader over each (src/upstream-proxy.ts). In gravit-agent this
 * module also proxied the page's `/data/market/*` routes and its stream; gravit-mcp has no page.
 * @module
 */
import { marketUrl } from "./market-row.ts";
import { upstreamReads, type UpstreamRead, type UpstreamRouteRead } from "./upstream-proxy.ts";

/** The market's public reads and source directory, in the order they are mounted. */
const READ_NAMES = ["explore", "quotes", "candles", "book", "trades", "sources", "options"] as const;
type MarketReadName = typeof READ_NAMES[number];
/** `pairs` carries twelve `venue|symbol` markets: its bound is its own, as the account's `quotes` has it. */
const LONG_VALUES: Readonly<Partial<Record<MarketReadName, ReadonlyMap<string, number>>>> = { quotes: new Map([["pairs", 2_000]]) };

/** The whitelist: read → allowed query names (`explore`'s `sort` is China's ranking's too, `volume` or `movers`,
 * beside its `tab=china`; its `asset`, `form` and `region` ask by underlying, its `source` then a comma list, each
 * judged by the market); a value is at most 240 characters (`quotes`' `pairs` 2 000), each name at most once. */
export const MARKET_QUERY: Readonly<Record<MarketReadName, readonly string[]>> = {
  explore: ["tab", "q", "key", "sort", "limit", "scope", "source", "asset", "form", "region"],
  quotes: ["pairs"],
  candles: ["venue", "symbol", "interval", "range", "before", "since", "limit"],
  book: ["venue", "symbol", "depth"],
  trades: ["venue", "symbol", "limit"],
  sources: [],
  options: ["underlying", "venue", "expiry"],
};

/** How long one answer is served without asking again, per read. */
export const MARKET_TTL_MS: Readonly<Record<MarketReadName, number>> = { explore: 20_000, quotes: 3_000, candles: 30_000, book: 2_000, trades: 2_000, sources: 30_000, options: 15_000 };

/** How long the market may take, headers and body, per read: a first candles view waits for a source; an option chain is waited
 * for longer than the market's own 20 s wait for it (market/src/reads.ts HISTORY_WAIT_MS: a Nasdaq expiry is paged). */
export const MARKET_ABORT_MS: Readonly<Record<MarketReadName, number>> = { explore: 10_000, quotes: 7_000, candles: 25_000, book: 7_000, trades: 7_000, sources: 7_000, options: 25_000 };

/** explore, quotes, candles, book, trades, sources, options: face `/data/market/<r>` → `/api/<r>`, with the read's query names, TTL and
 * abort. */
export const MARKET_READS: readonly UpstreamRead[] = READ_NAMES.map((name) => ({
  face: `/data/market/${name}`,
  upstream: `/api/${name}`,
  query: MARKET_QUERY[name],
  ...(LONG_VALUES[name] === undefined ? {} : { long: LONG_VALUES[name] }),
  ttlMs: MARKET_TTL_MS[name],
  abortMs: MARKET_ABORT_MS[name],
}));

/** The Market's reads in process at `url` (default `FACE_MARKET_URL` or 127.0.0.1:4821), each through its own cache:
 * `explore`, `quotes` and `candles`, as the desk's quotes, the analog's bars and the memory's price facts read them. */
export function marketReads(deps: { url?: string; fetch?: typeof fetch; now?: () => number } = {}): Record<"explore" | "quotes" | "candles", UpstreamRouteRead> {
  const s = { url: (deps.url ?? marketUrl()).replace(/\/+$/, ""), doFetch: deps.fetch ?? fetch, now: deps.now ?? Date.now, disabled: false };
  const of = (name: MarketReadName): UpstreamRouteRead => {
    const reads = upstreamReads(MARKET_READS[READ_NAMES.indexOf(name)]!, s);
    return (query, fresh = false) => reads.read(query, fresh);
  };
  return { explore: of("explore"), quotes: of("quotes"), candles: of("candles") };
}
