// face/tests/desk-fakes.ts
/** Fakes for the desk's clock row, shared by its offline tests - tests/firing.test.ts (one firing), and the clock
 * row's own tests and smoke (P2 Tasks 8 and 10):
 * - {@link WallClock}, a `DeskClock` on real UTC instants that moves only when told: `advance` fires the timers that
 *   fall due on the way, in order, each one's own work awaited when it returns its promise, as a running face would;
 *   `jump` and `set` move time and fire nothing, as a Mac that slept through the timers does;
 * - {@link recordingDeliver}, a `deliver` that records each text;
 * - {@link fakeCalendar}, a market calendar over fixed days.
 * Nothing here touches the disk, the network or a real timer. */
import type { DeliverOpts, DeliverResult } from "../src/desk-conversation.ts";
import type { DeskClock } from "../src/desk-session.ts";
import { etDate } from "../src/et.ts";
import type { DayAnswer, MarketCalendar, MarketSession, MarketWindow } from "../src/market-clock.ts";

/* ---------- the clock ---------- */

/** Whether a timer callback's return is work to await: anything with a `then`. */
const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function";

/**
 * A `DeskClock` that reads a real instant - `new WallClock("2026-11-27T17:30:04Z")` - and moves only when told.
 * `advance(ms)` is time passing in a running face: every timer that falls due on the way fires, in the order it falls
 * due (ties in the order they were set), each at its own instant. A callback that returns a promise has it awaited
 * before the next due timer is looked for - its rejection is the advance's own - and pending promise continuations
 * are flushed before, between and after (twenty turns of the event loop). `jump(ms)` and `set(iso)` move time and fire
 * nothing: the timers stay pending, overdue, until the next `advance` - `advance(0)` fires them - as a Mac's timers
 * wait out its sleep.
 *
 * THE CONTRACT for a callback that starts async work - a tick that reads the disk, then re-arms itself: it returns
 * that work's promise, or it re-arms before its first await. Work it leaves running gets only the flush, which real
 * I/O outlasts: a re-arm made after it lands once the advance has moved on, and that interval is lost. And the work it
 * returns must not wait on a later timer of the same clock - the advance awaits it before it looks for that timer, so
 * the two would wait on each other: the await is raced against `workBoundMs` of real time (10 s by default), past
 * which the advance rejects naming the timer, instead of the test hanging (npm test has no timeout of its own).
 */
export class WallClock implements DeskClock {
  private t: number;
  private timers: { at: number; fn: () => unknown; id: number }[] = [];
  private nextId = 1;
  private readonly workBoundMs: number;

  constructor(startIso: string, opts: { workBoundMs?: number } = {}) {
    this.t = WallClock.instant(startIso);
    this.workBoundMs = opts.workBoundMs ?? 10_000;
  }

  private static instant(iso: string): number {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) throw new RangeError(`WallClock takes an ISO instant, not ${JSON.stringify(iso)}`);
    return ms;
  }

  now(): number {
    return this.t;
  }

  /** A timer due `ms` from now - at once for a negative or non-finite `ms`, as Node clamps one. */
  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.push({ at: this.t + (Number.isFinite(ms) ? Math.max(0, ms) : 0), fn, id });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.timers = this.timers.filter((timer) => timer.id !== handle);
  }

  /** How many timers are set and not yet fired or cleared. */
  pending(): number {
    return this.timers.length;
  }

  /** When each timer set and not yet fired or cleared falls due, in milliseconds, earliest first. */
  due(): number[] {
    return this.timers.map((timer) => timer.at).sort((a, b) => a - b);
  }

  /** Let pending promise continuations run: twenty turns of the event loop. */
  async flush(): Promise<void> {
    for (let i = 0; i < 20; i++) await new Promise<void>((done) => { setImmediate(done); });
  }

  /** Move `ms` forward, firing each timer due on the way at its own instant and awaiting the promise a callback returns
   * (see the class doc). */
  async advance(ms: number): Promise<void> {
    const until = this.t + ms;
    await this.flush();
    for (;;) {
      const due = this.timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (due === undefined) break;
      this.timers = this.timers.filter((timer) => timer.id !== due.id);
      this.t = Math.max(this.t, due.at);
      const work = due.fn();
      if (isThenable(work)) await this.bounded(work, due.at);
      await this.flush();
    }
    this.t = Math.max(this.t, until);
    await this.flush();
  }

  /** `work`, raced against {@link workBoundMs} of real time: past it, a rejection naming the timer due at `at`. */
  private bounded(work: PromiseLike<unknown>, at: number): Promise<unknown> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`WallClock: the timer due at ${new Date(at).toISOString()} returned work that did not settle in ${this.workBoundMs} ms of real time - does it wait on a later timer of this clock?`));
      }, this.workBoundMs);
    });
    return Promise.race([Promise.resolve(work), late]).finally(() => clearTimeout(timer));
  }

  /** Move `ms` forward and fire nothing. */
  jump(ms: number): void {
    this.t += ms;
  }

  /** Read `iso` from now on - forward or back - and fire nothing. */
  set(iso: string): void {
    this.t = WallClock.instant(iso);
  }
}

/* ---------- delivery ---------- */

/** A `deliver` that records each text and the opts it went with, and answers `result` - or what `result` makes of the
 * text and its number, counted from 1 - else `{ sent: ["telegram:<that number>"] }`, as an outlet that sent it does. */
export function recordingDeliver(result?: DeliverResult | ((text: string, n: number) => DeliverResult)): {
  deliver(text: string, opts?: DeliverOpts): Promise<DeliverResult>;
  readonly texts: string[];
  readonly opts: (DeliverOpts | undefined)[];
} {
  const texts: string[] = [];
  const opts: (DeliverOpts | undefined)[] = [];
  return {
    texts,
    opts,
    deliver: async (text, o) => {
      texts.push(text);
      opts.push(o);
      if (result === undefined) return { sent: [`telegram:${texts.length}`] };
      return typeof result === "function" ? result(text, texts.length) : result;
    },
  };
}

/* ---------- the market calendar ---------- */

/**
 * A market calendar over fixed days: each market date `days` names is its session or `"closed"`; any other date is
 * `{ ok: false }`, as a calendar whose window does not hold it answers. `asked` lists the dates `today` was asked
 * about, a date once each time it changes, as the face's calendar asks its clock. `window()` is the days as one
 * window, from the first named to the last - `undefined` for none, and, as the face's calendar has no window before
 * its first ask returns, `undefined` until the first `today()` has settled; `peek()` likewise.
 * @param days - market date → its session (its `date` the same) or `"closed"`.
 * @param clock - the clock the calendar names.
 * @param dateOf - the market's date of an instant, as the face's calendar's `dateOf`: the New York date by default; an
 *   A-share fake passes `(n) => bjDate(new Date(n))`.
 */
export function fakeCalendar(
  days: Record<string, MarketSession | "closed">,
  clock = "fake clock",
  dateOf = (n: number) => etDate(new Date(n)),
): MarketCalendar & { readonly asked: string[] } {
  const asked: string[] = [];
  const dates = Object.keys(days).sort();
  let window: MarketWindow | undefined;
  if (dates.length > 0) {
    const first = Date.parse(`${dates[0]}T00:00:00Z`);
    const last = Date.parse(`${dates[dates.length - 1]}T00:00:00Z`);
    window = {
      from: dates[0],
      days: Math.round((last - first) / 86_400_000) + 1,
      source: "fake calendar",
      sessions: dates.flatMap((date) => {
        const day = days[date];
        return day === "closed" ? [] : [day];
      }),
    };
  }
  let answered = false;
  let latest: DayAnswer | undefined;
  return {
    clock,
    asked,
    async today(now) {
      const date = dateOf(now);
      if (asked.at(-1) !== date) asked.push(date);
      await Promise.resolve(); // an ask settles after the call, as the face's calendar's does
      const day = Object.hasOwn(days, date) ? days[date] : undefined;
      const answer: DayAnswer = day === undefined
        ? { ok: false, date, error: `the fake calendar has no ${date}` }
        : { ok: true, date, session: day, source: "fake calendar" };
      if (latest === undefined || date >= latest.date) latest = answer;
      /* as the face's calendar, only a window that holds the date makes the window known (p2-m26) */
      if (answer.ok) answered = true;
      return answer;
    },
    peek: () => latest,
    window: () => (answered ? window : undefined),
  };
}
