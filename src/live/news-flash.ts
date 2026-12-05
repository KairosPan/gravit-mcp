/** THE FIVE FLASH FEEDS: 财联社's telegraph, 富途's, 东方财富's, 新浪's and 同花顺's flash news, each asked as AKShare 1.18.94 asks it
 * (`stock_info_global_*` in akshare/stock_feature/stock_info.py) — the request each sends, and the parser that turns its raw JSON answer
 * into the bus's items (spec 2026-12-04-followed-company-news-design.md §5.2). AKShare's tables drop what the raw answers keep: 财联社's and
 * 新浪's own row ids, and 财联社's `level` (A or B, its editors' 重点) and `shareurl` (its link). Times are read from each answer's own epoch
 * or Beijing field, never the process's zone. Not ported: AKShare's ten tries for 财联社, with doubling sleeps, a 429 included.
 *
 * THE FIVE READERS that poll them for the bus (flashReaders): each feed once a minute, the five twelve seconds apart, each in a rate line
 * of its own (history.ts HOST_LIMITS), all five behind one guard of their own (flashHosts: FLASH_HOSTS only, a GET only, a host that
 * answers 403, 429 or a redirect left alone for a quarter of an hour). A reader holds itself a quarter of an hour after a redirect or any
 * 4xx, and after five polls in a row that did not end ok asks once a quarter of an hour until one does. A poll is asked once more after a
 * timeout or a network error, and never after anything else; how it ended is its reader's state. A reader never logs: the bus logs a
 * change of its word. */
import { createHash } from "node:crypto";
import { realCnHttp, type CnHttp } from "./cn-http.ts";
import { hostLane, type HistoryHost, type Pace } from "./history.ts";
import { PAUSE_MS, politeHosts, retryOnce } from "./local-http.ts";
import { NOT_READ_YET, SLOW_AFTER, slowedWords, type BusItemIn, type NewsReader, type SourceState } from "./news-bus.ts";
import { beijingIso, epochIso, hashId, httpsUrl, linkId, plainText, standInTitle, SUMMARY_MAX, tickerTags, TITLE_MAX } from "./news-text.ts";

export type FlashId = "cls" | "futu" | "em" | "sina" | "ths";

/** AKShare's own user-agent (akshare/utils/cons.py), which it sends 财联社 and 同花顺; 东方财富 and 新浪 are sent it too, where AKShare
 * sends python-requests' own */
export const FLASH_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36";
/** the user-agent AKShare's 富途 function sends */
export const FUTU_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.0.0 Safari/537.36";

/** 财联社's latest telegraphs as of `nowMs`, signed as AKShare signs them: `sign` is the md5 hex of the sha1 hex of the query before it */
export function clsUrl(nowMs: number): string {
  const query = `app=CailianpressWeb&category=&last_time=${Math.floor(nowMs / 1000)}&os=web&refresh_type=1&rn=20&sv=8.4.6`;
  const sha1 = createHash("sha1").update(query).digest("hex");
  return `https://www.cls.cn/v1/roll/get_roll_list?${query}&sign=${createHash("md5").update(sha1).digest("hex")}`;
}
export const FUTU_URL = "https://news.futunn.com/news-site-api/main/get-flash-list?pageSize=50",
  EM_URL = "https://np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=200&req_trace=1710315450384",
  SINA_URL = "https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=20&zhibo_id=152&tag_id=0&dire=f&dpc=1&pagesize=20&type=1",
  THS_URL = "https://news.10jqka.com.cn/tapp/news/push/stock?page=1&tag=&track=website";

const OUTLETS: Readonly<Record<FlashId, string>> = { cls: "财联社", futu: "富途", em: "东方财富", sina: "新浪", ths: "同花顺" };
/** how much of 新浪's text names an item that has no id */
const SINA_HASHED = 80;

type Row = Record<string, unknown>;

/** the rows at `path` of an answer; null when the list is missing or not an array. A row that is not an object is left out */
function rowsAt(json: unknown, path: readonly string[]): Row[] | null {
  let at = json;
  for (const k of path) at = at !== null && typeof at === "object" ? (at as Row)[k] : undefined;
  return Array.isArray(at) ? at.filter((r): r is Row => r !== null && typeof r === "object" && !Array.isArray(r)) : null;
}

/** a row's own id when it is a positive whole number */
const ownId = (v: unknown): string | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? String(v) : null);

/** the id in 富途's link: the number after /flash/. Its links as recorded (2026-12-05) end in a slug of the title
 * (…/flash/1006582738/musk-i-am-unaware-of-…), which linkId would read */
function futuLinkId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let path: string;
  try {
    path = new URL(raw).pathname;
  } catch {
    return null;
  }
  return /^\/flash\/(\d{1,20})(?:\/|$)/.exec(path)?.[1] ?? null;
}

/** what a row gives its item; `id` names it from its title, and none of it is cleaned yet */
interface RowRead {
  time: string | null;
  title: unknown;
  text: unknown;
  id: (title: string) => string;
  url?: string | null;
  importance?: "high" | null;
}

/** a row as an item: its own title, else the stand-in of its text, then both made plain and bounded; null when its time does not read or
 * it makes no title */
function item(source: FlashId, r: RowRead): BusItemIn | null {
  if (r.time === null) return null;
  const own = plainText(r.title, TITLE_MAX);
  // the stand-in is read from the raw text: plain text has its line breaks folded away
  const title = own !== "" ? own : plainText(standInTitle(typeof r.text === "string" ? r.text : ""), TITLE_MAX);
  if (title === "") return null;
  const summary = plainText(r.text, SUMMARY_MAX);
  return {
    id: `${source}:${r.id(title)}`,
    source,
    outlet: OUTLETS[source],
    time: r.time,
    title,
    summary,
    url: r.url ?? null,
    symbols: source === "futu" ? tickerTags(`${title} ${summary}`) : [],
    lang: "zh",
    importance: r.importance ?? null,
  };
}

/** each row's item, the rows that do not read left out; null when the answer is not the feed's shape */
function parse(json: unknown, path: readonly string[], read: (row: Row) => BusItemIn | null): BusItemIn[] | null {
  const rows = rowsAt(json, path);
  if (rows === null) return null;
  const out: BusItemIn[] = [];
  for (const row of rows) {
    const it = read(row);
    if (it) out.push(it);
  }
  return out;
}

/** 财联社: `data.roll_data[]` — title, content, ctime (epoch s), level, shareurl; its own id, else a hash of ctime and the title */
export function parseCls(json: unknown): BusItemIn[] | null {
  return parse(json, ["data", "roll_data"], (row) =>
    item("cls", {
      time: epochIso(row.ctime),
      title: row.title,
      text: row.content,
      id: (title) => ownId(row.id) ?? hashId(String(row.ctime), title),
      url: httpsUrl(row.shareurl),
      importance: row.level === "A" || row.level === "B" ? "high" : null,
    }),
  );
}

/** 富途: `data.data.news[]` — title, content, time (epoch s), detailUrl; the id in the link, else a hash of time and the title */
export function parseFutu(json: unknown): BusItemIn[] | null {
  return parse(json, ["data", "data", "news"], (row) =>
    item("futu", {
      time: epochIso(row.time),
      title: row.title,
      text: row.content,
      id: (title) => futuLinkId(row.detailUrl) ?? hashId(String(row.time), title),
      url: httpsUrl(row.detailUrl),
    }),
  );
}

/** 东方财富: `data.fastNewsList[]` — title, summary, showTime (Beijing), code (the article's, in its link); the code, else a hash of
 * showTime and the title */
export function parseEm(json: unknown): BusItemIn[] | null {
  return parse(json, ["data", "fastNewsList"], (row) => {
    const code = typeof row.code === "string" && /^[A-Za-z0-9]{1,40}$/.test(row.code) ? row.code : null;
    return item("em", {
      time: beijingIso(row.showTime),
      title: row.title,
      text: row.summary,
      id: (title) => code ?? hashId(String(row.showTime), title),
      url: code === null ? null : `https://finance.eastmoney.com/a/${code}.html`,
    });
  });
}

/** 新浪: `result.data.feed.list[]` — create_time (Beijing), rich_text, and no title (its stand-in is the title); its own id, else a hash
 * of create_time and the text's first SINA_HASHED characters */
export function parseSina(json: unknown): BusItemIn[] | null {
  return parse(json, ["result", "data", "feed", "list"], (row) =>
    item("sina", {
      time: beijingIso(row.create_time),
      title: undefined,
      text: row.rich_text,
      id: () => ownId(row.id) ?? hashId(String(row.create_time), plainText(row.rich_text, SINA_HASHED)),
    }),
  );
}

/** a row's own id when it is a string of digits (同花顺 writes its ids as strings) */
const digitsId = (v: unknown): string | null => (typeof v === "string" && /^\d{1,20}$/.test(v) ? v : null);

/** 同花顺: `data.list[]` — id, title, digest, rtime (epoch s), url; its own id, else the id in the link, else a hash of rtime and the
 * title */
export function parseThs(json: unknown): BusItemIn[] | null {
  return parse(json, ["data", "list"], (row) =>
    item("ths", {
      time: epochIso(row.rtime),
      title: row.title,
      text: row.digest,
      id: (title) => digitsId(row.id) ?? linkId(row.url) ?? hashId(String(row.rtime), title),
      url: httpsUrl(row.url),
    }),
  );
}

// ---- the readers: each feed polled for the bus ------------------------------------------------------------------------------------

/** the five feeds' hosts and no other: the readers' own guard (flashHosts), apart from PUBLIC_HOSTS and the local guard */
export const FLASH_HOSTS: readonly string[] = ["www.cls.cn", "news.futunn.com", "np-weblist.eastmoney.com", "zhibo.sina.com.cn", "news.10jqka.com.cn"];
/** a feed is polled every FLASH_EVERY_MS, the k-th first k × FLASH_STAGGER_MS after its start; an ask has FLASH_TIMEOUT_MS to answer, in
 * at most FLASH_MAX_BYTES */
export const FLASH_EVERY_MS = 60_000,
  FLASH_STAGGER_MS = 12_000,
  FLASH_TIMEOUT_MS = 8_000,
  FLASH_MAX_BYTES = 2_097_152;

/** a reader's reason when its last poll did not end ok */
export const FLASH_WORDS: Readonly<{
  paused(status: number): string;
  status(status: number): string;
  timeout: string;
  tooLarge: string;
  unreachable: string;
  unreadable: string;
}> = {
  paused: (status) => `paused for ${PAUSE_MS / 60_000} minutes after HTTP ${status}`,
  status: (status) => `HTTP ${status}`,
  timeout: `no answer in ${FLASH_TIMEOUT_MS / 1_000} seconds`,
  tooLarge: `answered more than ${FLASH_MAX_BYTES / 1_048_576} MiB`,
  unreachable: "could not be reached",
  unreadable: "answered in a way this could not read",
};

/** a feed as its reader asks it: its outlet, its rate line, its request as of a time, and its parser */
export interface FlashFeed {
  id: FlashId;
  outlet: string;
  lane: HistoryHost;
  url(nowMs: number): string;
  headers: Record<string, string>;
  parse(json: unknown): BusItemIn[] | null;
}

// AKShare's request headers for a feed: its user-agent, and any type accepted
const headersOf = (userAgent: string): Record<string, string> => ({ accept: "*/*", "user-agent": userAgent });

/** the five feeds, in the order their readers are staggered */
export const FLASH_FEEDS: readonly FlashFeed[] = [
  { id: "cls", outlet: OUTLETS.cls, lane: "news-cls", url: clsUrl, headers: headersOf(FLASH_UA), parse: parseCls },
  { id: "futu", outlet: OUTLETS.futu, lane: "news-futu", url: () => FUTU_URL, headers: headersOf(FUTU_UA), parse: parseFutu },
  { id: "em", outlet: OUTLETS.em, lane: "news-em", url: () => EM_URL, headers: headersOf(FLASH_UA), parse: parseEm },
  { id: "sina", outlet: OUTLETS.sina, lane: "news-sina", url: () => SINA_URL, headers: headersOf(FLASH_UA), parse: parseSina },
  { id: "ths", outlet: OUTLETS.ths, lane: "news-ths", url: () => THS_URL, headers: headersOf(FLASH_UA), parse: parseThs },
];

/** `http` limited to FLASH_HOSTS (https, the default port, no user), a GET with no body (a body throws, and nothing is sent), and polite:
 * a host that answers 403, 429 or a redirect is paused PAUSE_MS for every reader over this guard (politeHosts), an ask of it throwing
 * "paused" meanwhile */
export function flashHosts(http: CnHttp, o: { clock?: () => number } = {}): CnHttp {
  const polite = politeHosts(http, FLASH_HOSTS, o);
  return async (url, init) => {
    if (init.body !== undefined) throw new Error("a request with a body is not sent: the flash feeds are read with a GET only");
    return polite(url, init);
  };
}

/** how a poll ended: the feed's items, or the reason it gave none */
type Polled = { items: BusItemIn[] } | { reason: string };

/** ONE FEED'S READER over `http` (the guard, flashHosts). Its start says NOT_READ_YET and polls `offsetMs` later, then every `everyMs`
 * from that first poll; its stop clears both timers. A poll waits its turn in the feed's line, asks (once more after a timeout or a
 * network error), parses a 200 as UTF-8 JSON in the feed's shape and hands the items on: once the sink has taken them the state is ok,
 * `lastOkAt` the poll's end. Anything else leaves the state unavailable, with FLASH_WORDS' reason and the last `lastOkAt`. A redirect or
 * any 4xx holds the reader PAUSE_MS, whichever start the poll was of; after SLOW_AFTER polls in a row that did not end ok it asks once
 * every PAUSE_MS until one does. A tick held by either asks nothing and says the words of the poll that held it; the hold and the count
 * outlive a stop and a start. One poll at a time: a tick that finds the last poll still out does nothing, and a poll of an earlier start
 * (one that ends after a stop) changes nothing but a hold. Never throws, never logs. */
export function flashReader(feed: FlashFeed, http: CnHttp, o: { pace: Pace; clock: () => number; everyMs: number; offsetMs: number }): NewsReader {
  const id = feed.id;
  /** the last poll that ended ok, kept for the reader's life: a later failure or start still says it */
  let lastOkAt: string | undefined;
  const unavailable = (reason: string): SourceState => ({ id, state: "unavailable", reason, ...(lastOkAt !== undefined ? { lastOkAt } : {}) });
  let state = unavailable(NOT_READ_YET);
  /** how many polls in a row did not end ok */
  let failures = 0;
  /** a failure's words as the state says them: slowed, they say so */
  const said = (words: string): string => (failures >= SLOW_AFTER ? slowedWords(words, PAUSE_MS) : words);
  /** nothing is asked before `quietUntil`, held by a redirect's or a 4xx's pause or by the slow-down, with the words of the poll that held
   * it */
  let quietUntil = 0;
  let quietFor = "";
  const hold = (words: string): void => {
    quietUntil = Math.max(quietUntil, o.clock() + PAUSE_MS);
    quietFor = words;
  };
  /** the reason the feed's last redirect or 4xx gave: what a poll says should the guard still hold the host */
  let pausedFor: string | undefined;
  /** which start the timers and the poll out belong to: a stop or a start moves it on */
  let run = 0;
  let out = false;
  let first: ReturnType<typeof setTimeout> | undefined;
  let every: ReturnType<typeof setInterval> | undefined;

  const ask = async (): Promise<Polled> => {
    try {
      await o.pace(feed.lane);
      const reply = await retryOnce(() => http(feed.url(o.clock()), { timeoutMs: FLASH_TIMEOUT_MS, maxBytes: FLASH_MAX_BYTES, headers: feed.headers }));
      // a redirect or any 4xx holds the reader (the guard pauses the host too after a 403, a 429 or a redirect), whichever start asked
      if (reply.status >= 300 && reply.status < 500) {
        pausedFor = FLASH_WORDS.paused(reply.status);
        hold(pausedFor);
        return { reason: pausedFor };
      }
      if (reply.status !== 200) return { reason: FLASH_WORDS.status(reply.status) };
      let items: BusItemIn[] | null;
      try {
        items = feed.parse(JSON.parse(new TextDecoder("utf-8").decode(reply.bytes)));
      } catch {
        items = null;
      }
      return items === null ? { reason: FLASH_WORDS.unreadable } : { items };
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      if (message === "paused" && pausedFor !== undefined) return { reason: pausedFor };
      if (message === "timeout") return { reason: FLASH_WORDS.timeout };
      if (message === "too-large") return { reason: FLASH_WORDS.tooLarge };
      return { reason: FLASH_WORDS.unreachable };
    }
  };

  const poll = async (mine: number, sink: (items: BusItemIn[]) => void): Promise<void> => {
    if (out) return;
    // held: nothing is asked, and the state says what holds it (a start's first tick included)
    if (o.clock() < quietUntil) {
      state = unavailable(said(quietFor));
      return;
    }
    out = true;
    try {
      const polled = await ask();
      if (mine !== run) return;
      if ("reason" in polled) {
        failures++;
        if (failures >= SLOW_AFTER) hold(polled.reason);
        state = unavailable(said(polled.reason));
        return;
      }
      sink(polled.items);
      failures = 0;
      lastOkAt = new Date(o.clock()).toISOString();
      state = { id, state: "ok", lastOkAt };
    } catch {
      // only the bus's sink can throw here: the bus contains a reader's start, stop and state, not its sink, so the throw stops here (a
      // rejection left to a timer would end the Market), and the state does not say the items were taken
    } finally {
      out = false;
    }
  };

  const halt = (): void => {
    if (first) clearTimeout(first);
    if (every) clearInterval(every);
    first = undefined;
    every = undefined;
  };

  return {
    id,
    start(sink) {
      halt();
      const mine = ++run;
      state = unavailable(NOT_READ_YET);
      const tick = (): void => void poll(mine, sink);
      first = setTimeout(() => {
        first = undefined;
        every = setInterval(tick, o.everyMs);
        every.unref?.();
        tick();
      }, o.offsetMs);
      first.unref?.();
    },
    stop() {
      run++;
      halt();
    },
    state: () => state,
  };
}

export interface FlashDeps { http?: CnHttp; pace?: Pace; clock?: () => number; everyMs?: number; staggerMs?: number }
/** the five readers over ONE flashHosts guard (deps.http, by default realCnHttp), each in its feed's line (deps.pace, by default the
 * process's: hostLane), the k-th's first poll k × staggerMs after its start */
export function flashReaders(deps: FlashDeps = {}): NewsReader[] {
  const clock = deps.clock ?? (() => Date.now());
  const http = flashHosts(deps.http ?? realCnHttp, { clock });
  const pace = deps.pace ?? hostLane;
  const everyMs = deps.everyMs ?? FLASH_EVERY_MS;
  const staggerMs = deps.staggerMs ?? FLASH_STAGGER_MS;
  return FLASH_FEEDS.map((feed, k) => flashReader(feed, http, { pace, clock, everyMs, offsetMs: k * staggerMs }));
}
