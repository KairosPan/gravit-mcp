/** NASDAQ'S FEED AS A BUS READER: the Market's per-symbol Nasdaq headlines (news.ts nasdaqNews) read for the news bus, round-robin over the
 * symbols the bus follows (spec 2026-12-04-followed-company-news-design.md §5.2: each symbol every three minutes, inside the `nasdaq-www`
 * line, which still paces every ask). Every NASDAQ_TICK_MS it reads at most one symbol: of those followed, the first never read, else the
 * one read longest ago once NASDAQ_EVERY_MS has passed since. A headline is handed as an item tagged with the one symbol it was asked for:
 * the bus marks lateness per set of symbols, so a newly followed symbol's backlog is not counted as lateness.
 *
 * A request that threw (E_VENUE_UNREACHABLE with no HTTP status, no ban) is asked once more at once, never again that tick. A redirect,
 * any 4xx but a 404 or a 410 (those speak of one symbol: its read failed, nothing more), a place rule or a ban the Market read (publicNo's
 * bannedNo) pauses every read for PAUSE_MS, as politeHosts pauses a host, or until the time the host gave when that is later: its own
 * word is never cut short. Any other refusal is that symbol's failed read, in its own words, and a time it gives (a 5xx's Retry-After) is
 * kept: nothing is read before it. No hold reaches further than a day. After SLOW_AFTER reads in a row that did not end ok, it reads once
 * every PAUSE_MS until one does. Its `headlines` is to be nasdaqNews()'s own,
 * not the read cache's: a kept refusal would answer its one retry. news.ts is imported for its types only: it sits in us-quotes.ts's
 * import cycle (news-imports.test.ts). Never throws, never logs: the bus logs a change of its word. */
import type { Refusal } from "../core/errors.ts";
import { PAUSE_MS } from "./local-http.ts";
import { NOT_READ_YET, SLOW_AFTER, slowedWords, type BusItemIn, type NewsReader, type SourceState } from "./news-bus.ts";
import { plainText } from "./news-text.ts";
import type { Headline } from "./news.ts";

/** a followed symbol is read every NASDAQ_EVERY_MS, and at most one symbol every NASDAQ_TICK_MS */
export const NASDAQ_EVERY_MS = 180_000,
  NASDAQ_TICK_MS = 6_000;
/** the reader's reason while nothing is followed and nothing was read */
export const NO_SYMBOL = "no US share followed";

/** a headline as the bus's item: its article URL its id and its link, its writer beside Nasdaq's name, no summary (parseNasdaqRss keeps
 * none), and the one symbol it was asked for */
export function busItemOf(h: Headline, symbol: string): BusItemIn {
  return {
    id: `nasdaq:${h.url}`,
    source: "nasdaq",
    outlet: `Nasdaq · ${h.outlet}`,
    time: h.time,
    title: h.title,
    summary: "",
    url: h.url,
    symbols: [symbol],
    lang: "en",
    importance: null,
  };
}

/** the most of a rejected `headlines`'s words said in the state's reason */
const FAILURE_MAX = 200;

/** what a refusal's `native` carries that the reader reads: the HTTP status, the time the host said to wait until, and whether it is a
 * ban (types.ts bannedNo) */
function nativeOf(r: Refusal): { status?: number; until?: number; ban: boolean } {
  const n = r.native as { status?: unknown; until?: unknown; ban?: unknown } | null | undefined;
  return {
    ...(typeof n?.status === "number" ? { status: n.status } : {}),
    ...(typeof n?.until === "number" && Number.isFinite(n.until) ? { until: n.until } : {}),
    ban: n?.ban === true,
  };
}

/** no pause, and no time a host gives, holds the reads further than PAUSE_MOST_MS from now */
export const PAUSE_MOST_MS = 86_400_000;

/** the first whole minute at or after `until`, as UTC words: "HH:MM", or "YYYY-MM-DD HH:MM" when it falls on another UTC day than `now` */
function minuteWords(until: number, now: number): string {
  const at = new Date(Math.ceil(until / 60_000) * 60_000).toISOString();
  return at.slice(0, 10) === new Date(now).toISOString().slice(0, 10) ? at.slice(11, 16) : `${at.slice(0, 10)} ${at.slice(11, 16)}`;
}

/** the hold a refusal asks for as of `now`, with its words; none for a refusal that neither pauses nor gives a time. A 404 or a 410 holds
 * nothing: Nasdaq's address is per symbol, so it speaks of that symbol, not of this machine. Any other redirect or 4xx, a place rule or a
 * ban pauses for PAUSE_MS, or until the host's own time when that is later; any other refusal that gives a time holds until then, in its
 * own words. No hold reaches further than PAUSE_MOST_MS; a ban's words name the minute it has ended by */
function pauseOf(r: Refusal, now: number): { until: number; words: string } | undefined {
  const { status, until: said, ban } = nativeOf(r);
  if (status === 404 || status === 410) return undefined;
  const most = now + PAUSE_MOST_MS;
  const pauses = ban || r.code === "E_VENUE_GEOBLOCKED" || (status !== undefined && status >= 300 && status < 500);
  if (!pauses) return said !== undefined && said > now ? { until: Math.min(said, most), words: r.message } : undefined;
  const until = Math.min(Math.max(now + PAUSE_MS, said ?? 0), most);
  if (ban) return { until, words: `paused until ${minuteWords(until, now)} UTC: the host banned this address` };
  return { until, words: `paused for ${Math.ceil((until - now) / 60_000)} minutes${status !== undefined ? ` after HTTP ${status}` : ""}` };
}

/** THE READER, over `o.headlines` (nasdaqNews().headlines). Its start says NOT_READ_YET (NO_SYMBOL while nothing is followed)
 * and ticks every `tickMs`; a tick that finds a read still out, nothing due, or every read held (paused or slowed) asks nothing. A read's
 * headlines go to the sink, then that symbol's read ended ok, `lastOkAt` its end; a refusal, or a `headlines` that rejects, ends it in its
 * words. The state: from the moment a hold begins (a pause, a kept time, the slow-down) until the first read after it ends ok, unavailable
 * in the hold's words, so one hold is two changes of word; with nothing held, the last read of each followed symbol read in this start:
 * unavailable, in the latest failure's words, only when every one of them failed; else ok, and while some failed its reason counts them
 * ("2 of 9 symbols not read: …"), so one symbol failing among others never makes the word flap; `lastOkAt` throughout. A read of an
 * earlier start (one that ends after a stop) changes nothing but a hold it is answered with. A start reads every followed symbol afresh;
 * `lastOkAt`, a hold and the count of reads not ok outlive a stop and a start. */
export function nasdaqReader(o: {
  headlines: (symbol: string) => Promise<Headline[] | Refusal>;
  clock?: () => number;
  everyMs?: number;
  tickMs?: number;
}): NewsReader {
  const id = "nasdaq";
  const clock = o.clock ?? (() => Date.now());
  const everyMs = o.everyMs ?? NASDAQ_EVERY_MS;
  const tickMs = o.tickMs ?? NASDAQ_TICK_MS;
  /** the last read that ended ok, kept for the reader's life: a later failure or start still says it */
  let lastOkAt: string | undefined;
  const since = (): { lastOkAt?: string } => (lastOkAt !== undefined ? { lastOkAt } : {});
  const unavailable = (reason: string): SourceState => ({ id, state: "unavailable", reason, ...since() });
  /** each followed symbol read in this start, with when its last read was asked */
  const lastRead = new Map<string, number>();
  /** how the last read of each followed symbol ended in this start, null for ok or the words it failed in; the latest read last */
  const ended = new Map<string, string | null>();
  /** every read waits until then, after a refusal that pauses or gives a time (pauseOf), or while slowed, with these words */
  let pausedUntil = 0;
  let pausedFor = "";
  /** a hold began (a pause, a kept time, or the slow-down) and no read has ended ok since: the word is unavailable, in its words */
  let holding = false;
  /** how many reads in a row, across symbols, did not end ok */
  let failures = 0;
  /** a failure's words as the state says them: slowed, they say so */
  const said = (words: string): string => (failures >= SLOW_AFTER ? slowedWords(words, PAUSE_MS) : words);
  /** how a read of this start ended: `symbol`'s outcome now, the latest */
  const end = (symbol: string, words: string | null): void => {
    ended.delete(symbol);
    ended.set(symbol, words);
  };
  /** a read of this start that did not end ok, in these words: counted, and after SLOW_AFTER in a row every read waits PAUSE_MS */
  const failed = (symbol: string, words: string): void => {
    failures++;
    if (failures >= SLOW_AFTER) {
      holding = true;
      const slowTo = clock() + PAUSE_MS;
      if (slowTo > pausedUntil) {
        pausedUntil = slowTo;
        pausedFor = words;
      }
    }
    end(symbol, words);
  };
  /** the followed symbols of the last start */
  let following: (() => readonly string[]) | undefined;
  /** which start the timer and the read out belong to: a stop or a start moves it on */
  let run = 0;
  let out = false;
  let every: ReturnType<typeof setInterval> | undefined;

  /** the symbol to read now: of `symbols`, the first never read, else the one read longest ago once `everyMs` has passed. A symbol no
   * longer followed is forgotten */
  const due = (symbols: readonly string[], now: number): string | undefined => {
    for (const s of lastRead.keys()) if (!symbols.includes(s)) lastRead.delete(s);
    for (const s of ended.keys()) if (!symbols.includes(s)) ended.delete(s);
    let pick: string | undefined;
    let pickAt = Infinity;
    for (const s of symbols) {
      const at = lastRead.get(s);
      if (at === undefined) return s;
      if (now - at >= everyMs && at < pickAt) {
        pick = s;
        pickAt = at;
      }
    }
    return pick;
  };

  /** a refusal that is a request that threw: unreachable, with no HTTP status and no ban */
  const threw = (r: Refusal): boolean => {
    const n = nativeOf(r);
    return r.code === "E_VENUE_UNREACHABLE" && n.status === undefined && !n.ban;
  };

  const read = async (mine: number, symbol: string, sink: (items: BusItemIn[]) => void): Promise<void> => {
    out = true;
    try {
      let got: Headline[] | Refusal;
      try {
        got = await o.headlines(symbol);
        // a request that threw is asked once more at once, and never again this tick
        if (mine === run && !Array.isArray(got) && threw(got)) got = await o.headlines(symbol);
      } catch (err) {
        // a `headlines` that rejects, against its contract, is this read's outcome, in its error's words
        if (mine === run) failed(symbol, plainText(err instanceof Error ? err.message || err.name : String(err), FAILURE_MAX) || "an error");
        return;
      }
      if (!Array.isArray(got)) {
        // a pause, or a time the host gave, holds whichever start the read was of: the host said it, and it outlives a stop and a start
        const pause = pauseOf(got, clock());
        if (pause) {
          pausedUntil = pause.until;
          pausedFor = pause.words;
          holding = true;
        }
        if (mine === run) failed(symbol, pause ? pause.words : got.message);
        return;
      }
      if (mine !== run) return;
      sink(got.map((h) => busItemOf(h, symbol)));
      // the first read that ends ok after a hold ends it, and the slow-down
      failures = 0;
      holding = false;
      lastOkAt = new Date(clock()).toISOString();
      end(symbol, null);
    } catch {
      // only the bus's sink can throw here: the bus contains a reader's start, stop and state, not its sink, so the throw stops here (a
      // rejection left to a timer would end the Market), and the state does not say the items were taken
    } finally {
      out = false;
    }
  };

  const tick = (mine: number, sink: (items: BusItemIn[]) => void, followed: () => readonly string[]): void => {
    if (out) return;
    const now = clock();
    const symbol = due(followed(), now);
    if (symbol === undefined || now < pausedUntil) return;
    lastRead.set(symbol, now);
    void read(mine, symbol, sink);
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
      lastRead.clear();
      ended.clear();
      following = followed;
      every = setInterval(() => tick(mine, sink, followed), tickMs);
      every.unref?.();
    },
    stop() {
      run++;
      halt();
    },
    state() {
      // a hold over every read: unavailable in its words from its start until the first read after it ends ok, whatever each symbol's
      // last read said
      if (holding || clock() < pausedUntil) return unavailable(said(pausedFor));
      if (ended.size === 0) {
        return following !== undefined && following().length === 0 ? { id, state: "ok", reason: NO_SYMBOL, ...since() } : unavailable(NOT_READ_YET);
      }
      // unavailable only when the last read of every followed symbol read has failed; ok otherwise, counting those that did
      const failing = [...ended.values()].filter((w): w is string => w !== null);
      const last = failing.at(-1);
      if (last === undefined) return { id, state: "ok", ...since() };
      if (failing.length === ended.size) return unavailable(said(last));
      return { id, state: "ok", reason: `${failing.length} of ${ended.size} symbols not read: ${said(last)}`, ...since() };
    },
  };
}
