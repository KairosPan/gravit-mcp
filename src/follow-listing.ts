// face/src/follow-listing.ts
/**
 * A follow's listing (spec 2026-12-04-followed-company-news-design.md §5.3b and §5.7; plan 3's decision 4): the forms a
 * source writes a listed name in, the label its price line calls it, the Market's check that a proposed symbol is there,
 * and a foreign listing's price for a push.
 *
 * THE MARKET'S TWO READS, handed in as {@link ListingReads}: the market proxy's in-process `explore` and `quotes`
 * (src/market-proxy.ts registerMarketProxy). This module holds no host of its own (tests/no-market-hosts.test.ts).
 * - A US share is asked of `explore` with `q=<SYM>&key=stock:<SYM>&limit=1`, as src/market-quotes.ts asks it; the row
 *   keyed `stock:<SYM>` is the share. Explore answers 200 even when its US share source could not be read, naming that
 *   source in its `missing`: then no row says the list is not answering, not that the share is not on it.
 * - Every other listing is asked of `quotes` with `pairs=<venue>|<symbol>`, the venue `hk`, `kr`, `tw`, `china` or `ix`;
 *   the answer's row carries the market or the Market's refusal.
 * A symbol is asked in the Market's form (src/follow-shape.ts `listingSymbol`: `700` on HK is `00700`), and one not of
 * its listing's shape is never asked. Each check and each price is one read, never retried: the Market paces its own
 * outside sources.
 *
 * THE FORMS ({@link listingForms}) a source writes a listed name in: Hong Kong's `00700.HK`, then `0700.HK` for a code
 * with a leading zero; Korea's `005930.KS`; Taiwan's `2330.TW`; an A share's `600519.SH` and `600519.SS` (Shanghai,
 * first digit 6), `000001.SZ` (Shenzhen, 0, 2 or 3) or `830799.BJ` (Beijing, 4, 8 or 9: its codes are now `920xxx`) -
 * the exchanges as the Market's own A-share read names them (market/src/live/cn-quotes.ts). None for a US share, whose
 * forms are plan 2's (src/news-match.ts `tickerForms`), and none for an index. THE LABEL ({@link listingLabel}) is a US
 * share's ticker, a share's first form (`.SH` for Shanghai), an index's `<ID>.<REGION>` (`jp:n225` is `N225.JP`).
 *
 * A PRICE ({@link listingPrice}) is the facts a price line reads (src/news-text.ts `QuoteFacts`), as the feed gave them
 * and never guessed: the row's price above 0 with its `quoteAt`, its change and change in percent when it has them, the
 * previous close read from the two, the feed named by src/market-quotes.ts `feedOf`. Without them the read says why, in
 * the words the price line prints after `价格不可用：`.
 *
 * MODULE WEIGHT. Light: it imports src/follow-shape.ts (a leaf), src/market-quotes.ts for `feedOf`, and types alone -
 * never src/desk.ts, src/follows.ts or src/news-text.ts (heavy: its `PriceRead` is a type here) - so a news module that
 * src/desk.ts reaches may take {@link listingForms} from here without an import cycle (tests/follow-listing.test.ts
 * probes it).
 * @module
 */
import { listingSymbol, type Listing } from "./follow-shape.ts";
import { feedOf } from "./market-quotes.ts";
import type { PriceRead } from "./news-text.ts";
import type { UpstreamAnswer, UpstreamRouteRead } from "./upstream-proxy.ts";

/** The Market's two reads a listing is asked of: `explore` for a US share, `quotes` for every other listing. */
export interface ListingReads { explore: UpstreamRouteRead; quotes: UpstreamRouteRead }

/** The Market's word on a proposed listing: found, with the Market's symbol and name for it; refused, in the Market's
 * words; or unreachable, with why the Market could not be asked to the end. */
export type ListingCheck = { found: true; symbol: string; name: string } | { found: false; refusal: string } | { found: false; unreachable: string };

/** Each listing but the US's, as the Market's `quotes` read names its venue. */
const VENUES: Readonly<Record<Exclude<Listing, "US">, string>> = { HK: "hk", KR: "kr", TW: "tw", CN: "china", index: "ix" };

/** An A share's suffixes by its code's first digit, the first its label: Shanghai 6 (`.SH`, and `.SS` as Reuters and
 * Yahoo write it), Shenzhen 0, 2 and 3, Beijing 4, 8 and 9 - as the Market's own A-share read maps a code. */
const CN_SUFFIXES: ReadonlyMap<string, readonly string[]> = new Map([
  ["6", ["SH", "SS"]], ["0", ["SZ"]], ["2", ["SZ"]], ["3", ["SZ"]], ["4", ["BJ"]], ["8", ["BJ"]], ["9", ["BJ"]],
]);

/** The Market's code for a venue it could not ask. */
const VENUE_UNREACHABLE = "E_VENUE_UNREACHABLE";
/** The Market's id for its US share source in explore's `missing` (market/src/live/public-stocks.ts `US_STOCKS_ID`). */
const US_SHARES_SOURCE = "cboe";
/** The most characters (code points) of a refusal's words kept. */
const REFUSAL_MAX = 200;
/** The most characters (code points) of a symbol not of its listing's shape said back. */
const TYPED_MAX = 12;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isPrice = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
/** A row's `quoteAt`, when `Date` can read it. */
const timeOf = (value: unknown): string | null => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null);
/** `text` cut to `max` characters (code points). */
const cutTo = (text: string, max: number): string => Array.from(text).slice(0, max).join("");

/** Why a symbol is not asked: it is not of its listing's shape. */
const notShaped = (listing: Listing, symbol: string): string => `${cutTo(symbol.trim(), TYPED_MAX)} is not a symbol on ${listing}`;

/**
 * The forms a source writes a listed name in (see the module header): none for a US share, an index, an A share whose
 * first digit names no exchange, or a symbol not of its listing's shape.
 * @param listing - the market it trades on.
 * @param symbol - its symbol there.
 */
export function listingForms(listing: Listing, symbol: string): string[] {
  const code = listingSymbol(listing, symbol);
  if (code === null) return [];
  switch (listing) {
    case "HK":
      return code.startsWith("0") ? [`${code}.HK`, `${code.slice(1)}.HK`] : [`${code}.HK`];
    case "KR":
      return [`${code}.KS`];
    case "TW":
      return [`${code}.TW`];
    case "CN":
      return (CN_SUFFIXES.get(code.charAt(0)) ?? []).map((suffix) => `${code}.${suffix}`);
    case "US":
    case "index":
      return [];
  }
}

/**
 * What a price line calls a listed name: a US share's ticker, a share's first form (its code when it has none), an
 * index's `<ID>.<REGION>`; a symbol not of its listing's shape as given, trimmed.
 * @param listing - the market it trades on.
 * @param symbol - its symbol there.
 */
export function listingLabel(listing: Listing, symbol: string): string {
  const code = listingSymbol(listing, symbol);
  if (code === null) return symbol.trim();
  if (listing === "US") return code;
  if (listing === "index") {
    const [region, id] = code.split(":");
    return `${id}.${region}`.toUpperCase();
  }
  return listingForms(listing, code)[0] ?? code;
}

/** A read's answer as a body to read, or why there is none: the proxy's code when the Market could not be asked
 * (`unreachable`), else `busy` for a 429 and `the Market answered <status>` for any other answer that is not a 2xx
 * JSON object saying `ok` (`failed`). */
type ReadVerdict = { body: Record<string, unknown> } | { unreachable: string } | { failed: string };

function verdictOf(answer: UpstreamAnswer): ReadVerdict {
  if ("unreachable" in answer) return { unreachable: answer.unreachable };
  if (answer.status === 429) return { failed: "busy" };
  let parsed: unknown = null;
  try { parsed = JSON.parse(answer.body); } catch { /* below */ }
  if (answer.status < 200 || answer.status >= 300 || !isRecord(parsed) || parsed.ok !== true) return { failed: `the Market answered ${answer.status}` };
  return { body: parsed };
}

/** One `quotes` row for a listing: its market and the Market's symbol, its refusal (code and words), or the read's
 * verdict when it gave no rows. An answer without the row is a refusal of the face's own words. */
type QuoteRow =
  | { market: Record<string, unknown>; symbol: string }
  | { refusal: { code: string; message: string } }
  | { unreachable: string }
  | { failed: string };

async function quoteRow(reads: ListingReads, listing: Exclude<Listing, "US">, code: string): Promise<QuoteRow> {
  const venue = VENUES[listing];
  const verdict = verdictOf(await reads.quotes(new URLSearchParams({ pairs: `${venue}|${code}` }).toString()));
  if (!("body" in verdict)) return verdict;
  const rows = Array.isArray(verdict.body.quotes) ? verdict.body.quotes.filter(isRecord) : [];
  /* one pair asked: its row is the one of its venue */
  const row = rows.find((r) => r.venue === venue);
  if (row !== undefined && isRecord(row.market)) return { market: row.market, symbol: typeof row.symbol === "string" ? row.symbol : code };
  if (row !== undefined && isRecord(row.refusal)) {
    const words = typeof row.refusal.message === "string" ? row.refusal.message : `the Market refused ${listingLabel(listing, code)}`;
    return { refusal: { code: typeof row.refusal.code === "string" ? row.refusal.code : "", message: cutTo(words, REFUSAL_MAX) } };
  }
  return { refusal: { code: "", message: `the Market named no quote for ${listingLabel(listing, code)}` } };
}

/** Whether an explore answer says its US share source's list went unread: a `missing` entry naming that source, for
 * its listing (no `part`, or `markets`) and not for one market left out of a row (`symbol`). */
function usListUnread(body: Record<string, unknown>): boolean {
  const missing = Array.isArray(body.missing) ? body.missing.filter(isRecord) : [];
  return missing.some((m) => m.venue === US_SHARES_SOURCE && m.symbol === undefined && (m.part === undefined || m.part === "markets"));
}

/**
 * Whether the Market has `symbol` on `listing`, as gravit proposes a follow of it (§5.3b): a US share is found by
 * explore's row keyed `stock:<SYM>` - without it, unreachable when the answer says the US list went unread
 * (`the Market's US list is not answering`), else refused -, any other by its `quotes` row with a market; a `quotes`
 * row the Market refused is that refusal, 200 characters at most, but for a venue that is not answering, which is
 * unreachable. A read that gave no rows is unreachable: the proxy's code, `busy`, or `the Market answered <status>`.
 * @param reads - the Market's two reads.
 * @param listing - the market it trades on.
 * @param symbol - its symbol there.
 */
export async function checkListing(reads: ListingReads, listing: Listing, symbol: string): Promise<ListingCheck> {
  const code = listingSymbol(listing, symbol);
  if (code === null) return { found: false, refusal: notShaped(listing, symbol) };
  if (listing === "US") {
    const verdict = verdictOf(await reads.explore(new URLSearchParams({ q: code, key: `stock:${code}`, limit: "1" }).toString()));
    if ("unreachable" in verdict) return { found: false, unreachable: verdict.unreachable };
    if ("failed" in verdict) return { found: false, unreachable: verdict.failed };
    const items = Array.isArray(verdict.body.items) ? verdict.body.items : [];
    const row = items.find((item): item is Record<string, unknown> => isRecord(item) && item.key === `stock:${code}`);
    if (row !== undefined) return { found: true, symbol: code, name: typeof row.name === "string" ? row.name : "" };
    return usListUnread(verdict.body) ? { found: false, unreachable: "the Market's US list is not answering" } : { found: false, refusal: `the Market's list has no US share ${code}` };
  }
  const row = await quoteRow(reads, listing, code);
  if ("unreachable" in row) return { found: false, unreachable: row.unreachable };
  if ("failed" in row) return { found: false, unreachable: row.failed };
  if ("refusal" in row) {
    return row.refusal.code === VENUE_UNREACHABLE ? { found: false, unreachable: "the venue is not answering" } : { found: false, refusal: row.refusal.message };
  }
  return { found: true, symbol: row.symbol, name: typeof row.market.name === "string" ? row.market.name : "" };
}

/**
 * A foreign listing's price for a push (§5.7): its `quotes` row's facts (see the module header), or why there are none -
 * `the Market has no timed price`, the Market's refusal in its words, `the Market did not answer: <code>`, `busy`,
 * `the Market answered <status>`.
 * @param reads - the Market's two reads (`quotes` alone is asked).
 * @param listing - the market it trades on, any but the US.
 * @param symbol - its symbol there.
 */
export async function listingPrice(reads: ListingReads, listing: Exclude<Listing, "US">, symbol: string): Promise<PriceRead> {
  const code = listingSymbol(listing, symbol);
  if (code === null) return { unavailable: notShaped(listing, symbol) };
  const row = await quoteRow(reads, listing, code);
  if ("unreachable" in row) return { unavailable: `the Market did not answer: ${row.unreachable}` };
  if ("failed" in row) return { unavailable: row.failed };
  if ("refusal" in row) return { unavailable: row.refusal.message };
  const market = row.market;
  const at = timeOf(market.quoteAt);
  /* the price line begins with the label already: `00700.HK 价格不可用：the Market has no timed price` */
  if (!isPrice(market.price) || at === null) return { unavailable: "the Market has no timed price" };
  const change = isNumber(market.change24h) ? market.change24h : null;
  const prevClose = change !== null && isPrice(market.price - change) ? Math.round((market.price - change) * 1e4) / 1e4 : null;
  return {
    quote: {
      price: market.price,
      change,
      change_pct: isNumber(market.changePct24h) ? market.changePct24h : null,
      prev_close: prevClose,
      as_of: at,
      feed: feedOf(typeof market.quoteFrom === "string" ? market.quoteFrom : ""),
    },
  };
}
