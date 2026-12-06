/** THE MARKET'S NEWS BUS: the last day of news items from every news source the Market reads (at most BUS_MOST of them), numbered as they
 * come and read from a cursor — `read(after, symbols)` answers the items after `after`, oldest first, BUS_PAGE_MOST a read, with every
 * source's state (spec 2026-12-04-followed-company-news-design.md §5.2). Lazy, as the Market is: its readers start on the first read and
 * stop BUS_IDLE_MS after the last; the buffer, the epoch and the numbering outlive the stop. Kept in memory only: a new Market is a new
 * `epoch`, and whoever reads the bus reads it again from 0.
 *
 * A reader (one a source) hands the bus its items through the sink of its start; the bus makes each one safe (normalizeItem: plain text of a
 * bounded length, an https link or none, US tickers only, an instant that says its offset, no later than now and within the day kept),
 * takes an id it does not hold yet, and drops one it holds — within a source an id seen again is the first copy. The symbols asked in the
 * last FOLLOW_WINDOW_MS are what a per-symbol reader follows. A source's word is its reader's own, but an `ok` or `polling` one is `delayed`
 * where its items come late: the median of its last DELAYED_OVER samples, those taken within DELAYED_AGE_MS, a sample being an item later
 * than its mark — the latest time the bus has taken from that source under the same set of symbols since the start. The first items of a
 * set of symbols since a start only set its mark: they are a backlog (a start's first read, a newly followed symbol's first read), not a
 * measure of how late the source runs. A reader's reason is bounded here: one line of plain text, at most FAILURE_MAX characters, an empty
 * one left out. A source no reader reads is `off`, with the key it waits for, or the reason the bus is handed for it (a key that is set
 * but not usable: NewsBusOptions.offReasons). A reader's start, stop or state that throws is logged and
 * contained: one source failing stops no other; its sink is the bus's own, and the reader contains a throw of it. The bus logs one line,
 * starting with its ISO time, when a source's word changes, never a poll. */
import { randomBytes } from "node:crypto";
import { httpsUrl, NEWS_US_TICKER, plainText, SUMMARY_MAX, TITLE_MAX } from "./news-text.ts";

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
 * DELAYED_LEAST samples; a sample taken more than DELAYED_AGE_MS ago is not counted */
export const DELAYED_MS = 600_000,
  DELAYED_OVER = 20,
  DELAYED_LEAST = 5,
  DELAYED_AGE_MS = 3_600_000;
/** the most marks kept a source (one a set of symbols), the least recently marked dropped first */
export const MARKS_MOST = 2_000;
/** what a keyed source waits for while it has no reader, unless the bus is handed another reason for it (NewsBusOptions.offReasons) */
export const KEY_REASONS: Readonly<Record<"benzinga" | "finnhub", string>> = {
  benzinga: "set NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in .env.news",
  finnhub: "set NEWS_FINNHUB_KEY in .env.news",
};
/** an id with no reader and no key reason */
export const NOT_READ = "not read by this market";
/** a reader started whose first read has not ended */
export const NOT_READ_YET = "not read yet";
/** a reader whose last SLOW_AFTER polls or reads in a row did not end ok asks once every `everyMs` (local-http.ts PAUSE_MS) until one does
 * (the count, as a pause, outlives a stop and a start), and its reason says so: the last failure's words, slowed */
export const SLOW_AFTER = 5;
export const slowedWords = (words: string, everyMs: number): string => `${words}; asking once every ${everyMs / 60_000} minutes`;

/** an id longer than this is not a source's */
const ID_MAX = 600;
const OUTLET_MAX = 60;
/** the most US tickers an item carries */
const SYMBOLS_MOST = 20;
/** the most of a reader's failure said in a log line or a reason */
const FAILURE_MAX = 200;
/** an ISO-8601 instant that says its offset, Z or ±hh:mm: a time without one would be read in the Market's own zone (spec §5.2: "never
 * the host's zone") */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export interface NewsBusOptions {
  readers: readonly NewsReader[];
  clock?: () => number;
  idleMs?: number;
  log?: (line: string) => void;
  /** a keyed source's reason while it has no reader, in place of KEY_REASONS' (core.ts: the names whose key is set but not usable, and
   * why, never a value), bounded as a reader's reason is; an empty one, or none, leaves KEY_REASONS' */
  offReasons?: Readonly<Partial<Record<"benzinga" | "finnhub", string>>>;
}
export interface NewsBus {
  readonly epoch: string;                                  // 12 hex digits, random per bus (one bus a Market boot)
  read(after: number, symbols: readonly string[]): BusAnswer;
  states(): Record<NewsSourceId, NewsSourceWord>;          // health's words
  /** the items the bus holds now */
  size(): number;
  running(): boolean;
  stop(): void;
}

/** a reader's item made safe, or null: an id of `source`'s own of at most ID_MAX characters, `source` itself, zh or en, a time that is an
 * ISO-8601 instant with its offset (INSTANT) and within the day kept (one ahead of `now` is `now`), a title that is not empty; the texts
 * plain and bounded, the link https or null, the symbols US tickers (upper-cased, once each, at most SYMBOLS_MOST), the importance high or
 * null */
export function normalizeItem(raw: BusItemIn, source: NewsSourceId, now: number): BusItemIn | null {
  const r = raw as { [K in keyof BusItemIn]?: unknown };
  if (typeof r.id !== "string" || !r.id.startsWith(`${source}:`) || r.id.length > ID_MAX) return null;
  if (r.source !== source) return null;
  if (r.lang !== "zh" && r.lang !== "en") return null;
  const ms = typeof r.time === "string" && INSTANT.test(r.time) ? Date.parse(r.time) : NaN;
  if (!Number.isFinite(ms) || ms < now - BUS_KEEP_MS) return null;
  const title = plainText(r.title, TITLE_MAX);
  if (title === "") return null;
  const symbols: string[] = [];
  for (const s of Array.isArray(r.symbols) ? (r.symbols as unknown[]) : []) {
    if (symbols.length >= SYMBOLS_MOST) break;
    if (typeof s !== "string") continue;
    const t = s.toUpperCase();
    if (NEWS_US_TICKER.test(t) && !symbols.includes(t)) symbols.push(t);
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

/** what the bus keeps of each source it reads: its last samples (when each was taken, and how late), the newest time it took, and — for
 * the run since the last start only — each set of symbols' mark (its symbols sorted and joined by a comma, "" for none: the latest time
 * taken under it), the least recently marked first */
interface Taken {
  samples: Array<{ at: number; lag: number }>;
  newest: number | undefined;
  marks: Map<string, number>;
}

/** what a reader's call answered: its value, or the words of its throw */
type Called<T> = { ok: true; value: T } | { ok: false; message: string };

export function createNewsBus(o: NewsBusOptions): NewsBus {
  const clock = o.clock ?? (() => Date.now());
  const idleMs = o.idleMs ?? BUS_IDLE_MS;
  const log = o.log ?? ((line: string) => console.log(line));
  const epoch = randomBytes(6).toString("hex");
  const readers = new Map(o.readers.map((r) => [r.id, r] as const));
  const taken = new Map<NewsSourceId, Taken>([...readers.keys()].map((id) => [id, { samples: [], newest: undefined, marks: new Map() }]));
  /** a log line, starting with its time */
  const say = (line: string): void => log(`${new Date(clock()).toISOString()} ${line}`);
  /** why a source no reader reads is off: a keyed one's handed reason (bounded as a reader's), else the variables to set; any other's,
   * NOT_READ */
  const keyReason = (id: NewsSourceId): string => {
    if (id !== "benzinga" && id !== "finnhub") return NOT_READ;
    const handed = plainText(o.offReasons?.[id], FAILURE_MAX);
    return handed !== "" ? handed : KEY_REASONS[id];
  };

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

  /** each reader's call that last threw, with its words: a throw is logged once, until the same call next answers */
  const failed = new Map<string, string>();
  /** a reader's call, contained: a throw is logged (`news <id>: <call> failed: <message>`) when its words are new, and answered */
  const call = <T>(r: NewsReader, name: "start" | "stop" | "state", run: () => T): Called<T> => {
    const key = `${r.id} ${name}`;
    try {
      const value = run();
      failed.delete(key);
      return { ok: true, value };
    } catch (err) {
      const message = plainText(err instanceof Error ? err.message || err.name : String(err), FAILURE_MAX) || "an error";
      if (failed.get(key) !== message) {
        failed.set(key, message);
        say(`news ${r.id}: ${name} failed: ${message}`);
      }
      return { ok: false, message };
    }
  };
  /** the readers whose start threw, with its words: unavailable until the next start */
  const startFailed = new Map<NewsSourceId, string>();

  /** a source's state as a bus answer says it while the readers run */
  const stateOf = (id: NewsSourceId): SourceState => {
    const r = readers.get(id);
    if (!r) return { id, state: "off", reason: keyReason(id) };
    const broken = startFailed.get(id);
    const said: Called<SourceState> = broken === undefined ? call(r, "state", () => r.state()) : { ok: false, message: broken };
    const own: SourceState = said.ok ? said.value : { id, state: "unavailable", reason: said.message };
    const t = taken.get(id)!;
    const now = clock();
    const lags = t.samples.filter((s) => now - s.at <= DELAYED_AGE_MS).map((s) => s.lag);
    const late = (own.state === "ok" || own.state === "polling") && lags.length >= DELAYED_LEAST && median(lags) > DELAYED_MS;
    // a reader's reason is bounded here, whatever the reader: one line of at most FAILURE_MAX characters, an empty one left out
    const reason = plainText(own.reason, FAILURE_MAX);
    return {
      id,
      state: late ? "delayed" : own.state,
      ...(reason !== "" ? { reason } : {}),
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
      say(`news ${s.id}: ${was} -> ${s.state}${s.reason ? ` (${s.reason})` : ""}`);
    }
  };

  const sinkOf = (r: NewsReader, mine: number) => (items: BusItemIn[]): void => {
    if (!live || mine !== generation) return;
    const now = clock();
    cut(now);
    const t = taken.get(r.id)!;
    /** each set of symbols' mark as it stood when this call began: a set first marked in it gives no sample */
    const before = new Map<string, number | undefined>();
    for (const raw of items) {
      const it = normalizeItem(raw, r.id, now);
      if (!it || held.has(it.id)) continue;
      const item: BusItem = { seq: ++latest, id: it.id, source: it.source, outlet: it.outlet, time: it.time, seenAt: new Date(now).toISOString(), title: it.title, summary: it.summary, url: it.url, symbols: it.symbols, lang: it.lang, importance: it.importance };
      buffer.push(item);
      held.add(item.id);
      const time = Date.parse(item.time);
      if (t.newest === undefined || time > t.newest) t.newest = time;
      // one set of symbols, whatever order the source wrote them in
      const key = [...item.symbols].sort().join(",");
      const mark = t.marks.get(key);
      if (!before.has(key)) before.set(key, mark);
      const was = before.get(key);
      if (was !== undefined && time > was) {
        t.samples.push({ at: now, lag: now - time });
        if (t.samples.length > DELAYED_OVER) t.samples.shift();
      }
      t.marks.delete(key);
      t.marks.set(key, mark === undefined || time > mark ? time : mark);
      if (t.marks.size > MARKS_MOST) t.marks.delete(t.marks.keys().next().value!);
    }
    cut(now);
    note(NEWS_SOURCE_IDS.map(stateOf));
  };

  /** the readers stopped, each stop contained, and the run's marks dropped with them */
  const halt = (): void => {
    if (!live) return;
    live = false;
    for (const r of readers.values()) call(r, "stop", () => r.stop());
    for (const t of taken.values()) t.marks.clear();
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
        for (const r of readers.values()) {
          startFailed.delete(r.id);
          const started = call(r, "start", () => r.start(sinkOf(r, mine), followed));
          if (!started.ok) startFailed.set(r.id, started.message);
        }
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
    size: () => buffer.length,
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
