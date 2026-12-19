/** FINNHUB'S NEWS: market-wide news (`/news?category=general`, after the highest id already read) and each followed US share's company
 * news (`/company-news`, over the last two UTC dates), asked of api.finnhub.io with the key in its X-Finnhub-Token header, never in a URL
 * (spec 2026-12-04-followed-company-news-design.md §4 "Finnhub", §5.2: general every 60 s, each symbol every 3 minutes, at most 30 asks a
 * minute in all); one article as a bus item (finnhubItem); one answer as its items (parseFinnhub); and the reader that asks them for the bus
 * (finnhubReader). The fields are finnhub-python 2.4.30's, read by the spec and not yet seen in a live answer: `category`, `datetime` (unix
 * seconds), `headline`, `id`, `image`, `related`, `source`, `summary`, `url`.
 *
 * Every field Finnhub writes is outside text: a headline and a summary become plain text of a bounded length (news-text.ts plainText), a
 * link is kept only when it is https, symbols only when they are US tickers, an id only when it is a positive whole number (or a string of
 * its digits), a time only when it is whole epoch seconds. An article whose id, headline or time does not read is no item; an answer that
 * is not a list, or whose articles all fail to read, is null; nothing here throws. `category` and `image` are never read. A company
 * answer's items take their ids in a space of their own (`finnhub:c<id>`, general news's being `finnhub:<id>`): the two endpoints' ids are
 * not known to be one sequence, and the face's title rule folds a story that comes by both.
 *
 * THE READER ticks at its start and every FINNHUB_TICK_MS, and a tick asks at most one thing: general news when it is due, else the
 * followed share asked longest ago once it is due, a share never asked first. So at most 15 reads a minute, and 30 asks with their one
 * retry each, which the `finnhub` lane (history.ts), waited in before every ask, also holds. One share never takes the source down: a
 * share's own failure holds or marks that share only, and the source's word follows general news (general news is on every plan). The key
 * is refused (news-keys.ts credentialHold, until the New York date changes) by a 401 on any ask or a 403 on general news; a 403 on a
 * share's company news holds that share until the New York date changes, and when that share's last answer was a 403 too, every other
 * share whose last answer was one is held for that date as well, unasked. A 429, a redirect, any 4xx on general news, and a 403 on
 * anything (the keyed guard pauses the host after one) hold the whole reader a quarter of an hour, as the guard holds the host; another 4xx
 * on a share holds that share a quarter of an hour; after SLOW_AFTER general reads in a row that did not end ok it asks once a quarter of
 * an hour until one does. Never throws, never logs: the bus logs a change of its word. */
import type { CnHttp } from "./cn-http.ts";
import { hostLane, type Pace } from "./history.ts";
import { PAUSE_MS, retryOnce } from "./local-http.ts";
import { NOT_READ_YET, SLOW_AFTER, slowedWords, type BusItemIn, type NewsReader, type SourceState } from "./news-bus.ts";
import { FLASH_MAX_BYTES, FLASH_TIMEOUT_MS, FLASH_WORDS } from "./news-flash.ts";
import { credentialHold, etDay, keyedHosts, withoutKeys } from "./news-keys.ts";
import { epochIso, httpsUrl, NEWS_US_TICKER, plainText, SUMMARY_MAX, TITLE_MAX } from "./news-text.ts";

/** Finnhub's one host, behind the keyed guard (news-keys.ts keyedHosts) */
export const FINNHUB_HOSTS: readonly string[] = ["api.finnhub.io"];
export const FINNHUB_BASE = "https://api.finnhub.io/api/v1";
/** the header the key goes in: the only place it goes */
export const FINNHUB_KEY_HEADER = "X-Finnhub-Token";
/** general news every FINNHUB_GENERAL_MS, a followed share every FINNHUB_SYMBOL_MS, at most one ask every FINNHUB_TICK_MS */
export const FINNHUB_GENERAL_MS = 60_000,
  FINNHUB_SYMBOL_MS = 180_000,
  FINNHUB_TICK_MS = 4_000;

const OUTLET = "Finnhub";
/** the most of Finnhub's `source` an outlet keeps, in code points */
const SOURCE_MAX = 40;
/** the most US tickers an item carries (the bus keeps no more), and the most of `related`'s comma-separated fields read */
const SYMBOLS_MOST = 20;
const RELATED_READ = 100;
const DAY_MS = 86_400_000;

type Fields = Record<string, unknown>;
/** an object's fields; null for anything else (an array included) */
const fieldsOf = (v: unknown): Fields | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : null);

/** a positive whole number, as an id or a minId */
const positiveId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
/** a string id: 1 to 20 digits, the first not 0 */
const DIGITS_ID = /^[1-9]\d{0,19}$/;
/** an article's own id: a positive safe integer, or a string of 1 to 20 digits that names one (DIGITS_ID); else null */
const articleId = (v: unknown): string | null => (positiveId(v) ? String(v) : typeof v === "string" && DIGITS_ID.test(v) ? v : null);
/** the prefix of a company item's own id, after `finnhub:`: the two endpoints' ids are not known to be one sequence */
const COMPANY_ID = "c";

/** market-wide news, only that after `minId` when it is a positive whole number. No key: it goes in FINNHUB_KEY_HEADER */
export function finnhubGeneralUrl(minId: number | null): string {
  return `${FINNHUB_BASE}/news?category=general${positiveId(minId) ? `&minId=${minId}` : ""}`;
}

/** `symbol`'s company news: from = the UTC date a day before now, to = now's: the bus's whole day, whatever zone Finnhub reads them in. No
 * key */
export function finnhubCompanyUrl(symbol: string, nowMs: number): string {
  const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
  return `${FINNHUB_BASE}/company-news?${new URLSearchParams({ symbol, from: day(nowMs - DAY_MS), to: day(nowMs) }).toString()}`;
}

/** what an ask of `url` sends: the URL as it is, and the key in FINNHUB_KEY_HEADER */
export function finnhubAsk(url: string, key: string): { url: string; headers: Record<string, string> } {
  return { url, headers: { [FINNHUB_KEY_HEADER]: key } };
}

/** the combining marks that draw a slash or a bar over a letter (combining tilde overlay to long solidus overlay, U+0334 to U+0338; the
 * long and the short vertical line overlays, U+20D2 and U+20D3; the reverse solidus overlay, U+20E5; the double vertical stroke overlay,
 * U+20E6; the long double solidus overlay, U+20EB): dropped from a source's name */
const OVERLAYS: ReadonlySet<number> = new Set([0x334, 0x335, 0x336, 0x337, 0x338, 0x20d2, 0x20d3, 0x20e5, 0x20e6, 0x20eb]);
/** letters that look like the face's separators (the Latin letter sinological dot, the Canadian syllabics final middle dot, the Latin
 * letter dental click): a space in a source's name */
const SEPARATOR_LIKE: ReadonlySet<number> = new Set([0xa78f, 0x1427, 0x1c0]);
/** what a source's name keeps as it is: a letter, a mark, a digit, a space, or one of . , ' & ( ) + - */
const NAME_CHAR = /^[\p{L}\p{M}\p{N} .,'&()+-]$/u;

/** Finnhub's `source` as an outlet's name: plain text; then an overlay mark dropped, and a separator-like letter or anything NAME_CHAR
 * does not keep a space; then at most SOURCE_MAX code points. So it holds no slash, no middle dot or look-alike, no line break that would
 * read as the face's own separators, and no `;` or `<` that the bus's own plain text could read as an entity or a tag again */
function sourceName(raw: unknown): string {
  const kept = Array.from(plainText(raw, TITLE_MAX), (c) => {
    const cp = c.codePointAt(0)!;
    if (OVERLAYS.has(cp)) return "";
    return SEPARATOR_LIKE.has(cp) || !NAME_CHAR.test(c) ? " " : c;
  });
  const words = kept.join("").replace(/ +/g, " ").trim();
  return Array.from(words).slice(0, SOURCE_MAX).join("").trimEnd();
}

/** the share asked (first), then the US tickers in `related` (comma-separated, each trimmed and upper-cased), each once, at most
 * SYMBOLS_MOST */
function symbolsOf(related: unknown, asked: string | undefined): string[] {
  const out = new Set<string>();
  const add = (s: string): void => {
    const t = s.trim().toUpperCase();
    if (out.size < SYMBOLS_MOST && NEWS_US_TICKER.test(t)) out.add(t);
  };
  if (asked !== undefined) add(asked);
  if (typeof related === "string") for (const s of related.split(",", RELATED_READ)) add(s);
  return [...out];
}

/** one article as a bus item: `finnhub:<id>` for general news, `finnhub:c<id>` for a share's company news (an answer `asked` for a
 * share), `datetime` as ISO UTC, `Finnhub/<source>` (or `Finnhub` with no source), the headline and the summary as plain text, the link
 * when it is https, the US tickers of `related` and the share `asked` for (company news is that share's own answer); null when its id,
 * headline or datetime does not read */
export function finnhubItem(raw: unknown, asked?: string): BusItemIn | null {
  const a = fieldsOf(raw);
  const own = a === null ? null : articleId(a.id);
  if (a === null || own === null) return null;
  const time = epochIso(a.datetime);
  const title = plainText(a.headline, TITLE_MAX);
  if (time === null || title === "") return null;
  const source = sourceName(a.source);
  return {
    id: `finnhub:${asked === undefined ? "" : COMPANY_ID}${own}`,
    source: "finnhub",
    outlet: source === "" ? OUTLET : `${OUTLET}/${source}`,
    time,
    title,
    summary: plainText(a.summary, SUMMARY_MAX),
    url: httpsUrl(a.url),
    symbols: symbolsOf(a.related, asked),
    lang: "en",
    importance: null,
  };
}

/** one answer (a list of articles): those that read, in its order; null when it is not a list, or a list none of whose articles reads */
export function parseFinnhub(json: unknown, asked?: string): BusItemIn[] | null {
  if (!Array.isArray(json)) return null;
  const out: BusItemIn[] = [];
  for (const raw of json as unknown[]) {
    const it = finnhubItem(raw, asked);
    if (it) out.push(it);
  }
  return json.length > 0 && out.length === 0 ? null : out;
}

export interface FinnhubDeps { key: string; http: CnHttp; pace?: Pace; clock?: () => number }

/** a share's words after its company news answered 403 (believed to be data outside the plan, not the key): held until the New York
 * date changes */
const SHARE_403 = "HTTP 403 for its company news; asked again on the next New York day";

/** how an ask ended: the answer's items, the words of a failure (with the other shares a share's 403 held unasked), or the key refused (the
 * hold says it, and no word is kept) */
type Asked = { items: BusItemIn[] } | { reason: string; alsoHeld?: readonly string[] } | { refused: true };
/** a share's own hold: until a time (a 4xx), or for a New York date (a 403) */
type ShareHold = { until: number } | { day: string };

/** THE READER over `d.http` wrapped in keyedHosts(http, FINNHUB_HOSTS), each ask in Finnhub's lane (`d.pace`, by default the process's:
 * hostLane). Its start says NOT_READ_YET and ticks at once, then every FINNHUB_TICK_MS; its stop clears the tick. A tick that finds an ask
 * out, the key refused, the reader held or nothing due asks nothing. Else it asks general news when it was never asked or
 * FINNHUB_GENERAL_MS has passed since (after `minId`, the highest id general answers carried); else the followed share asked longest ago
 * once FINNHUB_SYMBOL_MS has passed and it is not held, a share never asked first, in `followed()`'s order. A share no longer followed is
 * forgotten once FINNHUB_SYMBOL_MS has passed since its last ask, so a followed list that flickers never moves it up. An ask waits its turn
 * in the lane, is asked once more (in the lane again) after a timeout or a network error, and reads a 200 as UTF-8 JSON: its items, with no
 * key left in them (withoutKeys), go to the sink, then that read ended ok and `lastOkAt` is its end. When a general ask that carried a
 * `minId` comes back with no item, `minId` is forgotten: the next general ask is the plain latest page (the bus drops the repeats).
 *
 * How a read ends: a 401 on any ask, or a 403 on general news, refuses the key until the New York date changes (a 403 also holds the reader
 * a quarter of an hour, as the guard holds the host after one). A 403 on a share's company news holds that share until the New York date
 * changes, and the reader a quarter of an hour (the guard's); when that share's last company answer was a 403 too (a night after the
 * first), every other share whose last company answer was a 403 is held for that date without an ask, and ends in this start as that
 * share does, so the plan's refusal costs one quarter of an hour a night, not one a share (any other answer of a share, or a share
 * forgotten, forgets its 403). A 429 or a redirect holds the reader PAUSE_MS; any other 4xx holds the reader
 * on general news, that share alone on company news. Anything else is that read's failure, in FLASH_WORDS' words: general news's count
 * towards the slow-down (after SLOW_AFTER general reads in a row not ok it asks once every PAUSE_MS until one is), a share's only that
 * share's.
 *
 * The state: `refused`, with the hold's reason, whenever the key's refusal holds as it is asked (right after it, after a start, across a
 * stop); else, while the reader is held, unavailable in the words of the read that held it; else general news's: not read yet in this
 * start, its failure's words, or ok. With general news ok, the followed shares read in this start count: unavailable only when every
 * followed share's last read failed, else ok, with `<k> of <n> symbols not read: <the latest failure's words>` while some did; `lastOkAt`
 * throughout. A refusal leaves no word behind: from 00:00 New York time the state is what it was before it. The holds, the count, `minId`,
 * the shares whose last answer was a 403 and when each was last asked outlive a stop and a start; general news's and the shares' outcomes
 * are a start's. A read of an earlier
 * start (one that ends after a stop) changes nothing but a hold. Never throws, never logs */
export function finnhubReader(d: FinnhubDeps): NewsReader {
  const id = "finnhub";
  const key = d.key;
  const clock = d.clock ?? (() => Date.now());
  const http = keyedHosts(d.http, FINNHUB_HOSTS, { clock });
  const pace = d.pace ?? hostLane;
  const refusal = credentialHold("Finnhub", clock);

  /** the last read that ended ok, kept for the reader's life: a later failure or start still says it */
  let lastOkAt: string | undefined;
  const since = (): { lastOkAt?: string } => (lastOkAt !== undefined ? { lastOkAt } : {});
  const unavailable = (reason: string): SourceState => ({ id, state: "unavailable", reason, ...since() });
  /** `refused`, with the hold's reason, while the key is refused; else undefined. No outcome kept below ever holds a refusal */
  const refused = (): SourceState | undefined => {
    const reason = refusal.reason();
    return reason === undefined ? undefined : { id, state: "refused", reason, ...since() };
  };
  /** how many general reads in a row did not end ok */
  let failures = 0;
  /** a general failure's words as the state says them: slowed, they say so */
  const said = (words: string): string => (failures >= SLOW_AFTER ? slowedWords(words, PAUSE_MS) : words);
  /** nothing is asked before `quietUntil`, held by a pause or by the slow-down, with the words of the read that held it */
  let quietUntil = 0;
  let quietFor = "";
  const hold = (words: string): void => {
    quietUntil = Math.max(quietUntil, clock() + PAUSE_MS);
    quietFor = words;
  };
  /** the words of the last pause of the whole reader: what a read says should the guard still hold the host */
  let pausedFor: string | undefined;
  const pauseAll = (status: number): void => {
    pausedFor = FLASH_WORDS.paused(status);
    hold(pausedFor);
  };
  /** each share held on its own, by a 4xx for a quarter of an hour or by a 403 for its New York date */
  const shareHolds = new Map<string, ShareHold>();
  const holding = (h: ShareHold, now: number): boolean => ("until" in h ? now < h.until : etDay(now) === h.day);
  /** the shares whose last company answer was a 403: when one of them answers 403 again, the others are held for that New York date
   * without an ask, so the plan's refusal costs one quarter of an hour a night, not one a share */
  const refused403 = new Set<string>();
  /** the highest id general news has carried and the sink has taken */
  let minId: number | null = null;
  /** when general news was last asked, and each share */
  let generalAt: number | undefined;
  const symbolAt = new Map<string, number>();
  /** this start's outcomes: general news's (undefined: not read; null: ok; else its failure's words), and each followed share's last read
   * (null or its failure's words), the latest last */
  let general: string | null | undefined;
  const ended = new Map<string, string | null>();
  const end = (symbol: string, words: string | null): void => {
    ended.delete(symbol);
    ended.set(symbol, words);
  };
  /** the followed shares of the last start */
  let following: (() => readonly string[]) | undefined;
  /** which start the tick and the read out belong to: a stop or a start moves it on */
  let run = 0;
  let out = false;
  let every: ReturnType<typeof setInterval> | undefined;

  /** the followed shares that are US tickers, each once */
  const shares = (followed: readonly string[]): string[] => [...new Set(followed.filter((s) => typeof s === "string" && NEWS_US_TICKER.test(s)))];

  /** what to ask now: general news when due, else the share due and not held that was asked longest ago (one never asked first);
   * undefined for nothing */
  const due = (followed: readonly string[], now: number): { symbol?: string } | undefined => {
    if (generalAt === undefined || now - generalAt >= FINNHUB_GENERAL_MS) return {};
    const symbols = shares(followed);
    for (const [s, at] of symbolAt)
      if (!symbols.includes(s) && now - at >= FINNHUB_SYMBOL_MS) {
        symbolAt.delete(s);
        refused403.delete(s);
      }
    for (const s of ended.keys()) if (!symbols.includes(s)) ended.delete(s);
    for (const [s, h] of shareHolds) if (!holding(h, now)) shareHolds.delete(s);
    let pick: string | undefined;
    let pickAt = Infinity;
    for (const s of symbols) {
      if (shareHolds.has(s)) continue;
      const at = symbolAt.get(s);
      if (at === undefined) return { symbol: s };
      if (now - at >= FINNHUB_SYMBOL_MS && at < pickAt) {
        pick = s;
        pickAt = at;
      }
    }
    return pick === undefined ? undefined : { symbol: pick };
  };

  const ask = async (symbol: string | undefined): Promise<Asked> => {
    try {
      // each ask waits its turn in the lane, the retry too, so the lane itself holds the thirty a minute
      const reply = await retryOnce(async () => {
        await pace("finnhub");
        const a = finnhubAsk(symbol === undefined ? finnhubGeneralUrl(minId) : finnhubCompanyUrl(symbol, clock()), key);
        return http(a.url, { timeoutMs: FLASH_TIMEOUT_MS, maxBytes: FLASH_MAX_BYTES, headers: { accept: "application/json", ...a.headers } });
      });
      const status = reply.status;
      // a share's answer other than a 403 forgets its last one
      if (symbol !== undefined && status !== 403) refused403.delete(symbol);
      // a refusal and a hold hold whichever start asked. The guard pauses the host a quarter of an hour after a 403, a 429 or a redirect,
      // and the reader holds itself as long
      if (status === 401 || (status === 403 && symbol === undefined)) {
        refusal.refuse(status);
        if (status === 403) pauseAll(status);
        return { refused: true };
      }
      if (status === 403 && symbol !== undefined) {
        const now = clock();
        const day = etDay(now);
        // its last answer a 403 too: the others whose last answer was one are held for this date as well, unasked
        const alsoHeld = refused403.has(symbol) ? [...refused403].filter((s) => s !== symbol && !holding(shareHolds.get(s) ?? { until: 0 }, now)) : [];
        for (const s of [symbol, ...alsoHeld]) shareHolds.set(s, { day });
        refused403.add(symbol);
        pauseAll(status);
        return { reason: SHARE_403, alsoHeld };
      }
      if (status === 429 || (status >= 300 && status < 400) || (status >= 400 && status < 500 && symbol === undefined)) {
        pauseAll(status);
        return { reason: FLASH_WORDS.paused(status) };
      }
      if (status >= 400 && status < 500 && symbol !== undefined) {
        shareHolds.set(symbol, { until: clock() + PAUSE_MS });
        return { reason: FLASH_WORDS.paused(status) };
      }
      if (status !== 200) return { reason: FLASH_WORDS.status(status) };
      let items: BusItemIn[] | null;
      try {
        items = parseFinnhub(JSON.parse(new TextDecoder("utf-8").decode(reply.bytes)), symbol);
      } catch {
        items = null;
      }
      return items === null ? { reason: FLASH_WORDS.unreadable } : { items };
    } catch (e) {
      // the words are the reader's own: an error's message is never kept
      const message = e instanceof Error ? e.message : "";
      if (message === "paused" && pausedFor !== undefined) return { reason: pausedFor };
      if (message === "timeout") return { reason: FLASH_WORDS.timeout };
      if (message === "too-large") return { reason: FLASH_WORDS.tooLarge };
      return { reason: FLASH_WORDS.unreachable };
    }
  };

  const read = async (mine: number, symbol: string | undefined, sink: (items: BusItemIn[]) => void): Promise<void> => {
    out = true;
    try {
      const carried = minId !== null;
      const asked = await ask(symbol);
      if (mine !== run) return;
      // a refusal: the hold says it while it holds, and no outcome keeps its words
      if ("refused" in asked) return;
      if ("reason" in asked) {
        if (symbol !== undefined) {
          // the shares its 403 held unasked end as it does, said in this start's count as their own 403 would have been
          for (const s of asked.alsoHeld ?? []) end(s, asked.reason);
          return end(symbol, asked.reason);
        }
        failures++;
        if (failures >= SLOW_AFTER) hold(asked.reason);
        general = asked.reason;
        return;
      }
      sink(withoutKeys(asked.items, [key]));
      if (symbol === undefined) {
        // once the sink has taken them: the highest safe id general news carried; none at all after a `minId`, and `minId` is forgotten
        if (carried && asked.items.length === 0) minId = null;
        for (const it of asked.items) {
          const n = Number(it.id.slice(`${id}:`.length));
          if (Number.isSafeInteger(n) && n > 0 && (minId === null || n > minId)) minId = n;
        }
        failures = 0;
        general = null;
      } else end(symbol, null);
      lastOkAt = new Date(clock()).toISOString();
    } catch {
      // only the bus's sink can throw here: the bus contains a reader's start, stop and state, not its sink, so the throw stops here (a
      // rejection left to a timer would end the Market), and the state does not say the items were taken
    } finally {
      out = false;
    }
  };

  const tick = (mine: number, sink: (items: BusItemIn[]) => void, followed: () => readonly string[]): void => {
    const now = clock();
    if (out || refusal.held() || now < quietUntil) return;
    const next = due(followed(), now);
    if (next === undefined) return;
    if (next.symbol === undefined) generalAt = now;
    else symbolAt.set(next.symbol, now);
    void read(mine, next.symbol, sink);
  };

  const halt = (): void => {
    if (every) clearInterval(every);
    every = undefined;
  };

  return {
    id,
    start(sink, followed) {
      halt();
      const mine = ++run;
      general = undefined;
      ended.clear();
      following = followed;
      every = setInterval(() => tick(mine, sink, followed), FINNHUB_TICK_MS);
      every.unref?.();
      tick(mine, sink, followed);
    },
    stop() {
      run++;
      halt();
    },
    state() {
      // the hold is asked each time: `refused` while it holds, whatever ended last, and not a moment after the New York date changes
      const held = refused();
      if (held) return held;
      if (clock() < quietUntil) return unavailable(said(quietFor));
      if (general === undefined) return unavailable(NOT_READ_YET);
      if (general !== null) return unavailable(said(general));
      // general news is ok: the followed shares read in this start count, the latest failure's words said
      const followed = shares(following?.() ?? []);
      const readThisStart = followed.filter((s) => ended.has(s));
      const failing = [...ended].filter(([s, words]) => words !== null && followed.includes(s));
      const last = failing.at(-1);
      if (last === undefined) return { id, state: "ok", ...since() };
      const words = `${failing.length} of ${readThisStart.length} symbols not read: ${last[1]}`;
      if (failing.length === followed.length) return unavailable(words);
      return { id, state: "ok", reason: words, ...since() };
    },
  };
}
