/** THE MARKET'S NEWS BUS: the last day of news items from every news source the Market reads (at most BUS_MOST of them), numbered as they
 * come and read from a cursor — `read(after, symbols)` answers the items after `after`, oldest first, BUS_PAGE_MOST a read, with every
 * source's state (spec 2026-12-04-followed-company-news-design.md §5.2). Lazy, as the Market is: its readers start on the first read and
 * stop BUS_IDLE_MS after the last; the buffer, the epoch and the numbering outlive the stop. Kept in memory only: a new Market is a new
 * `epoch`, and whoever reads the bus reads it again from 0.
 *
 * A reader (one a source) hands the bus its items through the sink of its start; the bus makes each one safe (normalizeItem: plain text of a
 * bounded length, an https link or none, US tickers only, a time no later than now and within the day kept), takes an id it does not hold
 * yet, and drops one it holds — within a source an id seen again is the first copy. The symbols asked in the last FOLLOW_WINDOW_MS are what
 * a per-symbol reader follows. A source's word is its reader's own, but `delayed` where its items come late (the median of its last
 * DELAYED_OVER items, its first batch after a start never counted: that is the backlog); a source no reader reads is `off`, with the key it
 * waits for. The bus logs one line when a source's word changes, never a poll. */
import { randomBytes } from "node:crypto";
import { httpsUrl, plainText, SUMMARY_MAX, TITLE_MAX } from "./news-text.ts";
import { US_TICKER } from "./us-quotes.ts";

export type NewsSourceId = "benzinga" | "finnhub" | "nasdaq" | "cls" | "futu" | "em" | "sina" | "ths";
export type NewsSourceWord = "ok" | "polling" | "delayed" | "off" | "refused" | "unavailable";
export interface BusItem {
  seq: number; id: string;                 // id is "<source>:<native id>"
  source: NewsSourceId; outlet: string;
  time: string; seenAt: string;            // ISO UTC
  title: string;                           // plain text, at most 200 characters
  summary: string;                         // plain text, at most 600 characters
  url: string | null;                      // https, at most 500 characters
  symbols: string[];                       // the US tickers the source itself tagged
  lang: "zh" | "en";
  importance: "high" | null;
}
export interface SourceState { id: NewsSourceId; state: NewsSourceWord; reason?: string; lastOkAt?: string; lastItemAt?: string }
export interface BusAnswer { epoch: string; next: number; items: BusItem[]; sources: SourceState[] }
/** What plan 5's two readers implement, and what the six keyless readers already are. */
export interface NewsReader {
  readonly id: NewsSourceId;
  start(sink: (items: Omit<BusItem, "seq" | "seenAt">[]) => void, followed: () => readonly string[]): void;
  stop(): void;
  state(): SourceState;
}

/** every source, in the order a bus answer lists them */
export const NEWS_SOURCE_IDS: readonly NewsSourceId[] = ["benzinga", "finnhub", "nasdaq", "cls", "futu", "em", "sina", "ths"];
/** what a reader hands the sink */
export type BusItemIn = Omit<BusItem, "seq" | "seenAt">;
/** a day of items kept, at most BUS_MOST of them; at most BUS_PAGE_MOST a read; the readers stop BUS_IDLE_MS after the last read */
export const BUS_KEEP_MS = 86_400_000,
  BUS_MOST = 5_000,
  BUS_PAGE_MOST = 500,
  BUS_IDLE_MS = 600_000;
/** the symbols followed: those asked within FOLLOW_WINDOW_MS, at most FOLLOW_MOST, the latest first */
export const FOLLOW_WINDOW_MS = 600_000,
  FOLLOW_MOST = 30;
/** a source is `delayed` when the median of `seenAt − time` over its last DELAYED_OVER sampled items exceeds DELAYED_MS, with at least
 * DELAYED_LEAST samples */
export const DELAYED_MS = 600_000,
  DELAYED_OVER = 20,
  DELAYED_LEAST = 5;
/** what a keyed source waits for while it has no reader */
export const KEY_REASONS: Readonly<Record<"benzinga" | "finnhub", string>> = {
  benzinga: "set NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in .env.news",
  finnhub: "set NEWS_FINNHUB_KEY in .env.news",
};
/** an id with no reader and no key reason */
export const NOT_READ = "not read by this market";
/** a reader started whose first read has not ended */
export const NOT_READ_YET = "not read yet";

/** an id longer than this is not a source's */
const ID_MAX = 600;
const OUTLET_MAX = 60;
/** the most US tickers an item carries */
const SYMBOLS_MOST = 20;

export interface NewsBusOptions { readers: readonly NewsReader[]; clock?: () => number; idleMs?: number; log?: (line: string) => void }
export interface NewsBus {
  readonly epoch: string;                                  // 12 hex digits, random per bus (one bus a Market boot)
  read(after: number, symbols: readonly string[]): BusAnswer;
  states(): Record<NewsSourceId, NewsSourceWord>;          // health's words
  running(): boolean;
  stop(): void;
}

const keyReason = (id: NewsSourceId): string => (id === "benzinga" || id === "finnhub" ? KEY_REASONS[id] : NOT_READ);

/** a reader's item made safe, or null: an id of `source`'s own of at most ID_MAX characters, `source` itself, zh or en, a time that parses
 * and is within the day kept (one ahead of `now` is `now`), a title that is not empty; the texts plain and bounded, the link https or null,
 * the symbols US tickers (upper-cased, once each, at most SYMBOLS_MOST), the importance high or null */
export function normalizeItem(raw: BusItemIn, source: NewsSourceId, now: number): BusItemIn | null {
  const r = raw as { [K in keyof BusItemIn]?: unknown };
  if (typeof r.id !== "string" || !r.id.startsWith(`${source}:`) || r.id.length > ID_MAX) return null;
  if (r.source !== source) return null;
  if (r.lang !== "zh" && r.lang !== "en") return null;
  const ms = typeof r.time === "string" ? Date.parse(r.time) : NaN;
  if (!Number.isFinite(ms) || ms < now - BUS_KEEP_MS) return null;
  const title = plainText(r.title, TITLE_MAX);
  if (title === "") return null;
  const symbols: string[] = [];
  for (const s of Array.isArray(r.symbols) ? (r.symbols as unknown[]) : []) {
    if (symbols.length >= SYMBOLS_MOST) break;
    if (typeof s !== "string") continue;
    const t = s.toUpperCase();
    if (US_TICKER.test(t) && !symbols.includes(t)) symbols.push(t);
  }
  return {
    id: r.id,
    source,
    outlet: plainText(r.outlet, OUTLET_MAX),
    time: new Date(Math.min(ms, now)).toISOString(),
    title,
    summary: plainText(r.summary, SUMMARY_MAX),
    url: httpsUrl(r.url),
    symbols,
    lang: r.lang,
    importance: r.importance === "high" ? "high" : null,
  };
}

/** the middle of the values; of an even count, the mean of the two middle ones */
function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** what the bus keeps of each source it reads: the lateness of its last sampled items and the newest time it took */
interface Taken {
  lags: number[];
  newest: number | undefined;
}

export function createNewsBus(o: NewsBusOptions): NewsBus {
  const clock = o.clock ?? (() => Date.now());
  const idleMs = o.idleMs ?? BUS_IDLE_MS;
  const log = o.log ?? ((line: string) => console.log(line));
  const epoch = randomBytes(6).toString("hex");
  const readers = new Map(o.readers.map((r) => [r.id, r] as const));
  const taken = new Map<NewsSourceId, Taken>([...readers.keys()].map((id) => [id, { lags: [], newest: undefined }]));

  /** the items, in seq order, and the ids they hold */
  const buffer: BusItem[] = [];
  const held = new Set<string>();
  let latest = 0;
  /** each symbol asked, with when it was last asked, in the order asked */
  const asked = new Map<string, number>();
  let live = false;
  /** the start the readers run under: a sink of an earlier one takes nothing */
  let generation = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;

  /** items more than BUS_KEEP_MS old out, then the oldest past BUS_MOST, their ids with them */
  const cut = (now: number): void => {
    let n = Math.max(0, buffer.length - BUS_MOST);
    while (n < buffer.length && now - Date.parse(buffer[n]!.seenAt) > BUS_KEEP_MS) n++;
    for (const it of buffer.splice(0, n)) held.delete(it.id);
  };

  const followed = (): readonly string[] => {
    const now = clock();
    return [...asked]
      .filter(([, at]) => now - at <= FOLLOW_WINDOW_MS)
      .sort((a, b) => b[1] - a[1])
      .slice(0, FOLLOW_MOST)
      .map(([s]) => s);
  };

  /** a source's state as a bus answer says it while the readers run */
  const stateOf = (id: NewsSourceId): SourceState => {
    const r = readers.get(id);
    if (!r) return { id, state: "off", reason: keyReason(id) };
    const own = r.state();
    const t = taken.get(id)!;
    const late = own.state === "ok" && t.lags.length >= DELAYED_LEAST && median(t.lags) > DELAYED_MS;
    return {
      id,
      state: late ? "delayed" : own.state,
      ...(own.reason !== undefined ? { reason: own.reason } : {}),
      ...(own.lastOkAt !== undefined ? { lastOkAt: own.lastOkAt } : {}),
      ...(t.newest !== undefined ? { lastItemAt: new Date(t.newest).toISOString() } : {}),
    };
  };

  /** the word each source said when last seen: the first ones, at creation, log nothing */
  const seen = new Map(NEWS_SOURCE_IDS.map((id) => [id, stateOf(id).state] as const));
  const note = (states: readonly SourceState[]): void => {
    for (const s of states) {
      const was = seen.get(s.id);
      if (was === s.state) continue;
      seen.set(s.id, s.state);
      log(`news ${s.id}: ${was} -> ${s.state}${s.reason ? ` (${s.reason})` : ""}`);
    }
  };

  const sinkOf = (r: NewsReader, mine: number) => {
    let first = true;
    return (items: BusItemIn[]): void => {
      if (!live || mine !== generation) return;
      const now = clock();
      cut(now);
      const t = taken.get(r.id)!;
      for (const raw of items) {
        const it = normalizeItem(raw, r.id, now);
        if (!it || held.has(it.id)) continue;
        const item: BusItem = { seq: ++latest, id: it.id, source: it.source, outlet: it.outlet, time: it.time, seenAt: new Date(now).toISOString(), title: it.title, summary: it.summary, url: it.url, symbols: it.symbols, lang: it.lang, importance: it.importance };
        buffer.push(item);
        held.add(item.id);
        const time = Date.parse(item.time);
        if (t.newest === undefined || time > t.newest) t.newest = time;
        if (!first) {
          t.lags.push(now - time);
          if (t.lags.length > DELAYED_OVER) t.lags.shift();
        }
      }
      first = false;
      note(NEWS_SOURCE_IDS.map(stateOf));
    };
  };

  const halt = (): void => {
    if (!live) return;
    live = false;
    for (const r of readers.values()) r.stop();
  };

  return {
    epoch,
    read(after, symbols) {
      const now = clock();
      cut(now);
      for (const [s, at] of asked) if (now - at > FOLLOW_WINDOW_MS) asked.delete(s);
      for (const s of symbols) {
        asked.delete(s);
        asked.set(s, now);
      }
      if (!live) {
        live = true;
        const mine = ++generation;
        for (const r of readers.values()) r.start(sinkOf(r, mine), followed);
      }
      if (idle) clearTimeout(idle);
      idle = setTimeout(() => {
        idle = undefined;
        halt();
      }, idleMs);
      idle.unref?.();
      const from = buffer.findIndex((it) => it.seq > after);
      const items = from < 0 ? [] : buffer.slice(from, from + BUS_PAGE_MOST);
      const sources = NEWS_SOURCE_IDS.map(stateOf);
      note(sources);
      return { epoch, next: items.length > 0 ? items[items.length - 1]!.seq : latest, items, sources };
    },
    states() {
      const out = {} as Record<NewsSourceId, NewsSourceWord>;
      for (const id of NEWS_SOURCE_IDS) out[id] = !readers.has(id) ? "off" : live ? stateOf(id).state : "unavailable";
      return out;
    },
    running: () => live,
    stop() {
      if (idle) clearTimeout(idle);
      idle = undefined;
      halt();
    },
  };
}

/** all eight words; a Market with no bus: all "off" */
export function healthWords(bus: NewsBus | undefined): Record<NewsSourceId, NewsSourceWord> {
  if (bus) return bus.states();
  return Object.fromEntries(NEWS_SOURCE_IDS.map((id) => [id, "off"])) as Record<NewsSourceId, NewsSourceWord>;
}
