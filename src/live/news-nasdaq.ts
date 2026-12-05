/** NASDAQ'S FEED AS A BUS READER: the Market's per-symbol Nasdaq headlines (news.ts nasdaqNews) read for the news bus, round-robin over the
 * symbols the bus follows (spec 2026-12-04-followed-company-news-design.md §5.2: each symbol every three minutes, inside the `nasdaq-www`
 * line, which still paces every ask). Every NASDAQ_TICK_MS it reads at most one symbol: of those followed, the first never read, else the
 * one read longest ago once NASDAQ_EVERY_MS has passed since. A headline is handed as an item tagged with the one symbol it was asked for:
 * the bus marks lateness per set of symbols, so a newly followed symbol's backlog is not counted as lateness.
 *
 * A request that threw (E_VENUE_UNREACHABLE with no HTTP status) is asked once more at once, and never again that tick. A 403, a 429, a
 * redirect or a place rule pauses every read for PAUSE_MS, as politeHosts pauses a host. Any other refusal is the source's `unavailable` in
 * its own words. Its `headlines` is to be nasdaqNews()'s own, not the read cache's: a kept refusal would answer its one retry. news.ts is
 * imported for its types only: it sits in us-quotes.ts's import cycle (news-imports.test.ts). Never throws, never logs: the bus logs a
 * change of its word. */
import type { Refusal } from "../core/errors.ts";
import { PAUSE_MS } from "./local-http.ts";
import { NOT_READ_YET, type BusItemIn, type NewsReader, type SourceState } from "./news-bus.ts";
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

/** the HTTP status a refusal's `native` carries, when it carries one */
function statusOf(r: Refusal): number | undefined {
  const status = (r.native as { status?: unknown } | null | undefined)?.status;
  return typeof status === "number" ? status : undefined;
}

/** THE READER, over `o.headlines` (nasdaqNews().headlines). Its start says NOT_READ_YET (NO_SYMBOL while nothing is followed)
 * and ticks every `tickMs`; a tick that finds a read still out, nothing due, or every read paused asks nothing. A read's headlines go to
 * the sink, then the state is ok, `lastOkAt` the read's end; a refusal leaves the state unavailable, with the last `lastOkAt`. A read of an
 * earlier start (one that ends after a stop) changes nothing. A start reads every followed symbol afresh; `lastOkAt` and a pause outlive a
 * stop and a start. */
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
  /** every read waits until then, after a 403, a 429, a redirect or a place rule, with these words */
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

  /** what a refusal leaves: every read paused after a 403, a 429, a redirect or a place rule, else the source unavailable in the
   * refusal's own words */
  const refused = (r: Refusal): SourceState => {
    const status = statusOf(r);
    if (r.code === "E_VENUE_GEOBLOCKED" || status === 403 || status === 429 || (status !== undefined && status >= 300 && status < 400)) {
      pausedUntil = clock() + PAUSE_MS;
      pausedFor = `paused for ${PAUSE_MS / 60_000} minutes${status !== undefined ? ` after HTTP ${status}` : ""}`;
      return unavailable(pausedFor);
    }
    return unavailable(r.message);
  };

  const read = async (mine: number, symbol: string, sink: (items: BusItemIn[]) => void): Promise<void> => {
    out = true;
    try {
      let got = await o.headlines(symbol);
      // a request that threw is asked once more at once, and never again this tick
      if (mine === run && !Array.isArray(got) && got.code === "E_VENUE_UNREACHABLE" && statusOf(got) === undefined) got = await o.headlines(symbol);
      if (mine !== run) return;
      if (!Array.isArray(got)) {
        outcome = refused(got);
        return;
      }
      sink(got.map((h) => busItemOf(h, symbol)));
      lastOkAt = new Date(clock()).toISOString();
      outcome = { id, state: "ok", lastOkAt };
    } catch {
      // only the bus's sink can throw here (nasdaqNews answers every failure as a refusal), and the bus contains its own failures: a
      // rejection left to a timer would end the Market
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
