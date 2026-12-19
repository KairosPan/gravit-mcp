// face/src/news-gate.ts
/** The news alerts' own gate (spec 2026-12-04-followed-company-news-design.md §5.9, §5.10), pure: the cap, its batch,
 * the updates a story has had today, the day rebuilt from the ledgers, the stories quiet hours hold for the catch-up,
 * and when the catch-up is due. src/watch.ts's news step drives it; the price alerts' own gate (src/watch-eval.ts `gate`)
 * is untouched and separate, and its rebuild (`rebuildDay`) leaves every `news:` alert out.
 *
 * THE CAP ({@link newsGate}). {@link NEWS_PER_HOUR} sends in a rolling hour, updates and catch-ups among them
 * ({@link countSend}), at most {@link NEWS_MARKET_PER_HOUR} of them market-wide. What the cap holds waits in `pending`
 * for one line in a later ET hour ({@link newsBatchDue}: the price batch's rule, src/watch-eval.ts `batchDue`).
 *
 * THE UPDATES. A story has at most {@link NEWS_UPDATES_PER_DAY} updates an ET date. An update alert counts when it
 * reaches the phone, now or in the catch-up ({@link updateCounts}): sent, or held by quiet hours; one held by the cap,
 * MUTE or OFF does not. The step notes a run's by that rule and {@link rebuildNewsDay} reads a restart's by it, from the
 * alerts' `decision` and `suppressed`, so a run and a restart agree.
 *
 * THE CATCH-UP ({@link heldForCatchUp}, {@link catchUpDue}). A news alert held by the window (`suppressed: "quiet"`) or
 * sent and answered `{ undelivered: "quiet hours" }` by the Account waits for one catch-up after the window, tried every
 * {@link CATCH_UP_RETRY_MS} until it is delivered or {@link CATCH_UP_MAX_AGE_MS} old. A catch-up dropped under MUTE or
 * OFF clears what it named: silence was asked for.
 *
 * A news alert is an `alerts.jsonl` `alert` record whose key starts `news:` and whose trigger is a `NewsTrigger`; any
 * other line is passed over. No function here reads the clock: every `now` is the caller's. ET dates come from
 * src/et.ts.
 *
 * MODULE WEIGHT. Heavy: only the watch loads it (tests/desk-weight.test.ts lists it).
 * @module
 */
import type { DeliverResult } from "./desk-conversation.ts";
import { etDate } from "./et.ts";
import type { NewsRecord } from "./news-ledger.ts";
import { quietHolds, type QuietRead } from "./quiet-hours.ts";
import { HOUR_MS, batchDue, isAlertRecord, type AlertHit, type NewsTrigger } from "./watch-eval.ts";

/** The most news sends in a rolling hour, updates and catch-ups included; the rest wait for the cap's line. */
export const NEWS_PER_HOUR = 6;
/** The most market-wide news sends among them. */
export const NEWS_MARKET_PER_HOUR = 3;
/** The most updates one story sends an ET date. */
export const NEWS_UPDATES_PER_DAY = 3;
/** How long after a try, whatever its answer, the catch-up waits before it is tried again: 15 minutes. */
export const CATCH_UP_RETRY_MS = 900_000;
/** How old a held news alert may be and still wait for the catch-up: 16 h. */
export const CATCH_UP_MAX_AGE_MS = 57_600_000;

/** The news gate's state: the sends of the last hour (ms; a catch-up's among them, never market-wide), the alerts the
 * cap holds for its line, and each story's updates on the ET date of its latest. */
export interface NewsDay {
  sends: { t: number; market: boolean }[];
  pending: { id: string; t: number }[];
  updates: Map<string, { date: string; n: number }>;
}

/** A day with nothing sent, held or updated. */
export function emptyNewsDay(): NewsDay {
  return { sends: [], pending: [], updates: new Map() };
}

/** `day.sends` cut to the rolling hour before `now`. */
const pruned = (day: NewsDay, now: number): void => {
  day.sends = day.sends.filter((s) => now - s.t < HOUR_MS);
};

/**
 * The cap for one news alert: with {@link NEWS_PER_HOUR} sends in the rolling hour, or a market-wide alert with
 * {@link NEWS_MARKET_PER_HOUR} market-wide ones, it joins `pending`; else it is counted. OFF, MUTE and the window are the
 * caller's, before it.
 * @param day - the gate's state.
 * @param now - the alert's time.
 * @param id - the alert's id.
 * @param market - whether it is market-wide.
 */
export function newsGate(day: NewsDay, now: number, id: string, market: boolean): { send: true } | { send: false; suppressed: "cap" } {
  pruned(day, now);
  const marketWide = day.sends.filter((s) => s.market).length;
  if (day.sends.length >= NEWS_PER_HOUR || (market && marketWide >= NEWS_MARKET_PER_HOUR)) {
    day.pending.push({ id, t: now });
    return { send: false, suppressed: "cap" };
  }
  day.sends.push({ t: now, market });
  return { send: true };
}

/** A catch-up's send, counted against the hour: never market-wide. */
export function countSend(day: NewsDay, now: number): void {
  pruned(day, now);
  day.sends.push({ t: now, market: false });
}

/** Whether the cap's line falls due: some alerts are held, and `now` is in a later ET hour than the first - the price
 * batch's rule, src/watch-eval.ts `batchDue`. */
export function newsBatchDue(day: NewsDay, now: number): boolean {
  return batchDue(day, now);
}

/** The held alerts' ids, in the order held; `pending` is emptied. */
export function takeNewsBatch(day: NewsDay): string[] {
  const ids = day.pending.map((p) => p.id);
  day.pending = [];
  return ids;
}

/** The updates `story` has had on the ET date `date`: its update alerts of that date that count ({@link updateCounts}). */
export function updatesToday(day: NewsDay, story: string, date: string): number {
  const u = day.updates.get(story);
  return u !== undefined && u.date === date ? u.n : 0;
}

/** One more update of `story` on the ET date `date` - noted for each update alert that counts ({@link updateCounts}),
 * as {@link rebuildNewsDay} counts them; a new date starts the count again. */
export function noteUpdate(day: NewsDay, story: string, date: string): void {
  day.updates.set(story, { date, n: updatesToday(day, story, date) + 1 });
}

/** Whether an update alert counts toward its story's {@link NEWS_UPDATES_PER_DAY}: when it reaches the phone, now or in
 * the catch-up - sent, or held by quiet hours. One held by the cap, MUTE or OFF does not.
 * @param alert - the alert's `decision` and `suppressed`, as `alerts.jsonl` records them. */
export function updateCounts(alert: Pick<AlertHit, "decision" | "suppressed">): boolean {
  return alert.decision === "send" || alert.suppressed === "quiet";
}

/* ---------- the ledgers ---------- */

/** A news alert: an `alert` record of key `news:<story>` whose trigger is a news one. */
type NewsAlert = AlertHit & { trigger: NewsTrigger };

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";

/** Whether `x` is a news alert, by the trigger fields read here. */
function isNewsAlert(x: unknown): x is NewsAlert {
  if (!isAlertRecord(x) || x.kind !== "alert" || !x.key.startsWith("news:")) return false;
  const t: unknown = x.trigger;
  return isObject(t) && t.type === "news" && isText(t.story) && isText(t.about) && isText(t.label) && isText(t.line)
    && (t.decision === "push" || t.decision === "update");
}

/** The news alerts among `records`, each with its time, oldest first (two of one time in the ledger's order). */
function newsAlertsOf(records: readonly unknown[]): { at: number; r: NewsAlert }[] {
  const alerts: { at: number; r: NewsAlert }[] = [];
  for (const r of records) {
    if (!isNewsAlert(r)) continue;
    const at = Date.parse(r.t);
    if (Number.isFinite(at)) alerts.push({ at, r });
  }
  return alerts.sort((a, b) => a.at - b.at);
}

/** Whether a delivery went: sent or queued, not `undelivered`. */
const went = (d: DeliverResult | undefined): boolean => d !== undefined && !("undelivered" in d);

/**
 * The day as the ledgers leave it: `sends` the `send` decisions of the hour before `now` among the news alerts
 * (`market` when the trigger is `about` the market), and the `catch-up` records of that hour whose delivery went;
 * `pending` the news alerts the cap held within the hour that no `news-batch` record names (an older one would have had
 * its line by now, and is not restored); `updates` the news alerts of `decision "update"` that count
 * ({@link updateCounts}: sent, or `suppressed: "quiet"`), by story and its ET date.
 * @param alerts - `alerts.jsonl`'s lines, parsed; anything not a news alert is skipped.
 * @param news - `news.jsonl`'s records.
 * @param now - the time of the rebuild.
 */
export function rebuildNewsDay(alerts: readonly unknown[], news: readonly NewsRecord[], now: number): NewsDay {
  const inHour = (at: number): boolean => now - at < HOUR_MS && at <= now;
  const batched = new Set<string>();
  for (const r of news) if (r.kind === "news-batch") for (const id of r.alerts) batched.add(id);
  const day = emptyNewsDay();
  for (const { at, r } of newsAlertsOf(alerts)) {
    if (r.decision === "send" && inHour(at)) day.sends.push({ t: at, market: r.trigger.about === "market" });
    if (r.suppressed === "cap" && !batched.has(r.id) && inHour(at)) day.pending.push({ id: r.id, t: at });
    if (r.trigger.decision === "update" && updateCounts(r)) noteUpdate(day, r.trigger.story, etDate(new Date(at)));
  }
  for (const r of news) {
    if (r.kind !== "catch-up" || !went(r.delivery)) continue;
    const at = Date.parse(r.t);
    if (inHour(at)) day.sends.push({ t: at, market: false });
  }
  day.sends.sort((a, b) => a.t - b.t);
  return day;
}

/** One story the catch-up lists: its held alerts in the order held, the first one's time, the last one's label and
 * line. */
export interface HeldStory { story: string; alerts: string[]; t: string; label: string; line: string }

/**
 * The stories waiting for the catch-up, oldest first: the news alerts at most {@link CATCH_UP_MAX_AGE_MS} old held by
 * the window (`suppressed: "quiet"`) or sent and answered `{ undelivered: "quiet hours" }` (their last `delivered`
 * record), but those a `catch-up` record names that went or was dropped - one answered `undelivered` clears nothing.
 * One {@link HeldStory} a story: `t` its first held alert's, `label` and `line` its last's.
 * @param alerts - `alerts.jsonl`'s lines, parsed: the news alerts and their `delivered` records.
 * @param news - `news.jsonl`'s records: the `catch-up` ones are read.
 * @param now - the time of the read.
 */
export function heldForCatchUp(alerts: readonly unknown[], news: readonly NewsRecord[], now: number): HeldStory[] {
  const delivery = new Map<string, DeliverResult>();
  for (const r of alerts) if (isAlertRecord(r) && r.kind === "delivered") delivery.set(r.id, r.delivery);
  const caughtUp = new Set<string>();
  for (const r of news) {
    if (r.kind === "catch-up" && (r.dropped !== undefined || went(r.delivery))) for (const id of r.alerts) caughtUp.add(id);
  }
  const stories = new Map<string, HeldStory>();
  for (const { at, r } of newsAlertsOf(alerts)) {
    if (now - at > CATCH_UP_MAX_AGE_MS || caughtUp.has(r.id)) continue;
    const d = delivery.get(r.id);
    const held = r.suppressed === "quiet" || (r.decision === "send" && d !== undefined && "undelivered" in d && d.undelivered === "quiet hours");
    if (!held) continue;
    const { story, label, line } = r.trigger;
    const s = stories.get(story);
    if (s === undefined) stories.set(story, { story, alerts: [r.id], t: r.t, label, line });
    else {
      s.alerts.push(r.id);
      s.label = label;
      s.line = line;
    }
  }
  return [...stories.values()];
}

/**
 * Whether the catch-up is due (spec §5.9: "tried every 15 minutes until it is delivered or 16 h old"). Nothing held
 * never is; a window read and holding an alert now is not; else it is due when never tried, or when the last try began
 * {@link CATCH_UP_RETRY_MS} ago or more - whatever that try was answered, so a failure that persists costs one try a
 * quarter hour, never one a check.
 * @param input - how many stories are held, the window as read (one not read holds nothing), the time, and when the
 * last try began.
 */
export function catchUpDue(input: { held: number; quiet: QuietRead; now: number; lastTry?: { at: number } }): boolean {
  const { held, quiet, now, lastTry } = input;
  if (held <= 0) return false;
  if (quiet.ok && quietHolds("alert", now, quiet.quiet)) return false;
  return lastTry === undefined || now - lastTry.at >= CATCH_UP_RETRY_MS;
}
