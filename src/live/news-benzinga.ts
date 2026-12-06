/** BENZINGA THROUGH ALPACA: Alpaca's market-data news (Benzinga's articles), asked two ways — one REST page at a time from
 * data.alpaca.markets, and its stream — and the two parsers that turn its answers into the bus's items (spec
 * 2026-12-04-followed-company-news-design.md §4 "Benzinga through Alpaca", §5.2). This half is the request and the parsing only: what a
 * page is asked with (benzingaRestUrl, benzingaHeaders), one article as an item (benzingaItem), one REST page (parseBenzingaRest) and one
 * stream message as its frames (parseBenzingaFrames). The keys go in the request's headers only, never in its URL; this module holds no
 * key and sends nothing.
 *
 * Every field Alpaca writes is outside text: a headline and a summary become plain text of a bounded length (news-text.ts plainText:
 * one line, its markup out, no control or format character), a link is kept only when it is https, symbols only when they are US
 * tickers, an id only when it is a positive whole number, a time only when it is a real instant that says its offset. An article whose
 * id, headline or time does not read is no item; a field that does not read otherwise is empty (no link, no summary, no symbols). A
 * message or a page that is not the shape Alpaca documents is null, a frame in it that does not read is `other`, and nothing here throws.
 * `content` (the whole article) and `updated_at` are never read: the bus keeps an article's first copy. */
import type { BusItemIn } from "./news-bus.ts";
import { httpsUrl, NEWS_US_TICKER, plainText, SUMMARY_MAX, TITLE_MAX } from "./news-text.ts";

/** the REST host, behind the keyed guard (news-keys.ts keyedHosts); the stream is asked at BENZINGA_STREAM_URL only */
export const BENZINGA_REST_HOSTS: readonly string[] = ["data.alpaca.markets"];
export const BENZINGA_REST_URL = "https://data.alpaca.markets/v1beta1/news";
export const BENZINGA_STREAM_URL = "wss://stream.data.alpaca.markets/v1beta1/news";
/** the most articles a REST page holds (Alpaca's own most) */
export const BENZINGA_PAGE = 50;

const OUTLET = "Benzinga";
/** the most of an error frame's words kept */
const MSG_MAX = 200;
/** a page token: base64 (or its URL-safe form), at most TOKEN_MAX characters */
const TOKEN_MAX = 500;
const TOKEN = /^[A-Za-z0-9+/=_-]+$/;
/** a string id: 1 to 20 digits, the first not 0 (a positive whole number, written once) */
const DIGITS_ID = /^[1-9]\d{0,19}$/;
/** an instant as Alpaca writes `created_at`: date, time to the second, an optional fraction, and its offset (Z or ±hh:mm). A time without
 * one would be read in the Market's own zone */
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

type Fields = Record<string, unknown>;

/** an object's fields; null for anything else (an array included) */
const fieldsOf = (v: unknown): Fields | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : null);

/** one REST page: newest first, BENZINGA_PAGE articles, from `start`, then the page after `pageToken`; Alpaca's default end (now, or 15
 * minutes back without real-time access) suits every plan. No key: the keys go in benzingaHeaders */
export function benzingaRestUrl(o: { start: string; pageToken?: string }): string {
  const q = new URLSearchParams({ sort: "desc", limit: String(BENZINGA_PAGE), start: o.start });
  if (o.pageToken !== undefined) q.set("page_token", o.pageToken);
  return `${BENZINGA_REST_URL}?${q.toString()}`;
}

/** the headers a REST page is asked with: the key pair, and JSON */
export function benzingaHeaders(keys: { keyId: string; secret: string }): Record<string, string> {
  return { "APCA-API-KEY-ID": keys.keyId, "APCA-API-SECRET-KEY": keys.secret, accept: "application/json" };
}

/** an article's own id: a positive safe integer, or a string of 1 to 20 digits that names one (DIGITS_ID); else null */
function articleId(v: unknown): string | null {
  if (typeof v === "number") return Number.isSafeInteger(v) && v > 0 ? String(v) : null;
  return typeof v === "string" && DIGITS_ID.test(v) ? v : null;
}

/** an INSTANT that names a real date and time (no 30 February, no hour 24, no second 60, no year below 100) as ISO UTC; else null */
function instantIso(v: unknown): string | null {
  const m = typeof v === "string" ? INSTANT.exec(v) : null;
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  // Date.UTC rolls an impossible date or time over and reads a year below 100 as 19xx; the round trip of the wall clock refuses them
  const wall = new Date(Date.UTC(y, mo - 1, d, h, mi, s)).toISOString().slice(0, 19);
  if (wall !== `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`) return null;
  const ms = Date.parse(v as string);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** the US tickers in a list, upper-cased, once each, in order (NEWS_US_TICKER); `star` keeps a "*" too. Anything else is left out */
function tickers(v: unknown, star = false): string[] {
  const out = new Set<string>();
  for (const s of Array.isArray(v) ? (v as unknown[]) : []) {
    if (typeof s !== "string") continue;
    const t = s.toUpperCase();
    if (t === "*" ? star : NEWS_US_TICKER.test(t)) out.add(t);
  }
  return [...out];
}

/** one article, REST's or the stream's, as a bus item: `benzinga:<id>`, `created_at` as ISO UTC, the headline and the summary as plain
 * text, the link when it is https, the symbols that are US tickers; null when its id, headline or `created_at` does not read */
export function benzingaItem(raw: unknown): BusItemIn | null {
  const a = fieldsOf(raw);
  if (a === null) return null;
  const id = articleId(a.id);
  const time = instantIso(a.created_at);
  const title = plainText(a.headline, TITLE_MAX);
  if (id === null || time === null || title === "") return null;
  return {
    id: `benzinga:${id}`,
    source: "benzinga",
    outlet: OUTLET,
    time,
    title,
    summary: plainText(a.summary, SUMMARY_MAX),
    url: httpsUrl(a.url),
    symbols: tickers(a.symbols),
    lang: "en",
    importance: null,
  };
}

/** a page token as Alpaca writes `next_page_token`: TOKEN's characters, 1 to TOKEN_MAX of them; else none */
const tokenOf = (v: unknown): string | null => (typeof v === "string" && v.length <= TOKEN_MAX && TOKEN.test(v) ? v : null);

/** one REST page (`{ news, next_page_token }`): its articles that read, in its order, and the next page's token (null on the last page);
 * null when `news` is not an array */
export function parseBenzingaRest(json: unknown): { items: BusItemIn[]; next: string | null } | null {
  const page = fieldsOf(json);
  if (page === null || !Array.isArray(page.news)) return null;
  const items: BusItemIn[] = [];
  for (const raw of page.news as unknown[]) {
    const it = benzingaItem(raw);
    if (it) items.push(it);
  }
  return { items, next: tokenOf(page.next_page_token) };
}

/** what one frame of the stream says */
export type BenzingaFrame =
  | { kind: "connected" }
  | { kind: "authenticated" }
  | { kind: "subscribed"; news: string[] }
  | { kind: "error"; code: number; msg: string }
  | { kind: "news"; item: BusItemIn }
  | { kind: "other" };

/** one frame: `success` by its msg (`connected`, `authenticated`), `subscription` with its news ("*" and US tickers, [] when absent),
 * `error` with a whole-number code and its words as plain text, `n` an article that reads; anything else `other` */
function frameOf(raw: unknown): BenzingaFrame {
  const f = fieldsOf(raw);
  if (f === null) return { kind: "other" };
  switch (f.T) {
    case "success":
      return f.msg === "connected" ? { kind: "connected" } : f.msg === "authenticated" ? { kind: "authenticated" } : { kind: "other" };
    case "subscription":
      return { kind: "subscribed", news: tickers(f.news, true) };
    case "error":
      return Number.isSafeInteger(f.code) ? { kind: "error", code: f.code as number, msg: plainText(f.msg, MSG_MAX) } : { kind: "other" };
    case "n": {
      const item = benzingaItem(f);
      return item ? { kind: "news", item } : { kind: "other" };
    }
    default:
      return { kind: "other" };
  }
}

/** one stream message (a JSON array of objects) as its frames, in order; null when it is not text, not JSON or not an array */
export function parseBenzingaFrames(text: string): BenzingaFrame[] | null {
  if (typeof text !== "string") return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  return Array.isArray(json) ? (json as unknown[]).map(frameOf) : null;
}
