// face/tests/news-brief-lane.test.ts
/** The news briefs' runner (src/news-brief-lane.ts, spec §5.8, §5.12): the word a push ends with and the ET day's twelve,
 * read back from alerts.jsonl at a restart; the brief posted into the lane under its headline once the push went, in push
 * order, with the push's own pass and urgency; the day's alerts it is given (none lost to a restart); the follow's kind,
 * listing and note joined from the store; a refusal answered under the headline with its line and the invitation, noted
 * and recorded; the note's story and names first; nothing after the dispose. A fake lane, a recording `deliver` and the
 * records in arrays; the last case runs over the real lane (src/annotator.ts) with fake agents, to read the brief's turn
 * in events.jsonl. Each home sits INSIDE the repository, under tests/tmp/news-brief-lane-<pid>/, removed afterwards.
 * Nothing here reaches a Market, an Account, a model or a memory home. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAnnotator, type AnnotationPost } from "../src/annotator.ts";
import type { DeskLine } from "../src/conversation.ts";
import { ALERTS_FILE, deskDir, readEvents } from "../src/desk.ts";
import type { DeliverOpts, DeliverResult, PostResult } from "../src/desk-conversation.ts";
import type { DeskSessionCtxLike } from "../src/desk-session.ts";
import { etDate } from "../src/et.ts";
import { followOps, FOLLOWS_FILE } from "../src/follows.ts";
import { createNewsBriefs, NEWS_BRIEF_HOLDINGS_MS, NEWS_BRIEFS_DISPOSE_MS, type NewsBriefs, type NewsBriefsDeps } from "../src/news-brief-lane.ts";
import { NEWS_BRIEF_INVITE, NEWS_BRIEF_OUTSIDE_LINE, newsNoteLines, type NewsBriefHoldings } from "../src/news-brief.ts";
import type { Holding } from "../src/news-holdings.ts";
import type { NewsStory } from "../src/news-ledger.ts";
import type { NewsPush, NewsStatus, NewsStepDeps } from "../src/news-step.ts";
import type { AnnotatedRecord } from "../src/watch.ts";
import type { AlertAnnotation, AlertDelivered, AlertHit } from "../src/watch-eval.ts";
import { fakeAgents, fakeBus, WallClock } from "./desk-fakes.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const TMP = join(HERE, "tmp", `news-brief-lane-${process.pid}`);
after(() => rm(TMP, { recursive: true, force: true }));

let made = 0;
/** A fresh directory under {@link TMP}: a harness home, or a repository. */
async function freshDir(): Promise<string> {
  const dir = join(TMP, String(++made));
  await mkdir(dir, { recursive: true });
  return dir;
}

/** Poll until `ok` holds - the real lane settles on real file I/O, which no fake clock drives. */
async function waitFor(what: string, ok: () => boolean, ms = 5_000): Promise<void> {
  const until = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 2));
  }
}

const iso = (ms: number): string => new Date(ms).toISOString();
/** 21:20 ET on Thursday 2026-12-03. */
const NOW = Date.parse("2026-12-04T02:20:00.000Z");

/* ---------- Task 2's OpenAI story, and its push ---------- */

const L = "据华尔街日报，OpenAI 11 月年化营收约 500 亿美元，与 9 月持平，比内部目标低约 20%";
const BENZINGA = "benzinga:48151623",
  CLS = "cls:1987654";
const S = "The Wall Street Journal reported that OpenAI's annualized revenue run rate was about $50 billion in November, flat from September and about 20% below an internal target.";
const OPENAI: NewsStory = {
  id: "s-0123456789ab",
  t: "2026-12-04T02:15:00.000Z",
  about: "f_openai",
  label: "OpenAI",
  category: "财报与指引",
  certainty: "媒体报道",
  line: L,
  firstItem: BENZINGA,
  sources: [
    { outlet: "Benzinga", time: "2026-12-04T02:12:00.000Z", title: "OpenAI's November revenue run rate flat at about $50 billion, WSJ says", url: "https://www.benzinga.com/news/openai-revenue" },
    { outlet: "财联社", time: "2026-12-04T02:14:00.000Z", title: "OpenAI 11月年化营收约500亿美元", url: null },
  ],
  updates: [],
};
/** The message the phone got: spec §5.7's unlisted example. */
const SENT = ["OpenAI · 财报与指引 · 媒体报道", L, "来源：Benzinga 21:12 · 财联社 21:14 (ET)", "未上市 · 简报随后"].join("\n");

/** The push as the step hands `onPushed` one: delivered as `telegram:1`, its alert `a-1` of pass `p-1`; `over` it. */
const pushOf = (over: Partial<NewsPush> = {}): NewsPush => ({
  story: OPENAI, decision: "push", judged: true, alertId: "a-1", pass: "p-1", text: SENT, delivered: { id: "telegram:1", network: "telegram" },
  summaries: [{ id: BENZINGA, outlet: "Benzinga", summary: S }], sourceIds: [BENZINGA, CLS], ...over,
});
/** Push `n` of a day: a story of its own, its alert `a-<n>`, pass `p-<n>`, delivered as `telegram:<100 + n>`. */
const nthPush = (n: number): NewsPush => pushOf({
  story: { ...OPENAI, id: `s-${String(n).padStart(12, "0")}` }, alertId: `a-${n}`, pass: `p-${n}`, delivered: { id: `telegram:${100 + n}`, network: "telegram" },
});
/** What `briefWord` is told of a push, as the step tells it: before its alert, its text and its delivery exist. */
const askOf = (p: NewsPush): Parameters<NonNullable<NewsStepDeps["briefWord"]>>[0] => ({
  story: p.story, decision: p.decision, judged: p.judged, summaries: p.summaries, ...(p.held === undefined ? {} : { held: p.held }),
});

/** The news step's names: the follow (no store id), and CRWV from the holdings. */
const ROWS: NewsStatus["names"] = [
  { key: "f_openai", label: "OpenAI", from: "follow", matchedBy: ["OpenAI", "ChatGPT"], noChineseName: false },
  { key: "CRWV", label: "CRWV", from: "holdings", matchedBy: ["CRWV", "CoreWeave"], noChineseName: false },
];
const NVDA_HELD: Holding = { symbol: "NVDA", venue: "alpaca", side: "long", size: 120, usShare: true };
const HELD: NewsBriefHoldings = { ok: true, holdings: [NVDA_HELD] };

/* ---------- alerts.jsonl ---------- */

/** A news push's alert as the step records it, its message `text`. */
const pushAlert = (id: string, t: string, text: string, over: Partial<AlertHit> = {}): AlertHit => ({
  t, kind: "alert", id, pass: `p-file-${id}`, date: etDate(new Date(t)), key: `news:s-${id}`, market: "us", symbol: "OpenAI", label: "news",
  trigger: {
    type: "news", story: `s-${id}`, items: [`cls:${id}`], category: "财报与指引", certainty: "媒体报道", about: "f_openai", decision: "push", judged: true,
    label: "OpenAI", line: L, text,
  },
  gap: false, quote: null, holding: null, plan: null, source: { file: "rules.yml", index: 0 }, decision: "send", annotate: false, ...over,
});
/** A price alert on `symbol` at `t`, sent, its quote's change `chgPct`. */
const priceAlert = (id: string, t: string, symbol: string, label: string, chgPct: number, over: Partial<AlertHit> = {}): AlertHit => ({
  t, kind: "alert", id, pass: `p-${id}`, date: etDate(new Date(t)), key: `rule:${label}:${symbol}`, market: "us", symbol, label,
  trigger: { type: "move", rule: label, pct: 8 },
  gap: false, quote: { market: "us", price: 80, asOf: t, feed: "nasdaq", status: "live", prevClose: 87, chgPct, receivedAt: t },
  holding: null, plan: null, source: { file: "rules.yml", index: 0 }, decision: "send", annotate: true, ...over,
});
/** The watch's record of an alert its first read found lost: never sent. */
const lostOf = (id: string, t: string): AlertDelivered => ({ t, kind: "delivered", id, delivery: { undelivered: "lost to a restart" }, latency: { tradeMs: null, receivedMs: null } });

/** `records` as alerts.jsonl in `home`'s desk directory. */
async function writeAlerts(home: string, records: readonly unknown[]): Promise<void> {
  await mkdir(deskDir(home), { recursive: true });
  await writeFile(join(deskDir(home), ALERTS_FILE), records.map((r) => `${JSON.stringify(r)}\n`).join(""));
}

/** The lines between a post's fences, whatever its nonce. */
function blockOf(text: string): string[] {
  const lines = text.split("\n");
  return lines.slice(lines.findIndex((line) => line.startsWith("<<<news-data ")) + 1, lines.findIndex((line) => line.startsWith("<<<end ")));
}
/** The block's lines from the one after `head` up to the next that starts with `next`, or its end. */
function partOf(text: string, head: string, next?: string): string[] {
  const block = blockOf(text);
  const from = block.indexOf(head) + 1;
  const to = next === undefined ? -1 : block.findIndex((line, i) => i >= from && line.startsWith(next));
  return block.slice(from, to === -1 ? block.length : to);
}

/* ---------- the rig ---------- */

interface Rig {
  home: string;
  clock: { at: number };
  posts: AnnotationPost[];
  sends: { text: string; opts: DeliverOpts }[];
  annotations: AlertAnnotation[];
  annotated: AnnotatedRecord[];
  notes: DeskLine[];
  lines: string[];
  set: {
    on: () => boolean;
    names: () => NewsStatus["names"];
    holdings: () => Promise<NewsBriefHoldings>;
    /** The lane's answer to post `n` (from 1): opened on `s-<n>` by default. */
    answer: (input: AnnotationPost, n: number) => PostResult | Promise<PostResult>;
    /** `deliver`'s answer to send `n` (from 1): sent as `telegram:<n + 1>` by default (the push itself was `telegram:1`). */
    deliver: (text: string, n: number) => DeliverResult;
  };
  briefs: NewsBriefs;
}

async function rig(opts: { home?: string; over?: Partial<NewsBriefsDeps> } = {}): Promise<Rig> {
  const home = opts.home ?? await freshDir();
  const clock = { at: NOW };
  const posts: AnnotationPost[] = [];
  const sends: Rig["sends"] = [];
  const annotations: AlertAnnotation[] = [];
  const annotated: AnnotatedRecord[] = [];
  const notes: DeskLine[] = [];
  const lines: string[] = [];
  const set: Rig["set"] = {
    on: () => true,
    names: () => ROWS,
    holdings: async () => HELD,
    answer: (_input, n) => ({ opened: true, sessionId: `s-${n}` }),
    deliver: (_text, n) => ({ sent: [`telegram:${n + 1}`] }),
  };
  const briefs = createNewsBriefs({
    home,
    lane: {
      post: async (input) => {
        posts.push(input);
        return set.answer(input, posts.length);
      },
    },
    deliver: async (text, opts) => {
      sends.push({ text, opts });
      return set.deliver(text, sends.length);
    },
    note: (line) => { notes.push(line); },
    record: { annotation: (r) => { annotations.push(r); }, annotated: (r) => { annotated.push(r); } },
    briefOn: () => set.on(),
    names: () => set.names(),
    holdings: () => set.holdings(),
    now: () => clock.at,
    log: (line) => { lines.push(line); },
    ...opts.over,
  });
  return { home, clock, posts, sends, annotations, annotated, notes, lines, set, briefs };
}

/** The word for `push`, then the push handed over, as the step does both. */
function pushed(r: Rig, push: NewsPush): string | null {
  const word = r.briefs.briefWord(askOf(push));
  r.briefs.onPushed(push);
  return word;
}

/* ---------- the tests ---------- */

test("a new delivered push about a name says 简报随后 and gets one brief under its headline", async () => {
  const r = await rig();
  /* the file's own record of the push says another pass and no urgency: the runner reads the push's, never the file's */
  await writeAlerts(r.home, [
    pushAlert("a-1", "2026-12-04T02:15:00.000Z", SENT, { pass: "p-file", urgent: true }),
    priceAlert("a-crwv", "2026-12-04T00:42:00.000Z", "CRWV", "watch-crwv", -8),
  ]);
  assert.equal(pushed(r, pushOf()), "简报随后");
  await r.briefs.settled();
  assert.equal(r.posts.length, 1);
  const [post] = r.posts as [AnnotationPost];
  assert.equal(post.replyTo, "telegram:1");
  assert.deepEqual(post.source, { kind: "alert", symbol: "OpenAI", rule: "news" });
  assert.deepEqual(post.message, { kind: "news-brief", story: "s-0123456789ab", alert: "a-1", symbol: "OpenAI", pass: "p-1" });
  assert.ok(post.text.startsWith(`${NEWS_BRIEF_OUTSIDE_LINE}\n<<<news-data `), post.text.slice(0, 120));
  assert.equal("urgent" in post, false);
  /* the day's alerts on its names, from alerts.jsonl; its holdings and its names */
  assert.deepEqual(partOf(post.text, "Today's alerts on these names:"), ["- 19:42 ET CRWV watch-crwv −8.00%"]);
  assert.deepEqual(partOf(post.text, "Holdings (symbol · venue · side · size):", "Followed and watched names: "), ["- NVDA · alpaca · long · 120"]);
  assert.ok(blockOf(post.text).includes("Followed and watched names: CRWV (holdings)"));
  assert.deepEqual(r.annotations, [{ t: iso(NOW), kind: "annotation", pass: "p-1", alerts: ["a-1"], result: "opened", sessionId: "s-1", post: "news-brief" }]);
  /* an opened brief's reply, its note and its annotated record are the lane's */
  assert.deepEqual([r.sends, r.annotated, r.notes, r.lines], [[], [], [], []]);
});

test("briefs off: no word, and nothing posted; a briefOn that throws is no word, with one line", async () => {
  const r = await rig();
  r.set.on = () => false;
  assert.equal(pushed(r, pushOf()), null);
  r.set.on = () => { throw new Error("no status yet"); };
  assert.equal(pushed(r, nthPush(2)), null);
  await r.briefs.settled();
  assert.deepEqual([r.posts, r.annotations], [[], []]);
  assert.deepEqual(r.lines, ["gravit-face: desk: news brief: the rule could not be read (no status yet); the push gets no brief"]);
  /* and none counted: twelve more are promised */
  r.set.on = () => true;
  for (let n = 3; n < 15; n++) assert.equal(r.briefs.briefWord(askOf(nthPush(n))), "简报随后", String(n));
});

test("the thirteenth push of an ET day says 今日简报已满 and gets no brief; 00:00 ET counts from 0", async () => {
  const r = await rig();
  for (let n = 1; n <= 12; n++) assert.equal(pushed(r, nthPush(n)), "简报随后", String(n));
  await r.briefs.settled();
  assert.equal(r.posts.length, 12);
  assert.equal(pushed(r, nthPush(13)), "今日简报已满");
  await r.briefs.settled();
  assert.equal(r.posts.length, 12, "no brief for the thirteenth");
  /* 23:59:59 ET is the same day; 00:00:30 ET the next */
  r.clock.at = Date.parse("2026-12-04T04:59:59.000Z");
  assert.equal(pushed(r, nthPush(14)), "今日简报已满");
  r.clock.at = Date.parse("2026-12-04T05:00:30.000Z");
  assert.equal(pushed(r, nthPush(15)), "简报随后");
  await r.briefs.settled();
  assert.equal(r.posts.length, 13);
  assert.equal(r.posts.at(-1)!.replyTo, "telegram:115");
  /* never a word for an update, a market-wide push or a held one: none of them counts */
  assert.equal(r.briefs.briefWord({ ...askOf(nthPush(16)), decision: "update" }), null);
  assert.equal(r.briefs.briefWord({ ...askOf(nthPush(17)), story: { ...OPENAI, id: "s-market", about: "market" } }), null);
  assert.equal(r.briefs.briefWord({ ...askOf(nthPush(18)), held: "quiet" }), null);
});

test("a restart counts the day from alerts.jsonl; a promise made before it is never posted", async () => {
  const home = await freshDir();
  /* twelve of today's pushes promised a brief: the twelfth's word was the last one given */
  const promised = Array.from({ length: 12 }, (_, i) => pushAlert(`a-${i}`, iso(NOW - (i + 1) * 60_000), SENT));
  await writeAlerts(home, [...promised, pushAlert("a-old", "2026-12-03T02:00:00.000Z", SENT)]);
  const fresh = await rig({ home });
  await fresh.briefs.load();
  assert.equal(fresh.briefs.briefWord(askOf(nthPush(13))), "今日简报已满");
  /* one more of them lost to a restart counts for nothing: eleven, so one more is promised */
  await writeAlerts(home, [...promised, lostOf("a-0", iso(NOW))]);
  const again = await rig({ home });
  await again.briefs.load();
  assert.equal(again.briefs.briefWord(askOf(nthPush(13))), "简报随后");
  assert.equal(again.briefs.briefWord(askOf(nthPush(14))), "今日简报已满");
  /* a push of a story this run never promised - its word was given before the restart - gets no brief */
  const other = await rig({ home });
  other.briefs.onPushed(pushOf());
  await other.briefs.settled();
  assert.deepEqual([other.posts, other.annotations], [[], []]);
});

test("load with records counts the day from them alone, never from alerts.jsonl: an orphan the watch left out is not counted; the larger count stands", async () => {
  const home = await freshDir();
  /* the file holds twelve of today's promises: the twelfth an orphan, sent and never delivered, not yet marked lost */
  const promised = Array.from({ length: 12 }, (_, i) => pushAlert(`a-${i}`, iso(NOW - (i + 1) * 60_000), SENT));
  await writeAlerts(home, promised);
  const raw = await rig({ home });
  await raw.briefs.load();
  assert.equal(raw.briefs.briefWord(askOf(nthPush(13))), "今日简报已满", "the raw file counts the orphan");
  /* the watch's first read hands over eleven: the orphan it found lost left out */
  const r = await rig({ home });
  const loading = r.briefs.load(promised.slice(1));
  assert.equal(r.briefs.briefWord(askOf(nthPush(13))), "简报随后", "counted at the call, before it settles: eleven, so one more is promised");
  await loading;
  assert.equal(r.briefs.briefWord(askOf(nthPush(14))), "今日简报已满");
  assert.deepEqual(r.lines, []);
  /* records that count fewer than the words already given keep the words */
  const later = await rig({ home });
  for (let n = 1; n <= 3; n++) later.briefs.briefWord(askOf(nthPush(n)));
  await later.briefs.load([]);
  for (let n = 4; n <= 12; n++) assert.equal(later.briefs.briefWord(askOf(nthPush(n))), "简报随后", String(n));
  assert.equal(later.briefs.briefWord(askOf(nthPush(13))), "今日简报已满");
});

test("load: alerts.jsonl that cannot be read counts the day from 0, with one line; it never rejects", async () => {
  const home = await freshDir();
  await mkdir(join(deskDir(home), ALERTS_FILE), { recursive: true });
  const r = await rig({ home });
  await r.briefs.load();
  assert.equal(r.lines.length, 1);
  assert.match(r.lines[0]!, /^gravit-face: desk: news brief: alerts\.jsonl could not be read \(.+\); the day's briefs count from 0$/);
  assert.equal(r.briefs.briefWord(askOf(pushOf())), "简报随后");
});

test("a headline the outlet did not take gets no brief: held for quiet hours or paused alike; the day still counts it", async () => {
  const r = await rig();
  /* `{ undelivered: "quiet hours" }` joins the catch-up, `{ undelivered: "paused" }` nothing: to the runner both are
   * a push the phone did not get, delivered null, and neither gets a brief */
  assert.equal(pushed(r, { ...nthPush(1), delivered: null }), "简报随后");
  assert.equal(pushed(r, { ...nthPush(2), delivered: null }), "简报随后");
  await r.briefs.settled();
  assert.deepEqual([r.posts, r.annotations, r.annotated, r.sends], [[], [], [], []]);
  for (let n = 3; n <= 12; n++) assert.equal(r.briefs.briefWord(askOf(nthPush(n))), "简报随后", String(n));
  assert.equal(r.briefs.briefWord(askOf(nthPush(13))), "今日简报已满", "the two undelivered words counted");
  /* an update, or a push that was not promised, gets none either */
  r.briefs.onPushed({ ...nthPush(3), decision: "update" });
  r.briefs.onPushed(nthPush(99));
  await r.briefs.settled();
  assert.deepEqual(r.posts, []);
});

test("a refused brief answers under its headline with its line and the invitation", async () => {
  const r = await rig();
  r.set.answer = () => ({ refused: "budget", line: "L" });
  assert.equal(pushed(r, pushOf()), "简报随后");
  await r.briefs.settled();
  const text = `L\n${NEWS_BRIEF_INVITE}`;
  assert.equal(text, "L\n回一句，我出完整分析（持仓 / 中下游 / 竞争对手）");
  assert.deepEqual(r.sends, [{ text, opts: { kind: "alert", replyTo: "telegram:1" } }]);
  assert.deepEqual(r.annotations, [{ t: iso(NOW), kind: "annotation", pass: "p-1", alerts: ["a-1"], result: "refused", reason: "budget", post: "news-brief" }]);
  assert.deepEqual(r.annotated, [{ t: iso(NOW), kind: "annotated", pass: "p-1", sessionId: "", outcome: "refused", sent: ["telegram:2"], text, post: "news-brief" }]);
  assert.deepEqual(r.notes, [{
    kind: "alert", alert: "a-1", symbol: "OpenAI", pass: "p-1", label: "news-brief",
    text: `news story: s-0123456789ab\nsources: https://www.benzinga.com/news/openai-revenue\nnames in the brief: none\n\n${text}`,
  }]);
});

test("a brief refused for the spent token cap: its line once under its headline, then every push of that ET day says 今日简报已满 and gets nothing; 00:00 ET promises again; a restart forgets it", async () => {
  const r = await rig();
  const SPENT = "the news briefs' token budget for today is spent";
  r.set.answer = () => ({ refused: "budget", line: SPENT });
  assert.equal(pushed(r, nthPush(1)), "简报随后", "the cap is learnt from the lane's answer");
  await r.briefs.settled();
  assert.deepEqual(r.sends.map((s) => s.text), [`${SPENT}\n${NEWS_BRIEF_INVITE}`], "the refusal's line, once");
  for (let n = 2; n <= 5; n++) assert.equal(pushed(r, nthPush(n)), "今日简报已满", String(n));
  await r.briefs.settled();
  assert.deepEqual([r.posts.length, r.sends.length, r.annotations.length, r.annotated.length], [1, 1, 1, 1], "nothing posted, sent or recorded for them");
  /* 23:59:59 ET is the same day; 00:00:30 ET the next promises again, and the brief goes */
  r.clock.at = Date.parse("2026-12-04T04:59:59.000Z");
  assert.equal(pushed(r, nthPush(6)), "今日简报已满");
  r.clock.at = Date.parse("2026-12-04T05:00:30.000Z");
  r.set.answer = (_input, n) => ({ opened: true, sessionId: `s-${n}` });
  assert.equal(pushed(r, nthPush(7)), "简报随后");
  await r.briefs.settled();
  assert.equal(r.posts.length, 2);
  /* the full words promised nothing and counted nothing: the new day has eleven more */
  for (let n = 8; n <= 18; n++) assert.equal(r.briefs.briefWord(askOf(nthPush(n))), "简报随后", String(n));
  assert.equal(r.briefs.briefWord(askOf(nthPush(19))), "今日简报已满");

  /* a restart forgets the cap: the next runner promises, is refused once, and then says the day is full */
  const again = await rig({ home: r.home });
  again.set.answer = () => ({ refused: "budget", line: SPENT });
  assert.equal(pushed(again, nthPush(1)), "简报随后");
  await again.briefs.settled();
  assert.equal(pushed(again, nthPush(2)), "今日简报已满");
  await again.briefs.settled();
  assert.deepEqual([again.posts.length, again.sends.length], [1, 1]);
});

test("a cap refusal posted at 23:59:59 ET and answered at 00:00:01 ET marks the day it was posted full, never the next", async () => {
  const r = await rig();
  const SPENT = "the news briefs' token budget for today is spent";
  /* 23:59:59 ET on Thursday 2026-12-03; the lane answers at 00:00:01 ET on Friday */
  r.clock.at = Date.parse("2026-12-04T04:59:59.000Z");
  r.set.answer = () => {
    r.clock.at = Date.parse("2026-12-04T05:00:01.000Z");
    return { refused: "budget", line: SPENT };
  };
  assert.equal(pushed(r, nthPush(1)), "简报随后");
  await r.briefs.settled();
  assert.deepEqual(r.annotations.map((a) => (a.result === "refused" ? a.reason : a.result)), ["budget"]);
  /* 10:00 ET on Friday: Thursday's refusal leaves Friday's briefs promised */
  r.clock.at = Date.parse("2026-12-04T15:00:00.000Z");
  r.set.answer = (_input, n) => ({ opened: true, sessionId: `s-${n}` });
  assert.equal(pushed(r, nthPush(2)), "简报随后");
  await r.briefs.settled();
  assert.equal(r.posts.length, 2, "its brief is posted");
});

test("a refusal other than the cap's promises on: the pause, an error, the fence each leave the next word 简报随后", async () => {
  const r = await rig();
  const answers: PostResult[] = [
    { refused: "paused", line: "the desk is paused until 09:30 ET" },
    { refused: "error", line: "the desk could not annotate this alert: boom" },
    { refused: "fence", path: "desk/journal/AGENTS.md", line: "F" },
  ];
  r.set.answer = (_input, n) => answers[n - 1] ?? { opened: true, sessionId: `s-${n}` };
  for (let n = 1; n <= 4; n++) {
    assert.equal(pushed(r, nthPush(n)), "简报随后", String(n));
    await r.briefs.settled();
  }
  assert.equal(r.posts.length, 4);
});

test("every refusal gets the invitation, the not-annotated line and a lane that throws included; a reply deliver refuses is recorded, not noted", async () => {
  const r = await rig();
  const ERROR = "the desk could not annotate this alert: the desk agent was not made in 5 min";
  const answers: (() => PostResult | Promise<PostResult>)[] = [
    () => ({ refused: "error", line: ERROR }),
    () => ({ refused: "paused", line: "the desk is paused until 09:30 ET" }),
    () => Promise.reject(new Error("boom")),
    () => ({ refused: "fence", path: "desk/journal/AGENTS.md", line: "F" }),
  ];
  r.set.answer = (_input, n) => answers[n - 1]!();
  /* the pause holds the second's reply back */
  r.set.deliver = (_text, n) => (n === 2 ? { undelivered: "paused" } : { sent: [`telegram:${n + 1}`] });
  for (let n = 1; n <= 4; n++) assert.equal(pushed(r, nthPush(n)), "简报随后", String(n));
  await r.briefs.settled();
  const texts = [ERROR, "the desk is paused until 09:30 ET", "the desk could not annotate this alert: boom", "F"].map((line) => `${line}\n${NEWS_BRIEF_INVITE}`);
  assert.deepEqual(r.sends.map((s) => [s.text, s.opts.replyTo]), texts.map((text, i) => [text, `telegram:${101 + i}`]));
  assert.deepEqual(r.annotations.map((a) => [a.pass, a.result, a.reason]), [["p-1", "refused", "error"], ["p-2", "refused", "paused"], ["p-3", "refused", "error"], ["p-4", "refused", "fence"]]);
  assert.deepEqual(r.annotated.map((a) => [a.pass, a.outcome, a.sent, a.text, a.post]), [
    ["p-1", "refused", ["telegram:2"], texts[0], "news-brief"],
    ["p-2", "refused", [], texts[1], "news-brief"],
    ["p-3", "refused", ["telegram:4"], texts[2], "news-brief"],
    ["p-4", "refused", ["telegram:5"], texts[3], "news-brief"],
  ]);
  assert.deepEqual(r.notes.map((n) => [n.kind === "alert" ? n.pass : undefined, n.kind === "alert" ? n.label : undefined]), [["p-1", "news-brief"], ["p-3", "news-brief"], ["p-4", "news-brief"]]);
});

test("an urgent push's brief is posted urgent, and a refusal of it delivered urgent", async () => {
  const r = await rig();
  /* the file says nothing urgent: the push's own mark decides */
  await writeAlerts(r.home, [pushAlert("a-1", "2026-12-04T02:15:00.000Z", SENT)]);
  assert.equal(pushed(r, pushOf({ urgent: true })), "简报随后");
  await r.briefs.settled();
  assert.equal(r.posts[0]!.urgent, true);
  r.set.answer = () => ({ refused: "budget", line: "L" });
  assert.equal(pushed(r, { ...nthPush(2), urgent: true }), "简报随后");
  await r.briefs.settled();
  assert.deepEqual(r.sends.map((s) => s.opts), [{ kind: "urgent", replyTo: "telegram:102" }]);
});

test("the note carries the story, its links and the names the brief listed, before the reply", async () => {
  const r = await rig();
  pushed(r, pushOf());
  await r.briefs.settled();
  const B = ["发生了什么：据华尔街日报报道，OpenAI 营收低于内部目标。", "和你有关：CRWV（算力供应商）", "市场反应：CRWV 80.00 −8.0%", "来源：Benzinga https://www.benzinga.com/news/openai-revenue", NEWS_BRIEF_INVITE].join("\n");
  const line: DeskLine = { kind: "alert", alert: "a-1", symbol: "OpenAI", pass: "p-1", label: "annotation", text: B };
  assert.deepEqual(r.briefs.noteLine(line), {
    ...line,
    label: "news-brief",
    text: `news story: s-0123456789ab\nsources: https://www.benzinga.com/news/openai-revenue\nnames in the brief: CRWV\n\n${B}`,
  });
  /* the pass is forgotten: a second call, a line of another pass and a line of another kind come back as given */
  assert.deepEqual(r.briefs.noteLine(line), line);
  const other: DeskLine = { ...line, pass: "p-other" };
  assert.deepEqual(r.briefs.noteLine(other), other);
  const schedule: DeskLine = { kind: "schedule", order: "preclose", firing: "f", date: "2026-12-03", text: "x" };
  assert.deepEqual(r.briefs.noteLine(schedule), schedule);
});

test("two pushes seconds apart: two briefs in push order, each under its own headline, each note its own story", async () => {
  const r = await rig();
  const B_STORY: NewsStory = {
    ...OPENAI, id: "s-bbbbbbbbbbbb", label: "CRWV", about: "CRWV", line: "CoreWeave 据报获得新融资",
    sources: [{ outlet: "Reuters", time: "2026-12-04T02:16:00.000Z", title: "CoreWeave raises", url: "https://www.reuters.com/crwv" }],
  };
  /* the first's holdings read is slow: the second still waits for it */
  let slow: (() => void) | undefined;
  r.set.holdings = () => new Promise<NewsBriefHoldings>((done) => { slow = () => { done(HELD); }; });
  assert.equal(pushed(r, pushOf()), "简报随后");
  r.clock.at += 2_000;
  assert.equal(pushed(r, pushOf({ story: B_STORY, alertId: "a-2", pass: "p-2", delivered: { id: "telegram:3", network: "telegram" }, sourceIds: ["reuters:1"], summaries: [] })), "简报随后");
  await waitFor("the first brief's holdings read", () => slow !== undefined);
  assert.equal(r.posts.length, 0);
  r.set.holdings = async () => HELD;
  slow!();
  await r.briefs.settled();
  assert.deepEqual(r.posts.map((p) => [p.replyTo, p.message.story, p.message.pass]), [["telegram:1", "s-0123456789ab", "p-1"], ["telegram:3", "s-bbbbbbbbbbbb", "p-2"]]);
  const note = (pass: string): string => r.briefs.noteLine({ kind: "alert", alert: "x", symbol: "x", pass, label: "annotation", text: "和你有关：NVDA" }).text;
  assert.equal(note("p-2"), "news story: s-bbbbbbbbbbbb\nsources: https://www.reuters.com/crwv\nnames in the brief: NVDA\n\n和你有关：NVDA");
  assert.equal(note("p-1"), "news story: s-0123456789ab\nsources: https://www.benzinga.com/news/openai-revenue\nnames in the brief: NVDA\n\n和你有关：NVDA");
});

test("a remembered brief is forgotten a day on, at the next job", async () => {
  const r = await rig();
  pushed(r, pushOf());
  await r.briefs.settled();
  r.clock.at = NOW + 86_400_001;
  pushed(r, nthPush(2));
  await r.briefs.settled();
  const line = { kind: "alert", alert: "a-1", symbol: "OpenAI", pass: "p-1", label: "annotation", text: "B" } as const;
  assert.deepEqual(r.briefs.noteLine(line), line, "the day-old pass is gone");
  assert.deepEqual(r.briefs.noteLine({ ...line, pass: "p-2" }), { ...line, pass: "p-2", label: "news-brief", text: `${newsNoteLines(nthPush(2).story, [])}\n\nB` }, "the new one is kept");
});

test("holdings that reject are unknown in the post; names that throw are none, with one line", async () => {
  const r = await rig();
  r.set.holdings = () => Promise.reject(new Error("boom"));
  r.set.names = () => { throw new Error("no status"); };
  pushed(r, pushOf());
  await r.briefs.settled();
  const text = r.posts[0]!.text;
  assert.deepEqual(partOf(text, "Holdings (symbol · venue · side · size):", "Followed and watched names: "), ["- unknown: boom"]);
  assert.ok(blockOf(text).includes("Followed and watched names: none"));
  assert.ok(blockOf(text).includes("Name: OpenAI (f_openai) · matched by its name"));
  assert.deepEqual(r.lines, ["gravit-face: desk: news brief: the news step's names could not be read (no status); the brief goes without them"]);
});

test("a holdings read that has not answered in 10 s on the runner's clock: the brief goes with the holdings unknown; one that answers clears its bound", async () => {
  /* the runner's timers, fired by hand */
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const clock = {
    setTimeout: (fn: () => void, ms: number) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimeout: (h: unknown) => { (h as { live: boolean }).live = false; },
  };
  const r = await rig({ over: { clock } });
  assert.equal(NEWS_BRIEF_HOLDINGS_MS, 10_000);
  /* the Account's first read hangs */
  r.set.holdings = () => new Promise<NewsBriefHoldings>(() => {});
  pushed(r, pushOf());
  await waitFor("the holdings' bound", () => timers.length === 1);
  assert.deepEqual([timers[0]!.ms, r.posts.length], [NEWS_BRIEF_HOLDINGS_MS, 0], "the brief waits for the read, at most its bound");
  timers[0]!.fn();
  await r.briefs.settled();
  assert.deepEqual(partOf(r.posts[0]!.text, "Holdings (symbol · venue · side · size):", "Followed and watched names: "), ["- unknown: the Account's holdings did not answer in 10 s"]);
  /* a read that answers in time: its holdings, and the bound cleared */
  r.set.holdings = async () => HELD;
  pushed(r, nthPush(2));
  await r.briefs.settled();
  assert.deepEqual(partOf(r.posts[1]!.text, "Holdings (symbol · venue · side · size):", "Followed and watched names: "), ["- NVDA · alpaca · long · 120"]);
  assert.deepEqual(timers.map((t) => t.ms), [NEWS_BRIEF_HOLDINGS_MS, NEWS_BRIEF_HOLDINGS_MS]);
  assert.equal(timers[1]!.live, false, "the second read's bound cleared, never fired");
});

test("the day's alerts handed to the post: none the watch found lost to a restart; alerts.jsonl unreadable is none, with one line", async () => {
  const r = await rig();
  await writeAlerts(r.home, [
    priceAlert("a-crwv", "2026-12-04T00:42:00.000Z", "CRWV", "watch-crwv", -8),
    priceAlert("a-lost", "2026-12-04T00:50:00.000Z", "NVDA", "watch-nvda", -4),
    lostOf("a-lost", "2026-12-04T00:51:00.000Z"),
    priceAlert("a-cap", "2026-12-04T00:55:00.000Z", "CRWV", "watch-crwv", -9, { decision: "suppressed", suppressed: "cap" }),
    "a torn line",
  ]);
  pushed(r, pushOf());
  await r.briefs.settled();
  assert.deepEqual(partOf(r.posts[0]!.text, "Today's alerts on these names:"), ["- 19:42 ET CRWV watch-crwv −8.00%"]);
  assert.deepEqual(r.lines, []);

  const u = await rig();
  await mkdir(join(deskDir(u.home), ALERTS_FILE), { recursive: true });
  pushed(u, pushOf());
  await u.briefs.settled();
  assert.deepEqual(partOf(u.posts[0]!.text, "Today's alerts on these names:"), ["- none"]);
  assert.equal(u.lines.length, 1);
  assert.match(u.lines[0]!, /^gravit-face: desk: news brief: alerts\.jsonl could not be read \(.+\); the brief goes without the day's alerts$/);
});

test("the Name line carries the follow's kind, listing and note from the store, joined by the row's follow id", async () => {
  const home = await freshDir();
  const ops = followOps({ home, now: () => NOW });
  const proposal = await ops.propose({ name: "OpenAI", kind: "company", listing: "unlisted", names: ["OpenAI", "ChatGPT"], note: "watch revenue", origin: { kind: "web" } });
  const { follow } = await ops.confirm(proposal.id);
  const r = await rig({ home });
  r.set.names = () => [{ key: follow.id, label: "OpenAI", from: "follow", follow: follow.id, matchedBy: ["OpenAI", "ChatGPT"], noChineseName: false }];
  const story = { ...OPENAI, about: follow.id };
  pushed(r, pushOf({ story }));
  await r.briefs.settled();
  assert.ok(blockOf(r.posts[0]!.text).includes(`Name: OpenAI (${follow.id}) · company · unlisted · matched by OpenAI · ChatGPT · note: watch revenue`), blockOf(r.posts[0]!.text).join("\n"));
  assert.deepEqual(r.lines, []);

  /* a store that cannot be read: the name without its follow's parts, and one line */
  await writeFile(join(deskDir(home), FOLLOWS_FILE), "{ torn");
  pushed(r, pushOf({ story: { ...story, id: "s-cccccccccccc" }, alertId: "a-2", pass: "p-2" }));
  await r.briefs.settled();
  assert.ok(blockOf(r.posts[1]!.text).includes(`Name: OpenAI (${follow.id}) · matched by OpenAI · ChatGPT`));
  assert.equal(r.lines.length, 1);
  assert.match(r.lines[0]!, /^gravit-face: desk: news brief: the follows could not be read \(.+\); the names go without their follows$/);
});

test("after dispose a push posts nothing; a post the lane answers after it sends and records nothing", async () => {
  const r = await rig();
  /* the first post waits; the dispose comes while it does; the lane's shutdown then refuses it */
  let answer!: (result: PostResult) => void;
  r.set.answer = () => new Promise<PostResult>((done) => { answer = done; });
  pushed(r, pushOf());
  await new Promise((done) => setImmediate(done));
  await waitFor("the post", () => r.posts.length === 1);
  const disposing = r.briefs.dispose();
  answer({ refused: "error", line: "the desk could not annotate this alert: the desk is shut down" });
  await disposing;
  assert.deepEqual([r.sends, r.annotations, r.annotated, r.notes], [[], [], [], []], "no shutdown refusal on the phone");
  /* a push after it: no word, and no job starts */
  r.set.answer = () => ({ opened: true, sessionId: "late" });
  assert.equal(pushed(r, nthPush(2)), null, "a disposed runner promises no brief");
  r.briefs.onPushed(nthPush(3));
  await r.briefs.settled();
  assert.equal(r.posts.length, 1);
});

test("dispose waits for a post that never answers at most its bound", async () => {
  const r = await rig();
  r.set.answer = () => new Promise<PostResult>(() => {});
  pushed(r, pushOf());
  await waitFor("the post", () => r.posts.length === 1);
  /* the bound's timer is unref'd, as a face's must be: here nothing else holds the event loop open */
  const keep = setTimeout(() => {}, 10_000);
  const began = Date.now();
  await r.briefs.dispose();
  const took = Date.now() - began;
  clearTimeout(keep);
  assert.equal(NEWS_BRIEFS_DISPOSE_MS, 2_000);
  assert.ok(took >= NEWS_BRIEFS_DISPOSE_MS - 50 && took < NEWS_BRIEFS_DISPOSE_MS + 1_500, `took ${took} ms`);
  assert.deepEqual([r.annotations, r.sends], [[], []]);
});

/* ---------- over the real lane ---------- */

const ROUTE = { provider: "deepseek-official", model: "deepseek-flash" };
const USAGE = { inputTokens: 1200, outputTokens: 34, cacheReadTokens: 1000, cacheWriteTokens: 0, totalTokens: 2234 };

test("over the real lane: the brief's turn is a news-brief turn in events.jsonl; its reply ends with the invitation; its note starts with the story", async () => {
  const home = await freshDir();
  const root = await freshDir();
  const agents = fakeAgents();
  const bus = fakeBus();
  const clock = new WallClock(iso(NOW));
  const sends: [string, DeliverOpts][] = [];
  const notes: DeskLine[] = [];
  const annotations: AlertAnnotation[] = [];
  const annotated: AnnotatedRecord[] = [];
  const deliver = async (text: string, opts: DeliverOpts): Promise<DeliverResult> => {
    sends.push([text, opts]);
    return { sent: [`telegram:${sends.length + 1}`] };
  };
  let briefs: NewsBriefs | undefined;
  /* wired as src/desk.ts wires the brief's lane: its note through the runner's noteLine, its annotated record marked */
  const lane = createAnnotator({
    session: { ctx: {} as DeskSessionCtxLike, root, home, route: ROUTE, installModelSelection: () => () => {} },
    home, root, on: bus.on, deliver,
    note: (line) => { notes.push(briefs!.noteLine(line)); },
    onAnnotated: (rec) => { annotated.push({ ...rec, post: "news-brief" }); },
    spentLine: async () => undefined,
    tail: NEWS_BRIEF_INVITE,
    clock,
    log: () => {},
    createAgent: (opts) => agents.createAgent(opts),
  });
  briefs = createNewsBriefs({
    home, lane, deliver, note: (line) => { notes.push(line); },
    record: { annotation: (rec) => { annotations.push(rec); }, annotated: (rec) => { annotated.push(rec); } },
    briefOn: () => true, names: () => ROWS, holdings: async () => HELD, now: () => clock.now(), log: () => {},
  });
  assert.equal(briefs.briefWord(askOf(pushOf())), "简报随后");
  briefs.onPushed(pushOf());
  await briefs.settled();
  const agent = agents.agents[0]!;
  const source = agent.followups[0]!.source as Record<string, unknown>;
  assert.deepEqual(source, { kind: "news-brief", story: "s-0123456789ab", alert: "a-1", symbol: "OpenAI", pass: "p-1" });
  assert.ok(agent.text(0)!.startsWith(`[alert · OpenAI · news]\n${NEWS_BRIEF_OUTSIDE_LINE}\n`), agent.text(0)!.slice(0, 80));

  /* the turn, as dsh reports it: its message's source is the post's */
  const B = "发生了什么：据华尔街日报报道，OpenAI 营收低于内部目标。\n和你有关：CRWV（算力供应商）";
  bus.emit(agent.id, "turn/start", { turn: 1 });
  bus.emit(agent.id, "step/start", { turn: 1, step: 1 });
  bus.emit(agent.id, "user/message", { id: "m-1", role: "user", content: [{ type: "text", text: "x" }], source });
  bus.emit(agent.id, "assistant/message", {
    turn: 1, step: 1, usage: USAGE,
    message: { id: "a-1", role: "assistant", content: [{ type: "text", text: B }], source: { kind: "model", provider: "stub", model: "echo" } },
  });
  bus.emit(agent.id, "step/end", { turn: 1, step: 1 });
  bus.emit(agent.id, "turn/end", { turn: 1, reason: { kind: "completed" } });
  await waitFor("the note", () => notes.length === 1 && annotated.length === 1);

  const turns = (await readEvents(home)).events.flatMap((e) => (e.kind === "desk-turn" ? [e] : []));
  assert.deepEqual(turns.map((e) => [e.sessionId, e.source]), [[agent.id, "news-brief"]], "the briefs' cap sums this turn, the day's budget leaves it out");
  const reply = `${B}\n${NEWS_BRIEF_INVITE}`;
  assert.deepEqual(sends, [[reply, { kind: "alert", replyTo: "telegram:1" }]]);
  assert.deepEqual(notes, [{
    kind: "alert", alert: "a-1", symbol: "OpenAI", pass: "p-1", label: "news-brief",
    text: `news story: s-0123456789ab\nsources: https://www.benzinga.com/news/openai-revenue\nnames in the brief: CRWV\n\n${reply}`,
  }]);
  assert.deepEqual(annotations.map((a) => [a.pass, a.result, a.sessionId, a.post]), [["p-1", "opened", agent.id, "news-brief"]]);
  assert.deepEqual(annotated.map((a) => [a.pass, a.sessionId, a.outcome, a.text, a.post]), [["p-1", agent.id, "ended", reply, "news-brief"]]);
  await lane.dispose();
  await briefs.dispose();
});
