/** FINNHUB'S NEWS: market-wide news (`/news?category=general`, after the highest id already read) and each followed US share's company
 * news (`/company-news`, over the last two UTC dates), asked of api.finnhub.io with the key in its X-Finnhub-Token header, never in a URL
 * (spec 2026-12-04-followed-company-news-design.md §4 "Finnhub", §5.2: general every 60 s, each symbol every 3 minutes, at most 30 asks a
 * minute in all); one article as a bus item (finnhubItem); one answer as its items (parseFinnhub); and the reader that asks them for the bus
 * (finnhubReader). The fields are finnhub-python 2.4.30's, read by the spec and not yet seen in a live answer: `category`, `datetime` (unix
 * seconds), `headline`, `id`, `image`, `related`, `source`, `summary`, `url`.
 *
 * Every field Finnhub writes is outside text: a headline and a summary become plain text of a bounded length (news-text.ts plainText), a
 * link is kept only when it is https, symbols only when they are US tickers, an id only when it is a positive whole number, a time only
 * when it is whole epoch seconds. An article whose id, headline or time does not read is no item; an answer that is not a list is null;
 * nothing here throws. `category` and `image` are never read.
 *
 * THE READER ticks at its start and every FINNHUB_TICK_MS, and a tick asks at most one thing: general news when it is due, else the
 * followed share asked longest ago once it is due, a share never asked first. So at most 15 reads a minute, 30 asks with their one retry
 * each, which the `finnhub` lane (history.ts) also holds. Its failure rules are the flash readers' (news-flash.ts): a 401 or a 403 is a
 * refusal of the key, held until the New York date changes (news-keys.ts credentialHold); a 403, a 429, a redirect or any other 4xx holds
 * the reader a quarter of an hour, as the keyed guard holds the host; after SLOW_AFTER reads in a row that did not end ok it asks once a
 * quarter of an hour until one does. Never throws, never logs: the bus logs a change of its word. */
import type { CnHttp } from "./cn-http.ts";
import { hostLane, type Pace } from "./history.ts";
import { PAUSE_MS, retryOnce } from "./local-http.ts";
import { NOT_READ_YET, SLOW_AFTER, slowedWords, type BusItemIn, type NewsReader, type SourceState } from "./news-bus.ts";
import { FLASH_MAX_BYTES, FLASH_TIMEOUT_MS, FLASH_WORDS } from "./news-flash.ts";
import { credentialHold, KEYED_WORDS, keyedHosts, withoutKeys } from "./news-keys.ts";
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

/** Finnhub's `source` as an outlet's name: plain text, then anything but a letter, a mark, a digit, a space or one of . , ' & ( ) + - a
 * space, then at most SOURCE_MAX code points. So it holds no slash, no middle dot or look-alike, no line break that would read as the face's
 * own separators, and no `;` or `<` that the bus's own plain text could read as an entity or a tag again */
function sourceName(raw: unknown): string {
  const words = plainText(raw, TITLE_MAX)
    .replace(/[^\p{L}\p{M}\p{N} .,'&()+-]/gu, " ")
    .replace(/ +/g, " ")
    .trim();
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

/** one article as a bus item: `finnhub:<id>`, `datetime` as ISO UTC, `Finnhub/<source>` (or `Finnhub` with no source), the headline and
 * the summary as plain text, the link when it is https, the US tickers of `related` and the share `asked` for (company news is that share's
 * own answer); null when its id, headline or datetime does not read */
export function finnhubItem(raw: unknown, asked?: string): BusItemIn | null {
  const a = fieldsOf(raw);
  if (a === null || !positiveId(a.id)) return null;
  const time = epochIso(a.datetime);
  const title = plainText(a.headline, TITLE_MAX);
  if (time === null || title === "") return null;
  const source = sourceName(a.source);
  return {
    id: `finnhub:${a.id}`,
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

/** one answer (a list of articles): those that read, in its order; null when it is not a list */
export function parseFinnhub(json: unknown, asked?: string): BusItemIn[] | null {
  if (!Array.isArray(json)) return null;
  const out: BusItemIn[] = [];
  for (const raw of json as unknown[]) {
    const it = finnhubItem(raw, asked);
    if (it) out.push(it);
  }
  return out;
}

export interface FinnhubDeps { key: string; http: CnHttp; pace?: Pace; clock?: () => number }

/** how an ask ended: the answer's items, or the reason it gave none */
type Asked = { items: BusItemIn[] } | { reason: string };

/** THE READER over `d.http` wrapped in keyedHosts(http, FINNHUB_HOSTS), in Finnhub's lane (`d.pace`, by default the process's: hostLane).
 * Its start says NOT_READ_YET and ticks at once, then every FINNHUB_TICK_MS; its stop clears the tick. Whenever the key's refusal holds
 * as the state is asked (right after it, after a start, across a stop), the state is `refused` with the hold's reason, whatever ended
 * last; from 00:00 New York time on, it is what ended last again. A tick that finds an ask out, the key refused or nothing due asks
 * nothing; one held by a pause or the slow-down asks nothing and says unavailable in the words of the read that held it. Else it asks
 * general news when it was never asked or FINNHUB_GENERAL_MS has
 * passed since, after the highest id its answers carried; else the followed share asked longest ago once FINNHUB_SYMBOL_MS has passed, a
 * share never asked first, in `followed()`'s order; a share no longer followed is forgotten. An ask waits its turn in the lane, is asked
 * once more after a timeout or a network error, and reads a 200 as UTF-8 JSON: its items, with no key left in them (withoutKeys), go to the
 * sink, and once the sink has taken them the state is ok, `lastOkAt` the read's end. A 401 or a 403 refuses the key until the New York date
 * changes; a 403, a 429, a redirect or any other 4xx holds the reader PAUSE_MS; anything else is unavailable in FLASH_WORDS' words, with the
 * last `lastOkAt`. After SLOW_AFTER reads in a row that did not end ok it asks once every PAUSE_MS until one does. The holds, the count,
 * the highest id and when each was last asked outlive a stop and a start; a read of an earlier start (one that ends after a stop) changes
 * nothing but a hold. Never throws, never logs */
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
  /** `refused`, with the hold's reason, while the key is refused; else undefined. The state kept below never says `refused` */
  const refused = (): SourceState | undefined => {
    const reason = refusal.reason();
    return reason === undefined ? undefined : { id, state: "refused", reason, ...since() };
  };
  let state = unavailable(NOT_READ_YET);
  /** how many reads in a row did not end ok */
  let failures = 0;
  /** a failure's words as the state says them: slowed, they say so */
  const said = (words: string): string => (failures >= SLOW_AFTER ? slowedWords(words, PAUSE_MS) : words);
  /** nothing is asked before `quietUntil`, held by a pause or by the slow-down, with the words of the read that held it */
  let quietUntil = 0;
  let quietFor = "";
  const hold = (words: string): void => {
    quietUntil = Math.max(quietUntil, clock() + PAUSE_MS);
    quietFor = words;
  };
  /** the reason the last pause gave: what a read says should the guard still hold the host */
  let pausedFor: string | undefined;
  /** the highest id general news has carried and the sink has taken */
  let minId: number | null = null;
  /** when general news was last asked, and each followed share */
  let generalAt: number | undefined;
  const symbolAt = new Map<string, number>();
  /** which start the tick and the read out belong to: a stop or a start moves it on */
  let run = 0;
  let out = false;
  let every: ReturnType<typeof setInterval> | undefined;

  /** what to ask now: general news when due, else the share due that was asked longest ago (one never asked first); undefined for nothing */
  const due = (followed: readonly string[], now: number): { symbol?: string } | undefined => {
    if (generalAt === undefined || now - generalAt >= FINNHUB_GENERAL_MS) return {};
    const symbols = followed.filter((s) => typeof s === "string" && NEWS_US_TICKER.test(s));
    for (const s of symbolAt.keys()) if (!symbols.includes(s)) symbolAt.delete(s);
    let pick: string | undefined;
    let pickAt = Infinity;
    for (const s of symbols) {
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
      await pace("finnhub");
      const a = finnhubAsk(symbol === undefined ? finnhubGeneralUrl(minId) : finnhubCompanyUrl(symbol, clock()), key);
      const reply = await retryOnce(() =>
        http(a.url, { timeoutMs: FLASH_TIMEOUT_MS, maxBytes: FLASH_MAX_BYTES, headers: { accept: "application/json", ...a.headers } }),
      );
      const status = reply.status;
      // a refusal of the key, and a pause, hold whichever start asked. A redirect or any 4xx but a 401 holds the reader a quarter of an
      // hour: the guard pauses the host as long after a 403, a 429 or a redirect, so a 403 is both a refusal and a pause
      if (status === 401 || status === 403) refusal.refuse(status);
      if (status >= 300 && status < 500 && status !== 401) {
        pausedFor = FLASH_WORDS.paused(status);
        hold(pausedFor);
      }
      if (status === 401 || status === 403) return { reason: KEYED_WORDS.refused("Finnhub", status) };
      if (status >= 300 && status < 500) return { reason: FLASH_WORDS.paused(status) };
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
      const asked = await ask(symbol);
      if (mine !== run) return;
      if ("reason" in asked) {
        failures++;
        if (failures >= SLOW_AFTER) hold(asked.reason);
        // a refusal's words too: state() says `refused` over them while the hold holds
        state = unavailable(said(asked.reason));
        return;
      }
      sink(withoutKeys(asked.items, [key]));
      // the highest id general news carried, once the sink has taken its items
      if (symbol === undefined) {
        for (const it of asked.items) {
          const n = Number(it.id.slice(`${id}:`.length));
          if (minId === null || n > minId) minId = n;
        }
      }
      failures = 0;
      lastOkAt = new Date(clock()).toISOString();
      state = { id, state: "ok", lastOkAt };
    } catch {
      // only the bus's sink can throw here: the bus contains a reader's start, stop and state, not its sink, so the throw stops here (a
      // rejection left to a timer would end the Market), and the state does not say the items were taken
    } finally {
      out = false;
    }
  };

  const tick = (mine: number, sink: (items: BusItemIn[]) => void, followed: () => readonly string[]): void => {
    if (out || refusal.held()) return;
    const now = clock();
    if (now < quietUntil) {
      state = unavailable(said(quietFor));
      return;
    }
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
      state = unavailable(NOT_READ_YET);
      every = setInterval(() => tick(mine, sink, followed), FINNHUB_TICK_MS);
      every.unref?.();
      tick(mine, sink, followed);
    },
    stop() {
      run++;
      halt();
    },
    // the hold is asked each time: `refused` while it holds, whatever ended last, and not a moment after the New York date changes
    state: () => refused() ?? state,
  };
}
