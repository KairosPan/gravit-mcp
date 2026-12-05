// face/src/news-headlines.ts
/**
 * The headline read the why post (src/alert-text.ts `whyPost`) and `desk_headlines` (src/desk-tools.ts) share, plan
 * decision 13: the Market's news bus, mirrored in memory, beside today's per-symbol read (src/market-news.ts
 * `marketNews`, `GET /api/news`). The bus holds a day; a why post reads since its reference close, which over a weekend
 * is older, so the per-symbol read stays the fallback for older headlines - always asked, and merged while it answers.
 *
 * WHICH SYMBOLS. Each asked once, upper-cased. The bus and the names are asked for the call's symbols for the bus: the
 * first {@link NEWS_SYMBOLS_MAX} that are US tickers by the Market's rule (src/news-names.ts `US_TICKER`: it refuses a
 * read naming any other, or a 31st). A call with none asks neither. Every other symbol - one past the 30th, or
 * no such ticker - has the per-symbol read's answer alone; with no per-symbol read, why the bus was not asked.
 *
 * THE MIRROR. {@link createBusHeadlines} keeps the bus's items for the life of the face. A call with symbols for the bus
 * refreshes it once {@link BUS_REFRESH_MS} have passed since the last refresh began (the first such call always does):
 * one bus read after the mirror's own last `next`, with those symbols, which the Market's per-symbol readers then
 * follow. An answer under another epoch (the Market restarted) empties the mirror, which reads again from 0. A call that
 * comes while a refresh runs waits for it, so no cursor is read twice. Every refresh, whatever its answer, bounds the
 * mirror as the bus bounds itself: its items seen more than {@link BUS_MIRROR_MS} ago out (their `seenAt`, on
 * `deps.now`), then its oldest past {@link BUS_MIRROR_MAX}. The bus's state is its last refresh's: one that failed makes
 * the bus down, with its reason, until a refresh answers - the mirror is kept meanwhile, its cursor with it, and not read.
 *
 * WHOSE ITEMS. A symbol's bus headlines are the mirror's items, with a `time` at or after `since` (an unreadable `since`
 * keeps none), that src/news-match.ts `matchItem` gives to `nameOfSymbol(SYM, "rules", names)` (src/news-names.ts): the
 * source's tag, a ticker form, the Market's English or Chinese name, on the item's NFKC form. An English name that is a
 * common word (`Visa`) over-matches: the why post's model reads the headlines. A symbol for the bus has its names asked
 * once an ET day, and again once {@link NAMES_PARTIAL_MS} (ten minutes, as the Market keeps such an answer) have passed
 * when the answer named it no Chinese name; one read asks every symbol due, and a symbol asked while its ask runs waits
 * on that ask. A read that fails is asked again on the next call. The last answer had stands in while a newer ask runs or
 * after one fails; a symbol with none yet is matched by its tags and ticker forms alone. The cache holds the ET day's
 * symbols: each call that asks drops another day's that it does not ask.
 *
 * THE WAIT. The per-symbol read, the bus refresh and the names read are asked side by side. The per-symbol read is
 * waited for as long as it takes (its own cut); the bus side - the refresh and the names - at most {@link BUS_WAIT_MS}
 * on the timer seam (cleared when the bus side settles first), then the call answers from what is held: the mirror as it
 * stands (unless the bus is down), each symbol's names as held. What was late runs on and serves the next call. So a
 * slow names read (the Market's first ask of a day takes about 14 s) cannot hold the why post past its own 10 s
 * (src/watch.ts `WHY_READ_MS`) and lose the per-symbol headlines that came in time.
 *
 * THE MERGE. {@link headlineOf} makes an item a headline: its time, outlet and title as the wire cleaned them
 * (src/news-wire.ts), and its link, `""` when the wire gave none. A symbol's bus headlines come first, then the
 * per-symbol read's: one headline a link, the first; one with no link a title key (src/news-match.ts `titleKey`), the
 * first, and none whose key a headline with a link holds; newest first (a time `Date` cannot read counts as the oldest);
 * at most {@link BUS_HEADLINES_MAX}. A cold bus's empty first answer is an answer with no items: the merge holds the
 * per-symbol read's alone. A per-symbol read that failed leaves the bus's headlines when it has some, and its own reason
 * when the bus has none - an empty bus part is no "none": the bus holds a day and follows 30 symbols. The bus down leaves
 * the per-symbol read; both failing is `{ unavailable: "<the bus's reason>; <the per-symbol read's reason>" }` (`not
 * read` for a symbol it does not list). The read never rejects.
 *
 * MODULE WEIGHT. Light: types from src/market-news.ts, src/news-read.ts and src/news-wire.ts; values from
 * src/news-match.ts, src/news-names.ts and src/et.ts, all light. src/desk.ts imports it, and the two reads on first use.
 * @module
 */
import { etDate } from "./et.ts";
import type { Headline, NewsAnswer } from "./market-news.ts";
import { matchItem, titleKey } from "./news-match.ts";
import { nameOfSymbol, NEWS_SYMBOLS_MAX, US_TICKER } from "./news-names.ts";
import type { NewsBusRead, NewsNamesRead } from "./news-read.ts";
import type { BusAnswer, BusItem, NamesAnswer } from "./news-wire.ts";

/** The most headlines the read answers a symbol: its newest. */
export const BUS_HEADLINES_MAX = 12;
/** The most items the mirror keeps: the bus's own bound. */
export const BUS_MIRROR_MAX = 5_000;
/** How long after its sight (`seenAt`) the mirror keeps an item: the bus's own day. */
export const BUS_MIRROR_MS = 86_400_000;
/** How long after a refresh began a call refreshes the mirror again. */
export const BUS_REFRESH_MS = 15_000;
/** How long a call waits on the bus side - the refresh and the names - before it answers from what is held. */
export const BUS_WAIT_MS = 5_000;

/** What a symbol's bus part is: its headlines, the bus's reason when it is down, or `undefined` when not asked. */
type BusPart = Headline[] | { down: string } | undefined;

/** What a read threw, as its message. */
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A headline's time in milliseconds; one `Date` cannot read counts as the oldest. */
function timeOf(h: Headline): number {
  const ms = Date.parse(h.time);
  return Number.isNaN(ms) ? -Infinity : ms;
}

/**
 * A bus item as a headline.
 * @param item - an item as the wire kept it.
 * @returns its time, outlet and title as they are, and its link, `""` for none.
 */
export function headlineOf(item: BusItem): Headline {
  return { time: item.time, outlet: item.outlet, title: item.title, url: item.url ?? "" };
}

/** `lists` as one: one headline a link, one with no link a title key and none whose key a linked one holds, the first
 * kept; newest first, {@link BUS_HEADLINES_MAX} at most. */
function mergedOf(lists: readonly (readonly Headline[])[]): Headline[] {
  const all = lists.flat();
  const links = new Set<string>();
  const keys = new Set<string>();
  const kept: Headline[] = [];
  for (const h of all) {
    if (h.url === "" || links.has(h.url)) continue;
    links.add(h.url);
    keys.add(titleKey(h.title));
    kept.push(h);
  }
  for (const h of all) {
    if (h.url !== "") continue;
    const key = titleKey(h.title);
    if (keys.has(key)) continue;
    keys.add(key);
    kept.push(h);
  }
  return kept.sort((a, b) => timeOf(b) - timeOf(a)).slice(0, BUS_HEADLINES_MAX);
}

/** A symbol's answer from its bus part, the per-symbol read's (`undefined`: no such read) and why the bus was not
 * asked for it. An empty bus part is no "none" beside a per-symbol read that failed: the bus holds a day and its
 * per-symbol readers follow 30 symbols. */
function answerOf(bus: BusPart, legacy: NewsAnswer | undefined, unasked: string): NewsAnswer {
  if (legacy !== undefined && "headlines" in legacy) return { headlines: mergedOf([Array.isArray(bus) ? bus : [], legacy.headlines]) };
  if (Array.isArray(bus) && (bus.length > 0 || legacy === undefined)) return { headlines: mergedOf([bus]) };
  const reasons = [bus === undefined || Array.isArray(bus) ? undefined : bus.down, legacy?.unavailable].filter((r): r is string => r !== undefined);
  return { unavailable: reasons.length > 0 ? reasons.join("; ") : unasked };
}

/** How long after an answer with no Chinese name for a symbol its names are asked again: the Market keeps such an
 * answer ten minutes (market/src/live/news-names.ts `NAMES_RETRY_MS`). */
const NAMES_PARTIAL_MS = 600_000;

/** A symbol's names as held: the ET day and the time of the last ask, that ask while it runs, whether it failed, and
 * the last answer had (kept while a newer ask runs or after one fails). */
interface NamesHeld {
  day: string;
  asked: number;
  asking: Promise<void> | undefined;
  failed: boolean;
  got: NamesAnswer | undefined;
}

/**
 * The headline read over the bus, the names and the per-symbol read.
 * @param deps - the bus read and the names read (src/news-read.ts); `legacy`, the per-symbol read (src/market-news.ts
 * `marketNews`), none when absent; `now`, the clock the mirror's day, its refresh and the names' ET day and ten minutes
 * are measured on; `setTimeout` and `clearTimeout`, the timer the bus side's {@link BUS_WAIT_MS} runs on (the globals'
 * when absent).
 * @returns a read of `symbols`' headlines since `since`, keyed by each symbol upper-cased, in the order first asked.
 */
export function createBusHeadlines(deps: {
  bus: NewsBusRead;
  names: NewsNamesRead;
  legacy?: (symbols: readonly string[], since: string) => Promise<Map<string, NewsAnswer>>;
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}): (symbols: readonly string[], since: string) => Promise<Map<string, NewsAnswer>> {
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimeout ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms));
  const clearTimer = deps.clearTimeout ?? ((handle: unknown): void => clearTimeout(handle as NodeJS.Timeout));
  /* the mirror: the bus's items in seq order, under `epoch`, read up to `next` */
  let mirror: BusItem[] = [];
  let epoch: string | undefined;
  let next = 0;
  let refreshedAt: number | undefined;
  let refreshing: Promise<void> | undefined;
  /* the last refresh's reason when it failed */
  let down: string | undefined;
  /* each symbol's names, as held */
  const named = new Map<string, NamesHeld>();

  /** The mirror within its day, then its newest {@link BUS_MIRROR_MAX}. */
  const bound = (): void => {
    const at = now();
    mirror = mirror.filter((item) => at - Date.parse(item.seenAt) <= BUS_MIRROR_MS).slice(-BUS_MIRROR_MAX);
  };

  /** One refresh: after `next`, again from 0 when the epoch changed under a cursor; never rejects. */
  async function refresh(symbols: readonly string[]): Promise<void> {
    try {
      for (;;) {
        const after = next;
        let got: BusAnswer | { unreachable: string };
        try {
          got = await deps.bus(after, symbols);
        } catch (err) {
          got = { unreachable: messageOf(err) };
        }
        if ("unreachable" in got) {
          down = got.unreachable;
          return;
        }
        if (got.epoch !== epoch) {
          mirror = [];
          next = 0;
          epoch = got.epoch;
          if (after > 0) continue;
        }
        for (const item of got.items) {
          const last = mirror.at(-1);
          if (last === undefined || item.seq > last.seq) mirror.push(item);
        }
        next = got.next;
        down = undefined;
        return;
      }
    } finally {
      bound();
    }
  }

  /** The mirror refreshed when one is due, or the refresh under way. */
  function refreshed(symbols: readonly string[]): Promise<void> {
    const at = now();
    if (refreshing === undefined && (refreshedAt === undefined || at - refreshedAt >= BUS_REFRESH_MS)) {
      refreshedAt = at;
      refreshing = refresh(symbols).finally(() => {
        refreshing = undefined;
      });
    }
    return refreshing ?? Promise.resolve();
  }

  /** Whether `symbol`'s names are asked now: never asked; or its last ask is done and failed, was on another ET day, or
   * answered no Chinese name for it {@link NAMES_PARTIAL_MS} ago or more. */
  function namesDue(symbol: string, at: number, day: string): boolean {
    const held = named.get(symbol);
    if (held === undefined) return true;
    if (held.asking !== undefined) return false;
    if (held.failed || held.day !== day) return true;
    const zh = held.got !== undefined && Object.hasOwn(held.got, symbol) ? held.got[symbol]!.zh : [];
    return zh.length === 0 && at - held.asked >= NAMES_PARTIAL_MS;
  }

  /** The names asked for the symbols due, in one read (another day's symbols not asked now are dropped first); settles
   * once every symbol's ask has, never rejecting. */
  function askNames(symbols: readonly string[]): Promise<unknown> {
    const at = now();
    const day = etDate(new Date(at));
    for (const [symbol, held] of named) if (held.day !== day && !symbols.includes(symbol)) named.delete(symbol);
    const due = symbols.filter((symbol) => namesDue(symbol, at, day));
    if (due.length > 0) {
      const asking: Promise<void> = Promise.resolve()
        .then(() => deps.names(due))
        .then((got) => ("unreachable" in got ? undefined : got), () => undefined)
        .then((got) => {
          for (const symbol of due) {
            const held = named.get(symbol);
            if (held?.asking !== asking) continue;
            named.set(symbol, got === undefined ? { ...held, asking: undefined, failed: true } : { day, asked: at, asking: undefined, failed: false, got });
          }
        });
      for (const symbol of due) named.set(symbol, { day, asked: at, asking, failed: false, got: named.get(symbol)?.got });
    }
    return Promise.all(symbols.map((symbol) => named.get(symbol)?.asking));
  }

  /** `work`, waited for {@link BUS_WAIT_MS} at most on the timer seam, the timer cleared when `work` settles first. */
  function atMost(work: Promise<unknown>): Promise<void> {
    return new Promise<void>((done) => {
      const timer = setTimer(done, BUS_WAIT_MS);
      const settled = (): void => {
        clearTimer(timer);
        done();
      };
      void work.then(settled, settled);
    });
  }

  return async (symbols, since) => {
    const asked = [...new Set(symbols.map((symbol) => symbol.toUpperCase()))];
    const onBus = asked.filter((symbol) => US_TICKER.test(symbol)).slice(0, NEWS_SYMBOLS_MAX);
    const legacy = deps.legacy;
    /* the per-symbol read as long as it takes; the bus side at most BUS_WAIT_MS, then what is held (what is late runs
     * on, for the next call) */
    const [legacyRead] = await Promise.all([
      legacy === undefined
        ? undefined
        : Promise.resolve()
          .then(() => legacy(asked, since))
          .catch((err: unknown) => new Map(asked.map((symbol): [string, NewsAnswer] => [symbol, { unavailable: messageOf(err) }]))),
      onBus.length === 0 ? undefined : atMost(Promise.all([refreshed(onBus), askNames(onBus)])),
    ]);
    const rows = onBus.map((symbol) => nameOfSymbol(symbol, "rules", named.get(symbol)?.got ?? {}));
    const busDown = down;
    const from = Date.parse(since);
    const onTheBus = new Map<string, Headline[]>(rows.map((row) => [row.key, []]));
    if (busDown === undefined) {
      for (const item of mirror) {
        if (!(Date.parse(item.time) >= from)) continue;
        for (const match of matchItem(item, rows)) onTheBus.get(match.key)!.push(headlineOf(item));
      }
    }
    const out = new Map<string, NewsAnswer>();
    for (const symbol of asked) {
      const found = onTheBus.get(symbol);
      const bus: BusPart = found === undefined ? undefined : busDown === undefined ? found : { down: busDown };
      const fromLegacy = legacyRead === undefined ? undefined : legacyRead.get(symbol) ?? { unavailable: "not read" };
      const unasked = US_TICKER.test(symbol) ? `past the ${NEWS_SYMBOLS_MAX} symbols the bus is read for` : "not a US ticker";
      out.set(symbol, answerOf(bus, fromLegacy, unasked));
    }
    return out;
  };
}
