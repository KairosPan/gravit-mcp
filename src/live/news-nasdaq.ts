/** NASDAQ'S FEED AS A BUS READER: the Market's per-symbol Nasdaq headlines (news.ts nasdaqNews) read for the news bus, round-robin over the
 * symbols the bus follows (spec 2026-12-04-followed-company-news-design.md §5.2: each symbol every three minutes, inside the `nasdaq-www`
 * line, which still paces every ask). Every NASDAQ_TICK_MS it reads at most one symbol: of those followed, the first never read, else the
 * one read longest ago once NASDAQ_EVERY_MS has passed since. A headline is handed as an item tagged with the one symbol it was asked for:
 * the bus marks lateness per set of symbols, so a newly followed symbol's backlog is not counted as lateness.
 *
 * A request that threw (E_VENUE_UNREACHABLE with no HTTP status, no ban) is asked once more at once, never again that tick. A 403, a 429, a
 * redirect, a place rule or a ban the Market read (publicNo's bannedNo) pauses every read for PAUSE_MS, as politeHosts pauses a host, or
 * until the time the host gave when that is later: its own word is never cut short. Any other refusal is the source's `unavailable` in
 * its own words. Its `headlines` is to be nasdaqNews()'s own, not the read cache's: a kept refusal would answer its one retry. news.ts is
 * imported for its types only: it sits in us-quotes.ts's import cycle (news-imports.test.ts). Never throws, never logs: the bus logs a
 * change of its word. */
import type { Refusal } from "../core/errors.ts";
import { PAUSE_MS } from "./local-http.ts";
import { NOT_READ_YET, type BusItemIn, type NewsReader, type SourceState } from "./news-bus.ts";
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

/** the pause a refusal asks for as of `now`, with its words; none for a refusal that does not pause. It lasts PAUSE_MS, or until the
 * host's own time when that is later; a ban's words name the minute it has ended by */
function pauseOf(r: Refusal, now: number): { until: number; words: string } | undefined {
  const { status, until: said, ban } = nativeOf(r);
  const pauses = ban || r.code === "E_VENUE_GEOBLOCKED" || status === 403 || status === 429 || (status !== undefined && status >= 300 && status < 400);
  if (!pauses) return undefined;
  const until = Math.max(now + PAUSE_MS, said ?? 0);
  if (ban) return { until, words: `paused until ${new Date(Math.ceil(until / 60_000) * 60_000).toISOString().slice(11, 16)} UTC: the host banned this address` };
  return { until, words: `paused for ${Math.ceil((until - now) / 60_000)} minutes${status !== undefined ? ` after HTTP ${status}` : ""}` };
}

/** THE READER, over `o.headlines` (nasdaqNews().headlines). Its start says NOT_READ_YET (NO_SYMBOL while nothing is followed)
 * and ticks every `tickMs`; a tick that finds a read still out, nothing due, or every read paused asks nothing. A read's headlines go to
 * the sink, then the state is ok, `lastOkAt` the read's end; a refusal, or a `headlines` that rejects, leaves the state unavailable, with
 * the last `lastOkAt`. A read of an earlier start (one that ends after a stop) changes nothing but a pause it is answered with. A start
 * reads every followed symbol afresh; `lastOkAt` and a pause outlive a stop and a start. */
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
  /** how the last read of this start ended; none before its first */
  let outcome: SourceState | undefined;
  /** each followed symbol read in this start, with when its last read was asked */
  const lastRead = new Map<string, number>();
  /** every read waits until then, after a 403, a 429, a redirect, a place rule or a ban, with these words */
  let pausedUntil = 0;
  let pausedFor = "";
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
        if (mine === run) outcome = unavailable(plainText(err instanceof Error ? err.message || err.name : String(err), FAILURE_MAX) || "an error");
        return;
      }
      if (!Array.isArray(got)) {
        // a pause holds whichever start the read was of: the host said it, and a pause outlives a stop and a start
        const pause = pauseOf(got, clock());
        if (pause) {
          pausedUntil = pause.until;
          pausedFor = pause.words;
        }
        if (mine === run) outcome = unavailable(pause ? pause.words : got.message);
        return;
      }
      if (mine !== run) return;
      sink(got.map((h) => busItemOf(h, symbol)));
      lastOkAt = new Date(clock()).toISOString();
      outcome = { id, state: "ok", lastOkAt };
    } catch {
      // only the bus's sink can throw here, and the bus contains its own failures: a rejection left to a timer would end the Market
    } finally {
      out = false;
    }
  };

  const tick = (mine: number, sink: (items: BusItemIn[]) => void, followed: () => readonly string[]): void => {
    if (out) return;
    const now = clock();
    const symbol = due(followed(), now);
    if (symbol === undefined) return;
    if (now < pausedUntil) {
      outcome = unavailable(pausedFor);
      return;
    }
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
      outcome = undefined;
      lastRead.clear();
      following = followed;
      every = setInterval(() => tick(mine, sink, followed), tickMs);
      every.unref?.();
    },
    stop() {
      run++;
      halt();
    },
    state: () => outcome ?? (following !== undefined && following().length === 0 ? { id, state: "ok", reason: NO_SYMBOL, ...since() } : unavailable(NOT_READ_YET)),
  };
}
