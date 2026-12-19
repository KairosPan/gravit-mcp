/** BENZINGA THROUGH ALPACA: Alpaca's market-data news (Benzinga's articles), asked two ways — one REST page at a time from
 * data.alpaca.markets, and its stream — the two parsers that turn its answers into the bus's items, and the reader that asks (spec
 * 2026-12-04-followed-company-news-design.md §4 "Benzinga through Alpaca", §5.2). What a page is asked with (benzingaRestUrl,
 * benzingaHeaders), one article as an item (benzingaItem), one REST page (parseBenzingaRest), one stream message as its frames
 * (parseBenzingaFrames), and the reader (benzingaReader). The keys go in a REST ask's headers and in the stream's auth message only,
 * never in a URL; nothing here logs either.
 *
 * Every field Alpaca writes is outside text: a headline and a summary become plain text of a bounded length (news-text.ts plainText:
 * one line, its markup out, no control or format character), a link is kept only when it is https, symbols only when they are US
 * tickers, an id only when it is a positive whole number, a time only when it is a real instant that says its offset. An article whose
 * id, headline or time does not read is no item; a field that does not read otherwise is empty (no link, no summary, no symbols). A
 * message or a page that is not the shape Alpaca documents is null, a frame in it that does not read is `other`, and nothing here throws.
 * `content` (the whole article) and `updated_at` are never read: the bus keeps an article's first copy.
 *
 * THE READER (benzingaReader) holds one stream session at a time and a REST read beside it: the backfill at each subscription, a check
 * every BENZINGA_CHECK_MS while subscribed (a socket dead without a word loses at most that), and, when Alpaca refuses the stream, a read
 * every BENZINGA_POLL_MS (`polling`). How each ends is told in its own function below; the state table is state()'s. */
import type { CnHttp } from "./cn-http.ts";
import { hostLane, type Pace } from "./history.ts";
import { PAUSE_MS, retryOnce } from "./local-http.ts";
import { BUS_MOST, NOT_READ_YET, SLOW_AFTER, slowedWords, type BusItemIn, type NewsReader, type SourceState } from "./news-bus.ts";
import { FLASH_MAX_BYTES, FLASH_TIMEOUT_MS, FLASH_WORDS } from "./news-flash.ts";
import { credentialHold, keyedHosts, withoutKeys, type KeyRefusal } from "./news-keys.ts";
import { httpsUrl, NEWS_US_TICKER, plainText, SUMMARY_MAX, TITLE_MAX } from "./news-text.ts";
import { BACKOFF_MAX_MS, BACKOFF_MIN_MS, LOOK_MS, SLEEP_MS, type WebSocketLike, type WebSocketMaker } from "./stream-hub.ts";

/** the REST host, behind the keyed guard (news-keys.ts keyedHosts); the stream is asked at BENZINGA_STREAM_URL only */
export const BENZINGA_REST_HOSTS: readonly string[] = ["data.alpaca.markets"];
export const BENZINGA_REST_URL = "https://data.alpaca.markets/v1beta1/news";
export const BENZINGA_STREAM_URL = "wss://stream.data.alpaca.markets/v1beta1/news";
/** the most articles a REST page holds (Alpaca's own most) */
export const BENZINGA_PAGE = 50;

const OUTLET = "Benzinga";
/** the most of an error frame's words kept */
const MSG_MAX = 200;
/** the most symbols an article (or a subscription's news) is read with: the bus keeps no more */
const TICKERS_MOST = 20;
/** a page token: 1 to TOKEN_MAX characters, none of them whitespace, a control or a format character, or half a surrogate pair — what
 * URLSearchParams sends as it is, encoded */
const TOKEN_MAX = 500;
const TOKEN = /^[^\s\p{Cc}\p{Cf}\p{Cs}]+$/u;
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

/** the US tickers in a list, upper-cased, once each, in order (NEWS_US_TICKER), the first TICKERS_MOST; `star` keeps a "*" too. Anything
 * else is left out */
function tickers(v: unknown, star = false): string[] {
  const out = new Set<string>();
  for (const s of Array.isArray(v) ? (v as unknown[]) : []) {
    if (out.size >= TICKERS_MOST) break;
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

/** `next_page_token` read: a token (TOKEN's characters, 1 to TOKEN_MAX of them), none (absent, null or empty: the last page), or refused
 * (anything else) */
function tokenOf(v: unknown): { next: string | null; nextRefused: boolean } {
  if (v === undefined || v === null || v === "") return { next: null, nextRefused: false };
  return typeof v === "string" && v.length <= TOKEN_MAX && TOKEN.test(v) ? { next: v, nextRefused: false } : { next: null, nextRefused: true };
}

/** one REST page (`{ news, next_page_token }`): its articles that read, in its order, and the next page's token (null on the last page,
 * and when the token was refused: `nextRefused` tells the two apart); null when `news` is not an array */
export function parseBenzingaRest(json: unknown): { items: BusItemIn[]; next: string | null; nextRefused: boolean } | null {
  const page = fieldsOf(json);
  if (page === null || !Array.isArray(page.news)) return null;
  const items: BusItemIn[] = [];
  for (const raw of page.news as unknown[]) {
    const it = benzingaItem(raw);
    if (it) items.push(it);
  }
  return { items, ...tokenOf(page.next_page_token) };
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
 * `error` with its code (0 when that is not a whole number: an error frame ends the session whatever it holds) and its words as plain text,
 * `n` an article that reads; anything else `other` */
function frameOf(raw: unknown): BenzingaFrame {
  const f = fieldsOf(raw);
  if (f === null) return { kind: "other" };
  switch (f.T) {
    case "success":
      return f.msg === "connected" ? { kind: "connected" } : f.msg === "authenticated" ? { kind: "authenticated" } : { kind: "other" };
    case "subscription":
      return { kind: "subscribed", news: tickers(f.news, true) };
    case "error":
      return { kind: "error", code: Number.isSafeInteger(f.code) ? (f.code as number) : 0, msg: plainText(f.msg, MSG_MAX) };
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

// ---- the reader: one stream session, a REST read beside it ----------------------------------------------------------------------------

/** a REST read asks at most BENZINGA_PAGES_MOST pages, from BENZINGA_BACK_MS back at the latest; polling, one every BENZINGA_POLL_MS;
 * subscribed, one every BENZINGA_CHECK_MS */
export const BENZINGA_PAGES_MOST = 4,
  BENZINGA_BACK_MS = 1_800_000,
  BENZINGA_POLL_MS = 60_000,
  BENZINGA_CHECK_MS = 300_000;
/** the stream is asked again BENZINGA_RETRY_STREAM_MS after a 406 or after BENZINGA_OPEN_FAILS failed opens in a row; a session not
 * subscribed BENZINGA_READY_MS after its socket's making is a failed open; the reopen's wait starts again from the shortest only after a
 * session that stayed subscribed BENZINGA_STEADY_MS (one closed sooner keeps backing off) */
export const BENZINGA_RETRY_STREAM_MS = 900_000,
  BENZINGA_READY_MS = 10_000,
  BENZINGA_OPEN_FAILS = 3,
  BENZINGA_STEADY_MS = 60_000;

/** the reader's own reasons: why it reads by REST, a stream that closed and has not opened again, and, beside `ok` while it streams, a REST
 * read that failed or is held (the backfill and the five-minute check, in that read's words). A 406 blames no one: the connection holding
 * the stream may be this Market's own last one, which Alpaca has not let go yet */
export const BENZINGA_WORDS: Readonly<{ limit: string; noStream(code: number): string; unopened: string; reopening: string; restDown(words: string): string }> = {
  limit: "Alpaca's one news stream is held by a connection, another or this Market's last one not yet let go (406); reading by REST every minute",
  noStream: (code) => `this Alpaca plan has no news stream (${code}); reading by REST every minute`,
  unopened: "Alpaca's news stream could not be opened; reading by REST every minute",
  reopening: "Alpaca's news stream closed; opening it again",
  restDown: (words) => `the REST backfill is not read: ${words}`,
};

/** the reader's only log lines: fixed words and a count, nothing Alpaca wrote and nothing sent. The size line is said for the 1st, 10th,
 * 100th, … message dropped (saidAt), so a stream of them is a few lines */
const LINES = {
  tooLarge: (n: number): string => `news benzinga: a stream message over ${FLASH_MAX_BYTES / 1_048_576} MiB was dropped unread (${n} so far)`,
  token: "news benzinga: a REST page's next page token was not one this reader takes; the pages after it were not asked",
};

export interface BenzingaDeps {
  keys: { keyId: string; secret: string };
  /** the network, wrapped here in keyedHosts(http, BENZINGA_REST_HOSTS); it must never follow a redirect (realCnHttp does not) */
  http: CnHttp;
  /** the WebSocket to open (Node's global one unless said; none at all: REST only) */
  WebSocket?: WebSocketMaker | undefined;
  /** the rate line each REST page waits in ("alpaca-news" in hostLane unless said) */
  pace?: Pace;
  clock?: () => number;
  /** the reopen's jitter (Math.random unless said) */
  random?: () => number;
  /** where the reader's two fixed lines go (console.log unless said) */
  log?: (line: string) => void;
}

/** one stream session: its socket, when that was made, how far the session went, and when it subscribed */
interface Session {
  ws: WebSocketLike;
  madeAt: number;
  phase: "connecting" | "authenticating" | "subscribing" | "subscribed";
  subscribedAt?: number;
}

/** whether the n-th of something is said: the 1st, 10th, 100th, 1000th, … */
function saidAt(n: number): boolean {
  let p = 1;
  while (p < n) p *= 10;
  return p === n;
}
/** how one REST page ended: its articles and next token, the words it failed in, or the keys refused (its status) */
type Paged = { items: BusItemIn[]; next: string | null; nextRefused: boolean } | { words: string } | { refused: number };

/** a stream message's text: "" when it is not text or bytes (a Blob among them: the hub decodes bytes only), null when it is over
 * FLASH_MAX_BYTES (an article's whole HTML rides in `content`, so the cap is not low) */
function messageText(d: unknown): string | null {
  if (typeof d === "string") return d.length > FLASH_MAX_BYTES || Buffer.byteLength(d, "utf8") > FLASH_MAX_BYTES ? null : d;
  if (d instanceof ArrayBuffer || ArrayBuffer.isView(d)) return d.byteLength > FLASH_MAX_BYTES ? null : new TextDecoder("utf-8").decode(d);
  return "";
}

/** BENZINGA'S READER over `d.http` (behind keyedHosts) and `d.WebSocket`. Its start says NOT_READ_YET (or refused, and nothing more, while
 * the keys are held), opens the stream at once and starts the look; its stop closes the socket (1000) and clears every timer.
 *
 * THE STREAM. At most one socket, at BENZINGA_STREAM_URL, asked for binary frames as an ArrayBuffer; one replaced or let go is closed
 * first, and nothing it says is heard again. On `connected` the auth message, on `authenticated` the subscription to all news, on a
 * subscription naming "*" the session is up: the failed opens start again, and the backfill runs. A frame out of its turn, or `other`,
 * advances nothing. The articles a subscribed session sends go to the sink, a message's together. An error frame closes the socket: 402
 * refuses the keys (credentialHold, "stream"); 406 is polling (limit), the stream again BENZINGA_RETRY_STREAM_MS on; 405, 409 and 410
 * polling (noStream), no stream until the next start; any other a failure. A failed open is an error frame, an error or a close before
 * the subscription, or no subscription BENZINGA_READY_MS after the socket's making: the BENZINGA_OPEN_FAILS-th in a row is polling
 * (unopened), the stream again BENZINGA_RETRY_STREAM_MS on; an earlier one reopens after the hub's jittered wait. A subscribed session
 * that closes, errs or sends another error frame reopens after that wait, whose ceiling starts again from the shortest only when the
 * session stayed subscribed BENZINGA_STEADY_MS.
 *
 * THE LOOK, every LOOK_MS while started. SLEEP_MS late (the machine slept): a session open, opening or waiting to reopen is opened again at
 * once, its tries counted afresh, and a polling reader reads by REST at once. The keys' hold lapsed (the New York date changed):
 * everything starts over. Polling: a REST read every BENZINGA_POLL_MS, and the stream when due. Subscribed: a REST read every
 * BENZINGA_CHECK_MS, so a socket dead without a word loses at most that.
 *
 * THE REST READ (the backfill, the poll and the check), one out at a time, one asked meanwhile following it. Its `start` is the earlier of
 * the last read that ended ok (an article taken off the stream counts) and BENZINGA_BACK_MS back, by the reader's own clock and floored to
 * the second, never an article's time. Pages go on while there is a next token not seen before in the read, BENZINGA_PAGES_MOST at most,
 * and stop after a page holding an article handed on before the read began (one the stream hands on while a page is out does not stop
 * them); each is asked once more after a timeout or a network error, each ask waiting its turn in the "alpaca-news" line. A 401 refuses the
 * keys (credentialHold) and closes the socket. A redirect or any other 4xx (a 403 among them: Alpaca answers one for a time range a plan
 * does not serve) holds REST PAUSE_MS. Any other status, an answer that does not read, a timeout, too many bytes or no answer is a failure,
 * in FLASH_WORDS' words; after SLOW_AFTER in a row REST asks once every PAUSE_MS until one ends ok. REST's hold skips the reads after a
 * start's first only: each start's first read asks once. A read that ends ok ends REST's hold and the slow-down. The articles read go to
 * the sink keyless (withoutKeys), those of pages read before a failure too.
 *
 * Kept for the reader's life, across a stop and a start: the keys' hold, REST's hold and its count of failures, the last read that ended
 * ok, the ids handed on (BUS_MOST, the least recently handed out) with the count of hand-ons, the count of stream messages dropped for
 * their size, and whether the page token's line was said. A read or a frame that ends after a stop hands nothing on and changes nothing but
 * a hold. Never throws; logs LINES only, never a message sent, a header or anything Alpaca wrote. */
export function benzingaReader(d: BenzingaDeps): NewsReader {
  const id = "benzinga";
  const clock = d.clock ?? (() => Date.now());
  const random = d.random ?? Math.random;
  const pace = d.pace ?? hostLane;
  const log = d.log ?? ((line: string) => console.log(line));
  const Ws = d.WebSocket ?? (globalThis as { WebSocket?: WebSocketMaker }).WebSocket;
  const http = keyedHosts(d.http, BENZINGA_REST_HOSTS, { clock });
  const headers = benzingaHeaders(d.keys);
  const secrets = [d.keys.keyId, d.keys.secret];
  const say = (line: string): void => log(`${new Date(clock()).toISOString()} ${line}`);

  // ---- kept for the reader's life
  const hold = credentialHold("Alpaca", clock);
  /** when the last read ended ok, or an article was last taken off the stream, by the reader's clock */
  let lastOkMs: number | undefined;
  /** the hand-ons the sink took, counted; and the ids handed on, the least recently handed first, each with the count of the hand-on that
   * first took it: a read's paging stops only at an id handed on before that read began */
  let handOns = 0;
  const handed = new Map<string, number>();
  /** REST reads in a row that did not end ok */
  let failures = 0;
  /** no REST before quietUntil (a redirect's or a 4xx's hold, or the slow-down), with the words of the read that held it */
  let quietUntil = 0;
  let quietFor = "";
  /** the words of the last redirect or 4xx: what a read says should the guard still hold the host */
  let pausedFor: string | undefined;
  let tooLarge = 0;
  let tokenSaid = false;
  /** a REST read is out; another was asked meanwhile */
  let out = false;
  let again = false;

  // ---- this start's
  /** which start the timers, the session and a read belong to: a stop or a start moves it on */
  let run = 0;
  let sink: ((items: BusItemIn[]) => void) | undefined;
  let look: ReturnType<typeof setInterval> | undefined;
  let lastLook = 0;
  /** the keys were held at the last look (or at the start): the look that finds them free starts everything over */
  let heldSeen = false;
  /** the first REST read of this start has ended, ok or not */
  let readOnce = false;
  /** how the last REST read of this start ended: null ok, else its words */
  let lastWords: string | null | undefined;
  let lastAskAt = 0;
  /** reading by REST every BENZINGA_POLL_MS, saying `why`; the stream asked again at `streamAt` (not in this start when undefined) */
  let polling: { why: string; streamAt: number | undefined } | undefined;
  let subscribedOnce = false;
  /** an open failed since the last subscribed session closed */
  let streamDown = false;
  let session: Session | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let openFails = 0;

  const since = (): { lastOkAt?: string } => (lastOkMs !== undefined ? { lastOkAt: new Date(lastOkMs).toISOString() } : {});
  const unavailable = (reason: string): SourceState => ({ id, state: "unavailable", reason, ...since() });
  /** a failure's words as the state says them: slowed, they say so */
  const said = (words: string): string => (failures >= SLOW_AFTER ? slowedWords(words, PAUSE_MS) : words);
  const quiet = (words: string): void => {
    quietUntil = Math.max(quietUntil, clock() + PAUSE_MS);
    quietFor = words;
  };

  /** `items` to this start's sink, keyless; true when the sink took them (the bus's sink can throw: contained here, nothing said taken) */
  const handOn = (items: readonly BusItemIn[]): boolean => {
    if (sink === undefined) return false;
    const clean = withoutKeys(items, secrets);
    try {
      sink(clean);
    } catch {
      return false;
    }
    handOns++;
    for (const it of clean) {
      const first = handed.get(it.id) ?? handOns;
      handed.delete(it.id);
      handed.set(it.id, first);
      if (handed.size > BUS_MOST) handed.delete(handed.keys().next().value!);
    }
    return true;
  };

  // ---- the stream

  /** the session let go of: its socket closed (1000), and nothing it says heard again */
  const letGo = (): void => {
    const s = session;
    session = undefined;
    try {
      s?.ws.close(1000);
    } catch {
      // gone already
    }
  };
  const clearRetry = (): void => {
    if (retry) clearTimeout(retry);
    retry = undefined;
  };

  /** a new session, the last one let go of first; none while stopped or while the keys are held */
  const open = (): void => {
    clearRetry();
    letGo();
    if (sink === undefined || hold.held()) return;
    if (!Ws) return toPolling(BENZINGA_WORDS.unopened, undefined);
    let ws: WebSocketLike;
    try {
      ws = new Ws(BENZINGA_STREAM_URL);
    } catch {
      return failedOpen();
    }
    // Node's WebSocket hands a binary frame over as a Blob unless asked otherwise, and a Blob is read as nothing (messageText)
    try {
      if ("binaryType" in ws) (ws as { binaryType: string }).binaryType = "arraybuffer";
    } catch {
      // a socket that will not say: its text frames are read all the same
    }
    const s: Session = { ws, madeAt: clock(), phase: "connecting" };
    session = s;
    ws.addEventListener("message", (e) => {
      if (session === s) heard(s, e.data);
    });
    ws.addEventListener("close", () => ended(s));
    ws.addEventListener("error", () => ended(s));
  };

  /** the session closed or failed by itself, or was given up: a subscribed one reopens after the wait, any other is a failed open */
  const ended = (s: Session): void => {
    if (session !== s) return;
    letGo();
    if (s.phase === "subscribed") afterSession(s);
    else failedOpen();
  };

  /** a subscribed session ended: reopened after the wait, which starts again from the shortest only when the session stayed subscribed
   * BENZINGA_STEADY_MS (one that subscribes and is closed at once keeps backing off) */
  const afterSession = (s: Session): void => {
    if (clock() - (s.subscribedAt ?? clock()) >= BENZINGA_STEADY_MS) attempt = 0;
    reopenLater();
  };

  /** opened again after the hub's jittered wait (stream-hub.ts, StreamHub.gone): between BACKOFF_MIN_MS and a ceiling that doubles with
   * each try */
  const reopenLater = (): void => {
    clearRetry();
    const cap = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** attempt);
    const wait = BACKOFF_MIN_MS + random() * (cap - BACKOFF_MIN_MS);
    attempt = Math.min(attempt + 1, 16);
    retry = setTimeout(() => {
      retry = undefined;
      open();
    }, wait);
    retry.unref?.();
  };

  /** a session that ended before its subscription: the BENZINGA_OPEN_FAILS-th in a row gives way to REST, an earlier one reopens */
  const failedOpen = (): void => {
    openFails++;
    if (polling === undefined && subscribedOnce) streamDown = true;
    if (openFails >= BENZINGA_OPEN_FAILS) toPolling(BENZINGA_WORDS.unopened, clock() + BENZINGA_RETRY_STREAM_MS);
    else reopenLater();
  };

  /** REST every BENZINGA_POLL_MS, saying `why`, the stream asked again at `streamAt`; from the stream, a read at once */
  const toPolling = (why: string, streamAt: number | undefined): void => {
    clearRetry();
    letGo();
    const from = polling;
    polling = { why, streamAt };
    streamDown = false;
    openFails = 0;
    attempt = 0;
    if (from !== undefined) return;
    lastWords = undefined;
    rest();
  };

  /** the keys refused (a REST status, or the stream's authentication): held until the New York date changes, no session meanwhile */
  const refuse = (how: KeyRefusal): void => {
    hold.refuse(how);
    heldSeen = true;
    clearRetry();
    letGo();
  };

  /** a message of the current session: one over the cap dropped unread and counted (said at the 1st, 10th, 100th, …); its frames in
   * order, its articles handed on together */
  const heard = (s: Session, data: unknown): void => {
    const text = messageText(data);
    if (text === null) {
      tooLarge++;
      if (saidAt(tooLarge)) say(LINES.tooLarge(tooLarge));
      return;
    }
    const frames = text === "" ? null : parseBenzingaFrames(text);
    if (frames === null) return;
    const items: BusItemIn[] = [];
    for (const f of frames) {
      if (session !== s) break;
      if (f.kind === "news") {
        if (s.phase === "subscribed") items.push(f.item);
      } else frame(s, f);
    }
    if (items.length > 0 && handOn(items)) lastOkMs = clock();
  };

  /** a message sent on the session, never logged (the auth message holds the secret); a send that throws ends the session */
  const send = (s: Session, message: object): boolean => {
    try {
      s.ws.send(JSON.stringify(message));
      return true;
    } catch {
      ended(s);
      return false;
    }
  };

  /** one frame that is not an article: each step of the session in its turn only, an error frame ending it */
  const frame = (s: Session, f: BenzingaFrame): void => {
    if (f.kind === "connected") {
      if (s.phase === "connecting" && send(s, { action: "auth", key: d.keys.keyId, secret: d.keys.secret })) s.phase = "authenticating";
    } else if (f.kind === "authenticated") {
      if (s.phase === "authenticating" && send(s, { action: "subscribe", news: ["*"] })) s.phase = "subscribing";
    } else if (f.kind === "subscribed") {
      if (s.phase === "subscribing" && f.news.includes("*")) subscribed(s);
    } else if (f.kind === "error") errorFrame(s, f.code);
  };

  /** the session is up: no longer polling, the failed opens start again (the backoff only once it has stayed up: afterSession), and the
   * backfill now */
  const subscribed = (s: Session): void => {
    s.phase = "subscribed";
    s.subscribedAt = clock();
    polling = undefined;
    subscribedOnce = true;
    streamDown = false;
    openFails = 0;
    rest();
  };

  /** an error frame: the socket closed, then what its code says */
  const errorFrame = (s: Session, code: number): void => {
    letGo();
    if (code === 402) refuse("stream");
    else if (code === 406) toPolling(BENZINGA_WORDS.limit, clock() + BENZINGA_RETRY_STREAM_MS);
    else if (code === 405 || code === 409 || code === 410) toPolling(BENZINGA_WORDS.noStream(code), undefined);
    else if (s.phase === "subscribed") afterSession(s);
    else failedOpen();
  };

  // ---- the REST read

  /** one page of start `mine`'s read, asked once more after a timeout or a network error, each ask waiting its turn in the "alpaca-news"
   * line (so the line itself holds the ten a minute, retries and all); nothing asked once a stop or a start has moved `run` on. A redirect
   * or a 4xx other than 401 holds REST here */
  const page = async (mine: number, start: string, pageToken: string | undefined): Promise<Paged> => {
    try {
      const url = benzingaRestUrl({ start, ...(pageToken !== undefined ? { pageToken } : {}) });
      const reply = await retryOnce(async () => {
        await pace("alpaca-news");
        if (mine !== run) throw new Error("stopped");
        return http(url, { timeoutMs: FLASH_TIMEOUT_MS, maxBytes: FLASH_MAX_BYTES, headers });
      });
      if (reply.status === 401) return { refused: 401 };
      if (reply.status >= 300 && reply.status < 500) {
        pausedFor = FLASH_WORDS.paused(reply.status);
        quiet(pausedFor);
        return { words: pausedFor };
      }
      if (reply.status !== 200) return { words: FLASH_WORDS.status(reply.status) };
      if (reply.bytes.byteLength > FLASH_MAX_BYTES) return { words: FLASH_WORDS.tooLarge };
      let paged: ReturnType<typeof parseBenzingaRest>;
      try {
        paged = parseBenzingaRest(JSON.parse(new TextDecoder("utf-8").decode(reply.bytes)));
      } catch {
        paged = null;
      }
      return paged ?? { words: FLASH_WORDS.unreadable };
    } catch (e) {
      // the guard's and the network's own words are never said: the reader's fixed ones are
      const message = e instanceof Error ? e.message : "";
      if (message === "paused" && pausedFor !== undefined) return { words: pausedFor };
      if (message === "timeout") return { words: FLASH_WORDS.timeout };
      if (message === "too-large") return { words: FLASH_WORDS.tooLarge };
      return { words: FLASH_WORDS.unreachable };
    }
  };

  /** one REST read of start `mine`, asked at `now`: its pages, then what they hold to the sink and how it ended */
  const read = async (mine: number, now: number): Promise<void> => {
    const start = new Date(Math.floor(Math.min(lastOkMs ?? now, now - BENZINGA_BACK_MS) / 1_000) * 1_000).toISOString();
    /** the hand-ons before this read: an article the stream hands on while a page is out does not end the paging */
    const before = handOns;
    const items: BusItemIn[] = [];
    let words: string | null = null;
    const tokens = new Set<string>();
    let token: string | undefined;
    for (let n = 0; n < BENZINGA_PAGES_MOST; n++) {
      const got = await page(mine, start, token);
      // a refusal holds whichever start asked; anything else of an earlier start's read changes nothing
      if ("refused" in got) return refuse(got.refused);
      if (mine !== run) return;
      if ("words" in got) {
        words = got.words;
        break;
      }
      items.push(...got.items);
      if (got.nextRefused && !tokenSaid) {
        tokenSaid = true;
        say(LINES.token);
      }
      if (got.items.some((it) => (handed.get(it.id) ?? Infinity) <= before) || got.next === null || tokens.has(got.next)) break;
      tokens.add(got.next);
      token = got.next;
    }
    if (mine !== run) return;
    if ((items.length > 0 || words === null) && !handOn(items)) return;
    readOnce = true;
    if (words === null) {
      // a read that ended ok ends REST's hold and the slow-down with it
      failures = 0;
      quietUntil = 0;
      lastWords = null;
      lastOkMs = clock();
      return;
    }
    failures++;
    if (failures >= SLOW_AFTER) quiet(words);
    lastWords = words;
  };

  /** a REST read now; one out already: this one follows it. Nothing while the keys are held. REST's hold skips only the reads after a
   * start's first: the first asks once whatever the hold, so its items reach the sink before the word says the source has read (the guard's
   * own pause of the host still ends it as a failure, at once) */
  const rest = (): void => {
    if (sink === undefined || hold.held()) return;
    if (out) {
      again = true;
      return;
    }
    const now = clock();
    if (readOnce && now < quietUntil) return;
    out = true;
    again = false;
    lastAskAt = now;
    void read(run, now)
      .catch(() => {
        // the line's pace is asked inside the page's own catch: only a log line that throws could reject here, and the read ends there
      })
      .finally(() => {
        out = false;
        if (again) {
          again = false;
          rest();
        }
      });
  };

  // ---- the look

  /** as at a start: nothing read yet, the stream first */
  const fresh = (): void => {
    readOnce = false;
    lastWords = undefined;
    polling = undefined;
    subscribedOnce = false;
    streamDown = false;
    openFails = 0;
    attempt = 0;
  };

  /** the machine slept: a session open, opening or waiting to reopen is opened again at once, its tries counted afresh; polling, a read now */
  const woke = (): void => {
    if (session !== undefined || retry !== undefined) {
      attempt = 0;
      openFails = 0;
      open();
    }
    if (polling !== undefined) rest();
  };

  const tick = (): void => {
    const now = clock();
    const late = now - lastLook - LOOK_MS;
    lastLook = now;
    if (hold.held()) {
      heldSeen = true;
      return;
    }
    if (heldSeen) {
      // the New York date changed: everything starts over
      heldSeen = false;
      fresh();
      return open();
    }
    if (late > SLEEP_MS) woke();
    const s = session;
    if (s !== undefined && s.phase !== "subscribed" && now - s.madeAt >= BENZINGA_READY_MS) ended(s);
    if (polling !== undefined) {
      if (polling.streamAt !== undefined && now >= polling.streamAt && session === undefined && retry === undefined) {
        polling.streamAt = undefined;
        open();
      }
      if (now - lastAskAt >= BENZINGA_POLL_MS) rest();
    } else if (session?.phase === "subscribed" && now - lastAskAt >= BENZINGA_CHECK_MS) rest();
  };

  const halt = (): void => {
    if (look) clearInterval(look);
    look = undefined;
    clearRetry();
    letGo();
  };

  return {
    id,
    start(to) {
      halt();
      run++;
      sink = to;
      again = false;
      fresh();
      lastLook = clock();
      look = setInterval(tick, LOOK_MS);
      look.unref?.();
      heldSeen = hold.held();
      if (!heldSeen) open();
    },
    stop() {
      run++;
      sink = undefined;
      again = false;
      halt();
    },
    /** refused while the keys are held (asked each time, so the word ends with the New York day); not read yet until this start's first
     * REST read has ended; polling: unavailable while REST is held or its last read failed (slowed, said so), else polling and why;
     * streaming: unavailable while the stream is reopening after an open failed, else ok, saying beside it (BENZINGA_WORDS.restDown) in
     * the same words while REST is held or its last read failed — the stream is the source, but the backfill of every reopening is not */
    state() {
      const refused = hold.reason();
      if (refused !== undefined) return { id, state: "refused", reason: refused };
      if (!readOnce) return unavailable(NOT_READ_YET);
      const restWords = clock() < quietUntil ? said(quietFor) : typeof lastWords === "string" ? said(lastWords) : undefined;
      if (polling !== undefined) return restWords !== undefined ? unavailable(restWords) : { id, state: "polling", reason: polling.why, ...since() };
      if (streamDown) return unavailable(BENZINGA_WORDS.reopening);
      return { id, state: "ok", ...(restWords !== undefined ? { reason: BENZINGA_WORDS.restDown(restWords) } : {}), ...since() };
    },
  };
}
