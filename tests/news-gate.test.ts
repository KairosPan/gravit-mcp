// face/tests/news-gate.test.ts
/** The news alerts' own gate (src/news-gate.ts, spec §5.9, §5.10), pure: six sends a rolling hour, at most three of
 * them market-wide, a catch-up's send among them; what the cap holds waits for one line in a later ET hour; the day
 * rebuilt from `alerts.jsonl` and `news.jsonl` as they are written; the stories quiet hours hold for the catch-up; and
 * when the catch-up is due. Times are Friday 2026-11-20, EST (UTC-5), unless said. Offline. */
import test from "node:test";
import assert from "node:assert/strict";
import type { DeliverResult } from "../src/desk-conversation.ts";
import type { NewsBatchRecord, NewsCatchUpRecord } from "../src/news-ledger.ts";
import {
  CATCH_UP_MAX_AGE_MS, CATCH_UP_RETRY_MS, NEWS_MARKET_PER_HOUR, NEWS_PER_HOUR, NEWS_UPDATES_PER_DAY, catchUpDue, countSend, emptyNewsDay,
  heldForCatchUp, newsBatchDue, newsGate, noteUpdate, rebuildNewsDay, takeNewsBatch, updatesToday, type HeldStory,
} from "../src/news-gate.ts";
import type { QuietRead } from "../src/quiet-hours.ts";
import type { AlertHit, NewsTrigger } from "../src/watch-eval.ts";

const T = (iso: string): number => Date.parse(iso);
const iso = (ms: number): string => new Date(ms).toISOString();
const MIN = 60_000;
const HOUR = 3_600_000;

/** A news alert as the news step records one: key `news:<story>`, label `news`, its symbol the message's label; sent,
 * or suppressed as `suppressed` says. */
function newsAlert(
  id: string, t: string,
  o: { story?: string; about?: string; label?: string; line?: string; decision?: NewsTrigger["decision"]; suppressed?: AlertHit["suppressed"] } = {},
): AlertHit {
  const story = o.story ?? "s-nvda";
  const about = o.about ?? "NVDA";
  const label = o.label ?? (about === "market" ? "大盘" : about);
  const trigger: NewsTrigger = {
    type: "news", story, items: [`i-${id}`], category: about === "market" ? "大盘" : "监管与诉讼", certainty: "媒体报道", about,
    decision: o.decision ?? "push", judged: true, label, line: o.line ?? `the line of ${id}`, text: `the text of ${id}`,
  };
  return {
    t, kind: "alert", id, pass: `p-${id}`, date: "2026-11-20", key: `news:${story}`, market: "us", symbol: label, label: "news", trigger, gap: false,
    quote: null, holding: null, plan: null, source: { file: "desk/rules.yml", index: 0 }, annotate: false,
    ...(o.suppressed === undefined ? { decision: "send" as const } : { decision: "suppressed" as const, suppressed: o.suppressed }),
  };
}

/** A price alert, sent: a level's. */
const priceAlert = (id: string, t: string): AlertHit => ({
  t, kind: "alert", id, pass: `p-${id}`, date: "2026-11-20", key: "level:desk/levels.yml:NVDA:stop:170:cross_down", market: "us", symbol: "NVDA",
  label: "stop", trigger: { type: "level", kind: "stop", price: 170, when: "cross_down" }, gap: false, quote: null, holding: null, plan: null,
  source: { file: "desk/levels.yml", index: 0 }, decision: "send", annotate: false,
});

/** The `delivered` record of alert `id`. */
const delivered = (id: string, t: string, delivery: DeliverResult): unknown => ({ t, kind: "delivered", id, delivery, latency: { tradeMs: null, receivedMs: null } });

/** A `catch-up` record: sent (its delivery) or dropped. */
const catchUp = (id: string, t: string, alerts: string[], end: { delivery: DeliverResult } | { dropped: "off" | "muted" }): NewsCatchUpRecord =>
  ({ t, kind: "catch-up", id, alerts, stories: [], ...end });

/** A `news-batch` record, sent. */
const newsBatch = (id: string, t: string, alerts: string[]): NewsBatchRecord => ({ t, kind: "news-batch", id, alerts, delivery: { sent: ["telegram:9"] } });

/** The records as the files give them back: through JSON, as written. */
const written = <R>(records: readonly R[]): R[] => JSON.parse(JSON.stringify(records)) as R[];

test("the values", () => {
  assert.equal(NEWS_PER_HOUR, 6);
  assert.equal(NEWS_MARKET_PER_HOUR, 3);
  assert.equal(NEWS_UPDATES_PER_DAY, 3);
  assert.equal(CATCH_UP_RETRY_MS, 900_000);
  assert.equal(CATCH_UP_MAX_AGE_MS, 57_600_000);
  assert.deepEqual(emptyNewsDay(), { sends: [], pending: [], updates: new Map() });
});

test("six an hour, three of them market-wide; the seventh held for the next ET hour's line", () => {
  const day = emptyNewsDay();
  const at = T("2026-11-20T15:05:00Z"); // 10:05 ET
  for (let i = 0; i < 3; i++) assert.deepEqual(newsGate(day, at + i * MIN, `a-m${i}`, true), { send: true }, `market-wide ${i + 1}`);
  assert.deepEqual(newsGate(day, at + 3 * MIN, "a-m3", true), { send: false, suppressed: "cap" }, "a fourth market-wide send is held");
  for (let i = 0; i < 3; i++) assert.deepEqual(newsGate(day, at + (4 + i) * MIN, `a-n${i}`, false), { send: true }, `a name send passes: ${4 + i} of six`);
  assert.deepEqual(newsGate(day, at + 7 * MIN, "a-n3", false), { send: false, suppressed: "cap" }, "the seventh name send is held");
  assert.deepEqual(day.sends.map((s) => s.market), [true, true, true, false, false, false]);
  assert.deepEqual(day.pending, [{ id: "a-m3", t: at + 3 * MIN }, { id: "a-n3", t: at + 7 * MIN }]);

  assert.equal(newsBatchDue(day, T("2026-11-20T15:59:59Z")), false, "that ET hour");
  assert.equal(newsBatchDue(day, T("2026-11-20T16:00:00Z")), true, "the next ET hour");
  assert.deepEqual(takeNewsBatch(day), ["a-m3", "a-n3"]);
  assert.deepEqual(day.pending, []);
  assert.equal(newsBatchDue(day, T("2026-11-20T17:00:00Z")), false, "nothing held, nothing due");

  assert.deepEqual(newsGate(day, at + HOUR - 1, "a-n4", false), { send: false, suppressed: "cap" }, "the first send is not yet an hour old");
  assert.deepEqual(newsGate(day, at + HOUR, "a-m4", true), { send: true }, "an hour after the first market-wide send, its place is free");
});

test("a catch-up's send counts against the cap", () => {
  const day = emptyNewsDay();
  const at = T("2026-11-20T12:30:00Z");
  countSend(day, at);
  assert.deepEqual(day.sends, [{ t: at, market: false }], "a catch-up is no market-wide send");
  for (let i = 0; i < 3; i++) assert.deepEqual(newsGate(day, at + (1 + i) * MIN, `a-m${i}`, true), { send: true });
  countSend(day, at + 4 * MIN);
  assert.deepEqual(newsGate(day, at + 5 * MIN, "a-n0", false), { send: true }, "the sixth");
  assert.deepEqual(newsGate(day, at + 6 * MIN, "a-n1", false), { send: false, suppressed: "cap" }, "two catch-ups and four news sends fill the hour");
  assert.deepEqual(newsGate(day, at + HOUR, "a-n2", false), { send: true }, "the first catch-up is an hour old");
});

test("updatesToday and noteUpdate: a story's updates on one ET date; another date starts again", () => {
  const day = emptyNewsDay();
  assert.equal(updatesToday(day, "s-1", "2026-11-20"), 0);
  noteUpdate(day, "s-1", "2026-11-20");
  noteUpdate(day, "s-1", "2026-11-20");
  assert.equal(updatesToday(day, "s-1", "2026-11-20"), 2);
  assert.equal(updatesToday(day, "s-2", "2026-11-20"), 0, "another story");
  noteUpdate(day, "s-1", "2026-11-21");
  assert.equal(updatesToday(day, "s-1", "2026-11-21"), 1, "the next ET date counts afresh");
});

test("rebuildNewsDay: the hour's news sends and sent catch-ups, the cap's holds no news-batch names, the updates that reach the phone by story and ET date", () => {
  const now = T("2026-11-20T16:30:00Z"); // 11:30 ET
  const alerts = written([
    newsAlert("a-name", "2026-11-20T15:40:00.000Z", { story: "s-1" }),
    newsAlert("a-market", "2026-11-20T15:45:00.000Z", { story: "s-m", about: "market" }),
    newsAlert("a-old", "2026-11-20T15:30:00.000Z", { story: "s-2" }),
    newsAlert("a-future", "2026-11-20T16:31:00.000Z", { story: "s-2" }),
    priceAlert("a-price", "2026-11-20T16:00:00.000Z"),
    /* one story's four updates today: sent, held by the cap, held by quiet hours, held by MUTE */
    newsAlert("a-upd-sent", "2026-11-20T16:00:00.000Z", { story: "s-upd", decision: "update" }),
    newsAlert("a-upd-cap", "2026-11-20T16:05:00.000Z", { story: "s-upd", decision: "update", suppressed: "cap" }),
    newsAlert("a-upd-quiet", "2026-11-20T16:10:00.000Z", { story: "s-upd", decision: "update", suppressed: "quiet" }),
    newsAlert("a-upd-muted", "2026-11-20T16:11:00.000Z", { story: "s-upd", decision: "update", suppressed: "muted" }),
    newsAlert("a-upd-yday", "2026-11-19T20:00:00.000Z", { story: "s-upd", decision: "update" }),
    newsAlert("a-other-yday", "2026-11-19T21:00:00.000Z", { story: "s-other", decision: "update", suppressed: "muted" }),
    newsAlert("a-other-off", "2026-11-19T21:30:00.000Z", { story: "s-other", decision: "update", suppressed: "off" }),
    newsAlert("a-other-quiet", "2026-11-19T22:00:00.000Z", { story: "s-other", decision: "update", suppressed: "quiet" }),
    newsAlert("a-cap-batched", "2026-11-20T15:50:00.000Z", { story: "s-3", suppressed: "cap" }),
    newsAlert("a-cap-old", "2026-11-20T15:20:00.000Z", { story: "s-4", suppressed: "cap" }),
    newsAlert("a-muted", "2026-11-20T16:12:00.000Z", { story: "s-5", suppressed: "muted" }),
    { t: "2026-11-20T16:00:00.000Z", kind: "batch", id: "b-1", date: "2026-11-20", alerts: ["a-upd-cap"] },
    "a torn line", null, { kind: "alert" },
  ]);
  const news = written([
    catchUp("c-sent", "2026-11-20T16:15:00.000Z", ["a-x"], { delivery: { sent: ["telegram:1"] } }),
    catchUp("c-queued", "2026-11-20T16:22:00.000Z", ["a-y"], { delivery: { queued: true } }),
    catchUp("c-quiet", "2026-11-20T16:20:00.000Z", ["a-z"], { delivery: { undelivered: "quiet hours" } }),
    catchUp("c-dropped", "2026-11-20T16:25:00.000Z", ["a-w"], { dropped: "muted" }),
    catchUp("c-old", "2026-11-20T15:00:00.000Z", ["a-v"], { delivery: { sent: ["telegram:2"] } }),
    newsBatch("n-1", "2026-11-20T16:00:00.000Z", ["a-cap-batched"]),
  ]);
  const day = rebuildNewsDay(alerts, news, now);
  assert.deepEqual(day.sends, [
    { t: T("2026-11-20T15:40:00Z"), market: false },
    { t: T("2026-11-20T15:45:00Z"), market: true },
    { t: T("2026-11-20T16:00:00Z"), market: false },
    { t: T("2026-11-20T16:15:00Z"), market: false },
    { t: T("2026-11-20T16:22:00Z"), market: false },
  ], "the hour's news sends, market-wide by about, and the catch-ups that went; none an hour old, none ahead of now, no price alert");
  assert.deepEqual(day.pending, [{ id: "a-upd-cap", t: T("2026-11-20T16:05:00Z") }], "the price watch's batch names nothing of the news cap's");
  assert.equal(updatesToday(day, "s-upd", "2026-11-20"), 2, "a sent, a quiet-held, a muted and a cap-held update of one story on one ET date are two");
  assert.equal(updatesToday(day, "s-other", "2026-11-20"), 0);
  assert.equal(updatesToday(day, "s-other", "2026-11-19"), 1, "a muted and an off update count for nothing, a quiet-held one does, on its own ET date");

  /* the rebuilt day gates as the run's would: five sends, one place left */
  assert.deepEqual(newsGate(day, now, "a-next", false), { send: true });
  assert.deepEqual(newsGate(day, now, "a-after", false), { send: false, suppressed: "cap" });
  assert.equal(newsBatchDue(day, T("2026-11-20T16:59:59Z")), false);
  assert.equal(newsBatchDue(day, T("2026-11-20T17:00:00Z")), true);
  assert.deepEqual(rebuildNewsDay([], [], now), emptyNewsDay());
});

test("heldForCatchUp: one line a story, held by the window or the Account, not yet caught up, at most 16 h old", () => {
  const now = T("2026-11-20T12:30:00Z"); // 07:30 ET, after a 21:00-07:00 window
  const alerts = written([
    newsAlert("a-push", "2026-11-20T03:00:00.000Z", { story: "s-a", line: "the push", suppressed: "quiet" }),
    newsAlert("a-upd", "2026-11-20T04:00:00.000Z", { story: "s-a", decision: "update", line: "the update", suppressed: "quiet" }),
    newsAlert("a-account", "2026-11-20T02:30:00.000Z", { story: "s-b", label: "AMD", about: "AMD", line: "held by the Account" }),
    delivered("a-account", "2026-11-20T02:30:01.000Z", { undelivered: "quiet hours" }),
    newsAlert("a-went", "2026-11-20T05:00:00.000Z", { story: "s-c" }),
    delivered("a-went", "2026-11-20T05:00:01.000Z", { sent: ["telegram:3"] }),
    newsAlert("a-paused", "2026-11-20T05:10:00.000Z", { story: "s-d" }),
    delivered("a-paused", "2026-11-20T05:10:01.000Z", { undelivered: "paused" }),
    newsAlert("a-caught", "2026-11-20T05:20:00.000Z", { story: "s-e", suppressed: "quiet" }),
    newsAlert("a-retry", "2026-11-20T05:30:00.000Z", { story: "s-f", line: "still held", suppressed: "quiet" }),
    newsAlert("a-dropped", "2026-11-20T05:40:00.000Z", { story: "s-g", suppressed: "quiet" }),
    newsAlert("a-17h", iso(now - 17 * HOUR), { story: "s-h", suppressed: "quiet" }),
    newsAlert("a-16h", iso(now - 16 * HOUR), { story: "s-i", line: "sixteen hours old", suppressed: "quiet" }),
    newsAlert("a-cap", "2026-11-20T06:00:00.000Z", { story: "s-j", suppressed: "cap" }),
    newsAlert("a-market", "2026-11-20T06:10:00.000Z", { story: "s-k", about: "market", line: "the market", suppressed: "quiet" }),
    newsAlert("a-bare", "2026-11-20T06:20:00.000Z", { story: "s-n", line: "a catch-up with no end", suppressed: "quiet" }),
    newsAlert("a-failed", "2026-11-20T06:25:00.000Z", { story: "s-o", line: "a catch-up that failed", suppressed: "quiet" }),
    newsAlert("a-queued", "2026-11-20T06:30:00.000Z", { story: "s-q", suppressed: "quiet" }),
    newsAlert("a-ahead", iso(now + 5 * MIN), { story: "s-l", line: "stamped ahead of now", suppressed: "quiet" }),
    "a torn line",
  ]);
  const news = written([
    catchUp("c-went", "2026-11-20T12:05:00.000Z", ["a-caught"], { delivery: { sent: ["telegram:4"] } }),
    catchUp("c-quiet", "2026-11-20T12:00:00.000Z", ["a-retry"], { delivery: { undelivered: "quiet hours" } }),
    catchUp("c-muted", "2026-11-20T12:10:00.000Z", ["a-dropped"], { dropped: "muted" }),
    catchUp("c-queued", "2026-11-20T12:11:00.000Z", ["a-queued"], { delivery: { queued: true } }),
    catchUp("c-failed", "2026-11-20T12:12:00.000Z", ["a-failed"], { delivery: { undelivered: "send failed: ECONNRESET" } }),
    /* a record with neither a delivery nor `dropped` */
    { t: "2026-11-20T12:13:00.000Z", kind: "catch-up", id: "c-bare", alerts: ["a-bare"], stories: [] } satisfies NewsCatchUpRecord,
  ]);
  const held: HeldStory[] = heldForCatchUp(alerts, news, now);
  assert.deepEqual(held, [
    { story: "s-i", alerts: ["a-16h"], t: iso(now - 16 * HOUR), label: "NVDA", line: "sixteen hours old" },
    { story: "s-b", alerts: ["a-account"], t: "2026-11-20T02:30:00.000Z", label: "AMD", line: "held by the Account" },
    { story: "s-a", alerts: ["a-push", "a-upd"], t: "2026-11-20T03:00:00.000Z", label: "NVDA", line: "the update" },
    { story: "s-f", alerts: ["a-retry"], t: "2026-11-20T05:30:00.000Z", label: "NVDA", line: "still held" },
    { story: "s-k", alerts: ["a-market"], t: "2026-11-20T06:10:00.000Z", label: "大盘", line: "the market" },
    { story: "s-n", alerts: ["a-bare"], t: "2026-11-20T06:20:00.000Z", label: "NVDA", line: "a catch-up with no end" },
    { story: "s-o", alerts: ["a-failed"], t: "2026-11-20T06:25:00.000Z", label: "NVDA", line: "a catch-up that failed" },
    { story: "s-l", alerts: ["a-ahead"], t: iso(now + 5 * MIN), label: "NVDA", line: "stamped ahead of now" },
  ], "oldest first; a push and its held update one line, the update's, at the push's time; a catch-up queued clears what it named, one with no end or one that failed clears nothing; an alert stamped ahead of now is held");

  /* a sent catch-up clears what it named; the story's later hold is held again, at its own time */
  const later = written([newsAlert("a-upd2", "2026-11-20T12:20:00.000Z", { story: "s-a", decision: "update", line: "another update", suppressed: "quiet" })]);
  const cleared = written([catchUp("c-a", "2026-11-20T12:10:00.000Z", ["a-push", "a-upd"], { delivery: { sent: ["telegram:5"] } })]);
  assert.deepEqual(heldForCatchUp([...alerts, ...later], [...news, ...cleared], now).find((h) => h.story === "s-a"),
    { story: "s-a", alerts: ["a-upd2"], t: "2026-11-20T12:20:00.000Z", label: "NVDA", line: "another update" });
  assert.deepEqual(heldForCatchUp([], [], now), []);
});

test("catchUpDue", () => {
  const night: QuietRead = { ok: true, quiet: { from: "21:00", to: "07:00" } };
  const off: QuietRead = { ok: true, quiet: null };
  const unread: QuietRead = { ok: false, reason: "the Account did not answer: ECONNREFUSED" };
  const inside = T("2026-11-20T11:00:00Z"); // 06:00 ET
  const after = T("2026-11-20T12:30:00Z"); // 07:30 ET

  assert.equal(catchUpDue({ held: 0, quiet: night, now: after }), false, "nothing held is never due");
  assert.equal(catchUpDue({ held: 0, quiet: unread, now: after }), false);

  const SEC = 1_000;
  assert.equal(catchUpDue({ held: 2, quiet: night, now: inside }), false, "the window holds now");
  assert.equal(catchUpDue({ held: 2, quiet: night, now: inside, lastTry: { at: inside - CATCH_UP_RETRY_MS } }), false, "the window holds now, whenever the last try");
  assert.equal(catchUpDue({ held: 2, quiet: night, now: after }), true, "the window is over, never tried");
  assert.equal(catchUpDue({ held: 2, quiet: off, now: inside }), true, "no window holds nothing");
  assert.equal(catchUpDue({ held: 2, quiet: night, now: after, lastTry: { at: after - MIN } }), false,
    "read and not holding: a try a minute ago, whatever its answer, waits");
  assert.equal(catchUpDue({ held: 2, quiet: night, now: after, lastTry: { at: after - (14 * MIN + 59 * SEC) } }), false, "read: tried 14 min 59 s ago");
  assert.equal(catchUpDue({ held: 2, quiet: night, now: after, lastTry: { at: after - 15 * MIN } }), true, "read: tried 15 minutes ago");
  assert.equal(catchUpDue({ held: 2, quiet: off, now: inside, lastTry: { at: inside - (14 * MIN + 59 * SEC) } }), false, "read off: tried 14 min 59 s ago");
  assert.equal(catchUpDue({ held: 2, quiet: off, now: inside, lastTry: { at: inside - 15 * MIN } }), true, "read off: tried 15 minutes ago");

  assert.equal(catchUpDue({ held: 2, quiet: unread, now: inside }), true, "not read and never tried");
  assert.equal(catchUpDue({ held: 2, quiet: unread, now: inside, lastTry: { at: inside - (14 * MIN + 59 * SEC) } }), false, "not read: tried 14 min 59 s ago");
  assert.equal(catchUpDue({ held: 2, quiet: unread, now: inside, lastTry: { at: inside - 15 * MIN } }), true, "not read: tried 15 minutes ago");
  assert.equal(15 * MIN, CATCH_UP_RETRY_MS);
});
