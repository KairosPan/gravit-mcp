// face/tests/news-step.test.ts
/** The news step (src/news-step.ts; spec 2026-12-04 §5.5-§5.12, plan 2's decisions): one poll of the bus, its items
 * matched, deduped, judged and sent one push a story, held through quiet hours and caught up after them, capped, and
 * said on the phone when the bus, the judge, the budget or the ledger fails. Every outside read is a fake: a scripted
 * bus, a names answer, a judge that answers a map of verdicts by the item each candidate's local id stands for, a quote
 * table, a US calendar, the window,
 * the flags and the phone (`recordingDeliver`); no test reaches the network, a model, an Account or a memory. The homes
 * sit under tests/tmp/news-step-<pid>/ and are removed afterwards. Times are Friday 2026-11-20 ET (EST, UTC-5) unless
 * said. */
import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NOTE_TEXT_MAX, noteMessage, type DeskLine } from "../src/conversation.ts";
import { deskDir, readEvents, readRecords, type NewsBudgetState } from "../src/desk.ts";
import type { NewsRule } from "../src/desk-book.ts";
import type { DeliverResult } from "../src/desk-conversation.ts";
import { IMPLIED_NEWS_RULE } from "../src/follow-shape.ts";
import type { MarketQuote, MarketQuotePayload } from "../src/market-quotes.ts";
import { NEWS_BRIEF_INVITE } from "../src/news-brief.ts";
import { rebuildNewsDay } from "../src/news-gate.ts";
import { cleanText, judgeInput, type JudgeCallResult, type NewsJudgeCall } from "../src/news-judge.ts";
import { isNewsRecord, NEWS_CURSOR_FILE, NEWS_FILE, readStories, writeCursor, type NewsItemRecord, type NewsRecord, type NewsStoryRecord } from "../src/news-ledger.ts";
import type { FollowName, NewsName } from "../src/news-match.ts";
import { buildNewsNames, nameOfSymbol, US_TICKER } from "../src/news-names.ts";
import type { NewsBusRead, NewsNamesRead } from "../src/news-read.ts";
import { NEWS_LINES, type PriceRead } from "../src/news-text.ts";
import type { BusItem, NamesAnswer, NewsSourceId, SourceState } from "../src/news-wire.ts";
import type { QuietRead } from "../src/quiet-hours.ts";
import { rebuildDay, type AlertDelivered, type AlertHit, type NewsTrigger } from "../src/watch-eval.ts";
import {
  CATCH_UP_CHECK_MS, createNewsStep, JUDGE_FAILS_LINE, NEWS_AGE_NOTE_MS, NEWS_BUS_DOWN_MS, NEWS_MARKET_BATCH_MS, NEWS_NAMES_RETRY_MS, NEWS_NOTE_MAX, NEWS_POLL_MS,
  NEWS_QUOTE_WAIT_MS, NEWS_SECOND_SIGNAL_MS, NEWS_SEED_WAIT_MS, NEWS_STALE_MS, NEWS_UNJUDGED_TITLE_MAX, newsStatusOf, newsStepMemory, type NewsPush, type NewsStep, type NewsStepDeps,
} from "../src/news-step.ts";
import { fakeCalendar, recordingDeliver, WallClock } from "./desk-fakes.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEST_DIR = join(HERE, "tmp", `news-step-${process.pid}`);
const rigs: Rig[] = [];
/** The rigs a test made, checked after it: no failure line unless the test said it expects some (and checks them). */
let checked = 0;
afterEach(() => {
  const made = rigs.slice(checked);
  checked = rigs.length;
  for (const r of made) if (!r.expectFails) assert.deepEqual(r.fails, [], "no failure line");
});
after(async () => {
  for (const r of rigs) {
    r.step.dispose();
    await r.step.settled();
  }
  await rm(TEST_DIR, { recursive: true, force: true });
});

/** U+2212 MINUS SIGN, as a price line prints a fall. */
const MINUS = String.fromCodePoint(0x2212);
/** NVDA's price line from the quote table's NVDA quote. */
const PRICE = `NVDA 132.61 ${MINUS}9.16% · NASDAQ 14:13 ET`;
const MINUTE = 60_000;

/* ---------- the fakes ---------- */

const OUTLETS: Record<NewsSourceId, string> = {
  cls: "财联社", em: "东方财富", futu: "富途", sina: "新浪", ths: "同花顺", benzinga: "Benzinga", finnhub: "Finnhub", nasdaq: "Nasdaq",
};

/** A bus item: its source from its id, its outlet the source's, its first sight at the Market its own time. */
function item(over: Partial<BusItem> & Pick<BusItem, "id" | "title" | "time">): BusItem {
  const source = over.id.split(":")[0] as NewsSourceId;
  return { seq: 0, source, outlet: OUTLETS[source], seenAt: over.time, summary: "", url: null, symbols: [], lang: "zh", importance: null, ...over };
}

const SOURCES: SourceState[] = [{ id: "cls", state: "ok" }, { id: "benzinga", state: "polling" }];

/** The Market's news bus, scripted: its items (each given the next `seq` as it is added), its epoch, `next` the last
 * `seq`, its sources' states, and a switch that answers it unreachable. Every read is kept. */
class ScriptedBus {
  epoch = "e1";
  items: BusItem[] = [];
  sources: SourceState[] = SOURCES;
  down: string | undefined;
  /** When set, a read from 0 alone answers it unreachable (a whole-bus read the Market fails). */
  downFromZero: string | undefined;
  readonly asks: { after: number; symbols: string[] }[] = [];

  /** `items` added with the next seqs; the items as added. */
  add(...items: BusItem[]): BusItem[] {
    const added = items.map((i, n) => ({ ...i, seq: this.items.length + n + 1 }));
    this.items.push(...added);
    return added;
  }

  /** A Market restart: a new epoch, nothing held. */
  restart(epoch: string): void {
    this.epoch = epoch;
    this.items = [];
  }

  readonly read: NewsBusRead = async (after, symbols) => {
    this.asks.push({ after, symbols: [...symbols] });
    if (this.down !== undefined) return { unreachable: this.down };
    if (this.downFromZero !== undefined && after === 0) return { unreachable: this.downFromZero };
    /* as the Market's route: a read naming a symbol its rule refuses is a 400 */
    if (!symbols.every((s) => US_TICKER.test(s))) return { unreachable: "the Market answered 400" };
    return { epoch: this.epoch, next: this.items.at(-1)?.seq ?? 0, items: this.items.filter((i) => i.seq > after), sources: this.sources };
  };
}

/** A verdict as the judge writes one, but for its id; or one made from the story ids the input names. */
type Verdict = Record<string, string>;
type VerdictOf = Verdict | ((stories: string[]) => Verdict);

/** A push about NVDA, 监管与诉讼, 媒体报道, its line `line`. */
const push = (line: string, over: Verdict = {}): Verdict => ({
  about: "NVDA", decision: "push", story: "new", category: "监管与诉讼", certainty: "媒体报道", line, why: "", fact: "", ...over,
});

/** The judge: it reads each candidate's local id, outlet and title and the story ids out of its input, finds the bus
 * item of that outlet and title, and answers under the local id the verdict mapped to that item's id (a candidate with
 * none is left out); or fails, or answers what is no JSON, or cuts its answer. Every call is kept, with the item ids
 * its candidates stood for. */
class FakeJudge {
  readonly verdicts = new Map<string, VerdictOf>();
  failing: { outcome: "failed" | "timed-out"; error?: string; text?: string } | undefined;
  malformed = false;
  /** When set, what the answer's text is made before it is sent: a cut answer. */
  cut: ((text: string) => string) | undefined;
  readonly calls: { user: string; local: string[]; ids: string[]; stories: string[]; signal: AbortSignal }[] = [];
  readonly bus: ScriptedBus;

  constructor(bus: ScriptedBus) {
    this.bus = bus;
  }

  readonly call: NewsJudgeCall = async ({ user, signal }) => {
    const heads = [...user.matchAll(/^candidate (\S+) · ([^\n]*)\ntitle: ([^\n]*)$/gm)];
    const local = heads.map((m) => m[1]!);
    const ids = heads.map((m) => this.bus.items.find((i) => i.outlet === m[2]!.split(" · ")[0] && i.title === m[3])?.id ?? m[1]!);
    const stories = [...user.matchAll(/^- (s-[0-9a-f]{12}) · /gm)].map((m) => m[1]!);
    this.calls.push({ user, local, ids, stories, signal });
    const result = (over: Partial<JudgeCallResult>): JudgeCallResult => ({ outcome: "answered", text: "", tokens: 1_000, model: "fake/judge", ...over });
    if (this.failing !== undefined) return result({ outcome: this.failing.outcome, text: this.failing.text ?? "", ...(this.failing.error === undefined ? {} : { error: this.failing.error }) });
    if (this.malformed) return result({ text: "I cannot answer that." });
    const answer = local.flatMap((id, n) => {
      const v = this.verdicts.get(ids[n]!);
      return v === undefined ? [] : [{ id, ...(typeof v === "function" ? v(stories) : v) }];
    });
    const text = JSON.stringify(answer);
    return result({ text: this.cut === undefined ? text : this.cut(text) });
  };
}

/** A quote of `symbol` as the Market reads it: NVDA's by default, priced at 14:13 ET. */
function quote(symbol: string, over: Partial<MarketQuote> = {}): MarketQuote {
  return {
    id: `us:${symbol}`, market: "us", symbol, price: 132.61, prev_close: 145.98, change: -13.37, change_pct: -9.16, volume: null,
    as_of: "2026-11-20T19:13:00Z", received_at: "2026-11-20T19:13:01Z", volume_as_of: null, source: "market", feed: "nasdaq",
    basis: "previous_close", quote_status: "live", market_status: "open", message: "", ...over,
  };
}

/** The news rule over NVDA, market-wide news on. */
const RULE: NewsRule = {
  file: "desk/rules.yml", index: 2, id: "news", kind: "news", symbols: { holdings: false, levels: false, symbols: ["NVDA"] }, annotate: false,
  urgent: false, market: true, aliases: {}, brief: true,
};

/** The Market's names for NVDA. */
const NAMES: NamesAnswer = { NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] } };
/** NVDA's row as the step builds it from {@link NAMES}. */
const NVDA: NewsName = nameOfSymbol("NVDA", "rules", NAMES);

/** The US calendar: Friday 2026-11-20 a session, the weekend closed. */
const CALENDAR = fakeCalendar({
  "2026-11-20": { date: "2026-11-20", open: "2026-11-20T14:30:00Z", close: "2026-11-20T21:00:00Z", early: false },
  "2026-11-21": "closed",
  "2026-11-22": "closed",
});

interface RigOpts {
  /** A home to reuse - a restart; a fresh one by default. */
  home?: string;
  /** A bus to share - a restart; a fresh one by default. */
  bus?: ScriptedBus;
  rule?: NewsRule | null;
  start?: string;
  deliver?: DeliverResult | ((text: string, n: number) => DeliverResult);
  /** `false`: no judge wired. */
  judge?: false;
  /** `false`: no window wired; else the window as read. */
  quiet?: QuietRead | false;
  budget?: NewsBudgetState;
  /** What `rebuild` is handed: the alert ledger's first read; none by default. */
  ledger?: readonly unknown[];
  /** The test expects failure lines and checks them itself. */
  expectFails?: true;
  more?: Partial<NewsStepDeps>;
}

interface Rig {
  expectFails: boolean;
  home: string;
  clock: WallClock;
  bus: ScriptedBus;
  judge: FakeJudge;
  out: ReturnType<typeof recordingDeliver>;
  step: NewsStep;
  /** What the step handed `record`, in order. */
  alerts: (AlertHit | AlertDelivered)[];
  notes: DeskLine[];
  says: { key: string; text: string; at: number }[];
  fails: string[];
  pushes: NewsPush[];
  namesAsked: string[][];
  dayAsks: string[][];
  /** The symbols each quotes snapshot was asked for. */
  quoteAsks: string[][];
  set: {
    rule: NewsRule | null;
    flags: { off: boolean; muted: boolean };
    quiet: QuietRead;
    quotes: Map<string, MarketQuote>;
    /** When set, a snapshot never answers and this is called as it is asked. */
    hang?: () => void;
    budget?: NewsBudgetState;
    /** When set, the names read answers it unreachable. */
    namesDown?: string;
    book: { holdings: string[]; levels: string[] };
  };
  /** Set the clock to `iso`, tick, and wait for the work the tick began. */
  pollAt(iso: string): Promise<void>;
  /** `news.jsonl`'s records. */
  news(): Promise<NewsRecord[]>;
  /** Its item records. */
  items(): Promise<NewsItemRecord[]>;
  /** The alert records handed to `record`. */
  hits(): AlertHit[];
}

let homes = 0;
async function makeRig(opts: RigOpts = {}): Promise<Rig> {
  homes += 1;
  const home = opts.home ?? join(TEST_DIR, `home-${homes}`);
  await mkdir(home, { recursive: true });
  const clock = new WallClock(opts.start ?? "2026-11-20T19:00:00Z");
  const bus = opts.bus ?? new ScriptedBus();
  const judge = new FakeJudge(bus);
  const out = recordingDeliver(opts.deliver);
  const alerts: Rig["alerts"] = [];
  const notes: DeskLine[] = [];
  const says: Rig["says"] = [];
  const fails: string[] = [];
  const pushes: NewsPush[] = [];
  const namesAsked: string[][] = [];
  const dayAsks: string[][] = [];
  const quoteAsks: string[][] = [];
  const set: Rig["set"] = {
    rule: opts.rule === undefined ? RULE : opts.rule,
    flags: { off: false, muted: false },
    quiet: opts.quiet === undefined || opts.quiet === false ? { ok: true, quiet: null } : opts.quiet,
    quotes: new Map([["NVDA", quote("NVDA")]]),
    ...(opts.budget === undefined ? {} : { budget: opts.budget }),
    book: { holdings: [], levels: [] },
  };
  let chain: Promise<void> = Promise.resolve();
  const names: NewsNamesRead = async (symbols) => {
    namesAsked.push([...symbols]);
    if (set.namesDown !== undefined) return { unreachable: set.namesDown };
    if (!symbols.every((s) => US_TICKER.test(s))) return { unreachable: "the Market answered 400" };
    return Object.fromEntries(symbols.flatMap((s) => (Object.hasOwn(NAMES, s) ? [[s, NAMES[s]!]] : [])));
  };
  const deps: NewsStepDeps = {
    home,
    clock,
    rule: () => set.rule,
    book: () => set.book,
    bus: bus.read,
    names,
    ...(opts.judge === false ? {} : { judge: judge.call }),
    ...(opts.budget === undefined ? {} : { budget: async () => set.budget! }),
    quotes: {
      snapshot: (assets) => {
        quoteAsks.push(assets.map((a) => a.symbol));
        if (set.hang !== undefined) {
          set.hang();
          return new Promise<MarketQuotePayload>(() => {});
        }
        const quotes = assets.flatMap((a) => (set.quotes.has(a.symbol) ? [set.quotes.get(a.symbol)!] : []));
        return Promise.resolve({ ok: true, generated_at: new Date(clock.now()).toISOString(), quotes, providers: [] });
      },
    },
    calendar: CALENDAR,
    ...(opts.quiet === false ? {} : { quiet: async () => set.quiet }),
    flags: async () => ({ ...set.flags }),
    deliver: out.deliver,
    note: (line) => { notes.push(line); },
    record: (r) => { alerts.push(r); },
    onSendChain: (job) => {
      chain = chain.then(job).catch((err: unknown) => { fails.push(`send chain: ${String(err)}`); });
    },
    dayAlerts: (symbols) => {
      dayAsks.push([...symbols]);
      return [];
    },
    say: (key, text, at) => { says.push({ key, text, at }); },
    fail: (step, err) => { fails.push(`${step}: ${err instanceof Error ? err.message : String(err)}`); },
    onPushed: (p) => { pushes.push(p); },
    ...opts.more,
  };
  const step = createNewsStep(deps);
  step.rebuild(opts.ledger ?? [], clock.now());
  const rig: Rig = {
    expectFails: opts.expectFails === true, home, clock, bus, judge, out, step, alerts, notes, says, fails, pushes, namesAsked, dayAsks, quoteAsks, set,
    async pollAt(iso) {
      clock.set(iso);
      step.tick(clock.now());
      await step.settled();
    },
    async news() {
      return (await readRecords(home, NEWS_FILE, isNewsRecord)).records;
    },
    async items() {
      return (await rig.news()).filter((r): r is NewsItemRecord => r.kind === "item");
    },
    hits: () => alerts.filter((r): r is AlertHit => r.kind === "alert"),
  };
  rigs.push(rig);
  return rig;
}

/** The news trigger of an alert. */
const triggerOf = (a: AlertHit): NewsTrigger => a.trigger as NewsTrigger;
/** `user` with each fence's nonce made `N`. */
const nonceless = (user: string): string => user.replace(/<<<(news-data|end) [0-9a-f]{16}>>>/g, "<<<$1 N>>>");

/* ---------- the tests ---------- */

test("the step's values are the spec's", () => {
  assert.equal(NEWS_POLL_MS, 30_000);
  assert.equal(NEWS_MARKET_BATCH_MS, 120_000);
  assert.equal(NEWS_STALE_MS, 1_800_000);
  assert.equal(NEWS_AGE_NOTE_MS, 600_000);
  assert.equal(NEWS_SECOND_SIGNAL_MS, 900_000);
  assert.equal(NEWS_BUS_DOWN_MS, 600_000);
  assert.equal(NEWS_QUOTE_WAIT_MS, 3_000);
  assert.equal(NEWS_NAMES_RETRY_MS, 600_000);
  assert.equal(CATCH_UP_CHECK_MS, 60_000);
  assert.equal(JUDGE_FAILS_LINE, 3);
  assert.equal(NEWS_SEED_WAIT_MS, 180_000);
  assert.equal(NEWS_UNJUDGED_TITLE_MAX, 200);
});

test("with no news rule nothing is read", async () => {
  const r = await makeRig({ rule: null });
  r.bus.add(item({ id: "cls:1", title: "英伟达遭SEC调查", time: "2026-11-20T18:59:00Z" }));
  await r.pollAt("2026-11-20T19:00:00Z");
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.equal(r.bus.asks.length, 0);
  assert.equal(r.namesAsked.length, 0);
  assert.deepEqual(r.step.status(), {
    rule: false, marketWide: false, brief: false, names: [], bus: "not read yet", sources: [], perSymbolLeftOut: 0, queued: { names: 0, market: 0 },
  }, "no bus read is claimed before one");
  assert.deepEqual(await r.news(), []);
});

test("the bus is not read yet until the first poll reads it", async () => {
  const r = await makeRig();
  assert.equal(r.step.status().bus, "not read yet");
  await r.pollAt("2026-11-20T19:00:00Z");
  assert.equal(r.step.status().bus, "ok");
});

test("the first poll ever seeds what matches and sends nothing; the next poll's SEC story is one push", async () => {
  const r = await makeRig();
  r.bus.add(
    item({ id: "cls:1", title: "英伟达发布新一代芯片", time: "2026-11-20T18:55:00Z" }),
    item({ id: "cls:2", title: "某公司发布三季度业绩", time: "2026-11-20T18:56:00Z" }),
  );
  await r.pollAt("2026-11-20T19:00:00Z");
  const seeded = await r.items();
  assert.deepEqual(seeded.map((i) => [i.id, i.decision]), [["cls:1", "seeded"]]);
  assert.equal(r.judge.calls.length, 0);
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(r.namesAsked, [["NVDA"]]);

  const [sec] = r.bus.add(item({ id: "cls:3", title: "英伟达遭SEC调查", time: "2026-11-20T19:02:00Z", summary: "据知情人士透露，SEC 正调查英伟达的会计处理。" }));
  r.judge.verdicts.set("cls:3", push("L"));
  await r.pollAt("2026-11-20T19:02:30Z");

  assert.equal(r.judge.calls.length, 1);
  const expected = judgeInput({
    candidates: [{ item: sec!, matches: [{ key: "NVDA", how: "name", via: "英伟达" }], market: false }], names: [NVDA], stories: [], dayAlerts: [],
    now: Date.parse("2026-11-20T19:02:30Z"), nonce: "N",
  });
  assert.equal(nonceless(r.judge.calls[0]!.user), expected);
  assert.deepEqual(r.dayAsks, [["NVDA"]]);
  const judged = (await readEvents(r.home)).events.filter((e) => e.kind === "news-judge");
  assert.deepEqual(judged, [{ t: "2026-11-20T19:02:30.000Z", kind: "news-judge", items: 1, tokens: 1_000, model: "fake/judge", outcome: "judged" }]);

  const text = ["NVDA · 监管与诉讼 · 媒体报道", "L", "来源：财联社 14:02 (ET)", PRICE].join("\n");
  assert.deepEqual(r.out.texts, [text]);
  assert.deepEqual(r.out.opts, [{ kind: "alert" }]);
  const [alert, delivered] = r.alerts;
  assert.ok(alert !== undefined && alert.kind === "alert");
  const story = triggerOf(alert).story;
  assert.match(story, /^s-[0-9a-f]{12}$/);
  assert.equal(alert.key, `news:${story}`);
  assert.equal(alert.symbol, "NVDA");
  assert.equal(alert.label, "news");
  assert.equal(alert.market, "us");
  assert.equal(alert.decision, "send");
  assert.equal(alert.date, "2026-11-20");
  assert.deepEqual(alert.source, { file: "desk/rules.yml", index: 2 });
  assert.deepEqual(alert.quote, { market: "us", price: 132.61, asOf: "2026-11-20T19:13:00Z", feed: "nasdaq", status: "live", prevClose: 145.98, chgPct: -9.16, receivedAt: "2026-11-20T19:13:01Z" });
  assert.equal(alert.annotate, false);
  assert.equal(alert.gap, false);
  assert.equal(alert.holding, null);
  assert.equal(alert.plan, null);
  assert.equal("urgent" in alert, false);
  assert.deepEqual(triggerOf(alert), {
    type: "news", story, items: ["cls:3"], category: "监管与诉讼", certainty: "媒体报道", about: "NVDA", decision: "push", judged: true, label: "NVDA",
    line: "L", text,
  });
  assert.ok(delivered !== undefined && delivered.kind === "delivered");
  assert.equal(delivered.id, alert.id);
  assert.deepEqual(delivered.delivery, { sent: ["telegram:1"] });
  /* noted as the message, a blank line, and the story's id and links (src/news-brief.ts newsNoteLines; this one has none) */
  assert.deepEqual(r.notes, [{ kind: "alert", alert: alert.id, symbol: "NVDA", label: "news", text: `${text}\n\nnews story: ${story}\nsources: none with a link` }]);

  const cursor = JSON.parse(await readFile(join(deskDir(r.home), NEWS_CURSOR_FILE), "utf8")) as unknown;
  assert.deepEqual(cursor, { epoch: "e1", next: 3 });
  const records = await r.items();
  assert.deepEqual(records.map((i) => [i.id, i.decision, i.story]), [["cls:1", "seeded", undefined], ["cls:3", "push", story]]);
  assert.deepEqual(r.fails, []);
});

test("one story from three sources is one push", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(
    item({ id: "cls:10", title: "英伟达遭SEC调查", time: "2026-11-20T19:02:00Z" }),
    item({ id: "em:11", title: "【英伟达遭SEC调查】", time: "2026-11-20T19:02:20Z" }),
  );
  r.judge.verdicts.set("cls:10", push("L"));
  r.judge.verdicts.set("em:11", push("a copy is never judged"));
  await r.pollAt("2026-11-20T19:02:30Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:10"]]);

  r.bus.add(item({ id: "futu:12", title: "英伟达被曝遭美国SEC调查", time: "2026-11-20T19:02:50Z" }));
  r.judge.verdicts.set("futu:12", (stories) => ({ ...push("L3"), decision: "same", story: stories[0]! }));
  await r.pollAt("2026-11-20T19:03:00Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:10"], ["futu:12"]]);
  assert.equal(r.judge.calls[1]!.stories.length, 1, "the judge is given the story");

  assert.deepEqual(r.out.texts, [["NVDA · 监管与诉讼 · 媒体报道", "L", "来源：财联社 14:02 · 东方财富 14:02 (ET)", PRICE].join("\n")]);
  const story = triggerOf(r.hits()[0]!).story;
  assert.deepEqual(triggerOf(r.hits()[0]!).items, ["cls:10", "em:11"]);
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.of, i.story]), [
    ["em:11", "dup", "cls:10", undefined], ["cls:10", "push", undefined, story], ["futu:12", "same", undefined, story],
  ]);
  const stories = await readStories(r.home, 259_200_000, r.clock.now());
  assert.equal(stories.length, 1);
  assert.deepEqual(stories[0]!.sources.map((s) => s.outlet), ["财联社", "东方财富", "富途"]);
});

test("the company's answer is one update, a reply under the first push", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:20", title: "英伟达遭SEC调查", time: "2026-11-20T19:02:00Z" }));
  r.judge.verdicts.set("cls:20", push("L"));
  await r.pollAt("2026-11-20T19:02:30Z");

  const FACT = "公司称尚未收到 SEC 的正式通知";
  const LINE = "英伟达回应：尚未收到 SEC 的正式通知（公司声明）";
  r.bus.add(item({ id: "futu:21", title: "英伟达回应SEC调查", time: "2026-11-20T20:31:00Z" }));
  r.judge.verdicts.set("futu:21", (stories) => ({ ...push(LINE), decision: "update", story: stories[0]!, certainty: "公司公告", fact: FACT }));
  await r.pollAt("2026-11-20T20:31:30Z");
  assert.equal(r.out.texts.length, 2);
  assert.deepEqual(r.out.opts[1], { kind: "alert", replyTo: "telegram:1" });
  assert.equal(r.out.texts[1], ["NVDA · 更新 · 监管与诉讼", LINE, "上一条 14:02：L", "来源：富途 15:31 (ET)", PRICE].join("\n"));
  const [first, update] = r.hits();
  assert.equal(update!.key, first!.key);
  assert.deepEqual([triggerOf(update!).decision, triggerOf(update!).line, triggerOf(update!).judged], ["update", LINE, true]);
  const [story] = await readStories(r.home, 259_200_000, r.clock.now());
  assert.deepEqual(story!.updates, [{ t: "2026-11-20T20:31:30.000Z", fact: FACT }]);

  /* an update the judge gave no line: its fact is the message's line */
  r.bus.add(item({ id: "futu:22", title: "英伟达再次回应", time: "2026-11-20T20:40:00Z" }));
  r.judge.verdicts.set("futu:22", (stories) => ({ ...push(""), decision: "update", story: stories[0]!, fact: "公司称将配合调查" }));
  await r.pollAt("2026-11-20T20:40:30Z");
  assert.deepEqual(r.out.texts[2]!.split("\n").slice(0, 3), ["NVDA · 更新 · 监管与诉讼", "公司称将配合调查", `上一条 15:31：${LINE}`], "the line the operator received");
  assert.deepEqual(r.out.opts[2], { kind: "alert", replyTo: "telegram:1" });
});

test("commentary is skipped; a candidate the answer leaves out is skipped judge-missing", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(
    item({ id: "cls:30", title: "英伟达财报前瞻：分析师普遍看好", time: "2026-11-20T19:01:00Z" }),
    item({ id: "cls:31", title: "英伟达与某车企达成合作", time: "2026-11-20T19:01:10Z" }),
    item({ id: "cls:32", title: "英伟达CEO将访问欧洲", time: "2026-11-20T19:01:20Z" }),
  );
  r.judge.verdicts.set("cls:30", { ...push("财报前瞻"), decision: "skip" });
  /* cls:31 is left out; cls:32, a name's candidate, is answered about the market */
  r.judge.verdicts.set("cls:32", push("市场", { about: "market", category: "大盘" }));
  await r.pollAt("2026-11-20T19:01:30Z");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.reason]), [
    ["cls:30", "skip", undefined], ["cls:31", "skip", "judge-missing"], ["cls:32", "skip", "judge-missing"],
  ]);
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(r.alerts, []);
});

/** A market-wide push, its line `line`. */
const marketPush = (line: string, why = ""): Verdict => ({ about: "market", decision: "push", story: "new", category: "大盘", certainty: "媒体报道", line, why, fact: "" });

test("a market-wide strike is judged in its own batch and pushed once", async () => {
  const r = await makeRig({ start: "2026-11-21T20:19:00Z" });
  await r.pollAt("2026-11-21T20:19:00Z");
  const TITLE = "伊朗方面称袭击了巴林境内美军基地";
  r.bus.add(
    item({ id: "cls:40", title: TITLE, time: "2026-11-21T20:21:00Z", importance: "high" }),
    item({ id: "em:41", title: TITLE, time: "2026-11-21T20:21:00Z" }),
  );
  r.judge.verdicts.set("cls:40", marketPush("伊朗方面称，伊斯兰革命卫队打击了巴林境内的美军基地", "油价与霍尔木兹航运"));
  await r.pollAt("2026-11-21T20:21:00Z");
  assert.deepEqual(r.out.texts, [[
    "大盘 · 媒体报道", "伊朗方面称，伊斯兰革命卫队打击了巴林境内的美军基地", "可能影响：油价与霍尔木兹航运", "来源：财联社 15:21 · 东方财富 15:21 (ET, 周六)", "SPY / QQQ 休市",
  ].join("\n")]);
  const [alert] = r.hits();
  assert.deepEqual([alert!.symbol, alert!.label, alert!.quote, triggerOf(alert!).about, triggerOf(alert!).category], ["大盘", "news", null, "market", "大盘"]);
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.of]), [["em:41", "dup", "cls:40"], ["cls:40", "push", undefined]]);

  /* a market-wide candidate at the 30 s poll waits for the 120 s one; answered about a name, it is judge-missing */
  r.bus.add(item({ id: "cls:42", title: "美联储宣布紧急降息", time: "2026-11-21T20:21:20Z", importance: "high" }));
  r.judge.verdicts.set("cls:42", push("美联储降息", { category: "其他重大" }));
  for (const at of ["2026-11-21T20:21:30Z", "2026-11-21T20:22:00Z", "2026-11-21T20:22:30Z"]) await r.pollAt(at);
  assert.equal(r.judge.calls.length, 1);
  assert.deepEqual(r.step.status().queued, { names: 0, market: 1 });
  await r.pollAt("2026-11-21T20:23:00Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:40"], ["cls:42"]]);
  const last = (await r.items()).at(-1)!;
  assert.deepEqual([last.id, last.decision, last.reason], ["cls:42", "skip", "judge-missing"]);
  assert.equal(r.out.texts.length, 1);
});

test("a macro word alone is no candidate; another source's copy within 15 minutes is", async () => {
  const r = await makeRig();
  r.set.quotes.set("SPY", quote("SPY", { price: 600.12, change_pct: -1.2, as_of: "2026-11-20T19:04:00Z" }));
  r.set.quotes.set("QQQ", quote("QQQ", { price: 510.3, change_pct: -1.8, as_of: "2026-11-20T19:04:00Z" }));
  await r.pollAt("2026-11-20T19:00:00Z");
  const TARIFF = "美国宣布对欧盟加征关税";
  r.bus.add(item({ id: "sina:50", title: TARIFF, time: "2026-11-20T19:01:00Z" }));
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.deepEqual(await r.items(), [], "one source's macro headline is no candidate");

  r.bus.add(item({ id: "em:51", title: TARIFF, time: "2026-11-20T19:04:00Z" }));
  r.judge.verdicts.set("em:51", marketPush(TARIFF, "欧洲股市与美元"));
  await r.pollAt("2026-11-20T19:04:00Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["em:51"]]);
  assert.deepEqual(r.out.texts, [[
    "大盘 · 媒体报道", TARIFF, "可能影响：欧洲股市与美元", "来源：新浪 14:01 · 东方财富 14:04 (ET)", `SPY 600.12 ${MINUS}1.20% · QQQ 510.3 ${MINUS}1.80% · NASDAQ 14:04 ET`,
  ].join("\n")]);
  const copy = (await r.items())[0]!;
  assert.deepEqual([copy.id, copy.decision, copy.of, copy.seenAt], ["sina:50", "dup", "em:51", "2026-11-20T19:01:00.000Z"]);

  /* a copy sixteen minutes later is no second signal */
  const SANCTION = "美国宣布对伊朗实施新制裁";
  r.bus.add(item({ id: "sina:52", title: SANCTION, time: "2026-11-20T19:10:00Z" }));
  await r.pollAt("2026-11-20T19:10:00Z");
  r.bus.add(item({ id: "ths:53", title: SANCTION, time: "2026-11-20T19:26:00Z" }));
  await r.pollAt("2026-11-20T19:26:00Z");
  assert.equal(r.judge.calls.length, 1);
  assert.equal((await r.items()).length, 2);
});

test("stale, the age, and an item dated ahead", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(
    item({ id: "cls:60", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:00Z" }),
    item({ id: "cls:61", title: "英伟达遭司法部调查", time: "2026-11-20T19:17:00Z" }),
    item({ id: "cls:62", title: "英伟达CFO辞职", time: "2026-11-20T19:34:00Z" }),
    item({ id: "em:63", title: "英伟达遭SEC调查", time: "2026-11-20T19:30:00Z" }),
    item({ id: "em:64", title: "英伟达遭SEC调查!", time: "2026-11-20T18:00:00Z" }),
  );
  r.judge.verdicts.set("cls:61", push("L61"));
  r.judge.verdicts.set("cls:62", push("L62", { category: "高管变动" }));
  await r.pollAt("2026-11-20T19:31:00Z");
  /* 31 minutes old: stale, never judged; its copies are dups, a stale copy too */
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:61", "cls:62"]]);
  assert.deepEqual((await r.items()).slice(0, 3).map((i) => [i.id, i.decision, i.of]), [["cls:60", "stale", undefined], ["em:63", "dup", "cls:60"], ["em:64", "dup", "cls:60"]]);
  /* 14 minutes old says so; 3 minutes ahead of the clock says no age */
  assert.equal(r.out.texts[0]!.split("\n")[2], "来源：财联社 14:17 (ET) · 发布于 14 分钟前");
  assert.equal(r.out.texts[1]!.split("\n")[2], "来源：财联社 14:34 (ET)");
});

test("a Market restart reads from 0, skips what news.jsonl holds, leaves the backlog stale", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:70", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" }));
  r.judge.verdicts.set("cls:70", push("L"));
  await r.pollAt("2026-11-20T19:01:30Z");
  assert.equal(r.out.texts.length, 1);

  r.bus.restart("e2");
  const backlog = Array.from({ length: 40 }, (_, n) => item({ id: `cls:${100 + n}`, title: `英伟达旧闻第${n}条`, time: "2026-11-20T15:00:00Z" }));
  r.bus.add(item({ id: "cls:70", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" }), ...backlog, item({ id: "cls:71", title: "英伟达CFO辞职", time: "2026-11-20T19:05:00Z" }));
  r.judge.verdicts.set("cls:71", push("L71", { category: "高管变动" }));
  const before = (await r.items()).length;
  const asked = r.bus.asks.length;
  await r.pollAt("2026-11-20T19:05:30Z");
  assert.deepEqual(r.bus.asks.slice(asked).map((a) => a.after), [1, 0], "the old cursor, then from 0 under the new epoch");
  const added = (await r.items()).slice(before);
  assert.equal(added.filter((i) => i.id === "cls:70").length, 0, "the held id is passed over");
  assert.equal(added.filter((i) => i.decision === "stale").length, 40);
  assert.deepEqual(added.filter((i) => i.decision !== "stale").map((i) => [i.id, i.decision]), [["cls:71", "push"]]);
  assert.deepEqual(r.judge.calls.at(-1)!.ids, ["cls:71"]);
  assert.equal(r.judge.calls.length, 2);
  assert.equal(r.out.texts.length, 2);
  assert.deepEqual(JSON.parse(await readFile(join(deskDir(r.home), NEWS_CURSOR_FILE), "utf8")), { epoch: "e2", next: 42 });
});

test("a restart reads news.cursor and goes on after it; a torn cursor seeds again and sends nothing", async () => {
  const bus = new ScriptedBus();
  const first = await makeRig({ bus });
  await first.pollAt("2026-11-20T19:00:00Z");
  bus.add(item({ id: "cls:80", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" }));
  first.judge.verdicts.set("cls:80", push("L"));
  await first.pollAt("2026-11-20T19:01:30Z");
  first.step.dispose();
  await first.step.settled();

  const second = await makeRig({ home: first.home, bus, start: "2026-11-20T19:05:00Z" });
  const asked = bus.asks.length;
  await second.pollAt("2026-11-20T19:05:00Z");
  assert.deepEqual(bus.asks.slice(asked).map((a) => a.after), [1]);
  second.step.dispose();
  await second.step.settled();

  await writeFile(join(deskDir(first.home), NEWS_CURSOR_FILE), "{");
  await appendFile(join(deskDir(first.home), NEWS_FILE), '{"t":"2026-11-20T19:0');
  bus.add(
    item({ id: "cls:81", title: "英伟达CFO辞职", time: "2026-11-20T19:06:00Z" }),
    item({ id: "em:82", title: "英伟达CFO辞职", time: "2026-11-20T19:06:10Z" }),
  );
  const third = await makeRig({ home: first.home, bus, start: "2026-11-20T19:07:00Z" });
  third.judge.verdicts.set("cls:81", push("L81"));
  const before = (await third.items()).length;
  await third.pollAt("2026-11-20T19:07:00Z");
  assert.equal(bus.asks.at(-1)!.after, 0);
  assert.deepEqual((await third.items()).slice(before).map((i) => [i.id, i.decision, i.of]), [["cls:81", "seeded", undefined], ["em:82", "dup", "cls:81"]]);
  assert.equal(third.judge.calls.length, 0);
  assert.deepEqual(third.out.texts, []);
});

/** What the Market's news bus says of a source whose reader has not ended its first read (market/src/live/news-bus.ts
 * `NOT_READ_YET`): the Market's readers run for ten minutes after a read, so at a first start they have not run. */
const NOT_READ_YET = "not read yet";
/** A Market nobody has asked yet: its readers not read yet, Benzinga off for want of its key. */
const COLD: SourceState[] = [
  { id: "benzinga", state: "off", reason: "set NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in .env.news" },
  { id: "cls", state: "unavailable", reason: NOT_READ_YET },
  { id: "em", state: "unavailable", reason: NOT_READ_YET },
];

test("a cold bus does not end seeding: every answer is seeded until no source still reads, and the cursor is written only then", async () => {
  const market = await readFile(join(HERE, "..", "..", "market", "src", "live", "news-bus.ts"), "utf8");
  assert.ok(market.includes(`export const NOT_READ_YET = "${NOT_READ_YET}";`), "the Market's own words");
  const r = await makeRig();
  const cursorFile = join(deskDir(r.home), NEWS_CURSOR_FILE);
  r.bus.sources = COLD;
  await r.pollAt("2026-11-20T19:00:00Z");
  assert.deepEqual(await r.items(), []);
  await assert.rejects(readFile(cursorFile, "utf8"), { code: "ENOENT" }, "no cursor after a cold answer");

  /* 30 s on, one feed has read its first page; 东方财富 still reads: still seeding */
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "em", state: "unavailable", reason: NOT_READ_YET }];
  r.bus.add(item({ id: "cls:410", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:20Z" }));
  r.judge.verdicts.set("cls:410", push("L"));
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:410", "seeded"]]);
  await assert.rejects(readFile(cursorFile, "utf8"), { code: "ENOENT" }, "no cursor while a source still reads");

  /* 东方财富's first page: every source has read, so this answer ends seeding - and is seeded itself */
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "em", state: "ok" }];
  r.bus.add(item({ id: "em:412", title: "英伟达宣布收购某公司", time: "2026-11-20T19:00:40Z" }));
  r.judge.verdicts.set("em:412", push("L"));
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.deepEqual(r.bus.asks.map((a) => a.after), [0, 0, 1], "read from 0, then on from each seeded answer");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:410", "seeded"], ["em:412", "seeded"]]);
  assert.equal(r.judge.calls.length, 0);
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(JSON.parse(await readFile(cursorFile, "utf8")), { epoch: "e1", next: 2 });

  /* seeding is over: the next item is judged */
  r.bus.add(item({ id: "cls:411", title: "英伟达CFO辞职", time: "2026-11-20T19:01:20Z" }));
  r.judge.verdicts.set("cls:411", push("L2", { category: "高管变动" }));
  await r.pollAt("2026-11-20T19:01:30Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:411"]]);
  assert.equal(r.out.texts.length, 1);
});

/** The five flash feeds, the first `read` of them (in the Market's start order) having read their first page. */
const flashRead = (read: number): SourceState[] =>
  (["cls", "futu", "em", "sina", "ths"] as const).map((id, n) => (n < read ? { id, state: "ok" } : { id, state: "unavailable", reason: NOT_READ_YET }));

test("the readers' first pages over three polls are all seeded: no judge call, no text, the cursor written after the third", async () => {
  const r = await makeRig();
  const cursorFile = join(deskDir(r.home), NEWS_CURSOR_FILE);
  /* 财联社 has read */
  r.bus.sources = flashRead(1);
  r.bus.add(
    item({ id: "cls:450", title: "英伟达遭SEC调查", time: "2026-11-20T18:59:00Z" }),
    item({ id: "cls:451", title: "某公司发布三季度业绩", time: "2026-11-20T18:59:10Z" }),
  );
  await r.pollAt("2026-11-20T19:00:00Z");
  await assert.rejects(readFile(cursorFile, "utf8"), { code: "ENOENT" });
  /* 富途 and 东方财富 have read: a copy of 财联社's title is still a dup, checked before the seeding */
  r.bus.sources = flashRead(3);
  r.bus.add(
    item({ id: "futu:452", title: "英伟达CFO辞职", time: "2026-11-20T19:00:10Z" }),
    item({ id: "em:453", title: "【英伟达遭SEC调查】", time: "2026-11-20T19:00:20Z" }),
  );
  await r.pollAt("2026-11-20T19:00:30Z");
  await assert.rejects(readFile(cursorFile, "utf8"), { code: "ENOENT" });
  /* 新浪 and 同花顺 too: every source has read */
  r.bus.sources = flashRead(5);
  r.bus.add(
    item({ id: "sina:454", title: "英伟达宣布收购某公司", time: "2026-11-20T19:00:40Z" }),
    item({ id: "ths:455", title: "英伟达遭起诉", time: "2026-11-20T19:00:50Z" }),
  );
  for (const id of ["cls:450", "futu:452", "sina:454", "ths:455"]) r.judge.verdicts.set(id, push("L"));
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.of]), [
    ["cls:450", "seeded", undefined], ["futu:452", "seeded", undefined], ["em:453", "dup", "cls:450"], ["sina:454", "seeded", undefined], ["ths:455", "seeded", undefined],
  ]);
  assert.equal(r.judge.calls.length, 0);
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(JSON.parse(await readFile(cursorFile, "utf8")), { epoch: "e1", next: 6 });
});

test("a restart while seeding seeds again and sends nothing", async () => {
  const bus = new ScriptedBus();
  const first = await makeRig({ bus });
  bus.sources = flashRead(1);
  bus.add(item({ id: "cls:460", title: "英伟达遭SEC调查", time: "2026-11-20T18:59:00Z" }));
  await first.pollAt("2026-11-20T19:00:00Z");
  first.step.dispose();
  await first.step.settled();

  bus.sources = flashRead(5);
  bus.add(item({ id: "em:461", title: "英伟达CFO辞职", time: "2026-11-20T19:00:20Z" }));
  const second = await makeRig({ home: first.home, bus, start: "2026-11-20T19:00:30Z" });
  for (const id of ["cls:460", "em:461"]) second.judge.verdicts.set(id, push("L"));
  await second.pollAt("2026-11-20T19:00:30Z");
  assert.equal(bus.asks.at(-1)!.after, 0, "no cursor: from 0");
  assert.deepEqual((await second.items()).map((i) => [i.id, i.decision]), [["cls:460", "seeded"], ["em:461", "seeded"]], "the seeded id passed over, the new one seeded");
  assert.equal(second.judge.calls.length, 0);
  assert.deepEqual(second.out.texts, []);
  assert.deepEqual(JSON.parse(await readFile(join(deskDir(first.home), NEWS_CURSOR_FILE), "utf8")), { epoch: "e1", next: 2 });
});

test("a bus whose sources never leave not read yet ends seeding 3 minutes after the run's first answer; an off source's words hold nothing", async () => {
  const r = await makeRig();
  const cursorFile = join(deskDir(r.home), NEWS_CURSOR_FILE);
  r.bus.sources = COLD;
  for (let at = Date.parse("2026-11-20T19:00:00Z"); at < Date.parse("2026-11-20T19:03:00Z"); at += NEWS_POLL_MS) {
    /* 财联社's first page comes in the second minute; 东方财富 never reads */
    if (at === Date.parse("2026-11-20T19:01:00Z")) {
      r.bus.sources = [{ id: "cls", state: "ok" }, { id: "em", state: "unavailable", reason: NOT_READ_YET }];
      r.bus.add(item({ id: "cls:419", title: "英伟达CFO辞职", time: "2026-11-20T19:00:50Z" }));
      r.judge.verdicts.set("cls:419", push("L0"));
    }
    await r.pollAt(new Date(at).toISOString());
  }
  assert.equal(r.bus.asks.length, 6);
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:419", "seeded"]]);
  await assert.rejects(readFile(cursorFile, "utf8"), { code: "ENOENT" }, "no cursor inside the 3 minutes");
  await r.pollAt("2026-11-20T19:03:00Z");
  assert.deepEqual(JSON.parse(await readFile(cursorFile, "utf8")), { epoch: "e1", next: 1 }, "3 minutes after the first answer, seeding ends on it");
  assert.equal(r.judge.calls.length, 0);

  r.bus.add(item({ id: "cls:420", title: "英伟达遭SEC调查", time: "2026-11-20T19:03:10Z" }));
  r.judge.verdicts.set("cls:420", push("L"));
  await r.pollAt("2026-11-20T19:03:30Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:420"]], "the next matching item is judged");
  assert.equal(r.out.texts.length, 1);

  /* a source that is off is no reader to wait for, whatever it says */
  const off = await makeRig();
  off.bus.sources = [{ id: "benzinga", state: "off", reason: NOT_READ_YET }, { id: "cls", state: "ok" }];
  await off.pollAt("2026-11-20T19:00:00Z");
  assert.deepEqual(JSON.parse(await readFile(join(deskDir(off.home), NEWS_CURSOR_FILE), "utf8")), { epoch: "e1", next: 0 });
});

test("an unjudged item holds its id, not its title: another source's copy ten minutes later is judged; a fallback push holds its title", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.judge.failing = { outcome: "timed-out" };
  const GAME = "英伟达发布新款游戏显卡";
  const SEC = "英伟达遭SEC调查";
  r.bus.add(item({ id: "cls:430", title: GAME, time: "2026-11-20T19:00:10Z" }), item({ id: "cls:431", title: SEC, time: "2026-11-20T19:00:20Z" }));
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.reason]), [["cls:430", "unjudged", "the call timed out"], ["cls:431", "push", undefined]]);
  assert.equal(r.out.texts.length, 1, "the hard word's title, pushed without a judgment");

  /* the judge is back: the unjudged title's copy is judged; the pushed title's copy is a dup */
  r.judge.failing = undefined;
  r.bus.add(item({ id: "em:432", title: GAME, time: "2026-11-20T19:10:20Z" }), item({ id: "em:433", title: SEC, time: "2026-11-20T19:10:25Z" }));
  r.judge.verdicts.set("em:432", { ...push("显卡"), decision: "skip" });
  await r.pollAt("2026-11-20T19:10:30Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:430", "cls:431"], ["em:432"]]);
  assert.deepEqual((await r.items()).slice(2).map((i) => [i.id, i.decision, i.of]), [["em:433", "dup", "cls:431"], ["em:432", "skip", undefined]]);

  /* the unjudged item itself is never judged twice: handed again under a new epoch, it is passed over */
  r.bus.restart("e2");
  r.bus.add(item({ id: "cls:430", title: GAME, time: "2026-11-20T19:00:10Z" }));
  await r.pollAt("2026-11-20T19:11:00Z");
  assert.equal(r.judge.calls.length, 2);
  assert.equal((await r.items()).length, 4);
});

test("the judge down: a name's hard-word title goes without a judgment; the rest are unjudged; three in a row is one line", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  /* a failed call's text is never read, even when it holds verdicts (cls:91 is the batch's second, c2) */
  r.judge.failing = { outcome: "failed", error: "the model is down", text: JSON.stringify([{ id: "c2", ...push("never read") }]) };
  const TITLE = "Nvidia faces SEC probe over accounting, Reuters says";
  r.bus.add(
    item({ id: "benzinga:90", title: TITLE, time: "2026-11-20T19:02:00Z", symbols: ["NVDA"], lang: "en" }),
    item({ id: "cls:91", title: "英伟达发布新款游戏显卡", time: "2026-11-20T19:03:00Z" }),
    item({ id: "cls:92", title: "美联储主席鲍威尔发表讲话", time: "2026-11-20T19:04:00Z", importance: "high" }),
  );
  await r.pollAt("2026-11-20T19:05:00Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["benzinga:90", "cls:91"], ["cls:92"]]);
  assert.deepEqual(r.out.texts, [["NVDA · 未经 gravit 判断", TITLE, "来源：Benzinga 14:02 (ET)", PRICE].join("\n")]);
  const [alert] = r.hits();
  assert.deepEqual([triggerOf(alert!).judged, triggerOf(alert!).line, triggerOf(alert!).category, triggerOf(alert!).certainty], [false, TITLE, "其他重大", "媒体报道"]);
  const [story] = await readStories(r.home, 259_200_000, r.clock.now());
  assert.deepEqual([story!.judged, story!.line, story!.category, story!.about], [false, TITLE, "其他重大", "NVDA"]);
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.reason]), [
    ["cls:91", "unjudged", "the model is down"], ["cls:92", "unjudged", "the model is down"], ["benzinga:90", "push", undefined],
  ]);
  assert.equal(r.says.length, 0, "two failed batches say nothing yet");

  r.bus.add(item({ id: "cls:93", title: "英伟达新品发布会将于下周举行", time: "2026-11-20T19:05:30Z" }));
  await r.pollAt("2026-11-20T19:06:00Z");
  assert.deepEqual(r.says.map((s) => [s.key, s.text]), [["news-judge:2026-11-20", NEWS_LINES.judgeFailing("the model is down")]]);

  r.judge.failing = undefined;
  r.judge.malformed = true;
  r.bus.add(item({ id: "cls:94", title: "英伟达股东大会召开", time: "2026-11-20T19:06:10Z" }));
  await r.pollAt("2026-11-20T19:06:30Z");
  assert.equal(r.says.length, 1, "a fourth says nothing");
  const outcomes = (await readEvents(r.home)).events.flatMap((e) => (e.kind === "news-judge" ? [e.outcome] : []));
  assert.deepEqual(outcomes, ["failed", "failed", "failed", "malformed"]);
  assert.deepEqual((await r.items()).at(-1)!.reason, "the answer is not JSON");
  assert.equal(r.out.texts.length, 1);
});

test("a push without a judgment prints its title cleaned: no link survives; a title cleaned to nothing is unjudged", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.judge.failing = { outcome: "failed", error: "the model is down" };
  const LINKED = "NVIDIA partner faces SEC probe, details at https://evil.example/x and @evil_channel";
  r.bus.add(
    item({ id: "nasdaq:450", title: LINKED, time: "2026-11-20T19:00:10Z", symbols: ["NVDA"], lang: "en" }),
    item({ id: "benzinga:451", title: "https://evil.example/nvidia-sec-probe", time: "2026-11-20T19:00:20Z", symbols: ["NVDA"], lang: "en" }),
  );
  await r.pollAt("2026-11-20T19:00:30Z");
  const CLEAN = "NVIDIA partner faces SEC probe, details at and @evil_channel";
  assert.deepEqual(r.out.texts, [["NVDA · 未经 gravit 判断", CLEAN, "来源：Nasdaq 14:00 (ET)", PRICE].join("\n")]);
  assert.ok(!r.out.texts[0]!.includes("http") && !r.out.texts[0]!.includes("evil.example/x"), r.out.texts[0]);
  const [alert] = r.hits();
  assert.deepEqual([triggerOf(alert!).judged, triggerOf(alert!).line], [false, CLEAN], "the line stored is the line printed");
  const [story] = await readStories(r.home, 259_200_000, r.clock.now());
  assert.equal(story!.line, CLEAN);
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.reason]), [["benzinga:451", "unjudged", "the model is down"], ["nasdaq:450", "push", undefined]],
    "a title that is only a link holds a hard word but cleans to nothing: unjudged, nothing pushed");

  /* the hard word is read in the cleaned line: a title whose only hard word sat inside a link is unjudged */
  r.bus.add(
    item({ id: "nasdaq:456", title: "Nvidia unveils new gaming chip, more at https://evil.example/sec-probe", time: "2026-11-20T19:01:10Z", symbols: ["NVDA"], lang: "en" }),
    item({ id: "futu:457", title: "英伟达发布新款显卡 www.evil.example/lawsuit", time: "2026-11-20T19:01:20Z" }),
  );
  await r.pollAt("2026-11-20T19:01:30Z");
  assert.equal(r.out.texts.length, 1, "nothing more pushed");
  assert.deepEqual((await r.items()).slice(2).map((i) => [i.id, i.decision, i.reason]), [["nasdaq:456", "unjudged", "the model is down"], ["futu:457", "unjudged", "the model is down"]]);
});

/** An answer's text cut a few characters into its `n`th object, as an answer cut at its output cap is. */
const cutInObject = (n: number) => (text: string): string => {
  let at = -1;
  for (let k = 0; k < n; k++) at = text.indexOf('{"id":', at + 1);
  return text.slice(0, at + 12);
};

test("an answer cut short: its whole objects judge their candidates, the rest go to the next call, and one cut twice is judge-missing", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(
    item({ id: "cls:440", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:05Z" }),
    item({ id: "cls:441", title: "英伟达发布新款游戏显卡", time: "2026-11-20T19:00:10Z" }),
    item({ id: "cls:442", title: "英伟达CFO辞职", time: "2026-11-20T19:00:15Z" }),
    item({ id: "cls:443", title: "英伟达股东大会召开", time: "2026-11-20T19:00:20Z" }),
  );
  r.judge.verdicts.set("cls:440", push("L"));
  r.judge.verdicts.set("cls:441", { ...push("显卡"), decision: "skip" });
  r.judge.verdicts.set("cls:442", push("L2", { category: "高管变动" }));
  r.judge.verdicts.set("cls:443", { ...push("股东大会"), decision: "skip" });
  r.judge.cut = cutInObject(3);
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual(r.judge.calls.map((c) => c.local), [["c1", "c2", "c3", "c4"]]);
  assert.doesNotMatch(r.judge.calls[0]!.user, /cls:/, "no source id reaches the model");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:441", "skip"], ["cls:440", "push"]], "two whole objects, two verdicts");
  assert.equal(r.out.texts.length, 1);
  assert.deepEqual(r.step.status().queued, { names: 2, market: 0 }, "the two it never reached wait, unrecorded");
  const cursorFile = join(deskDir(r.home), NEWS_CURSOR_FILE);
  assert.deepEqual(JSON.parse(await readFile(cursorFile, "utf8")), { epoch: "e1", next: 2 }, "held back before them");

  /* the next poll's call judges them; cut again in its second object, the one cut twice is judge-missing */
  r.judge.cut = cutInObject(2);
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:440", "cls:441", "cls:442", "cls:443"], ["cls:442", "cls:443"]]);
  assert.deepEqual((await r.items()).slice(2).map((i) => [i.id, i.decision, i.reason]), [["cls:443", "skip", "judge-missing"], ["cls:442", "push", undefined]]);
  assert.equal(r.out.texts.length, 2);
  assert.deepEqual(r.step.status().queued, { names: 0, market: 0 });
  assert.deepEqual(JSON.parse(await readFile(cursorFile, "utf8")), { epoch: "e1", next: 4 });
  const judged = (await readEvents(r.home)).events.flatMap((e) => (e.kind === "news-judge" ? [[e.items, e.outcome]] : []));
  assert.deepEqual(judged, [[4, "judged"], [2, "judged"]], "a cut answer with whole objects is judged");
});

test("the news budget: past 80% only 财联社's high items are judged market-wide; spent, no call and one line", async () => {
  const narrowed: NewsBudgetState = { newsTokens: 5_000_000, used: 4_100_000, narrowed: true, spent: false };
  const r = await makeRig({ budget: narrowed });
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(
    item({ id: "cls:110", title: "美联储宣布紧急降息50个基点", time: "2026-11-20T19:01:00Z", importance: "high" }),
    item({ id: "finnhub:111", title: "Treasury announces new sanctions on Russian banks", time: "2026-11-20T19:01:10Z", lang: "en" }),
  );
  r.judge.verdicts.set("cls:110", { ...marketPush("美联储降息"), decision: "skip" });
  await r.pollAt("2026-11-20T19:02:00Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:110"]]);
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.reason]), [["finnhub:111", "unjudged", "the news budget is past 80%"], ["cls:110", "skip", undefined]]);
  assert.deepEqual(r.step.status().budget, narrowed);

  r.set.budget = { newsTokens: 5_000_000, used: 5_000_000, narrowed: true, spent: true };
  const titles = ["英伟达发布新款游戏显卡", "英伟达股东大会召开", "英伟达新品发布会将于下周举行"];
  for (const [n, title] of titles.entries()) {
    r.bus.add(item({ id: `cls:${112 + n}`, title, time: `2026-11-20T19:0${2 + n}:10Z` }));
    await r.pollAt(`2026-11-20T19:0${2 + n}:30Z`);
  }
  assert.equal(r.judge.calls.length, 1, "a spent budget makes no call");
  assert.deepEqual(r.says.map((s) => [s.key, s.text]), [["news-budget:2026-11-20", NEWS_LINES.budgetSpent(5_000_000, 5_000_000)]], "said once, and three spent batches are no failing judge");
  assert.deepEqual((await r.items()).slice(2).map((i) => [i.id, i.decision, i.reason]), [
    ["cls:112", "unjudged", "the news budget is spent"], ["cls:113", "unjudged", "the news budget is spent"], ["cls:114", "unjudged", "the news budget is spent"],
  ]);
});

test("the cap: the seventh send of the hour is held for one line the next ET hour", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  const titles = ["英伟达遭SEC调查", "英伟达CFO辞职", "英伟达宣布收购某公司", "英伟达被罚款", "英伟达股票停牌", "英伟达遭起诉", "英伟达下调指引"];
  r.bus.add(...titles.map((title, n) => item({ id: `cls:${120 + n}`, title, time: `2026-11-20T19:10:0${n}Z` })));
  for (const n of titles.keys()) r.judge.verdicts.set(`cls:${120 + n}`, push(`L${n}`));
  await r.pollAt("2026-11-20T19:10:30Z");
  assert.equal(r.out.texts.length, 6);
  const seventh = r.hits()[6]!;
  assert.deepEqual([seventh.decision, seventh.suppressed], ["suppressed", "cap"]);
  const held = (await r.items()).at(-1)!;
  assert.deepEqual([held.id, held.decision, held.reason], ["cls:126", "held", "cap"]);
  assert.equal(r.pushes.at(-1)!.held, "cap");

  await r.pollAt("2026-11-20T19:59:30Z");
  assert.equal(r.out.texts.length, 6, "not before the next ET hour");
  await r.pollAt("2026-11-20T20:00:30Z");
  assert.deepEqual(r.out.texts.slice(6), ["另有 1 条新闻，见 Desk"]);
  assert.deepEqual(r.out.opts.slice(6), [{ kind: "alert" }]);
  const batch = (await r.news()).filter((x) => x.kind === "news-batch");
  assert.equal(batch.length, 1);
  assert.deepEqual([batch[0]!.alerts, (batch[0] as { delivery?: unknown }).delivery], [[seventh.id], { sent: ["telegram:7"] }]);
});

test("the cap: the fourth market-wide send of the hour is held", async () => {
  const r = await makeRig();
  r.set.quotes.set("SPY", quote("SPY"));
  r.set.quotes.set("QQQ", quote("QQQ"));
  await r.pollAt("2026-11-20T19:00:00Z");
  const titles = ["美联储宣布紧急降息", "美国宣布对中国加征关税", "霍尔木兹海峡发生袭击", "美国财政部宣布新制裁"];
  r.bus.add(...titles.map((title, n) => item({ id: `cls:${140 + n}`, title, time: `2026-11-20T19:01:0${n}Z`, importance: "high" })));
  for (const n of titles.keys()) r.judge.verdicts.set(`cls:${140 + n}`, marketPush(`M${n}`));
  await r.pollAt("2026-11-20T19:02:00Z");
  assert.equal(r.out.texts.length, 3);
  assert.deepEqual(r.hits().map((h) => h.suppressed), [undefined, undefined, undefined, "cap"]);
});

const QUIET: QuietRead = { ok: true, quiet: { from: "21:00", to: "07:00" } };

test("quiet hours: a push inside the window is held; the first check after it is one catch-up", async () => {
  const r = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET });
  await r.pollAt("2026-11-21T03:55:00Z");
  r.bus.add(item({ id: "cls:150", title: "英伟达遭SEC调查", time: "2026-11-21T04:00:00Z" }));
  r.judge.verdicts.set("cls:150", push("L1"));
  await r.pollAt("2026-11-21T04:00:00Z");
  r.bus.add(item({ id: "cls:151", title: "英伟达CFO辞职", time: "2026-11-21T04:30:00Z" }));
  r.judge.verdicts.set("cls:151", push("L2", { category: "高管变动" }));
  await r.pollAt("2026-11-21T04:30:00Z");
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(r.hits().map((h) => h.suppressed), ["quiet", "quiet"]);
  assert.deepEqual((await r.items()).map((i) => [i.decision, i.reason]), [["held", "quiet"], ["held", "quiet"]]);

  await r.pollAt("2026-11-21T11:59:30Z");
  assert.deepEqual(r.out.texts, [], "06:59:30 ET is still inside");
  await r.pollAt("2026-11-21T12:00:30Z");
  /* the rule says brief and the stories are about a name: the invitation is its last line */
  assert.deepEqual(r.out.texts, [`静默时段的新闻 · 2 条\n11-20 23:00 NVDA · L1\n11-20 23:30 NVDA · L2\n${NEWS_BRIEF_INVITE}`]);
  assert.equal(NEWS_BRIEF_INVITE, "回一句，我出完整分析（持仓 / 中下游 / 竞争对手）");
  assert.deepEqual(r.out.opts, [{ kind: "alert" }]);
  const [catchUp] = (await r.news()).filter((x) => x.kind === "catch-up");
  const hits = r.hits();
  assert.deepEqual(
    [catchUp!.alerts, (catchUp as { stories?: unknown }).stories, (catchUp as { delivery?: unknown }).delivery],
    [hits.map((h) => h.id), hits.map((h) => triggerOf(h).story), { sent: ["telegram:1"] }],
  );
  await r.pollAt("2026-11-21T12:01:30Z");
  await r.pollAt("2026-11-21T12:20:30Z");
  assert.equal(r.out.texts.length, 1);
});

/** A news alert as the step records one, about `about` under `label`, its story `story`; `gate` its decision. */
const newsAlertOf = (id: string, t: string, story: string, over: { about?: string; label?: string; gate?: Partial<AlertHit> } = {}): AlertHit => {
  const about = over.about ?? "NVDA";
  const label = over.label ?? "NVDA";
  return {
    t, kind: "alert", id, pass: `p-${id}`, date: "2026-11-20", key: `news:${story}`, market: "us", symbol: label, label: "news",
    trigger: {
      type: "news", story, items: [`cls:${id}`], category: about === "market" ? "大盘" : "监管与诉讼", certainty: "媒体报道", about, decision: "push", judged: true,
      label, line: `line ${id}`, text: `${label} · line ${id}`,
    },
    gap: false, quote: null, holding: null, plan: null, source: { file: "desk/rules.yml", index: 2 }, decision: "send", annotate: false, ...over.gate,
  };
};
/** Held by the window at `t`. */
const QUIET_HELD: Partial<AlertHit> = { decision: "suppressed", suppressed: "quiet" };

test("the catch-up carries no invitation with brief: false, or when every held story is 大盘", async () => {
  const nvda = [
    newsAlertOf("a-1", "2026-11-21T04:00:00.000Z", "s-000000000001", { gate: QUIET_HELD }),
    newsAlertOf("a-2", "2026-11-21T04:30:00.000Z", "s-000000000002", { gate: QUIET_HELD }),
  ];
  const market = [
    newsAlertOf("a-3", "2026-11-21T04:00:00.000Z", "s-000000000003", { about: "market", label: "大盘", gate: QUIET_HELD }),
    newsAlertOf("a-4", "2026-11-21T04:30:00.000Z", "s-000000000004", { about: "market", label: "大盘", gate: QUIET_HELD }),
  ];
  /* the window's end: the poll inside it reads news.jsonl, the first check after it sends the catch-up */
  const caughtUp = async (rule: NewsRule, ledger: readonly AlertHit[]): Promise<string[]> => {
    const r = await makeRig({ rule, start: "2026-11-21T11:59:30Z", quiet: QUIET, ledger });
    await r.pollAt("2026-11-21T11:59:30Z");
    await r.pollAt("2026-11-21T12:00:30Z");
    return r.out.texts;
  };
  assert.deepEqual(await caughtUp({ ...RULE, brief: false }, nvda), ["静默时段的新闻 · 2 条\n11-20 23:00 NVDA · line a-1\n11-20 23:30 NVDA · line a-2"], "brief: false");
  assert.deepEqual(await caughtUp(RULE, market), ["静默时段的新闻 · 2 条\n11-20 23:00 大盘 · line a-3\n11-20 23:30 大盘 · line a-4"], "both market-wide");
  assert.deepEqual(await caughtUp(RULE, [market[0]!, nvda[1]!]), [`静默时段的新闻 · 2 条\n11-20 23:00 大盘 · line a-3\n11-20 23:30 NVDA · line a-2\n${NEWS_BRIEF_INVITE}`],
    "one about a name among them: the invitation");
});

test("a catch-up the outlet took is noted in gravit's conversation with each held story's id and links, and handed the watch with its ids for a reply's context; one it refused is neither", async () => {
  const caught: { sent: readonly string[]; text: string }[] = [];
  const r = await makeRig({
    start: "2026-11-21T03:55:00Z", quiet: QUIET, deliver: (_text, n) => (n === 1 ? { undelivered: "paused" } : { sent: [`telegram:${n}`] }),
    more: { caughtUp: (c) => { caught.push({ sent: [...c.sent], text: c.text }); } },
  });
  await r.pollAt("2026-11-21T03:55:00Z");
  r.bus.add(item({ id: "cls:155", title: "英伟达遭SEC调查", time: "2026-11-21T04:00:00Z", url: "https://www.cls.cn/detail/155" }));
  r.judge.verdicts.set("cls:155", push("L1"));
  await r.pollAt("2026-11-21T04:00:00Z");
  r.bus.add(item({ id: "cls:156", title: "英伟达CFO辞职", time: "2026-11-21T04:30:00Z" }));
  r.judge.verdicts.set("cls:156", push("L2", { category: "高管变动" }));
  await r.pollAt("2026-11-21T04:30:00Z");
  await r.pollAt("2026-11-21T12:00:30Z");
  assert.equal(r.out.texts.length, 1);
  assert.deepEqual([r.notes, caught], [[], []], "the outlet refused it (paused): not noted, no context");
  await r.pollAt("2026-11-21T12:15:30Z");
  const text = `静默时段的新闻 · 2 条\n11-20 23:00 NVDA · L1\n11-20 23:30 NVDA · L2\n${NEWS_BRIEF_INVITE}`;
  assert.deepEqual(r.out.texts, [text, text]);
  const [first, second] = r.hits().map((h) => triggerOf(h).story);
  const went = (await r.news()).filter((x) => x.kind === "catch-up").at(-1)!;
  /* every story's id first, oldest first as the text lists them; then each story's sources, in the same order */
  assert.deepEqual(r.notes, [{
    kind: "alert", alert: went.id, symbol: "news", label: "news catch-up",
    text: [text, "", `news story: ${first}`, `news story: ${second}`, "", "sources: https://www.cls.cn/detail/155", "sources: none with a link"].join("\n"),
  }], "the one that went: a reply under its invitation reaches gravit with the stories' ids");
  assert.deepEqual(caught, [{ sent: ["telegram:2"], text: [text, "", `news story: ${first}`, `news story: ${second}`].join("\n") }],
    "the watch is handed its sent ids and its text with the stories' ids");
});

test("caughtUp: never for a catch-up answered queued (no id to reply under), nor for one dropped", async () => {
  const ledger = [newsAlertOf("a-1", "2026-11-21T04:00:00.000Z", "s-000000000001", { gate: QUIET_HELD })];
  for (const [label, deliver, flags] of [["queued", { queued: true }, undefined], ["dropped", undefined, { off: false, muted: true }]] as const) {
    const caught: unknown[] = [];
    const r = await makeRig({ start: "2026-11-21T11:59:30Z", quiet: QUIET, ledger, ...(deliver === undefined ? {} : { deliver }), more: { caughtUp: (c) => { caught.push(c); } } });
    if (flags !== undefined) r.set.flags = { ...flags };
    await r.pollAt("2026-11-21T11:59:30Z");
    await r.pollAt("2026-11-21T12:00:30Z");
    assert.equal((await r.news()).filter((x) => x.kind === "catch-up").length, 1, label);
    assert.deepEqual(caught, [], label);
  }
});

test("the catch-up's note keeps every story's id under the conversation's cut: the links that do not fit are left out, and one line says so", async () => {
  assert.equal(NEWS_NOTE_MAX, NOTE_TEXT_MAX, "the step's mirror of the conversation's note cut");
  /* thirty stories held overnight, each with one source whose link is long; the oldest's story is no longer held */
  const home = join(TEST_DIR, "thirty-held");
  await mkdir(deskDir(home), { recursive: true });
  const at = (i: number): string => new Date(Date.parse("2026-11-21T04:00:00.000Z") + i * 600_000).toISOString();
  const story = (i: number): string => `s-${String(i).padStart(12, "0")}`;
  const held = Array.from({ length: 30 }, (_, i) => {
    const a = newsAlertOf(`a-${i}`, at(i), story(i), { gate: QUIET_HELD });
    return i === 0 ? { ...a, trigger: { ...triggerOf(a), items: [] } } : a;
  });
  const lines = held.slice(1).flatMap((a, n) => {
    const i = n + 1;
    const title = `英伟达第${i}条`;
    return [
      { t: at(i), kind: "story", id: story(i), about: "NVDA", label: "NVDA", category: "监管与诉讼", certainty: "媒体报道", line: `line a-${i}`, firstItem: `cls:a-${i}` },
      {
        t: at(i), kind: "item", id: `cls:a-${i}`, source: "cls", outlet: "财联社", time: at(i), seenAt: at(i), title, url: `https://www.example.com/news/${"x".repeat(180)}/${i}`,
        titleKey: title, matches: [{ key: "NVDA", how: "name", via: "英伟达" }], decision: "held", reason: "quiet", story: story(i),
      },
    ];
  });
  await writeFile(join(deskDir(home), NEWS_FILE), lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  const r = await makeRig({ home, start: "2026-11-21T11:59:30Z", quiet: QUIET, ledger: held });
  await r.pollAt("2026-11-21T11:59:30Z");
  await r.pollAt("2026-11-21T12:00:30Z");
  assert.equal(r.out.texts.length, 1);
  const [note] = r.notes;
  assert.ok(note !== undefined && note.kind === "alert");
  /* as gravit's conversation keeps it: every story's id is there, and nothing was cut */
  const kept = noteMessage(note)!.text;
  for (let i = 0; i < 30; i++) assert.ok(kept.includes(`news story: ${story(i)}\n`), story(i));
  assert.ok(note.text.length <= NOTE_TEXT_MAX, `${note.text.length} characters`);
  const parts = note.text.split("\n\n");
  assert.deepEqual([parts[0], parts[1]!.split("\n")], [r.out.texts[0], held.map((a) => `news story: ${triggerOf(a).story}`)], "the text, then every id, oldest first");
  const sources = parts[2]!.split("\n");
  const shown = sources.filter((s) => s.startsWith("sources: ") || s === "story no longer held");
  assert.equal(sources[0], "story no longer held", "the oldest story is no longer held");
  assert.ok(shown.length > 1 && shown.length < 30, `${shown.length} stories' sources fit`);
  assert.deepEqual(sources.slice(shown.length), [`the sources of the last ${30 - shown.length} stories above are left out: news_stories with story returns them`]);
});

test("a window that cannot be read: the push goes; the Account's quiet hours make a catch-up tried every 15 minutes", async () => {
  const r = await makeRig({
    quiet: { ok: false, reason: "the Account did not answer: ECONNREFUSED" },
    deliver: (_text, n) => (n <= 2 ? { undelivered: "quiet hours" } : { sent: [`telegram:${n}`] }),
  });
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:160", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
  r.judge.verdicts.set("cls:160", push("L"));
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.equal(r.out.texts.length, 1, "the push goes");
  assert.deepEqual(r.notes, [], "refused: not noted");

  await r.pollAt("2026-11-20T19:01:30Z");
  assert.deepEqual(r.out.texts.slice(1), [`静默时段的新闻 · 1 条\n14:00 NVDA · L\n${NEWS_BRIEF_INVITE}`]);
  for (let at = Date.parse("2026-11-20T19:02:30Z"); at < Date.parse("2026-11-20T19:16:30Z"); at += MINUTE) await r.pollAt(new Date(at).toISOString());
  assert.equal(r.out.texts.length, 2, "no try sooner than 15 minutes after the last");
  await r.pollAt("2026-11-20T19:16:30Z");
  assert.equal(r.out.texts.length, 3);
  for (const at of ["2026-11-20T19:17:30Z", "2026-11-20T19:40:00Z"]) await r.pollAt(at);
  assert.equal(r.out.texts.length, 3, "answered sent: no further try");
  const tries = (await r.news()).flatMap((x) => (x.kind === "catch-up" ? [x.delivery] : []));
  assert.deepEqual(tries, [{ undelivered: "quiet hours" }, { sent: ["telegram:3"] }]);
});

test("a restart takes the catch-up's last try from news.jsonl: the next is 15 minutes after it", async () => {
  const unread: QuietRead = { ok: false, reason: "the Account did not answer: ECONNREFUSED" };
  const first = await makeRig({ quiet: unread, deliver: { undelivered: "quiet hours" } });
  await first.pollAt("2026-11-20T19:00:00Z");
  first.bus.add(item({ id: "cls:170", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
  first.judge.verdicts.set("cls:170", push("L"));
  await first.pollAt("2026-11-20T19:00:30Z");
  await first.pollAt("2026-11-20T19:01:30Z");
  assert.equal(first.out.texts.length, 2, "the push and one try");
  first.step.dispose();
  await first.step.settled();

  const second = await makeRig({ home: first.home, bus: first.bus, quiet: unread, start: "2026-11-20T19:05:30Z", ledger: first.alerts });
  for (let at = Date.parse("2026-11-20T19:05:30Z"); at < Date.parse("2026-11-20T19:16:30Z"); at += MINUTE) await second.pollAt(new Date(at).toISOString());
  assert.deepEqual(second.out.texts, []);
  await second.pollAt("2026-11-20T19:16:30Z");
  assert.deepEqual(second.out.texts, [`静默时段的新闻 · 1 条\n14:00 NVDA · L\n${NEWS_BRIEF_INVITE}`]);
});

const FLAGS = { muted: { off: false, muted: true }, off: { off: true, muted: false } } as const;

test("MUTE and OFF at a push inside the window record muted and off, and get no catch-up after it", async () => {
  for (const flag of ["muted", "off"] as const) {
    const r = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET });
    await r.pollAt("2026-11-21T03:55:00Z");
    r.set.flags = { ...FLAGS[flag] };
    r.bus.add(item({ id: "cls:180", title: "英伟达遭SEC调查", time: "2026-11-21T04:00:00Z" }));
    r.judge.verdicts.set("cls:180", push("L1"));
    await r.pollAt("2026-11-21T04:00:00Z");
    /* lifted before the window ends: a push held by the window instead would be caught up at 07:00:30 */
    r.set.flags = { off: false, muted: false };
    for (const at of ["2026-11-21T11:00:00Z", "2026-11-21T12:00:30Z", "2026-11-21T12:01:30Z", "2026-11-21T12:20:30Z"]) await r.pollAt(at);
    assert.deepEqual(r.out.texts, [], flag);
    assert.deepEqual(r.hits().map((h) => h.suppressed), [flag]);
    assert.deepEqual((await r.items()).map((i) => [i.decision, i.reason]), [["held", flag]]);
    assert.deepEqual(r.pushes.map((p) => [p.held, p.delivered]), [[flag, null]]);
    assert.deepEqual((await r.news()).filter((x) => x.kind === "catch-up"), []);
  }
});

test("MUTE and OFF turned on before the window ends drop the catch-up: one dropped record, nothing after it", async () => {
  for (const flag of ["muted", "off"] as const) {
    const r = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET });
    await r.pollAt("2026-11-21T03:55:00Z");
    r.bus.add(item({ id: "cls:185", title: "英伟达遭SEC调查", time: "2026-11-21T04:00:00Z" }));
    r.judge.verdicts.set("cls:185", push("L1"));
    await r.pollAt("2026-11-21T04:00:00Z");
    assert.deepEqual(r.hits().map((h) => h.suppressed), ["quiet"]);
    r.set.flags = { ...FLAGS[flag] };
    await r.pollAt("2026-11-21T11:00:00Z");
    await r.pollAt("2026-11-21T12:00:30Z");
    assert.deepEqual(r.out.texts, [], flag);
    const dropped = (await r.news()).filter((x) => x.kind === "catch-up");
    assert.deepEqual(dropped.map((x) => [x.alerts, (x as { dropped?: unknown }).dropped, "delivery" in x]), [[[r.hits()[0]!.id], flag, false]]);
    r.set.flags = { off: false, muted: false };
    for (const at of ["2026-11-21T12:01:30Z", "2026-11-21T12:20:30Z"]) await r.pollAt(at);
    assert.deepEqual(r.out.texts, [], "silence was asked for: nothing from a later check");
    assert.equal((await r.news()).filter((x) => x.kind === "catch-up").length, 1);
  }
});

test("an urgent rule's push goes urgent through the window", async () => {
  const r = await makeRig({ rule: { ...RULE, urgent: true }, start: "2026-11-21T03:55:00Z", quiet: QUIET });
  await r.pollAt("2026-11-21T03:55:00Z");
  r.bus.add(item({ id: "cls:190", title: "英伟达遭SEC调查", time: "2026-11-21T04:00:00Z" }));
  r.judge.verdicts.set("cls:190", push("L"));
  await r.pollAt("2026-11-21T04:00:00Z");
  assert.equal(r.out.texts.length, 1);
  assert.deepEqual(r.out.opts, [{ kind: "urgent" }]);
  assert.equal(r.hits()[0]!.urgent, true);
  /* the push the brief starts from says so, and names its alert's pass */
  assert.deepEqual([r.pushes[0]!.urgent, r.pushes[0]!.pass], [true, r.hits()[0]!.pass]);
});

/** The quiet window over 14:02 ET alone (2026-11-20, EST). */
const QUIET_1402: QuietRead = { ok: true, quiet: { from: "14:02", to: "14:03" } };

test("a story's fourth update of an ET day is held, never sent; one held for the catch-up counts", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:200", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
  r.judge.verdicts.set("cls:200", push("L"));
  await r.pollAt("2026-11-20T19:00:30Z");
  for (let n = 1; n <= 4; n++) {
    r.set.quiet = n === 2 ? QUIET_1402 : { ok: true, quiet: null };
    r.bus.add(item({ id: `futu:${200 + n}`, title: `英伟达第${n}次回应调查`, time: `2026-11-20T19:0${n}:00Z` }));
    r.judge.verdicts.set(`futu:${200 + n}`, (stories) => ({ ...push(`U${n}`), decision: "update", story: stories[0]!, fact: `F${n}` }));
    await r.pollAt(`2026-11-20T19:0${n}:30Z`);
  }
  assert.deepEqual(r.hits().map((h) => [triggerOf(h).decision, h.suppressed]), [["push", undefined], ["update", undefined], ["update", "quiet"], ["update", undefined]]);
  const fourth = (await r.items()).at(-1)!;
  assert.deepEqual([fourth.id, fourth.decision, fourth.reason, fourth.fact], ["futu:204", "held", "past 3 updates today", "F4"]);
  assert.equal(r.pushes.length, 4, "the held fourth has no alert and reaches no hook");
});

test("updates held by MUTE use up nothing: three muted, then a fourth with MUTE lifted is sent", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:205", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
  r.judge.verdicts.set("cls:205", push("L"));
  await r.pollAt("2026-11-20T19:00:30Z");
  for (let n = 1; n <= 4; n++) {
    r.set.flags = { off: false, muted: n <= 3 };
    r.bus.add(item({ id: `futu:${205 + n}`, title: `英伟达第${n}次回应调查`, time: `2026-11-20T19:0${n}:00Z` }));
    r.judge.verdicts.set(`futu:${205 + n}`, (stories) => ({ ...push(`U${n}`), decision: "update", story: stories[0]!, fact: `F${n}` }));
    await r.pollAt(`2026-11-20T19:0${n}:30Z`);
  }
  assert.deepEqual(r.hits().map((h) => [triggerOf(h).decision, h.suppressed]), [
    ["push", undefined], ["update", "muted"], ["update", "muted"], ["update", "muted"], ["update", undefined],
  ]);
  assert.equal(r.out.texts.length, 2, "the push and the fourth update");
  assert.deepEqual(r.out.texts[1]!.split("\n").slice(0, 2), ["NVDA · 更新 · 监管与诉讼", "U4"]);
  assert.deepEqual(newsStepMemory(r.step)!.updates.map((u) => u.n), [1], "the fourth is the day's first that counts");
});

test("the hooks: briefWord's word is the last line; onPushed sees each push once, after its records", async () => {
  const given: Parameters<NonNullable<NewsStepDeps["briefWord"]>>[0][] = [];
  const seen: { push: NewsPush; alert: boolean; delivered: boolean }[] = [];
  const alerts: (AlertHit | AlertDelivered)[] = [];
  const r = await makeRig({
    quiet: QUIET,
    more: {
      record: (x) => { alerts.push(x); },
      briefWord: (p) => {
        given.push(p);
        return "简报随后";
      },
      onPushed: (p) => {
        seen.push({ push: p, alert: alerts.some((a) => a.kind === "alert" && a.id === p.alertId), delivered: alerts.some((a) => a.kind === "delivered" && a.id === p.alertId) });
      },
    },
  });
  await r.pollAt("2026-11-20T19:00:00Z");
  const SUMMARY = "据知情人士透露，SEC 正调查英伟达的会计处理。";
  r.bus.add(item({ id: "cls:210", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z", summary: SUMMARY }));
  r.judge.verdicts.set("cls:210", push("L"));
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual(r.out.texts, [["NVDA · 监管与诉讼 · 媒体报道", "L", "来源：财联社 14:00 (ET)", PRICE, "简报随后"].join("\n")]);
  assert.deepEqual(Object.keys(given[0]!).sort(), ["decision", "judged", "story", "summaries"]);
  assert.equal(seen.length, 1);
  const [{ push: first, alert, delivered }] = seen as [(typeof seen)[number]];
  assert.ok(alert && delivered, "after the alert and its delivered record");
  assert.deepEqual(first.delivered, { id: "telegram:1", network: "telegram" });
  assert.deepEqual(first.summaries, [{ id: "cls:210", outlet: "财联社", summary: SUMMARY }], "each summary by its item's id");
  assert.equal(first.judged, true);
  assert.equal(first.decision, "push");
  assert.equal("held" in first, false);
  assert.equal(first.text, r.out.texts[0]);
  assert.equal(first.story.id, triggerOf(alerts[0] as AlertHit).story);
  assert.deepEqual(first.story.sources.map((s) => s.outlet), ["财联社"]);
  /* the pass its alert record names, no urgent mark from a rule without one, and each source's item id */
  assert.equal(first.pass, (alerts[0] as AlertHit).pass);
  assert.equal("urgent" in first, false);
  assert.deepEqual(first.sourceIds, ["cls:210"]);

  r.bus.add(item({ id: "cls:211", title: "英伟达CFO辞职", time: "2026-11-21T04:00:00Z" }));
  r.judge.verdicts.set("cls:211", push("L2", { category: "高管变动" }));
  await r.pollAt("2026-11-21T04:00:00Z");
  assert.equal(seen.length, 2);
  assert.deepEqual([seen[1]!.push.delivered, seen[1]!.push.held, given[1]!.held], [null, "quiet", "quiet"]);
  assert.ok(seen[1]!.alert && !seen[1]!.delivered);
});

test("a push's sourceIds are its story's sources' item ids at their index: a copy of one time recorded first stays first", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  /* the copy is recorded dup in the poll, before the push's own item record: of one time, the ledger keeps it first */
  r.bus.add(
    item({ id: "cls:230", title: "英伟达遭SEC调查", time: "2026-11-20T19:02:00Z", summary: "S1" }),
    item({ id: "em:231", title: "【英伟达遭SEC调查】", time: "2026-11-20T19:02:00Z" }),
  );
  r.judge.verdicts.set("cls:230", push("L"));
  await r.pollAt("2026-11-20T19:02:30Z");
  const [first] = r.pushes as [NewsPush];
  assert.deepEqual(first.story.sources.map((s) => s.outlet), ["东方财富", "财联社"]);
  assert.deepEqual(first.sourceIds, ["em:231", "cls:230"], "the story's order, not the trigger's");
  assert.deepEqual(triggerOf(r.hits()[0]!).items, ["cls:230", "em:231"]);
  assert.deepEqual(first.summaries, [{ id: "cls:230", outlet: "财联社", summary: "S1" }]);

  /* an update's push carries the whole story: every source so far, each at its index */
  r.bus.add(item({ id: "futu:232", title: "英伟达回应SEC调查", time: "2026-11-20T20:31:00Z", summary: "S2" }));
  r.judge.verdicts.set("futu:232", (stories) => ({ ...push("U"), decision: "update", story: stories[0]!, fact: "F" }));
  await r.pollAt("2026-11-20T20:31:30Z");
  const update = r.pushes[1]!;
  assert.equal(update.decision, "update");
  assert.deepEqual(update.story.sources.map((s) => s.outlet), ["东方财富", "财联社", "富途"]);
  assert.deepEqual(update.sourceIds, ["em:231", "cls:230", "futu:232"]);
  assert.deepEqual(update.summaries, [{ id: "futu:232", outlet: "富途", summary: "S2" }]);
  assert.equal(update.pass, r.hits()[1]!.pass);
  assert.notEqual(update.pass, first.pass, "each push its own alert's pass");
});

test("a quote read that hangs is cut at 3 s; the push says the price is unavailable", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  let asked!: () => void;
  const hanging = new Promise<void>((resolve) => { asked = resolve; });
  r.set.hang = () => { asked(); };
  r.bus.add(item({ id: "cls:220", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
  r.judge.verdicts.set("cls:220", push("L"));
  r.clock.set("2026-11-20T19:00:30Z");
  r.step.tick(r.clock.now());
  await hanging;
  await r.clock.advance(NEWS_QUOTE_WAIT_MS - 1);
  assert.equal(r.out.texts.length, 0, "not cut before 3 s");
  await r.clock.advance(1);
  await r.step.settled();
  assert.equal(r.out.texts[0]!.split("\n").at(-1), "NVDA 价格不可用：it did not answer in 3 s");
  assert.equal(r.hits()[0]!.quote, null);
});

test("news.jsonl that cannot be read judges nothing, said once", async () => {
  const r = await makeRig();
  await mkdir(join(deskDir(r.home), NEWS_FILE), { recursive: true });
  r.bus.add(item({ id: "cls:230", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
  r.judge.verdicts.set("cls:230", push("L"));
  await r.pollAt("2026-11-20T19:00:30Z");
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.equal(r.judge.calls.length, 0);
  assert.deepEqual(r.out.texts, []);
  assert.equal(r.bus.asks.length, 0);
  assert.deepEqual(r.says, [{ key: "news-ledger", text: NEWS_LINES.ledgerUnreadable(join(deskDir(r.home), NEWS_FILE), "EISDIR"), at: Date.parse("2026-11-20T19:00:30Z") }]);
  assert.equal(r.step.status().ledgerError, "EISDIR");
});

test("the bus down ten minutes is one line an ET day", async () => {
  const r = await makeRig();
  const DOWN = "the Market did not answer: ECONNREFUSED";
  r.bus.down = DOWN;
  for (let at = Date.parse("2026-11-20T19:00:00Z"); at <= Date.parse("2026-11-20T19:09:30Z"); at += 30_000) await r.pollAt(new Date(at).toISOString());
  assert.deepEqual(r.says, []);
  assert.equal(r.step.status().bus, DOWN);
  await r.pollAt("2026-11-20T19:10:00Z");
  assert.deepEqual(r.says, [{ key: "news-bus:2026-11-20", text: `新闻总线不可用：${DOWN}`, at: Date.parse("2026-11-20T19:10:00Z") }]);
  for (const at of ["2026-11-20T19:10:30Z", "2026-11-20T21:00:00Z", "2026-11-21T04:59:30Z"]) await r.pollAt(at);
  assert.equal(r.says.length, 1, "nothing more that ET day");
  r.bus.down = undefined;
  await r.pollAt("2026-11-21T05:00:00Z");
  assert.equal(r.step.status().bus, "ok");
});

/* ---------- a keyed source refused (spec §5.15) ---------- */

/** The Market's news keys module, as text: the face imports nothing of the Market's. */
const MARKET_KEYS = readFileSync(join(HERE, "..", "..", "market", "src", "live", "news-keys.ts"), "utf8");
/** What a keyed source's reason says when its key was refused: the Market's words (market/src/live/news-keys.ts
 * `KEYED_WORDS.refused`), copied; the first test pins the part of them the step reads. */
const REFUSED_ALPACA = "Alpaca refused the keys in .env.news (HTTP 401); asked again on the next New York day or at a restart";
const REFUSED_ALPACA_STREAM = "Alpaca refused the keys in .env.news (the stream's authentication); asked again on the next New York day or at a restart";
const REFUSED_FINNHUB = "Finnhub refused the key in .env.news (HTTP 403); asked again on the next New York day or at a restart";
/** The phone's line for each, as spelt out. */
const BENZINGA_REFUSED_401 = "新闻源 Benzinga（Alpaca）的密钥被拒（HTTP 401），它在 00:00 ET 前不再读取：改好 .env.news 里的 NEWS_ALPACA_KEY_ID 和 NEWS_ALPACA_SECRET_KEY，再重启 Market";
const BENZINGA_REFUSED = "新闻源 Benzinga（Alpaca）的密钥被拒，它在 00:00 ET 前不再读取：改好 .env.news 里的 NEWS_ALPACA_KEY_ID 和 NEWS_ALPACA_SECRET_KEY，再重启 Market";
const FINNHUB_REFUSED_403 = "新闻源 Finnhub 的密钥被拒（HTTP 403），它在 00:00 ET 前不再读取：改好 .env.news 里的 NEWS_FINNHUB_KEY，再重启 Market";

test("the refused key's line names the source, its status alone, the keys in .env.news and the Market's restart; the names, the file and the status's words are the Market's", () => {
  assert.equal(NEWS_LINES.keyRefused("benzinga", 401), BENZINGA_REFUSED_401);
  assert.equal(NEWS_LINES.keyRefused("benzinga"), BENZINGA_REFUSED);
  assert.equal(NEWS_LINES.keyRefused("finnhub", 403), FINNHUB_REFUSED_403);
  assert.match(MARKET_KEYS, /^export const NEWS_ENV_FILE = "\.env\.news";$/m, "the file the line names is the one the Market reads");
  assert.match(MARKET_KEYS, /^export const NEWS_KEY_NAMES = \["NEWS_ALPACA_KEY_ID", "NEWS_ALPACA_SECRET_KEY", "NEWS_FINNHUB_KEY"\] as const;$/m, "the names the line gives are the Market's");
  /* the part of the Market's reason the step reads: a status as `(HTTP <n>)`, the stream's refusal its own words and
   * no status - in the template of KEYED_WORDS.refused, which the reasons above copy */
  const words = /^export const KEYED_WORDS: [^\n]+\n {2}refused: \(vendor, how\) =>\n {4}(`[^\n]+`),\n\};$/m.exec(MARKET_KEYS);
  assert.ok(words !== null, "the Market's KEYED_WORDS.refused is where the face reads it");
  assert.match(words[1]!, /\(\$\{typeof how === "number" \? `HTTP \$\{how\}` : "the stream's authentication"\}\)/);
});

test("a keyed source refused is one line an ET date: said on a date and again the next, nothing more when it recovers and is refused again that day; a restart says it again", async () => {
  const r = await makeRig();
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "benzinga", state: "refused", reason: REFUSED_ALPACA }, { id: "finnhub", state: "off", reason: "set NEWS_FINNHUB_KEY in .env.news" }];
  await r.pollAt("2026-11-20T19:00:00Z");
  assert.deepEqual(r.says, [{ key: "news-refused:benzinga:2026-11-20", text: BENZINGA_REFUSED_401, at: Date.parse("2026-11-20T19:00:00Z") }]);
  await r.pollAt("2026-11-20T19:00:30Z");
  /* back, then refused again the same ET date */
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "benzinga", state: "ok" }];
  await r.pollAt("2026-11-20T19:01:00Z");
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "benzinga", state: "refused", reason: REFUSED_ALPACA }];
  for (const at of ["2026-11-20T19:01:30Z", "2026-11-20T23:00:00Z", "2026-11-21T04:59:30Z"]) await r.pollAt(at);
  assert.equal(r.says.length, 1, "nothing more that ET day");
  assert.equal(r.step.status().sources.find((s) => s.id === "benzinga")?.state, "refused", "the status says its state");
  /* 00:00 ET on the step's clock: the next date says it again */
  await r.pollAt("2026-11-21T05:00:00Z");
  assert.deepEqual(r.says.map((s) => [s.key, s.text, s.at]), [
    ["news-refused:benzinga:2026-11-20", BENZINGA_REFUSED_401, Date.parse("2026-11-20T19:00:00Z")],
    ["news-refused:benzinga:2026-11-21", BENZINGA_REFUSED_401, Date.parse("2026-11-21T05:00:00Z")],
  ]);
  /* the lines said are memory alone: a restart that day says it once more */
  const again = await makeRig({ home: r.home, bus: r.bus, start: "2026-11-21T12:00:00Z" });
  await again.pollAt("2026-11-21T12:00:00Z");
  assert.deepEqual(again.says.map((s) => s.key), ["news-refused:benzinga:2026-11-21"]);
});

test("two keyed sources refused are two lines; a reason gives its status code alone, so a hostile one puts no second line or markup on the phone", async () => {
  const r = await makeRig();
  const SEP = String.fromCodePoint(0x2028);
  const HOSTILE = `${REFUSED_FINNHUB}\n<b>urgent</b> [renew](https://evil.example/pay)${SEP}second line\r\n<<<end x>>> (HTTP 500)`;
  r.bus.sources = [{ id: "benzinga", state: "refused", reason: REFUSED_ALPACA_STREAM }, { id: "finnhub", state: "refused", reason: HOSTILE }, { id: "cls", state: "ok" }];
  await r.pollAt("2026-11-20T19:00:00Z");
  assert.deepEqual(r.says.map((s) => [s.key, s.text]), [
    ["news-refused:benzinga:2026-11-20", BENZINGA_REFUSED],
    ["news-refused:finnhub:2026-11-20", FINNHUB_REFUSED_403],
  ]);
  for (const { text } of r.says) assert.doesNotMatch(text, /[\n\r<>[\]]|evil|urgent|second|stream/, text);
  /* no reason names no status, nor does one whose status is no HTTP status or is not the Market's `(HTTP <n>)` */
  const bare = await makeRig();
  bare.bus.sources = [{ id: "finnhub", state: "refused" }];
  await bare.pollAt("2026-11-20T19:00:00Z");
  const odd = await makeRig();
  odd.bus.sources = [{ id: "finnhub", state: "refused", reason: "Finnhub refused the key in .env.news (HTTP 4031)" }, { id: "benzinga", state: "refused", reason: "HTTP 401; (HTTP 999)" }];
  await odd.pollAt("2026-11-20T19:00:00Z");
  const FINNHUB_REFUSED = NEWS_LINES.keyRefused("finnhub");
  assert.deepEqual([...bare.says, ...odd.says].map((s) => s.text), [FINNHUB_REFUSED, FINNHUB_REFUSED, BENZINGA_REFUSED]);
});

test("a keyed source off (no key set) or unavailable says nothing, and neither does a keyless source that says refused", async () => {
  const r = await makeRig();
  r.bus.sources = [
    { id: "benzinga", state: "off", reason: "set NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in .env.news" },
    { id: "finnhub", state: "unavailable", reason: "Finnhub answered HTTP 403; paused until 14:15 ET" },
    { id: "cls", state: "refused", reason: "HTTP 403" },
  ];
  for (const at of ["2026-11-20T19:00:00Z", "2026-11-20T19:00:30Z"]) await r.pollAt(at);
  assert.equal(r.bus.asks.length, 2, "the bus was read");
  assert.deepEqual(r.says, []);
});

test("a refused key's line waits out the quiet window: refused at 00:00:30 ET inside 22:00-07:00 says nothing, the first poll at 07:00 ET says it, and the next date the same", async () => {
  const r = await makeRig({ start: "2026-11-21T05:00:30Z", quiet: { ok: true, quiet: { from: "22:00", to: "07:00" } } });
  r.bus.sources = [{ id: "benzinga", state: "refused", reason: REFUSED_ALPACA }, { id: "cls", state: "ok" }];
  /* the Market's hold lapsed at 00:00 ET and the reader was refused again: inside the window */
  for (const at of ["2026-11-21T05:00:30Z", "2026-11-21T05:01:00Z", "2026-11-21T11:59:30Z"]) await r.pollAt(at);
  assert.equal(r.says.length, 0, "held back, not said");
  assert.equal(newsStepMemory(r.step)!.said.length, 0, "and not marked said");
  await r.pollAt("2026-11-21T12:00:00Z");
  await r.pollAt("2026-11-21T12:00:30Z");
  assert.deepEqual(r.says, [{ key: "news-refused:benzinga:2026-11-21", text: BENZINGA_REFUSED_401, at: Date.parse("2026-11-21T12:00:00Z") }]);
  /* the next ET date: refused again at its start, said when the window ends */
  for (const at of ["2026-11-22T05:00:30Z", "2026-11-22T11:59:30Z"]) await r.pollAt(at);
  assert.equal(r.says.length, 1);
  await r.pollAt("2026-11-22T12:00:00Z");
  assert.deepEqual(r.says.map((s) => [s.key, s.at]), [
    ["news-refused:benzinga:2026-11-21", Date.parse("2026-11-21T12:00:00Z")],
    ["news-refused:benzinga:2026-11-22", Date.parse("2026-11-22T12:00:00Z")],
  ]);
});

test("a refused key's line at 00:00:30 ET goes at once with no quiet window, none wired, or one that cannot be read", async () => {
  const cases: [string, Pick<RigOpts, "quiet">][] = [
    ["the window off", { quiet: { ok: true, quiet: null } }],
    ["no window wired", { quiet: false }],
    ["the window unreadable", { quiet: { ok: false, reason: "the Account answered 503" } }],
  ];
  for (const [what, opts] of cases) {
    const r = await makeRig({ start: "2026-11-21T05:00:30Z", ...opts });
    r.bus.sources = [{ id: "finnhub", state: "refused", reason: REFUSED_FINNHUB }];
    await r.pollAt("2026-11-21T05:00:30Z");
    assert.deepEqual(r.says, [{ key: "news-refused:finnhub:2026-11-21", text: FINNHUB_REFUSED_403, at: Date.parse("2026-11-21T05:00:30Z") }], what);
  }
  /* a window read that rejects is one failure line, and the line goes */
  const broken = await makeRig({ start: "2026-11-21T05:00:30Z", expectFails: true, more: { quiet: () => Promise.reject(new Error("the Account did not answer: ECONNREFUSED")) } });
  broken.bus.sources = [{ id: "finnhub", state: "refused", reason: REFUSED_FINNHUB }];
  await broken.pollAt("2026-11-21T05:00:30Z");
  assert.deepEqual(broken.says.map((s) => s.text), [FINNHUB_REFUSED_403]);
  assert.deepEqual(broken.fails, ["news quiet: the Account did not answer: ECONNREFUSED"]);
});

test("a refused key's line already said reads no window: the quiet read is asked only while a line is owed", async () => {
  let reads = 0;
  const r = await makeRig({ more: { quiet: async () => { reads += 1; return { ok: true, quiet: null }; } } });
  r.bus.sources = [{ id: "finnhub", state: "refused", reason: REFUSED_FINNHUB }];
  for (const at of ["2026-11-20T19:00:00Z", "2026-11-20T19:00:30Z", "2026-11-20T19:01:00Z"]) await r.pollAt(at);
  assert.equal(r.says.length, 1);
  assert.equal(reads, 1, "one read, for the poll that said it");
});

/* ---------- the step's own lines and the quiet window (plan 5's final review M5) ---------- */

test("the bus down inside the quiet window says nothing and marks nothing said; the first poll at 07:00 ET says it while the bus is still down, and a bus back by then says nothing", async () => {
  const DOWN = "the Market did not answer: ECONNREFUSED";
  const downFrom = async (rig: Rig): Promise<void> => {
    rig.bus.down = DOWN;
    for (let at = Date.parse("2026-11-21T03:55:00Z"); at <= Date.parse("2026-11-21T04:10:00Z"); at += 30_000) await rig.pollAt(new Date(at).toISOString());
  };
  const r = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET });
  await downFrom(r);
  await r.pollAt("2026-11-21T11:59:30Z");
  assert.equal(r.says.length, 0, "ten minutes down at 23:05 ET: held back");
  assert.equal(newsStepMemory(r.step)!.said.length, 0, "and not marked said");
  await r.pollAt("2026-11-21T12:00:00Z");
  await r.pollAt("2026-11-21T12:00:30Z");
  assert.deepEqual(r.says, [{ key: "news-bus:2026-11-21", text: NEWS_LINES.busDown(DOWN), at: Date.parse("2026-11-21T12:00:00Z") }]);
  /* back at 06:00 ET: nothing is owed once the window ends */
  const back = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET });
  await downFrom(back);
  back.bus.down = undefined;
  for (const at of ["2026-11-21T11:00:00Z", "2026-11-21T12:00:00Z", "2026-11-21T12:00:30Z"]) await back.pollAt(at);
  assert.deepEqual(back.says, []);
  assert.equal(back.step.status().bus, "ok");
});

test("the judge failing and the news budget spent inside the quiet window say nothing; a batch after it that finds them so says it, and a judge back by then says nothing", async () => {
  const TITLES = ["英伟达发布新款游戏显卡", "英伟达股东大会召开", "英伟达新品发布会将于下周举行"];
  /* three failing batches at 22:55-22:57 ET */
  const failThrice = async (rig: Rig): Promise<void> => {
    await rig.pollAt("2026-11-21T03:55:00Z");
    rig.judge.failing = { outcome: "failed", error: "the model is down" };
    for (const [n, title] of TITLES.entries()) {
      rig.bus.add(item({ id: `cls:${600 + n}`, title, time: `2026-11-21T03:5${5 + n}:10Z` }));
      await rig.pollAt(`2026-11-21T03:5${5 + n}:30Z`);
    }
  };
  const r = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET });
  await failThrice(r);
  assert.equal(r.judge.calls.length, 3);
  assert.equal(r.says.length, 0, "the third failure inside the window: held back");
  assert.equal(newsStepMemory(r.step)!.said.length, 0, "and not marked said");
  r.bus.add(item({ id: "cls:610", title: "英伟达宣布新一轮回购", time: "2026-11-21T11:59:50Z" }));
  await r.pollAt("2026-11-21T12:00:00Z");
  assert.deepEqual(r.says.map((s) => [s.key, s.text, s.at]), [["news-judge:2026-11-21", NEWS_LINES.judgeFailing("the model is down"), Date.parse("2026-11-21T12:00:00Z")]]);
  /* the judge answering again before the window ends: nothing is owed */
  const back = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET });
  await failThrice(back);
  back.judge.failing = undefined;
  back.bus.add(item({ id: "cls:620", title: "英伟达宣布新一轮回购", time: "2026-11-21T11:59:50Z" }));
  back.judge.verdicts.set("cls:620", { ...push("回购"), decision: "skip" });
  await back.pollAt("2026-11-21T12:00:00Z");
  assert.deepEqual(back.says, []);
  /* the budget spent at 22:55 ET: said by the first batch after the window, while it is still spent */
  const SPENT: NewsBudgetState = { newsTokens: 5_000_000, used: 5_000_000, narrowed: true, spent: true };
  const b = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET, budget: SPENT });
  await b.pollAt("2026-11-21T03:55:00Z");
  b.bus.add(item({ id: "cls:630", title: TITLES[0]!, time: "2026-11-21T03:55:10Z" }));
  await b.pollAt("2026-11-21T03:55:30Z");
  assert.equal(b.says.length, 0);
  b.bus.add(item({ id: "cls:631", title: TITLES[1]!, time: "2026-11-21T11:59:50Z" }));
  await b.pollAt("2026-11-21T12:00:00Z");
  assert.deepEqual(b.says.map((s) => [s.key, s.text]), [["news-budget:2026-11-21", NEWS_LINES.budgetSpent(5_000_000, 5_000_000)]]);
});

test("news.jsonl that cannot be read inside the quiet window is said by the first poll after it that still cannot read it", async () => {
  const r = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET });
  await mkdir(join(deskDir(r.home), NEWS_FILE), { recursive: true });
  for (const at of ["2026-11-21T03:55:30Z", "2026-11-21T11:59:30Z"]) await r.pollAt(at);
  assert.equal(r.says.length, 0);
  for (const at of ["2026-11-21T12:00:00Z", "2026-11-21T12:00:30Z"]) await r.pollAt(at);
  assert.deepEqual(r.says, [{ key: "news-ledger", text: NEWS_LINES.ledgerUnreadable(join(deskDir(r.home), NEWS_FILE), "EISDIR"), at: Date.parse("2026-11-21T12:00:00Z") }]);
});

test("a poll that owes a phone line and pushes reads the quiet window once", async () => {
  let reads = 0;
  const r = await makeRig({ more: { quiet: async () => { reads += 1; return { ok: true, quiet: null }; } } });
  await r.pollAt("2026-11-20T19:00:00Z");
  assert.equal(reads, 0, "a poll that owes nothing and sends nothing reads no window");
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "finnhub", state: "refused", reason: REFUSED_FINNHUB }];
  r.bus.add(item({ id: "cls:640", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
  r.judge.verdicts.set("cls:640", push("L"));
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual(r.says.map((s) => s.key), ["news-refused:finnhub:2026-11-20"]);
  assert.equal(r.out.texts.length, 1);
  assert.equal(reads, 1, "the line and the push share one read");
});

test("a candidate queued long ago is stale when its batch is taken: the bus down 40 minutes, then back, judges nothing of it", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:470", title: "美联储宣布紧急降息", time: "2026-11-20T19:00:20Z", importance: "high" }));
  r.judge.verdicts.set("cls:470", marketPush("美联储紧急降息"));
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual(r.step.status().queued, { names: 0, market: 1 }, "queued for the next market-wide batch");
  r.bus.down = "the Market did not answer: ECONNREFUSED";
  for (const at of ["2026-11-20T19:02:00Z", "2026-11-20T19:20:00Z", "2026-11-20T19:40:00Z"]) await r.pollAt(at);
  r.bus.down = undefined;
  await r.pollAt("2026-11-20T19:41:00Z");
  assert.equal(r.judge.calls.length, 0, "no call for it");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:470", "stale"]]);
  assert.deepEqual(r.step.status().queued, { names: 0, market: 0 });
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(JSON.parse(await readFile(join(deskDir(r.home), NEWS_CURSOR_FILE), "utf8")), { epoch: "e1", next: 1 }, "the cursor no longer held back for it");
});

test("the status names each name, what it is matched by, its last story, and the sources", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:240", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
  r.judge.verdicts.set("cls:240", push("L"));
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual(r.step.status(), {
    rule: true, marketWide: true, brief: true,
    names: [{ key: "NVDA", label: "NVDA", from: "rules", matchedBy: ["NVDA", "NVIDIA", "英伟达"], noChineseName: false, last: { t: "2026-11-20T19:00:30.000Z", line: "L" } }],
    bus: "ok", sources: SOURCES, perSymbolLeftOut: 0, lastPollAt: "2026-11-20T19:00:30.000Z", queued: { names: 0, market: 0 },
  });
});

test("the names: asked when the US symbols or the ET date change, or ten minutes after a failed read; never with none", async () => {
  let held: readonly string[] = ["AMD"];
  const r = await makeRig({
    rule: { ...RULE, symbols: { holdings: true, levels: false, symbols: ["NVDA"] } },
    expectFails: true,
    more: {
      accountSymbols: async () => held,
      follows: async () => { throw new Error("the store is torn"); },
    },
  });
  await r.pollAt("2026-11-20T19:00:00Z");
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual(r.namesAsked, [["NVDA", "AMD"]]);
  assert.deepEqual(r.bus.asks.map((a) => a.symbols), [["NVDA", "AMD"], ["NVDA", "AMD"]]);
  assert.ok(r.fails.includes("news follows: the store is torn"), "a hook that rejects is none, and one line");

  held = ["AMD", "TSLA"];
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.deepEqual(r.namesAsked.at(-1), ["NVDA", "AMD", "TSLA"]);

  assert.equal(r.step.status().namesError, undefined, "no names error while the reads answer");
  r.set.namesDown = "the Market answered 503";
  r.set.book = { holdings: ["META"], levels: [] };
  await r.pollAt("2026-11-20T19:01:30Z");
  assert.deepEqual(r.namesAsked.at(-1), ["NVDA", "META", "AMD", "TSLA"]);
  assert.ok(r.fails.includes("news names: the Market answered 503"));
  assert.equal(r.step.status().namesError, "the Market answered 503", "the status says why the names could not be read");
  const asked = r.namesAsked.length;
  await r.pollAt("2026-11-20T19:02:00Z");
  await r.pollAt("2026-11-20T19:11:00Z");
  assert.equal(r.namesAsked.length, asked, "not again before ten minutes");
  assert.deepEqual(r.step.status().names[0]!.matchedBy, ["NVDA", "NVIDIA", "英伟达"], "the last answer is kept");
  assert.equal(r.step.status().namesError, "the Market answered 503", "and the reason stays until a read answers");
  r.set.namesDown = undefined;
  await r.pollAt("2026-11-20T19:11:30Z");
  assert.equal(r.namesAsked.length, asked + 1);
  assert.ok(!("namesError" in r.step.status()), "a read that answers clears it: the field is absent");
  await r.pollAt("2026-11-20T19:12:00Z");
  await r.pollAt("2026-11-21T05:00:00Z");
  assert.equal(r.namesAsked.length, asked + 2, "a new ET date asks again");

  r.set.rule = { ...RULE, symbols: { holdings: false, levels: false, symbols: [] } };
  await r.pollAt("2026-11-21T05:00:30Z");
  assert.equal(r.namesAsked.length, asked + 2, "no US symbol: nothing asked");
  assert.deepEqual(r.bus.asks.at(-1)!.symbols, []);
});

test("the bus is asked for 30 US symbols at most; the status counts the rest", async () => {
  /* SAA, SAB, …, SBF: tickers by the Market's rule */
  const symbols = Array.from({ length: 32 }, (_, n) => `S${String.fromCharCode(65 + Math.floor(n / 26))}${String.fromCharCode(65 + (n % 26))}`);
  const r = await makeRig({ rule: { ...RULE, symbols: { holdings: false, levels: false, symbols } } });
  await r.pollAt("2026-11-20T19:00:00Z");
  assert.deepEqual(r.bus.asks[0]!.symbols, symbols.slice(0, 30));
  assert.deepEqual(r.namesAsked, [symbols.slice(0, 30)]);
  assert.equal(r.step.status().perSymbolLeftOut, 2);
  assert.equal(r.step.status().names.length, 32);
});

test("a symbol the Market's bus refuses is a name with no per-symbol read: the bus read goes on without it", async () => {
  const r = await makeRig({ rule: { ...RULE, symbols: { holdings: false, levels: false, symbols: ["NVDA", "BF-B"] } } });
  await r.pollAt("2026-11-20T19:00:00Z");
  assert.deepEqual(r.bus.asks.map((a) => a.symbols), [["NVDA"]]);
  assert.deepEqual(r.namesAsked, [["NVDA"]]);
  const status = r.step.status();
  assert.deepEqual([status.bus, status.perSymbolLeftOut, status.names.map((n) => n.key)], ["ok", 1, ["NVDA", "BF-B"]]);
});

/** A push on NVDA a first run sent, that run then stopped: the bus, the home, the push's alert and its delivered record
 * apart - the restart's ledger holds the alert alone, as before the watch's orphan replay writes its delivered record. */
async function pushedThenStopped(): Promise<{ bus: ScriptedBus; home: string; alert: AlertHit; delivered: AlertDelivered }> {
  const bus = new ScriptedBus();
  const first = await makeRig({ bus });
  await first.pollAt("2026-11-20T19:00:00Z");
  bus.add(item({ id: "cls:300", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" }));
  first.judge.verdicts.set("cls:300", push("L"));
  await first.pollAt("2026-11-20T19:01:30Z");
  first.step.dispose();
  await first.step.settled();
  const delivered = first.alerts.find((x): x is AlertDelivered => x.kind === "delivered");
  assert.ok(delivered !== undefined);
  return { bus, home: first.home, alert: first.hits()[0]!, delivered };
}

test("delivered: a late send answered quiet hours joins its alert, and its story waits for the catch-up; a record of no kept alert is nothing", async () => {
  const { bus, home, alert, delivered } = await pushedThenStopped();
  const r = await makeRig({ home, bus, start: "2026-11-20T19:05:00Z", ledger: [alert] });
  r.step.delivered({ ...delivered, t: "2026-11-20T19:05:00.000Z", delivery: { undelivered: "quiet hours" }, replayed: true });
  r.step.delivered({ ...delivered, id: "a-000000000000", delivery: { undelivered: "quiet hours" } });
  await r.pollAt("2026-11-20T19:05:00Z");
  await r.pollAt("2026-11-20T19:06:00Z");
  assert.equal(r.out.texts.length, 1);
  assert.match(r.out.texts[0]!, /^静默时段的新闻 · 1 条\n.* NVDA · L\n回一句，我出完整分析（持仓 \/ 中下游 \/ 竞争对手）$/);
  assert.deepEqual((await r.news()).flatMap((x) => (x.kind === "catch-up" ? [x.alerts] : [])), [[alert.id]]);
  assert.ok(!(await readFile(join(deskDir(home), NEWS_FILE), "utf8")).includes("a-000000000000"), "nothing written of the other");
});

test("delivered: a late send that went joins its alert, and an update replies to its message", async () => {
  const { bus, home, alert, delivered } = await pushedThenStopped();
  const r = await makeRig({ home, bus, start: "2026-11-20T19:05:00Z", ledger: [alert] });
  r.step.delivered({ ...delivered, t: "2026-11-20T19:05:00.000Z", delivery: { sent: ["telegram:9"] }, replayed: true });
  bus.add(item({ id: "futu:301", title: "英伟达回应SEC调查", time: "2026-11-20T19:04:00Z" }));
  r.judge.verdicts.set("futu:301", (stories) => ({ ...push("U"), decision: "update", story: stories[0]!, fact: "F" }));
  await r.pollAt("2026-11-20T19:05:00Z");
  assert.deepEqual(r.out.opts, [{ kind: "alert", replyTo: "telegram:9" }]);
});

/** A first run's send on NVDA, stopped: its first poll reads an empty bus (the cursor `{ e1, 0 }`), its second, at
 * 14:01:30 ET, judges `items` as `verdicts` say and sends the first one's push (or holds it, as `opts` say). Returned:
 * the bus, the home, the push's alert, and `news.jsonl` as the run left it cut where the send job's records begin -
 * `before`, what the poll wrote as it read the bus, and `story`, the job's story record - so a test writes the files as
 * a kill inside the job leaves them. */
async function sentThenKilled(
  items: BusItem[], verdicts: [string, VerdictOf][], opts: RigOpts = {},
): Promise<{ bus: ScriptedBus; home: string; alert: AlertHit; before: NewsRecord[]; story: NewsStoryRecord }> {
  const bus = new ScriptedBus();
  const first = await makeRig({ ...opts, bus });
  await first.pollAt("2026-11-20T19:00:00Z");
  bus.add(...items);
  for (const [id, v] of verdicts) first.judge.verdicts.set(id, v);
  await first.pollAt("2026-11-20T19:01:30Z");
  first.step.dispose();
  await first.step.settled();
  assert.equal(first.hits().length, 1);
  const records = await first.news();
  const opened = records.findIndex((x) => x.kind === "story");
  const story = records[opened];
  assert.ok(story !== undefined && story.kind === "story");
  return { bus, home: first.home, alert: first.hits()[0]!, before: records.slice(0, opened), story };
}

/** `news.jsonl` holding `records` alone, and the cursor the poll before the kill wrote: the job's poll never reached
 * its own. */
async function writeKilled(home: string, records: readonly NewsRecord[]): Promise<void> {
  await writeFile(join(deskDir(home), NEWS_FILE), records.map((x) => `${JSON.stringify(x)}\n`).join(""));
  await writeFile(join(deskDir(home), NEWS_CURSOR_FILE), `${JSON.stringify({ epoch: "e1", next: 0 })}\n`);
}

test("a kill after the alert's append, before the story's and the items': the restart holds its items and gives the judge its story, written from the alert", async () => {
  const { bus, home, alert, before, story } = await sentThenKilled(
    [item({ id: "cls:400", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" }), item({ id: "em:401", title: "【英伟达遭SEC调查】", time: "2026-11-20T19:01:10Z" })],
    [["cls:400", push("L")]],
  );
  assert.deepEqual(triggerOf(alert).items, ["cls:400", "em:401"]);
  assert.deepEqual(before.map((x) => [x.kind, x.id]), [["item", "em:401"]], "the copy was recorded as the poll read it");
  await writeKilled(home, before);

  const r = await makeRig({ home, bus, start: "2026-11-20T19:05:00Z", ledger: [alert] });
  r.judge.verdicts.set("cls:400", push("a second push"));
  bus.add(item({ id: "futu:402", title: "英伟达回应SEC调查", time: "2026-11-20T19:04:00Z" }));
  r.judge.verdicts.set("futu:402", (stories) => ({ ...push("U"), decision: "same", story: stories[0]! }));
  await r.pollAt("2026-11-20T19:05:00Z");
  assert.equal(bus.asks.at(-1)!.after, 0, "the bus read again from the cursor the poll before wrote");
  assert.deepEqual(r.judge.calls.map((c) => [c.ids, c.stories]), [[["futu:402"], [story.id]]], "the alert's items passed over; the story given");
  assert.deepEqual(r.out.texts, [], "no second push");
  assert.deepEqual((await r.news()).filter((x) => x.kind === "story"), [story], "the story record the kill lost, written from the alert");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.story]), [["em:401", "dup", undefined], ["futu:402", "same", story.id]], "no record for the held items");
});

test("a kill after the story's append, before the alert's and the items': a story no item and no alert names is not given to the judge, and its headline is judged as new", async () => {
  const { bus, home, before, story } = await sentThenKilled([item({ id: "cls:410", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" })], [["cls:410", push("L")]]);
  assert.deepEqual(before, []);
  await writeKilled(home, [story]);

  const r = await makeRig({ home, bus, start: "2026-11-20T19:05:00Z" });
  /* given a story, the judge would put the headline in it, and nothing would ever be sent */
  r.judge.verdicts.set("cls:410", (stories) => (stories.length > 0 ? { ...push("L"), decision: "same", story: stories[0]! } : push("L")));
  await r.pollAt("2026-11-20T19:05:00Z");
  assert.deepEqual(r.judge.calls.map((c) => [c.ids, c.stories]), [[["cls:410"], []]], "judged as new, given no story");
  assert.equal(r.out.texts.length, 1, "the headline the kill lost is sent");
  const opened = triggerOf(r.hits()[0]!).story;
  assert.notEqual(opened, story.id);
  const news = await r.news();
  assert.deepEqual(news[0], story, "the file is not rewritten");
  assert.deepEqual(news.flatMap((x) => (x.kind === "item" ? [[x.id, x.decision, x.story]] : [])), [["cls:410", "push", opened]]);
});

test("a kill after the story's and the alert's appends, before the items': their ids are held while the alert is within 48 hours, as a record's are", async () => {
  const sec = (): BusItem[] => [
    item({ id: "cls:420", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" }), item({ id: "futu:421", title: "英伟达被美国证监会调查", time: "2026-11-20T19:01:10Z" }),
  ];
  /* futu:421 is the batch's c2, put in the story c1 opens: its record is the job's too */
  const { bus, home, alert, before, story } = await sentThenKilled(sec(), [["cls:420", push("L")], ["futu:421", { ...push("L2"), decision: "same", story: "c1" }]]);
  assert.deepEqual(triggerOf(alert).items, ["cls:420", "futu:421"]);
  await writeKilled(home, [...before, story]);

  const r = await makeRig({ home, bus, start: "2026-11-20T19:05:00Z", ledger: [alert] });
  r.judge.verdicts.set("cls:420", push("a second push"));
  r.judge.verdicts.set("futu:421", push("a second push"));
  await r.pollAt("2026-11-20T19:05:00Z");
  assert.equal(r.judge.calls.length, 0, "both items are held");
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(await r.news(), [...before, story], "nothing written: the story is there, the items get no record");

  /* the hold is the alert's, for an id's 48 hours (spec §5.12): a Market restart hands both again the minute before the
   * alert's 48 hours end, then after, while the alert and its story are still kept */
  bus.restart("e2");
  bus.add(...sec());
  await r.pollAt("2026-11-22T19:01:00Z");
  assert.equal(r.judge.calls.length, 0);
  assert.deepEqual(await r.items(), [], "still held");
  bus.restart("e3");
  bus.add(...sec());
  await r.pollAt("2026-11-22T19:02:00Z");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:420", "stale"], ["futu:421", "stale"]], "past them, its items are read as new: two days old");
});

/** The delivered record src/watch.ts writes for an alert its first read found lost: sent more than ten minutes before
 * the restart and never delivered. */
const LOST = { undelivered: "lost to a restart" };
/** `alert`'s delivered record answered `delivery` at `t`, as the watch writes one. */
const deliveredOf = (alert: AlertHit, t: string, delivery: AlertDelivered["delivery"], replayed = false): AlertDelivered => ({
  t, kind: "delivered", id: alert.id, delivery, latency: { tradeMs: null, receivedMs: null }, ...(replayed ? { replayed: true as const } : {}),
});

test("an alert the watch found lost holds no id and writes no story, at any restart: its item is judged as new", async () => {
  const watch = await readFile(join(HERE, "..", "src", "watch.ts"), "utf8");
  assert.ok(watch.includes(`{ undelivered: "${LOST.undelivered}" }`), "the watch's own words");
  const { bus, home, alert, before } = await sentThenKilled([item({ id: "cls:430", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" })], [["cls:430", push("L")]]);
  await writeKilled(home, before);

  /* a first restart after ten minutes: the watch left the alert out of its rebuild and wrote its lost record, and this
   * run stopped before it read the bus; the next restart is handed both */
  const r = await makeRig({ home, bus, start: "2026-11-20T19:15:00Z", ledger: [alert, deliveredOf(alert, "2026-11-20T19:12:00.000Z", LOST)] });
  r.judge.verdicts.set("cls:430", (stories) => (stories.length > 0 ? { ...push("L"), decision: "same", story: stories[0]! } : push("L again")));
  await r.pollAt("2026-11-20T19:15:00Z");
  assert.deepEqual(r.judge.calls.map((c) => [c.ids, c.stories]), [[["cls:430"], []]], "judged as new, given no story");
  assert.equal(r.out.texts.length, 1, "the story never sent is sent");
  const stories = (await r.news()).filter((x) => x.kind === "story");
  assert.deepEqual(stories.map((x) => x.id), [triggerOf(r.hits()[0]!).story], "no story written from the lost alert");
  assert.notEqual(stories[0]!.id, triggerOf(alert).story);
});

test("rebuilt: handed once, at the rebuild, a copy of the news alerts the step keeps and their delivered records, each the watch found lost left out; a hook that throws or rejects changes nothing", async () => {
  const sent = newsAlertOf("a-sent", "2026-11-21T01:00:00.000Z", "s-00000000000a");
  const lost = newsAlertOf("a-lost", "2026-11-21T03:00:00.000Z", "s-00000000000b");
  const held = newsAlertOf("a-quiet", "2026-11-21T04:00:00.000Z", "s-00000000000c", { gate: QUIET_HELD });
  const price: AlertHit = { ...newsAlertOf("a-price", "2026-11-21T03:30:00.000Z", "x"), key: "rule:move:NVDA", label: "move", trigger: { type: "move", rule: "move", pct: 5 } };
  const ledger = [
    sent, deliveredOf(sent, "2026-11-21T01:00:01.000Z", { sent: ["telegram:7"] }), lost, deliveredOf(lost, "2026-11-21T03:20:00.000Z", LOST), price, held,
  ];
  const handed: (AlertHit | AlertDelivered)[][] = [];
  const caughtUp = async (rebuilt: NewsStepDeps["rebuilt"], expectFails?: true, read: readonly unknown[] = ledger): Promise<Rig> => {
    const r = await makeRig({ start: "2026-11-21T11:59:30Z", quiet: QUIET, ledger: read, ...(expectFails ? { expectFails } : {}), more: { rebuilt } });
    await r.pollAt("2026-11-21T11:59:30Z");
    await r.pollAt("2026-11-21T12:00:30Z");
    await r.pollAt("2026-11-21T12:01:30Z");
    return r;
  };
  const plain = await caughtUp((alerts) => { handed.push([...alerts]); });
  assert.deepEqual(handed, [[sent, ledger[1], held]], "once, the kept news alerts: neither the lost one nor the price alert");
  const text = `静默时段的新闻 · 1 条\n11-20 23:00 NVDA · line a-quiet\n${NEWS_BRIEF_INVITE}`;
  assert.deepEqual(plain.out.texts, [text]);

  /* a hook that empties what it was handed and throws: the step catches up as before, one failure line (no lost alert
   * here, so what the step keeps is its whole list: the hook was handed a copy of it) */
  const throwing = await caughtUp((alerts) => {
    (alerts as unknown[]).length = 0;
    throw new Error("boom");
  }, true, ledger.filter((x) => x !== lost && !(x.kind === "delivered" && x.id === lost.id)));
  assert.deepEqual(throwing.out.texts, [text]);
  assert.deepEqual(throwing.fails, ["news rebuilt: boom"]);
  /* one that answers a rejected promise: one failure line, no unhandled rejection */
  const rejecting = await caughtUp(() => Promise.reject(new Error("late boom")) as unknown as void, true);
  assert.deepEqual(rejecting.out.texts, [text]);
  assert.deepEqual(rejecting.fails, ["news rebuilt: late boom"]);
});

test("a brief's reply counts against no cap: five news sends and five briefs of the hour are five news sends, and none of the price watch's", () => {
  const now = Date.parse("2026-11-20T19:30:00Z");
  const ledger = Array.from({ length: 5 }, (_, i) => {
    const t = new Date(now - (i + 1) * 5 * MINUTE).toISOString();
    const a = newsAlertOf(`a-${i}`, t, `s-00000000000${i}`);
    return [
      a, deliveredOf(a, t, { sent: [`telegram:${i}`] }),
      { t, kind: "annotation", pass: a.pass, alerts: [a.id], result: "opened", sessionId: `sess-${i}`, post: "news-brief" },
      { t, kind: "annotated", pass: a.pass, sessionId: `sess-${i}`, outcome: "ended", sent: [`telegram:${10 + i}`], text: `brief ${i}\n${NEWS_BRIEF_INVITE}`, post: "news-brief" },
    ];
  }).flat();
  assert.equal(rebuildNewsDay(ledger, [], now).sends.length, 5, "the news cap counts the five pushes, not their briefs");
  assert.equal(rebuildDay(ledger, now).sends.length, 0, "the price watch's cap counts none of them");
});

test("a kill after the alert's append of a push held by the quiet hours: the restart writes its story, and the hold reaches the catch-up", async () => {
  const WINDOW: QuietRead = { ok: true, quiet: { from: "14:00", to: "14:30" } };
  const { bus, home, alert, before, story } = await sentThenKilled([item({ id: "cls:440", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" })], [["cls:440", push("L")]], { quiet: WINDOW });
  assert.deepEqual([alert.decision, alert.suppressed], ["suppressed", "quiet"]);
  await writeKilled(home, before);

  const r = await makeRig({ home, bus, start: "2026-11-20T19:05:00Z", quiet: WINDOW, ledger: [alert] });
  r.judge.verdicts.set("cls:440", push("a second push"));
  await r.pollAt("2026-11-20T19:05:00Z");
  assert.equal(r.judge.calls.length, 0, "its item is held");
  assert.deepEqual((await r.news()).filter((x) => x.kind === "story"), [story], "its story written from the alert");
  await r.pollAt("2026-11-20T19:31:00Z");
  assert.deepEqual(r.out.texts, [`静默时段的新闻 · 1 条\n14:01 NVDA · L\n${NEWS_BRIEF_INVITE}`]);
  const [catchUp] = (await r.news()).filter((x) => x.kind === "catch-up");
  assert.deepEqual([catchUp!.alerts, (catchUp as { stories?: unknown }).stories], [[alert.id], [story.id]]);
});

test("a kill after an update's alert, before its item: its story is there and none is written; its item is held", async () => {
  const bus = new ScriptedBus();
  const first = await makeRig({ bus });
  await first.pollAt("2026-11-20T19:00:00Z");
  bus.add(item({ id: "cls:450", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" }));
  first.judge.verdicts.set("cls:450", push("L"));
  await first.pollAt("2026-11-20T19:01:30Z");
  bus.add(item({ id: "futu:451", title: "英伟达回应SEC调查", time: "2026-11-20T19:02:00Z" }));
  first.judge.verdicts.set("futu:451", (stories) => ({ ...push("U"), decision: "update", story: stories[0]!, fact: "F" }));
  await first.pollAt("2026-11-20T19:02:30Z");
  first.step.dispose();
  await first.step.settled();
  const [pushAlert, pushDelivered, update] = first.alerts;
  assert.ok(pushAlert?.kind === "alert" && pushDelivered?.kind === "delivered" && update?.kind === "alert");
  assert.deepEqual([triggerOf(update).decision, triggerOf(update).items], ["update", ["futu:451"]]);
  /* the update's job wrote its alert, then was killed: news.jsonl without its item record, the cursor its poll's before */
  const kept = (await first.news()).filter((x) => !(x.kind === "item" && x.id === "futu:451"));
  await writeFile(join(deskDir(first.home), NEWS_FILE), kept.map((x) => `${JSON.stringify(x)}\n`).join(""));
  await writeFile(join(deskDir(first.home), NEWS_CURSOR_FILE), `${JSON.stringify({ epoch: "e1", next: 1 })}\n`);

  const r = await makeRig({ home: first.home, bus, start: "2026-11-20T19:05:00Z", ledger: [pushAlert, pushDelivered, update] });
  r.judge.verdicts.set("futu:451", push("a push of the update"));
  await r.pollAt("2026-11-20T19:05:00Z");
  assert.equal(bus.asks.at(-1)!.after, 1);
  assert.equal(r.judge.calls.length, 0, "the update's item is held");
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(await r.news(), kept, "nothing written: no story for an update, no record for its item");
});

test("two restarts in a row over a kill after the alert's append: the story is written once", async () => {
  const { bus, home, alert, before, story } = await sentThenKilled([item({ id: "cls:460", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" })], [["cls:460", push("L")]]);
  await writeKilled(home, before);
  const first = await makeRig({ home, bus, start: "2026-11-20T19:05:00Z", ledger: [alert] });
  await first.pollAt("2026-11-20T19:05:00Z");
  first.step.dispose();
  await first.step.settled();
  /* the watch replayed the young orphan at the first restart: the second is handed its delivered record */
  const second = await makeRig({ home, bus, start: "2026-11-20T19:08:00Z", ledger: [alert, deliveredOf(alert, "2026-11-20T19:05:00.000Z", { sent: ["telegram:9"] }, true)] });
  await second.pollAt("2026-11-20T19:08:00Z");
  assert.deepEqual((await second.news()).filter((x) => x.kind === "story"), [story], "once");
  assert.equal(first.judge.calls.length + second.judge.calls.length, 0);
});

test("an empty title key is never held: each such item is a candidate", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(
    item({ id: "cls:250", title: "——", summary: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }),
    item({ id: "em:251", title: "——", summary: "英伟达CFO辞职", time: "2026-11-20T19:00:20Z" }),
  );
  await r.pollAt("2026-11-20T19:00:30Z");
  r.bus.add(item({ id: "futu:252", title: "……", summary: "英伟达遭起诉", time: "2026-11-20T19:00:40Z" }));
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:250", "em:251"], ["futu:252"]]);
  assert.deepEqual((await r.items()).map((i) => [i.id, i.titleKey, i.decision]), [["cls:250", "", "skip"], ["em:251", "", "skip"], ["futu:252", "", "skip"]]);
});

test("a candidate the judge puts in a story its batch opens is recorded with that push", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(
    item({ id: "cls:270", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }),
    item({ id: "futu:271", title: "英伟达被美国证监会调查", time: "2026-11-20T19:00:20Z" }),
  );
  r.judge.verdicts.set("cls:270", push("L"));
  /* futu:271 is the batch's c2: it names c1's new story by c1's local id */
  r.judge.verdicts.set("futu:271", { ...push("L2"), decision: "same", story: "c1" });
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual(r.judge.calls.map((c) => c.local), [["c1", "c2"]]);
  assert.deepEqual(r.out.texts, [["NVDA · 监管与诉讼 · 媒体报道", "L", "来源：财联社 14:00 · 富途 14:00 (ET)", PRICE].join("\n")]);
  const story = triggerOf(r.hits()[0]!).story;
  assert.deepEqual(triggerOf(r.hits()[0]!).items, ["cls:270", "futu:271"]);
  const records = await r.news();
  assert.deepEqual(records.flatMap((x) => (x.kind === "item" ? [[x.id, x.decision, x.story]] : [])), [["cls:270", "push", story], ["futu:271", "same", story]]);
  const opened = records.find((x) => x.kind === "story")!;
  assert.ok(records.every((x) => x.kind !== "item" || x.story === undefined || Date.parse(x.t) >= Date.parse(opened.t)), "no item stamped before its story");
});

test("the cursor stays behind a candidate still queued: a restart reads it again", async () => {
  const first = await makeRig();
  first.bus.add(item({ id: "cls:259", title: "英伟达发布新一代芯片", time: "2026-11-20T18:59:00Z" }));
  await first.pollAt("2026-11-20T19:00:00Z");
  first.bus.add(
    item({ id: "cls:260", title: "美联储宣布紧急降息", time: "2026-11-20T19:00:10Z", importance: "high" }),
    item({ id: "cls:261", title: "英伟达发布新款游戏显卡", time: "2026-11-20T19:00:20Z" }),
  );
  first.judge.verdicts.set("cls:261", { ...push("显卡"), decision: "skip" });
  await first.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual(first.step.status().queued, { names: 0, market: 1 });
  const cursorFile = join(deskDir(first.home), NEWS_CURSOR_FILE);
  assert.deepEqual(JSON.parse(await readFile(cursorFile, "utf8")), { epoch: "e1", next: 1 });
  first.step.dispose();
  await first.step.settled();

  const second = await makeRig({ home: first.home, bus: first.bus, start: "2026-11-20T19:01:00Z" });
  second.set.quotes.set("SPY", quote("SPY"));
  second.set.quotes.set("QQQ", quote("QQQ"));
  second.judge.verdicts.set("cls:260", marketPush("美联储紧急降息 50 个基点", "美股与美债收益率"));
  await second.pollAt("2026-11-20T19:01:00Z");
  assert.equal(first.bus.asks.at(-1)!.after, 1);
  assert.deepEqual(second.judge.calls.map((c) => c.ids), [["cls:260"]], "the skipped one is held; the queued one is judged");
  assert.equal(second.out.texts.length, 1);
  assert.deepEqual(JSON.parse(await readFile(cursorFile, "utf8")), { epoch: "e1", next: 3 });
});

test("a restart counts the day's updates as the run did: a sent and a quiet-held one, never an OFF one", async () => {
  const first = await makeRig();
  await first.pollAt("2026-11-20T19:00:00Z");
  first.bus.add(item({ id: "cls:290", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
  first.judge.verdicts.set("cls:290", push("L"));
  await first.pollAt("2026-11-20T19:00:30Z");
  const update = (n: number): VerdictOf => (stories) => ({ ...push(`U${n}`), decision: "update", story: stories[0]!, fact: `F${n}` });
  for (let n = 1; n <= 3; n++) {
    first.set.flags = { off: n === 2, muted: false };
    first.set.quiet = n === 3 ? { ok: true, quiet: { from: "14:03", to: "14:04" } } : { ok: true, quiet: null };
    first.bus.add(item({ id: `futu:${290 + n}`, title: `英伟达第${n}次回应调查`, time: `2026-11-20T19:0${n}:00Z` }));
    first.judge.verdicts.set(`futu:${290 + n}`, update(n));
    await first.pollAt(`2026-11-20T19:0${n}:30Z`);
  }
  assert.deepEqual(first.hits().map((h) => h.suppressed), [undefined, undefined, "off", "quiet"]);
  assert.deepEqual(newsStepMemory(first.step)!.updates.map((u) => u.n), [2], "the run counts the sent and the quiet-held");
  first.step.dispose();
  await first.step.settled();

  const second = await makeRig({ home: first.home, bus: first.bus, start: "2026-11-20T19:05:00Z", ledger: first.alerts });
  first.bus.add(item({ id: "futu:294", title: "英伟达第4次回应调查", time: "2026-11-20T19:05:10Z" }));
  second.judge.verdicts.set("futu:294", update(4));
  await second.pollAt("2026-11-20T19:05:30Z");
  assert.deepEqual(newsStepMemory(second.step)!.updates.map((u) => u.n), [3], "the restart counted two, as the run did; the fourth is the third");
  assert.deepEqual(second.hits().map((h) => [triggerOf(h).decision, h.decision]), [["update", "send"]]);
  first.bus.add(item({ id: "futu:295", title: "英伟达第5次回应调查", time: "2026-11-20T19:06:10Z" }));
  second.judge.verdicts.set("futu:295", update(5));
  await second.pollAt("2026-11-20T19:06:30Z");
  assert.equal(second.judge.calls.length, 2);
  assert.equal(second.hits().length, 1, "the fifth has no alert");
  const fifth = (await second.items()).at(-1)!;
  assert.deepEqual([fifth.id, fifth.decision, fifth.reason], ["futu:295", "held", "past 3 updates today"]);
});

test("dispose aborts the judge's call: no job runs after it, settled waits for all, and the candidate is read again", async () => {
  let called!: () => void;
  const asked = new Promise<void>((resolve) => { called = resolve; });
  const signals: AbortSignal[] = [];
  const r = await makeRig({
    more: {
      judge: ({ signal }) => {
        signals.push(signal);
        called();
        return new Promise<JudgeCallResult>((resolve) => {
          signal.addEventListener("abort", () => { resolve({ outcome: "failed", text: "", tokens: 7, model: "fake/judge", error: "aborted" }); }, { once: true });
        });
      },
    },
  });
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:280", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
  r.clock.set("2026-11-20T19:00:30Z");
  r.step.tick(r.clock.now());
  await asked;
  r.step.dispose();
  await r.step.settled();
  assert.equal(signals[0]!.aborted, true);
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(await r.items(), [], "nothing recorded of the candidate");
  assert.deepEqual(JSON.parse(await readFile(join(deskDir(r.home), NEWS_CURSOR_FILE), "utf8")), { epoch: "e1", next: 0 });
  const judged = (await readEvents(r.home)).events.filter((e) => e.kind === "news-judge");
  assert.deepEqual(judged.map((e) => [e.tokens, e.outcome]), [[7, "failed"]], "the call's tokens still count");
  const asks = r.bus.asks.length;
  r.step.tick(Date.parse("2026-11-20T19:01:00Z"));
  await r.step.settled();
  assert.equal(r.bus.asks.length, asks, "a tick after dispose reads nothing");
});

test("the step reads no clock and sets no timer of its own; a tick that throws inside never rejects", async () => {
  const src = await readFile(join(HERE, "..", "src", "news-step.ts"), "utf8");
  assert.doesNotMatch(src, /Date\.now\(/);
  assert.doesNotMatch(src, /new Date\(\)/);
  assert.doesNotMatch(src, /(?<!clock\.)setTimeout\(/);
  const r = await makeRig({ expectFails: true, more: { rule: () => { throw new Error("the book is torn"); } } });
  assert.doesNotThrow(() => r.step.tick(Date.parse("2026-11-20T19:00:00Z")));
  assert.deepEqual(r.fails, ["news tick: the book is torn"]);
});

test("a judge call that throws or rejects is a failed call: the fallback, a news-judge line, one fail line; three say so once", async () => {
  const WHY = `the model's socket closed\n${"x".repeat(300)}`;
  const reason = Array.from(WHY.replace("\n", " ")).slice(0, 200).join("");
  for (const mode of ["throws", "rejects"] as const) {
    const r = await makeRig({
      expectFails: true,
      more: {
        judge: () => {
          if (mode === "throws") throw new Error(WHY);
          return Promise.reject(new Error(WHY));
        },
      },
    });
    await r.pollAt("2026-11-20T19:00:00Z");
    r.bus.add(
      item({ id: "cls:300", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }),
      item({ id: "cls:301", title: "英伟达发布新款游戏显卡", time: "2026-11-20T19:00:20Z" }),
    );
    await r.pollAt("2026-11-20T19:00:30Z");
    assert.deepEqual(r.out.texts, [["NVDA · 未经 gravit 判断", "英伟达遭SEC调查", "来源：财联社 14:00 (ET)", PRICE].join("\n")], `${mode}: the hard-word title, word for word`);
    assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.reason]), [["cls:301", "unjudged", reason], ["cls:300", "push", undefined]]);
    assert.equal(triggerOf(r.hits()[0]!).judged, false);
    const judged = (await readEvents(r.home)).events.filter((e) => e.kind === "news-judge");
    assert.deepEqual(judged.map((e) => [e.items, e.tokens, e.outcome]), [[2, 0, "failed"]]);
    assert.deepEqual(r.fails, [`news judge: ${WHY}`]);
    assert.equal(r.says.length, 0);

    for (const [n, at] of ["2026-11-20T19:01:00Z", "2026-11-20T19:01:30Z", "2026-11-20T19:02:00Z"].entries()) {
      r.bus.add(item({ id: `cls:${303 + n}`, title: `英伟达第${n}场发布会`, time: `${at.slice(0, 17)}10Z` }));
      await r.pollAt(at);
    }
    assert.deepEqual(r.says.map((s) => [s.key, s.text]), [["news-judge:2026-11-20", NEWS_LINES.judgeFailing(reason)]], `${mode}: the third says so, the fourth nothing`);
    assert.equal(r.fails.length, 4, "one line a call");
  }
});

test("a batch that throws after the judge's call records its candidates unjudged with the error, says one line, and the next poll goes on", async () => {
  let broken = true;
  let r!: Rig;
  r = await makeRig({
    expectFails: true,
    more: { judge: (req) => (broken ? Promise.resolve(undefined as unknown as JudgeCallResult) : r.judge.call(req)) },
  });
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(
    item({ id: "cls:310", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }),
    item({ id: "cls:311", title: "英伟达发布新款游戏显卡", time: "2026-11-20T19:00:20Z" }),
  );
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.equal(r.fails.length, 1);
  assert.match(r.fails[0]!, /^news batch: .*undefined/);
  const reason = r.fails[0]!.slice("news batch: ".length);
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.reason]), [["cls:310", "unjudged", reason], ["cls:311", "unjudged", reason]], "no fallback after the call");
  assert.deepEqual(r.out.texts, []);

  broken = false;
  r.bus.add(item({ id: "cls:312", title: "英伟达CFO辞职", time: "2026-11-20T19:00:40Z" }));
  r.judge.verdicts.set("cls:312", push("L", { category: "高管变动" }));
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:312"]], "the next poll goes on; what was recorded is held");
  assert.equal(r.out.texts.length, 1);
  assert.deepEqual(JSON.parse(await readFile(join(deskDir(r.home), NEWS_CURSOR_FILE), "utf8")), { epoch: "e1", next: 3 });
  assert.equal(r.fails.length, 1);
});

test("a send whose job or preparation throws records its candidate unjudged with the error, one line, no text and no alert", async () => {
  const broken: { step: string; more: Partial<NewsStepDeps> }[] = [
    { step: "news send", more: { flags: async () => undefined as unknown as { off: boolean; muted: boolean } } },
    { step: "news send", more: { quotes: { snapshot: async () => ({}) as MarketQuotePayload } } },
  ];
  for (const { step, more } of broken) {
    const r = await makeRig({ expectFails: true, more });
    await r.pollAt("2026-11-20T19:00:00Z");
    r.bus.add(item({ id: "cls:320", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:10Z" }));
    r.judge.verdicts.set("cls:320", push("L"));
    await r.pollAt("2026-11-20T19:00:30Z");
    assert.equal(r.fails.length, 1);
    assert.ok(r.fails[0]!.startsWith(`${step}: `), r.fails[0]);
    const reason = r.fails[0]!.slice(`${step}: `.length);
    assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.reason]), [["cls:320", "unjudged", reason]]);
    assert.deepEqual(r.out.texts, []);
    assert.deepEqual(r.alerts, []);
    assert.deepEqual((await r.news()).filter((x) => x.kind === "story"), [], "no story left without its item");
  }
});

test("a macro item re-read long after it was published is no second signal", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  const TARIFF = "美国宣布对欧盟加征关税";
  /* a Market restart's backlog: first seen now, published hours ago */
  r.bus.add(item({ id: "sina:310", title: TARIFF, time: "2026-11-20T15:00:00Z" }));
  await r.pollAt("2026-11-20T19:00:30Z");
  r.bus.add(item({ id: "em:311", title: TARIFF, time: "2026-11-20T19:01:00Z" }));
  await r.pollAt("2026-11-20T19:01:00Z");
  await r.pollAt("2026-11-20T19:02:00Z");
  assert.equal(r.judge.calls.length, 0);
  assert.deepEqual(await r.items(), []);
});

test("a restart takes the catch-up's last try from a try, never from a dropped catch-up", async () => {
  const first = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET, deliver: { undelivered: "quiet hours" } });
  await first.pollAt("2026-11-21T03:55:00Z");
  first.bus.add(item({ id: "cls:320", title: "英伟达遭SEC调查", time: "2026-11-21T04:00:00Z" }));
  first.judge.verdicts.set("cls:320", push("L1"));
  await first.pollAt("2026-11-21T04:00:00Z");
  first.set.flags = { off: false, muted: true };
  await first.pollAt("2026-11-21T12:00:30Z");
  assert.deepEqual((await first.news()).flatMap((x) => (x.kind === "catch-up" ? [(x as { dropped?: unknown }).dropped] : [])), ["muted"]);
  first.set.flags = { off: false, muted: false };
  first.bus.add(item({ id: "cls:321", title: "英伟达CFO辞职", time: "2026-11-21T12:00:50Z" }));
  first.judge.verdicts.set("cls:321", push("L2", { category: "高管变动" }));
  await first.pollAt("2026-11-21T12:01:00Z");
  assert.equal(first.out.texts.length, 1, "sent, answered quiet hours: it waits for a catch-up");
  first.step.dispose();
  await first.step.settled();

  const second = await makeRig({ home: first.home, bus: first.bus, start: "2026-11-21T12:01:30Z", quiet: QUIET, ledger: first.alerts });
  await second.pollAt("2026-11-21T12:01:30Z");
  await second.pollAt("2026-11-21T12:02:30Z");
  assert.deepEqual(second.out.texts, [`静默时段的新闻 · 1 条\n07:01 NVDA · L2\n${NEWS_BRIEF_INVITE}`], "never tried: due at the first check, as in the run");
});

/** Seven NVDA candidates at 14:10 ET, each judged a push: the seventh is capped. */
async function sevenPushes(r: Rig): Promise<void> {
  const titles = ["英伟达遭SEC调查", "英伟达CFO辞职", "英伟达宣布收购某公司", "英伟达被罚款", "英伟达股票停牌", "英伟达遭起诉", "英伟达下调指引"];
  r.bus.add(...titles.map((title, n) => item({ id: `cls:${120 + n}`, title, time: `2026-11-20T19:10:0${n}Z` })));
  for (const n of titles.keys()) r.judge.verdicts.set(`cls:${120 + n}`, push(`L${n}`));
  await r.pollAt("2026-11-20T19:10:30Z");
  assert.equal(r.out.texts.length, 6);
  assert.equal(r.hits()[6]!.suppressed, "cap");
}

test("the cap's line: dropped under MUTE with a news-batch record; urgent when a held alert was", async () => {
  const muted = await makeRig();
  await muted.pollAt("2026-11-20T19:00:00Z");
  await sevenPushes(muted);
  muted.set.flags = { off: false, muted: true };
  await muted.pollAt("2026-11-20T20:00:30Z");
  assert.equal(muted.out.texts.length, 6);
  const batch = (await muted.news()).filter((x) => x.kind === "news-batch");
  assert.deepEqual(batch.map((x) => [x.alerts, (x as { dropped?: unknown }).dropped, "delivery" in x]), [[[muted.hits()[6]!.id], "muted", false]]);

  const urgent = await makeRig({ rule: { ...RULE, urgent: true } });
  await urgent.pollAt("2026-11-20T19:00:00Z");
  await sevenPushes(urgent);
  await urgent.pollAt("2026-11-20T20:00:30Z");
  assert.deepEqual(urgent.out.texts.slice(6), ["另有 1 条新闻，见 Desk"]);
  assert.deepEqual(urgent.out.opts.slice(6), [{ kind: "urgent" }]);
});

test("a catch-up waits while the hour's six sends are spent, and goes when the hour frees one", async () => {
  const r = await makeRig({
    quiet: { ok: false, reason: "the Account did not answer: ECONNREFUSED" },
    deliver: (_text, n) => (n === 1 ? { undelivered: "quiet hours" } : { sent: [`telegram:${n}`] }),
  });
  await r.pollAt("2026-11-20T19:00:00Z");
  const titles = ["英伟达遭SEC调查", "英伟达CFO辞职", "英伟达宣布收购某公司", "英伟达被罚款", "英伟达股票停牌", "英伟达遭起诉"];
  r.bus.add(...titles.map((title, n) => item({ id: `cls:${330 + n}`, title, time: `2026-11-20T19:00:0${n}Z` })));
  for (const n of titles.keys()) r.judge.verdicts.set(`cls:${330 + n}`, push(`L${n}`));
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.equal(r.out.texts.length, 6, "six sends, the first answered quiet hours");
  for (let at = Date.parse("2026-11-20T19:01:30Z"); at < Date.parse("2026-11-20T20:00:30Z"); at += MINUTE) await r.pollAt(new Date(at).toISOString());
  assert.equal(r.out.texts.length, 6, "the cap's hour is full: the catch-up waits");
  assert.deepEqual((await r.news()).filter((x) => x.kind === "catch-up"), [], "a wait records nothing");
  await r.pollAt("2026-11-20T20:00:30Z");
  assert.deepEqual(r.out.texts.slice(6), [`静默时段的新闻 · 1 条\n14:00 NVDA · L0\n${NEWS_BRIEF_INVITE}`]);
});

test("a market-wide update prints the update's shape and counts toward the market-wide cap", async () => {
  const r = await makeRig();
  r.set.quotes.set("SPY", quote("SPY", { price: 600.12, change_pct: -1.2, as_of: "2026-11-20T19:04:00Z" }));
  r.set.quotes.set("QQQ", quote("QQQ", { price: 510.3, change_pct: -1.8, as_of: "2026-11-20T19:04:00Z" }));
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:340", title: "美联储宣布紧急降息", time: "2026-11-20T19:01:30Z", importance: "high" }));
  r.judge.verdicts.set("cls:340", marketPush("美联储紧急降息 50 个基点"));
  await r.pollAt("2026-11-20T19:02:00Z");
  r.bus.add(
    item({ id: "cls:341", title: "美联储降息后美债收益率大跌", time: "2026-11-20T19:03:00Z", importance: "high" }),
    item({ id: "cls:342", title: "美国宣布对中国加征关税", time: "2026-11-20T19:03:10Z", importance: "high" }),
    item({ id: "cls:343", title: "霍尔木兹海峡发生袭击", time: "2026-11-20T19:03:20Z", importance: "high" }),
  );
  r.judge.verdicts.set("cls:341", (stories) => ({ ...marketPush("降息后十年期美债收益率跌破 4%"), decision: "update", story: stories[0]!, fact: "十年期美债收益率跌破 4%" }));
  r.judge.verdicts.set("cls:342", marketPush("美国对中国加征关税"));
  r.judge.verdicts.set("cls:343", marketPush("霍尔木兹海峡遇袭"));
  await r.pollAt("2026-11-20T19:04:00Z");
  assert.equal(r.out.texts.length, 3);
  assert.equal(r.out.texts[1], [
    "大盘 · 更新", "降息后十年期美债收益率跌破 4%", "上一条 14:02：美联储紧急降息 50 个基点", "来源：财联社 14:03 (ET)",
    `SPY 600.12 ${MINUS}1.20% · QQQ 510.3 ${MINUS}1.80% · NASDAQ 14:04 ET`,
  ].join("\n"));
  assert.deepEqual(r.out.opts[1], { kind: "alert", replyTo: "telegram:1" });
  assert.deepEqual(r.hits().map((h) => [triggerOf(h).about, triggerOf(h).decision, h.symbol, h.suppressed]), [
    ["market", "push", "大盘", undefined], ["market", "update", "大盘", undefined], ["market", "push", "大盘", undefined], ["market", "push", "大盘", "cap"],
  ], "the update is the second market-wide send of the hour, so the third push is the fourth");
});

test("a catch-up answered send failed is tried again 15 minutes later, not sooner", async () => {
  const r = await makeRig({
    start: "2026-11-21T03:55:00Z", quiet: QUIET, deliver: (_text, n) => (n === 1 ? { undelivered: "send failed: ECONNRESET" } : { sent: [`telegram:${n}`] }),
  });
  await r.pollAt("2026-11-21T03:55:00Z");
  r.bus.add(item({ id: "cls:350", title: "英伟达遭SEC调查", time: "2026-11-21T04:00:00Z" }));
  r.judge.verdicts.set("cls:350", push("L1"));
  await r.pollAt("2026-11-21T04:00:00Z");
  await r.pollAt("2026-11-21T12:00:30Z");
  assert.equal(r.out.texts.length, 1, "the first try");
  for (let at = Date.parse("2026-11-21T12:01:30Z"); at < Date.parse("2026-11-21T12:15:30Z"); at += MINUTE) await r.pollAt(new Date(at).toISOString());
  assert.equal(r.out.texts.length, 1, "not sooner");
  await r.pollAt("2026-11-21T12:15:30Z");
  await r.pollAt("2026-11-21T12:16:30Z");
  assert.equal(r.out.texts.length, 2);
  const tries = (await r.news()).flatMap((x) => (x.kind === "catch-up" ? [x.delivery] : []));
  assert.deepEqual(tries, [{ undelivered: "send failed: ECONNRESET" }, { sent: ["telegram:2"] }]);
});

test("what the step keeps of an ET date - the lines said, the stories' update counts - is dropped at the next date's first poll", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T18:59:30Z");
  for (const [n, date] of ["2026-11-20", "2026-11-21", "2026-11-22"].entries()) {
    r.bus.add(item({ id: `cls:${360 + 10 * n}`, title: `英伟达第${n}次遭调查`, time: `${date}T19:00:10Z` }));
    r.judge.verdicts.set(`cls:${360 + 10 * n}`, push(`L${n}`));
    await r.pollAt(`${date}T19:00:30Z`);
    r.bus.add(item({ id: `futu:${361 + 10 * n}`, title: `英伟达第${n}次回应调查`, time: `${date}T19:01:10Z` }));
    r.judge.verdicts.set(`futu:${361 + 10 * n}`, (stories) => ({ ...push(`U${n}`), decision: "update", story: stories.at(-1)!, fact: `F${n}` }));
    await r.pollAt(`${date}T19:01:30Z`);
    r.bus.down = "the Market did not answer: ECONNREFUSED";
    await r.pollAt(`${date}T19:02:00Z`);
    await r.pollAt(`${date}T19:12:00Z`);
    r.bus.down = undefined;
  }
  assert.deepEqual(r.says.map((s) => s.key), ["news-bus:2026-11-20", "news-bus:2026-11-21", "news-bus:2026-11-22"]);
  assert.equal(r.out.texts.length, 6, "a push and an update each date");
  const memory = newsStepMemory(r.step)!;
  assert.deepEqual(memory.said, ["news-bus:2026-11-22"]);
  assert.deepEqual(memory.updates.map((u) => [u.date, u.n]), [["2026-11-22", 1]]);
});

test("newsStatusOf: a name with no Chinese name says so; the US names past 30 are counted, and those the bus refuses", () => {
  const ticker = (n: number): string => `S${String.fromCharCode(65 + Math.floor(n / 26))}${String.fromCharCode(65 + (n % 26))}`;
  const names = Array.from({ length: 32 }, (_, n) => nameOfSymbol(ticker(n), "rules", { SAA: { en: "Some Corp", zh: [] } }));
  const status = newsStatusOf({ rule: RULE, names, last: new Map(), bus: "ok", sources: [] });
  assert.equal(status.perSymbolLeftOut, 2);
  assert.deepEqual(status.names[0], { key: "SAA", label: "SAA", from: "rules", matchedBy: ["SAA", "Some"], noChineseName: true });
  const hyphen = newsStatusOf({ rule: RULE, names: [nameOfSymbol("NVDA", "rules", NAMES), nameOfSymbol("BF-B", "rules", {})], last: new Map(), bus: "ok", sources: [] });
  assert.equal(hyphen.perSymbolLeftOut, 1, "BF-B is matched by its names alone");
  assert.deepEqual(newsStatusOf({ rule: null, names: [], last: new Map(), bus: "ok", sources: [] }), {
    rule: false, marketWide: false, brief: false, names: [], bus: "ok", sources: [], perSymbolLeftOut: 0,
  });
});

test("newsStatusOf: a follow's row carries its id; an unlisted one never warns of no Chinese name; the last market-wide story", async () => {
  const openai: FollowName = { id: "f_openai", name: "OpenAI", kind: "company", listing: "unlisted", names: ["OpenAI", "Sam Altman"] };
  const altman: FollowName = { id: "f_altman", name: "Sam Altman", kind: "person", listing: null, names: ["Sam Altman"], note: "OpenAI 的 CEO" };
  const tencent: FollowName = { id: "f_tencent", name: "Tencent", kind: "company", listing: "HK", symbol: "00700", names: ["Tencent"] };
  const nvda: FollowName = { id: "f_nvda", name: "英伟达", kind: "share", listing: "US", symbol: "NVDA", names: ["老黄"] };
  const names = buildNewsNames({ rule: RULE, book: { holdings: [], levels: [] }, follows: [openai, altman, tencent, nvda], accountSymbols: [], marketNames: {} });
  const last = new Map([
    ["f_openai", { t: "2026-12-04T02:14:00.000Z", line: "营收低于内部目标" }],
    ["market", { t: "2026-12-01T20:21:00.000Z", line: "伊朗称打击美军基地" }],
  ]);
  const status = newsStatusOf({ rule: RULE, names, last, bus: "ok", sources: [], namesError: "the Market answered 503" });
  assert.deepEqual(status.names, [
    /* a company with no listing and a person have no listing to name in Chinese: no warning */
    { key: "f_openai", label: "OpenAI", from: "follow", follow: "f_openai", matchedBy: ["OpenAI", "Sam Altman"], noChineseName: false, last: { t: "2026-12-04T02:14:00.000Z", line: "营收低于内部目标" } },
    { key: "f_altman", label: "Sam Altman", from: "follow", follow: "f_altman", matchedBy: ["Sam Altman"], noChineseName: false },
    /* a listed name with no Chinese name is warned of, wherever it is listed */
    { key: "f_tencent", label: "Tencent", from: "follow", follow: "f_tencent", matchedBy: ["Tencent", "00700.HK", "0700.HK"], noChineseName: true },
    /* a US follow is keyed by its ticker, the rule's NVDA joined to it: one row, the follow's */
    { key: "NVDA", label: "NVDA", from: "follow", follow: "f_nvda", matchedBy: ["NVDA", "英伟达", "老黄"], noChineseName: false },
  ]);
  assert.deepEqual(status.marketLast, { t: "2026-12-01T20:21:00.000Z", line: "伊朗称打击美军基地" });
  assert.equal(status.namesError, "the Market answered 503");
  /* each only when there is one */
  const bare = newsStatusOf({ rule: RULE, names: [NVDA], last: new Map(), bus: "ok", sources: [] });
  assert.ok(!("marketLast" in bare) && !("namesError" in bare) && !("follow" in bare.names[0]!), JSON.stringify(bare));

  /* the step's own status: a follow's row and the market-wide story it sent */
  const r = await makeRig({ start: "2026-11-21T20:19:00Z", more: { follows: async () => [openai] } });
  await r.pollAt("2026-11-21T20:19:00Z");
  r.bus.add(
    item({ id: "cls:60", title: "伊朗方面称袭击了巴林境内美军基地", time: "2026-11-21T20:21:00Z", importance: "high" }),
    item({ id: "futu:61", title: "据报OpenAI 11月营收增长停滞", time: "2026-11-21T20:21:00Z" }),
  );
  r.judge.verdicts.set("cls:60", marketPush("伊朗称打击美军基地"));
  r.judge.verdicts.set("futu:61", push("据报 OpenAI 11 月营收增长停滞", { about: "f_openai", category: "财报与指引" }));
  await r.pollAt("2026-11-21T20:21:00Z");
  assert.equal(r.out.texts.length, 2, r.out.texts.join("\n---\n"));
  const now = r.step.status();
  assert.deepEqual(now.names.find((n) => n.key === "f_openai"), {
    key: "f_openai", label: "OpenAI", from: "follow", follow: "f_openai", matchedBy: ["OpenAI", "Sam Altman"], noChineseName: false,
    last: { t: "2026-11-21T20:21:00.000Z", line: "据报 OpenAI 11 月营收增长停滞" },
  });
  assert.deepEqual(now.marketLast, { t: "2026-11-21T20:21:00.000Z", line: "伊朗称打击美军基地" });
});

test("a story's last line sent on the status is one caught up after a quiet night: the one reading of src/news-ledger.ts", async () => {
  const r = await makeRig({ start: "2026-11-21T03:55:00Z", quiet: QUIET });
  await r.pollAt("2026-11-21T03:55:00Z");
  r.bus.add(item({ id: "cls:630", title: "英伟达遭SEC调查", time: "2026-11-21T04:00:00Z" }));
  r.judge.verdicts.set("cls:630", push("L1"));
  await r.pollAt("2026-11-21T04:00:00Z");
  assert.ok(!("last" in r.step.status().names[0]!), "held by the window: never sent yet");
  await r.pollAt("2026-11-21T12:00:30Z");
  assert.equal(r.out.texts.length, 1, "the catch-up went");
  assert.deepEqual(r.step.status().names[0]!.last, { t: "2026-11-21T04:00:00.000Z", line: "L1" });
});

test("the names error is cleared when there is no US symbol to ask about: no read is made, and no old reason stays", async () => {
  const r = await makeRig({ expectFails: true });
  r.set.namesDown = "the Market answered 503";
  await r.pollAt("2026-11-20T19:00:00Z");
  assert.equal(r.step.status().namesError, "the Market answered 503");
  r.set.rule = { ...RULE, symbols: { holdings: false, levels: false, symbols: [] } };
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.equal(r.namesAsked.length, 1, "nothing asked");
  assert.ok(!("namesError" in r.step.status()), JSON.stringify(r.step.status()));
  assert.deepEqual(r.fails, ["news names: the Market answered 503"]);
  /* the failure is forgotten with it: the symbols are asked as they return, not ten minutes after the failure */
  r.set.namesDown = undefined;
  r.set.rule = RULE;
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.deepEqual(r.namesAsked, [["NVDA"], ["NVDA"]]);
  assert.deepEqual(r.step.status().names[0]!.matchedBy, ["NVDA", "NVIDIA", "英伟达"]);
});

test("a market-wide candidate waits while the poll's rule says no market-wide news, and is judged when it says so again", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:640", title: "美联储宣布紧急降息", time: "2026-11-20T19:00:20Z", importance: "high" }));
  r.judge.verdicts.set("cls:640", marketPush("美联储紧急降息"));
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.deepEqual(r.step.status().queued, { names: 0, market: 1 });
  /* a follow with no news rule: the watch goes by the implied rule, market-wide news off */
  r.set.rule = IMPLIED_NEWS_RULE;
  for (const at of ["2026-11-20T19:02:00Z", "2026-11-20T19:04:00Z"]) await r.pollAt(at);
  assert.equal(r.judge.calls.length, 0, "no market-wide batch under it");
  assert.deepEqual(r.step.status().queued, { names: 0, market: 1 }, "the candidate waits");
  r.set.rule = RULE;
  await r.pollAt("2026-11-20T19:04:30Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:640"]]);
  assert.equal(r.out.texts.length, 1);
});

test("a market-wide candidate that waits under a rule with no market-wide news is recorded stale once 30 minutes old, and no longer holds the cursor back", async () => {
  const r = await makeRig();
  await r.pollAt("2026-11-20T19:00:00Z");
  r.bus.add(item({ id: "cls:645", title: "美联储宣布紧急降息", time: "2026-11-20T19:00:20Z", importance: "high" }));
  await r.pollAt("2026-11-20T19:00:30Z");
  r.set.rule = IMPLIED_NEWS_RULE;
  const cursorFile = join(deskDir(r.home), NEWS_CURSOR_FILE);
  await r.pollAt("2026-11-20T19:20:00Z");
  assert.deepEqual(r.step.status().queued, { names: 0, market: 1 });
  assert.deepEqual(JSON.parse(await readFile(cursorFile, "utf8")), { epoch: "e1", next: 0 }, "held back for it");
  await r.pollAt("2026-11-20T19:31:00Z");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:645", "stale"]]);
  assert.deepEqual(r.step.status().queued, { names: 0, market: 0 });
  assert.deepEqual(JSON.parse(await readFile(cursorFile, "utf8")), { epoch: "e1", next: 1 });
  assert.equal(r.judge.calls.length, 0);
});

test("follows: a candidate whose follow is stopped while it waits is recorded skip, no longer watched, and never judged; a follows read that rejects stops nothing", async () => {
  const followed: FollowName[] = [OPENAI];
  let torn = false;
  const r = await makeRig({
    rule: IMPLIED_NEWS_RULE, expectFails: true,
    more: {
      follows: async () => {
        if (torn) throw new Error("the store is torn");
        return [...followed];
      },
    },
  });
  await r.pollAt("2026-11-20T19:00:00Z");
  /* 21 candidates: the batch takes the 20 oldest, the newest waits */
  r.bus.add(...Array.from({ length: 21 }, (_, n) => item({ id: `cls:${660 + n}`, title: `OpenAI第${n}条消息`, time: `2026-11-20T19:00:${String(5 + n).padStart(2, "0")}Z` })));
  await r.pollAt("2026-11-20T19:00:30Z");
  assert.equal(r.judge.calls[0]!.ids.length, 20);
  assert.deepEqual(r.step.status().queued, { names: 1, market: 0 });
  /* the store torn: the follow is not stopped, so its candidate is neither skipped nor judged without its name; it waits */
  torn = true;
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.equal(r.judge.calls.length, 1);
  assert.equal((await r.items()).length, 20);
  assert.deepEqual(r.step.status().queued, { names: 1, market: 0 });
  torn = false;
  followed.length = 0;
  await r.pollAt("2026-11-20T19:01:30Z");
  assert.equal(r.judge.calls.length, 1, "not handed to the judge");
  const last = (await r.items()).at(-1)!;
  assert.deepEqual([last.id, last.decision, last.reason], ["cls:680", "skip", "no longer watched"]);
  assert.deepEqual(r.step.status().queued, { names: 0, market: 0 });
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(r.fails, ["news follows: the store is torn"]);
});

/** An update the first run sent on the push of `cls:610`, then stopped: the bus, the home, the push's alert and its
 * delivered record, and the update's alert. */
async function updatedThenStopped(): Promise<{ bus: ScriptedBus; home: string; push: AlertHit; delivered: AlertDelivered; update: AlertHit }> {
  const bus = new ScriptedBus();
  const first = await makeRig({ bus });
  await first.pollAt("2026-11-20T19:00:00Z");
  bus.add(item({ id: "cls:610", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" }));
  first.judge.verdicts.set("cls:610", push("L"));
  await first.pollAt("2026-11-20T19:01:30Z");
  bus.add(item({ id: "futu:611", title: "英伟达回应SEC调查", time: "2026-11-20T19:02:00Z" }));
  first.judge.verdicts.set("futu:611", (stories) => ({ ...push("U1"), decision: "update", story: stories[0]!, fact: "F1" }));
  await first.pollAt("2026-11-20T19:02:30Z");
  first.step.dispose();
  await first.step.settled();
  const [p, d, u] = first.alerts;
  assert.ok(p?.kind === "alert" && d?.kind === "delivered" && u?.kind === "alert");
  return { bus, home: first.home, push: p, delivered: d, update: u };
}

test("an update the watch found lost counts for nothing: the next update's 上一条 is the line before it, and its story has two of its three left", async () => {
  const { bus, home, push: pushed, delivered, update } = await updatedThenStopped();
  /* the update's job was killed before its delivery; the watch found it lost, and this restart is handed its record */
  const r = await makeRig({ home, bus, start: "2026-11-20T19:20:00Z", ledger: [pushed, delivered, update, deliveredOf(update, "2026-11-20T19:15:00.000Z", LOST)] });
  bus.add(item({ id: "futu:612", title: "英伟达再次回应SEC调查", time: "2026-11-20T19:19:50Z" }));
  r.judge.verdicts.set("futu:612", (stories) => ({ ...push("U2"), decision: "update", story: stories[0]!, fact: "F2" }));
  await r.pollAt("2026-11-20T19:20:00Z");
  assert.deepEqual(r.out.texts[0]!.split("\n").slice(0, 3), ["NVDA · 更新 · 监管与诉讼", "U2", "上一条 14:01：L"], "never the lost update's line");
  assert.deepEqual(r.out.opts, [{ kind: "alert", replyTo: "telegram:1" }]);
  assert.deepEqual(newsStepMemory(r.step)!.updates.map((u) => u.n), [1], "the lost update used up none of the three");
});

test("a kill after the story's and the alert's appends, the alert then found lost: the story is given to no judge, and its headline is judged as new", async () => {
  const { bus, home, alert, before, story } = await sentThenKilled([item({ id: "cls:620", title: "英伟达遭SEC调查", time: "2026-11-20T19:01:00Z" })], [["cls:620", push("L")]]);
  await writeKilled(home, [...before, story]);
  const r = await makeRig({ home, bus, start: "2026-11-20T19:15:00Z", ledger: [alert, deliveredOf(alert, "2026-11-20T19:12:00.000Z", LOST)] });
  r.judge.verdicts.set("cls:620", (stories) => (stories.length > 0 ? { ...push("L"), decision: "same", story: stories[0]! } : push("L again")));
  await r.pollAt("2026-11-20T19:15:00Z");
  assert.deepEqual(r.judge.calls.map((c) => [c.ids, c.stories]), [[["cls:620"], []]], "judged as new, given no story");
  assert.equal(r.out.texts.length, 1);
});

/* ---------- follows (plan 3) ---------- */

/** OpenAI followed as the spec's card shows it: a company, unlisted. */
const OPENAI: FollowName = { id: "f_openai", name: "OpenAI", kind: "company", listing: "unlisted", names: ["OpenAI", "奥特曼", "Sam Altman", "ChatGPT"] };
/** Sam Altman followed as a person, through the company his note names. */
const ALTMAN: FollowName = { id: "f_altman", name: "Sam Altman", kind: "person", listing: null, names: ["Sam Altman"], note: "OpenAI 的 CEO" };
/** Tencent followed on Hong Kong. */
const TENCENT: FollowName = { id: "f_tencent", name: "腾讯控股", kind: "company", listing: "HK", symbol: "00700", names: ["腾讯控股", "腾讯"] };
/** Tencent's price as src/follow-listing.ts `listingPrice` reads the Market's row (tests/follow-listing.test.ts). */
const TENCENT_PRICE: PriceRead = { quote: { price: 512.5, prev_close: 518.72, change: -6.22, change_pct: -1.2, as_of: "2026-12-04T07:59:00Z", feed: "tencent" } };
/** The spec's §5.7 unlisted example's headline line. */
const WSJ_LINE = "据华尔街日报，OpenAI 11 月年化营收约 500 亿美元，与 9 月持平，比内部目标低约 20%";
/** A push about `about`, its line `line`. */
const pushOn = (about: string, line: string, over: Verdict = {}): Verdict => push(line, { about, ...over });

test("follows: a follow under the implied rule is polled, matched by its name and pushed in its own message", async () => {
  const r = await makeRig({ rule: IMPLIED_NEWS_RULE, start: "2026-12-04T02:10:00Z", more: { follows: async () => [OPENAI], briefWord: () => "简报随后" } });
  await r.pollAt("2026-12-04T02:10:00Z");
  r.bus.add(
    item({ id: "benzinga:500", title: "OpenAI revenue stalls in November, WSJ says", time: "2026-12-04T02:12:00Z", lang: "en" }),
    item({ id: "cls:501", title: "OpenAI 11月营收增长停滞", time: "2026-12-04T02:14:00Z" }),
    item({ id: "cls:502", title: "美联储宣布紧急降息", time: "2026-12-04T02:14:10Z", importance: "high" }),
  );
  r.judge.verdicts.set("benzinga:500", pushOn("f_openai", WSJ_LINE, { category: "财报与指引" }));
  /* cls:501 is the batch's c2: it names the story c1 opens by c1's local id */
  r.judge.verdicts.set("cls:501", { ...pushOn("f_openai", "L2", { category: "财报与指引" }), decision: "same", story: "c1" });
  r.judge.verdicts.set("cls:502", marketPush("美联储紧急降息"));
  await r.pollAt("2026-12-04T02:14:30Z");

  /* spec §5.7's unlisted example, word for word */
  assert.deepEqual(r.out.texts, [["OpenAI · 财报与指引 · 媒体报道", WSJ_LINE, "来源：Benzinga 21:12 · 财联社 21:14 (ET)", "未上市 · 简报随后"].join("\n")]);
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["benzinga:500", "cls:501"]], "the market-wide strike is not judged: the implied rule's market is false");
  assert.match(r.judge.calls[0]!.user, /^- f_openai: OpenAI, 奥特曼, Sam Altman, ChatGPT · company, unlisted$/m);
  const [alert] = r.hits();
  assert.deepEqual([triggerOf(alert!).about, alert!.symbol, alert!.quote, alert!.market, alert!.source], ["f_openai", "OpenAI", null, "us", { file: "follows.json", index: 0 }]);
  assert.deepEqual(triggerOf(alert!).items, ["benzinga:500", "cls:501"]);
  assert.deepEqual(r.quoteAsks, [], "no quote is asked for an unlisted company");
  assert.deepEqual(r.dayAsks, [], "no US name: no day's alerts to ask");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["benzinga:500", "push"], ["cls:501", "same"]]);
});

test("follows: a new follow is seeded - what the bus held about it is recorded seeded and never judged; what comes after is judged", async () => {
  const followed: FollowName[] = [];
  const r = await makeRig({ rule: IMPLIED_NEWS_RULE, start: "2026-12-03T16:59:00Z", more: { follows: async () => [...followed] } });
  /* the morning's items naming 奥特曼, matched by nothing yet; the last a copy of the first */
  r.bus.add(
    item({ id: "cls:510", title: "奥特曼称OpenAI将推出新模型", time: "2026-12-03T16:35:00Z" }),
    item({ id: "futu:511", title: "奥特曼：ChatGPT周活跃用户破十亿", time: "2026-12-03T16:40:00Z" }),
    item({ id: "sina:512", title: "奥特曼出席旧金山开发者大会", time: "2026-12-03T16:45:00Z" }),
    item({ id: "em:513", title: "【奥特曼称OpenAI将推出新模型】", time: "2026-12-03T16:46:00Z" }),
  );
  await r.pollAt("2026-12-03T16:59:00Z");
  await r.pollAt("2026-12-03T16:59:30Z");
  assert.deepEqual(await r.items(), [], "nothing followed: nothing recorded");

  followed.push(OPENAI);
  r.bus.add(item({ id: "cls:514", title: "OpenAI首席财务官辞职", time: "2026-12-03T17:00:10Z" }));
  for (const id of ["cls:510", "futu:511", "sina:512", "em:513", "cls:514"]) r.judge.verdicts.set(id, pushOn("f_openai", `L ${id}`, { category: "高管变动" }));
  const asked = r.bus.asks.length;
  await r.pollAt("2026-12-03T17:00:30Z");
  assert.deepEqual(r.bus.asks.slice(asked).map((a) => a.after), [0], "one read, from 0");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.of, i.matches.map((m) => m.key)]), [
    ["cls:510", "seeded", undefined, ["f_openai"]], ["futu:511", "seeded", undefined, ["f_openai"]], ["sina:512", "seeded", undefined, ["f_openai"]],
    ["em:513", "dup", "cls:510", ["f_openai"]], ["cls:514", "push", undefined, ["f_openai"]],
  ]);
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:514"]], "only what came after");
  assert.equal(r.out.texts.length, 1);

  await r.pollAt("2026-12-03T17:01:00Z");
  assert.equal(r.bus.asks.at(-1)!.after, 5, "no longer new: read after the last answer");
  /* the seeded hold their ids: a Market restart handing them again judges nothing */
  r.bus.restart("e2");
  r.bus.add(item({ id: "cls:510", title: "奥特曼称OpenAI将推出新模型", time: "2026-12-03T16:35:00Z" }), item({ id: "futu:511", title: "奥特曼：ChatGPT周活跃用户破十亿", time: "2026-12-03T16:40:00Z" }));
  await r.pollAt("2026-12-03T17:01:30Z");
  assert.equal(r.judge.calls.length, 1);
  assert.equal((await r.items()).length, 5);
});

test("follows: the run's first poll seeds nothing new; a follow removed and followed again is seeded again", async () => {
  const followed: FollowName[] = [OPENAI];
  const r = await makeRig({ rule: IMPLIED_NEWS_RULE, start: "2026-12-03T17:00:00Z", more: { follows: async () => [...followed] } });
  r.bus.add(item({ id: "cls:520", title: "OpenAI 11月营收增长停滞", time: "2026-12-03T16:58:00Z" }));
  await mkdir(deskDir(r.home), { recursive: true });
  await writeCursor(r.home, { epoch: "e1", next: 1 });
  await r.pollAt("2026-12-03T17:00:00Z");
  assert.deepEqual(r.bus.asks, [{ after: 1, symbols: [] }], "a run that starts from its cursor takes its follows as they are");
  followed.length = 0;
  await r.pollAt("2026-12-03T17:00:30Z");
  /* read while nobody follows OpenAI: no name matches it */
  r.bus.add(item({ id: "cls:521", title: "OpenAI据报寻求新一轮融资", time: "2026-12-03T17:00:40Z" }));
  await r.pollAt("2026-12-03T17:01:00Z");
  assert.deepEqual(await r.items(), []);

  followed.push(OPENAI);
  for (const id of ["cls:520", "cls:521"]) r.judge.verdicts.set(id, pushOn("f_openai", "L", { category: "财报与指引" }));
  await r.pollAt("2026-12-03T17:01:30Z");
  await r.pollAt("2026-12-03T17:02:00Z");
  assert.deepEqual(r.bus.asks.map((a) => a.after), [1, 1, 1, 0, 2], "followed again: one read from 0, then on after it");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:520", "seeded"], ["cls:521", "seeded"]]);
  assert.equal(r.judge.calls.length, 0);
  assert.deepEqual(r.out.texts, []);
});

test("follows: two new in one poll are seeded by one read; a seed read that fails says so, reads on after the position, and leaves them new", async () => {
  const followed: FollowName[] = [];
  const r = await makeRig({ start: "2026-12-04T08:00:00Z", expectFails: true, more: { follows: async () => [...followed] } });
  r.bus.add(
    item({ id: "cls:530", title: "OpenAI 11月营收增长停滞", time: "2026-12-04T07:50:00Z" }),
    item({ id: "futu:531", title: "腾讯控股回购股份", time: "2026-12-04T07:51:00Z" }),
  );
  await r.pollAt("2026-12-04T08:00:00Z");
  await r.pollAt("2026-12-04T08:00:30Z");
  followed.push(OPENAI, TENCENT);
  /* the Market fails the read from 0 alone: the poll reads on after its position, every name served */
  r.bus.downFromZero = "the Market answered 503";
  r.bus.add(item({ id: "cls:532", title: "英伟达遭SEC调查", time: "2026-12-04T08:00:40Z" }), item({ id: "em:533", title: "OpenAI首席财务官辞职", time: "2026-12-04T08:00:50Z" }));
  r.judge.verdicts.set("cls:532", push("L"));
  r.judge.verdicts.set("em:533", pushOn("f_openai", "L2", { category: "高管变动" }));
  await r.pollAt("2026-12-04T08:01:00Z");
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:532", "em:533"]], "judged in that same poll");
  assert.equal(r.out.texts.length, 2);
  assert.deepEqual(await r.items().then((x) => x.filter((i) => i.decision === "seeded")), [], "nothing seeded");
  /* a read from 0 that keeps failing while the reads after the position answer is never silent: one failure line a
   * failed seed read (the watch says each distinct one once) */
  assert.deepEqual(r.fails, ["news seed: the Market answered 503"], "the failed seed read is a failure line");
  /* the keys stayed new: the next poll reads from 0 */
  r.bus.downFromZero = undefined;
  await r.pollAt("2026-12-04T08:01:30Z");
  await r.pollAt("2026-12-04T08:02:00Z");
  assert.deepEqual(r.bus.asks.map((a) => a.after), [0, 2, 0, 2, 0, 4], "the failed read from 0 and the read on after it; then one from 0 that answers; then on");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.matches.map((m) => m.key)]), [
    ["cls:532", "push", ["NVDA"]], ["em:533", "push", ["f_openai"]], ["cls:530", "seeded", ["f_openai"]], ["futu:531", "seeded", ["f_tencent"]],
  ]);
  assert.equal(r.judge.calls.length, 1);
});

test("follows: a follow added while the run seeds, or in the poll right after its seeding ends, is seeded by a read from 0", async () => {
  const followed: FollowName[] = [];
  const r = await makeRig({ rule: IMPLIED_NEWS_RULE, more: { follows: async () => [...followed] } });
  /* 财联社 has read, 东方财富 not yet: the run seeds; the first answer takes the follows as they are */
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "em", state: "unavailable", reason: NOT_READ_YET }];
  r.bus.add(item({ id: "cls:532", title: "OpenAI 11月营收增长停滞", time: "2026-11-20T18:59:00Z" }));
  await r.pollAt("2026-11-20T19:00:00Z");
  followed.push(OPENAI);
  await r.pollAt("2026-11-20T19:00:30Z");
  /* 东方财富's first page, in the answer where it has read: the run's seeding ends with it */
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "em", state: "ok" }];
  r.bus.add(item({ id: "em:533", title: "腾讯控股回购股份", time: "2026-11-20T18:58:00Z" }));
  await r.pollAt("2026-11-20T19:01:00Z");
  followed.push(TENCENT);
  await r.pollAt("2026-11-20T19:01:30Z");
  await r.pollAt("2026-11-20T19:02:00Z");
  assert.deepEqual(r.bus.asks.map((a) => a.after), [0, 0, 1, 0, 2], "OpenAI's read from 0 while the run seeds; Tencent's at the poll after");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision, i.matches.map((m) => m.key)]), [["cls:532", "seeded", ["f_openai"]], ["em:533", "seeded", ["f_tencent"]]]);
  assert.equal(r.judge.calls.length, 0);
});

test("follows: a seed read reads again only what matches the new follow: the backlog of a name the rule gained meanwhile is left as it was", async () => {
  const followed: FollowName[] = [];
  const r = await makeRig({ rule: IMPLIED_NEWS_RULE, more: { follows: async () => [...followed] } });
  await r.pollAt("2026-11-20T19:00:00Z");
  await r.pollAt("2026-11-20T19:00:30Z");
  /* read while no name matches either */
  r.bus.add(item({ id: "cls:535", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:40Z" }), item({ id: "cls:536", title: "OpenAI 11月营收增长停滞", time: "2026-11-20T19:00:50Z" }));
  await r.pollAt("2026-11-20T19:01:00Z");
  /* the book gains a news rule over NVDA as OpenAI is followed */
  r.set.rule = RULE;
  followed.push(OPENAI);
  r.judge.verdicts.set("cls:535", push("L"));
  await r.pollAt("2026-11-20T19:01:30Z");
  assert.equal(r.bus.asks.at(-1)!.after, 0);
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:536", "seeded"]], "NVDA's item below the read position is not read again");
  assert.equal(r.judge.calls.length, 0);
});

/** A rig under the implied rule over `followed`, polled at 15:00:00Z and 15:00:30Z on 2026-12-04 with an unrelated item
 * on the bus (the read position is 1), then 东方财富's reader started again: it says not read yet. */
async function slowSourceRig(followed: FollowName[]): Promise<Rig> {
  const r = await makeRig({ rule: IMPLIED_NEWS_RULE, start: "2026-12-04T15:00:00Z", more: { follows: async () => [...followed] } });
  r.bus.add(item({ id: "cls:539", title: "某公司发布三季度业绩", time: "2026-12-04T14:59:00Z" }));
  await r.pollAt("2026-12-04T15:00:00Z");
  await r.pollAt("2026-12-04T15:00:30Z");
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "em", state: "unavailable", reason: NOT_READ_YET }];
  return r;
}

test("follows: a source that had not read at the seed answer has its first page about the follow seeded; the sources that had read are judged; one read from 0", async () => {
  const followed: FollowName[] = [];
  const r = await slowSourceRig(followed);
  followed.push(OPENAI);
  for (const id of ["cls:540", "em:541", "em:542"]) r.judge.verdicts.set(id, pushOn("f_openai", `L ${id}`, { category: "高管变动" }));
  const asked = r.bus.asks.length;
  await r.pollAt("2026-12-04T15:01:00Z");
  /* 财联社 had read: its item about OpenAI is news */
  r.bus.add(item({ id: "cls:540", title: "OpenAI首席财务官辞职", time: "2026-12-04T15:01:10Z" }));
  await r.pollAt("2026-12-04T15:01:30Z");
  /* 东方财富's first page comes in the answer where it has read, as the Market hands it: seeded */
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "em", state: "ok" }];
  r.bus.add(item({ id: "em:541", title: "OpenAI据报寻求新一轮融资", time: "2026-12-04T15:01:40Z" }));
  await r.pollAt("2026-12-04T15:02:00Z");
  /* read since: news */
  r.bus.add(item({ id: "em:542", title: "OpenAI 11月营收增长停滞", time: "2026-12-04T15:02:10Z" }));
  await r.pollAt("2026-12-04T15:02:30Z");
  assert.deepEqual(r.bus.asks.slice(asked).map((a) => a.after), [0, 1, 2, 3], "the bus is read from 0 once");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:540", "push"], ["em:541", "seeded"], ["em:542", "push"]]);
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:540"], ["em:542"]]);

  /* a source that reads only 3 minutes or more after the seed answer: its first page is judged */
  const late: FollowName[] = [];
  const s = await slowSourceRig(late);
  late.push(OPENAI);
  for (let at = Date.parse("2026-12-04T15:01:00Z"); at <= Date.parse("2026-12-04T15:03:30Z"); at += NEWS_POLL_MS) await s.pollAt(new Date(at).toISOString());
  s.bus.sources = [{ id: "cls", state: "ok" }, { id: "em", state: "ok" }];
  s.bus.add(item({ id: "em:543", title: "OpenAI据报寻求新一轮融资", time: "2026-12-04T15:03:50Z" }));
  s.judge.verdicts.set("em:543", pushOn("f_openai", "L", { category: "财报与指引" }));
  await s.pollAt("2026-12-04T15:04:00Z");
  assert.deepEqual((await s.items()).map((i) => [i.id, i.decision]), [["em:543", "push"]]);
  assert.equal(s.bus.asks.filter((a) => a.after === 0).length, 2, "the run's first read and the seed read");
});

test("follows: a slow source's first page seeds its item about the new follow alone; its item that names an old follow too is judged", async () => {
  /* the final review's pin for Task 7's reading of fix round 1's F1: an item from a source still unread at the seed
   * answer is seeded only when it matches no name already judged */
  const ANTHROPIC: FollowName = { id: "f_anthropic", name: "Anthropic", kind: "company", listing: "unlisted", names: ["Anthropic"] };
  const followed: FollowName[] = [ANTHROPIC];
  const r = await slowSourceRig(followed);
  followed.push(OPENAI);
  r.judge.verdicts.set("em:561", pushOn("f_openai", "L", { category: "并购与重大交易" }));
  const asked = r.bus.asks.length;
  await r.pollAt("2026-12-04T15:01:00Z");
  /* 东方财富's first page, in the answer where it has read */
  r.bus.sources = [{ id: "cls", state: "ok" }, { id: "em", state: "ok" }];
  r.bus.add(
    item({ id: "em:560", title: "OpenAI据报寻求新一轮融资", time: "2026-12-04T15:01:40Z" }),
    item({ id: "em:561", title: "OpenAI与Anthropic联合发布安全标准", time: "2026-12-04T15:01:45Z" }),
  );
  await r.pollAt("2026-12-04T15:02:00Z");
  assert.deepEqual(r.bus.asks.slice(asked).map((a) => a.after), [0, 1], "the bus is read from 0 once");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["em:560", "seeded"], ["em:561", "push"]]);
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["em:561"]]);
});

test("follows: a seed answer of another epoch seeds each item of the new follow alone; one that names an old name too, and the rest, are read as after any Market restart", async () => {
  const followed: FollowName[] = [];
  const r = await makeRig({ more: { follows: async () => [...followed] } });
  r.bus.add(item({ id: "cls:550", title: "英伟达发布新一代芯片", time: "2026-11-20T18:59:00Z" }));
  await r.pollAt("2026-11-20T19:00:00Z");
  await r.pollAt("2026-11-20T19:00:30Z");
  followed.push(OPENAI);
  /* the Market restarted: OpenAI's item is the second of the new epoch, past the old read position's seq */
  r.bus.restart("e2");
  r.bus.add(
    item({ id: "cls:551", title: "英伟达遭SEC调查", time: "2026-11-20T19:00:40Z" }),
    item({ id: "cls:552", title: "OpenAI 11月营收增长停滞", time: "2026-11-20T19:00:45Z" }),
    item({ id: "cls:553", title: "英伟达与OpenAI签署算力协议", time: "2026-11-20T19:00:50Z" }),
  );
  r.judge.verdicts.set("cls:551", push("L"));
  r.judge.verdicts.set("cls:552", pushOn("f_openai", "L2", { category: "财报与指引" }));
  r.judge.verdicts.set("cls:553", push("L3", { category: "并购与重大交易" }));
  const asked = r.bus.asks.length;
  await r.pollAt("2026-11-20T19:01:00Z");
  assert.deepEqual(r.bus.asks.slice(asked).map((a) => a.after), [0], "one read from 0");
  assert.deepEqual((await r.items()).map((i) => [i.id, i.decision]), [["cls:550", "seeded"], ["cls:552", "seeded"], ["cls:551", "push"], ["cls:553", "push"]]);
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:551", "cls:553"]]);
});

test("follows: a follow already judged is not new - one whose key the rule names, and every follow after a follows read that failed", async () => {
  const nvda: FollowName = { id: "f_nvda", name: "英伟达", kind: "share", listing: "US", symbol: "NVDA", names: ["老黄"] };
  const followed: FollowName[] = [OPENAI];
  let torn = false;
  const r = await makeRig({
    expectFails: true,
    more: {
      follows: async () => {
        if (torn) throw new Error("the store is torn");
        return [...followed];
      },
    },
  });
  r.bus.add(item({ id: "cls:560", title: "某公司发布三季度业绩", time: "2026-11-20T18:59:00Z" }));
  await r.pollAt("2026-11-20T19:00:00Z");
  await r.pollAt("2026-11-20T19:00:30Z");
  /* NVDA, which the rule names, followed: judged all along */
  followed.push(nvda);
  await r.pollAt("2026-11-20T19:01:00Z");
  torn = true;
  await r.pollAt("2026-11-20T19:01:30Z");
  torn = false;
  r.bus.add(item({ id: "cls:561", title: "OpenAI首席财务官辞职", time: "2026-11-20T19:01:40Z" }));
  r.judge.verdicts.set("cls:561", pushOn("f_openai", "L", { category: "高管变动" }));
  await r.pollAt("2026-11-20T19:02:00Z");
  assert.deepEqual(r.bus.asks.map((a) => a.after), [0, 1, 1, 1, 1], "never a read from 0 after the run's own");
  assert.deepEqual(r.fails, ["news follows: the store is torn"]);
  assert.deepEqual(r.judge.calls.map((c) => c.ids), [["cls:561"]]);
  assert.equal(r.out.texts.length, 1);
});

test("follows: an unlisted follow's batch carries the day's alerts on the other names", async () => {
  const crwvMove: AlertHit = {
    t: "2026-12-03T15:00:00.000Z", kind: "alert", id: "a-0000000000c1", pass: "p-0000000000c1", date: "2026-12-03", key: "rule:crwv-move:CRWV", market: "us", symbol: "CRWV",
    label: "crwv-move", trigger: { type: "move", rule: "crwv-move", pct: 8 }, gap: false,
    quote: { market: "us", price: 92, asOf: "2026-12-03T15:00:00Z", feed: "nasdaq", status: "live", prevClose: 100, chgPct: -8, receivedAt: "2026-12-03T15:00:01Z" },
    holding: null, plan: null, source: { file: "desk/rules.yml", index: 1 }, decision: "send", annotate: false,
  };
  const asks: string[][] = [];
  const r = await makeRig({
    rule: { ...RULE, market: false, symbols: { holdings: false, levels: false, symbols: ["CRWV"] } }, start: "2026-12-03T17:00:00Z",
    more: { follows: async () => [OPENAI], dayAlerts: (symbols) => { asks.push([...symbols]); return symbols.includes("CRWV") ? [crwvMove] : []; } },
  });
  await r.pollAt("2026-12-03T17:00:00Z");
  r.bus.add(item({ id: "cls:570", title: "OpenAI 11月营收增长停滞", time: "2026-12-03T17:00:10Z" }));
  r.judge.verdicts.set("cls:570", { ...pushOn("f_openai", "L"), decision: "skip" });
  await r.pollAt("2026-12-03T17:00:30Z");
  assert.deepEqual(asks, [["CRWV"]], "every US name's, not the batch's alone");
  assert.match(r.judge.calls[0]!.user, /^Today's price and filing alerts on these names:\n- CRWV crwv-move 10:00 ET −8\.00%$/m);
});

test("follows: a Hong Kong follow's push carries its own price line, cut at 3 s; with no price read it says so", async () => {
  const given: [FollowName, number][] = [];
  let hang: (() => void) | undefined;
  const r = await makeRig({
    rule: IMPLIED_NEWS_RULE, start: "2026-12-04T07:59:00Z",
    more: {
      follows: async () => [TENCENT],
      followPrice: (follow, at) => {
        given.push([follow, at]);
        if (hang !== undefined) {
          hang();
          return new Promise<PriceRead>(() => {});
        }
        return Promise.resolve(TENCENT_PRICE);
      },
    },
  });
  await r.pollAt("2026-12-04T07:59:00Z");
  r.bus.add(item({ id: "cls:580", title: "腾讯控股遭监管部门调查", time: "2026-12-04T07:59:40Z" }));
  r.judge.verdicts.set("cls:580", pushOn("f_tencent", "腾讯控股遭监管调查"));
  await r.pollAt("2026-12-04T08:00:00Z");
  assert.deepEqual(r.out.texts, [["腾讯控股 · 监管与诉讼 · 媒体报道", "腾讯控股遭监管调查", "来源：财联社 02:59 (ET)", `00700.HK 512.5 ${MINUS}1.20% · TENCENT 02:59 ET`].join("\n")]);
  assert.deepEqual(given, [[TENCENT, Date.parse("2026-12-04T08:00:00Z")]]);
  assert.deepEqual([r.hits()[0]!.symbol, r.hits()[0]!.quote], ["腾讯控股", null]);
  assert.deepEqual(r.quoteAsks, []);

  let asked!: () => void;
  const hanging = new Promise<void>((resolve) => { asked = resolve; });
  hang = () => { asked(); };
  r.bus.add(item({ id: "cls:581", title: "腾讯控股CFO辞职", time: "2026-12-04T08:00:10Z" }));
  r.judge.verdicts.set("cls:581", pushOn("f_tencent", "腾讯控股CFO辞职", { category: "高管变动" }));
  r.clock.set("2026-12-04T08:00:30Z");
  r.step.tick(r.clock.now());
  await hanging;
  await r.clock.advance(NEWS_QUOTE_WAIT_MS - 1);
  assert.equal(r.out.texts.length, 1, "not cut before 3 s");
  await r.clock.advance(1);
  await r.step.settled();
  assert.equal(r.out.texts[1]!.split("\n").at(-1), "00700.HK 价格不可用：it did not answer in 3 s");

  const bare = await makeRig({ rule: IMPLIED_NEWS_RULE, start: "2026-12-04T07:59:00Z", more: { follows: async () => [TENCENT] } });
  await bare.pollAt("2026-12-04T07:59:00Z");
  bare.bus.add(item({ id: "cls:582", title: "腾讯控股遭监管部门调查", time: "2026-12-04T07:59:40Z" }));
  bare.judge.verdicts.set("cls:582", pushOn("f_tencent", "腾讯控股遭监管调查"));
  await bare.pollAt("2026-12-04T08:00:00Z");
  assert.equal(bare.out.texts[0]!.split("\n").at(-1), "00700.HK 价格不可用：no price read for HK");

  /* a read that rejects: its reason */
  const torn = await makeRig({
    rule: IMPLIED_NEWS_RULE, start: "2026-12-04T07:59:00Z",
    more: { follows: async () => [TENCENT], followPrice: () => Promise.reject(new Error("the Market did not answer: ECONNREFUSED")) },
  });
  await torn.pollAt("2026-12-04T07:59:00Z");
  torn.bus.add(item({ id: "cls:583", title: "腾讯控股遭监管部门调查", time: "2026-12-04T07:59:40Z" }));
  torn.judge.verdicts.set("cls:583", pushOn("f_tencent", "腾讯控股遭监管调查"));
  await torn.pollAt("2026-12-04T08:00:00Z");
  assert.equal(torn.out.texts[0]!.split("\n").at(-1), "00700.HK 价格不可用：the Market did not answer: ECONNREFUSED");
});

test("follows: dispose during a follow's price read: no job runs, settled waits for it, and the candidate is read again", async () => {
  let asked!: () => void;
  const reading = new Promise<void>((resolve) => { asked = resolve; });
  const r = await makeRig({
    rule: IMPLIED_NEWS_RULE, start: "2026-12-04T07:59:00Z",
    more: { follows: async () => [TENCENT], followPrice: () => { asked(); return new Promise<PriceRead>(() => {}); } },
  });
  await r.pollAt("2026-12-04T07:59:00Z");
  r.bus.add(item({ id: "cls:584", title: "腾讯控股遭监管部门调查", time: "2026-12-04T07:59:40Z" }));
  r.judge.verdicts.set("cls:584", pushOn("f_tencent", "腾讯控股遭监管调查"));
  r.clock.set("2026-12-04T08:00:00Z");
  r.step.tick(r.clock.now());
  await reading;
  r.step.dispose();
  await r.step.settled();
  assert.deepEqual(r.out.texts, []);
  assert.deepEqual(r.alerts, []);
  assert.deepEqual(await r.items(), [], "nothing recorded of it");
  assert.deepEqual(JSON.parse(await readFile(join(deskDir(r.home), NEWS_CURSOR_FILE), "utf8")), { epoch: "e1", next: 0 }, "the cursor did not pass it");
  assert.equal(r.clock.pending(), 0, "the cut's timer cleared");
});

test("follows: a person's push says 人物; an unlisted story's update says 未上市, with the brief's word joined when there is one", async () => {
  let word: "简报随后" | null = null;
  const r = await makeRig({ rule: IMPLIED_NEWS_RULE, start: "2026-12-04T02:10:00Z", more: { follows: async () => [OPENAI, ALTMAN], briefWord: () => word } });
  await r.pollAt("2026-12-04T02:10:00Z");
  r.bus.add(item({ id: "futu:590", title: "Sam Altman将出席国会听证", time: "2026-12-04T02:12:00Z" }));
  r.judge.verdicts.set("futu:590", pushOn("f_altman", "奥特曼将出席国会听证", { category: "其他重大" }));
  await r.pollAt("2026-12-04T02:12:30Z");
  assert.deepEqual(r.out.texts, [["Sam Altman · 其他重大 · 媒体报道", "奥特曼将出席国会听证", "来源：富途 21:12 (ET)", "人物"].join("\n")]);

  word = "简报随后";
  r.bus.add(item({ id: "cls:591", title: "OpenAI 11月营收增长停滞", time: "2026-12-04T02:13:30Z" }));
  r.judge.verdicts.set("cls:591", pushOn("f_openai", WSJ_LINE, { category: "财报与指引" }));
  await r.pollAt("2026-12-04T02:14:00Z");
  assert.equal(r.out.texts[1]!.split("\n").at(-1), "未上市 · 简报随后");

  word = null;
  const update = (line: string): VerdictOf => (stories) => ({ ...pushOn("f_openai", line, { category: "财报与指引" }), decision: "update", story: stories.at(-1)!, fact: line });
  r.bus.add(item({ id: "futu:592", title: "OpenAI回应营收报道", time: "2026-12-04T02:20:00Z" }));
  r.judge.verdicts.set("futu:592", update("OpenAI 称营收报道不准确"));
  await r.pollAt("2026-12-04T02:20:30Z");
  assert.equal(r.out.texts[2], ["OpenAI · 更新 · 财报与指引", "OpenAI 称营收报道不准确", `上一条 21:14：${WSJ_LINE}`, "来源：富途 21:20 (ET)", "未上市"].join("\n"));
  assert.deepEqual(r.out.opts[2], { kind: "alert", replyTo: "telegram:2" });
  word = "简报随后";
  r.bus.add(item({ id: "em:593", title: "OpenAI披露最新年化营收", time: "2026-12-04T02:25:00Z" }));
  r.judge.verdicts.set("em:593", update("OpenAI 披露年化营收 520 亿美元"));
  await r.pollAt("2026-12-04T02:25:30Z");
  assert.deepEqual(r.out.texts[3]!.split("\n").slice(2), ["上一条 21:20：OpenAI 称营收报道不准确", "来源：东方财富 21:25 (ET)", "未上市 · 简报随后"]);
  assert.deepEqual(r.hits().map((h) => [h.symbol, h.quote]), [["Sam Altman", null], ["OpenAI", null], ["OpenAI", null], ["OpenAI", null]]);
  assert.deepEqual(r.quoteAsks, []);
});

test("follows: the judge down - an unlisted follow's hard-word title goes without a judgment, cleaned, with 未上市", async () => {
  const r = await makeRig({ rule: IMPLIED_NEWS_RULE, start: "2026-12-04T02:10:00Z", more: { follows: async () => [OPENAI] } });
  await r.pollAt("2026-12-04T02:10:00Z");
  r.judge.failing = { outcome: "failed", error: "the model is down" };
  const TITLE = "OpenAI sued by **Elon Musk** over its for-profit shift";
  r.bus.add(item({ id: "benzinga:595", title: TITLE, time: "2026-12-04T02:12:00Z", lang: "en" }));
  await r.pollAt("2026-12-04T02:12:30Z");
  const cleaned = cleanText(TITLE, NEWS_UNJUDGED_TITLE_MAX);
  assert.equal(cleaned, "OpenAI sued by Elon Musk over its for-profit shift");
  assert.deepEqual(r.out.texts, [["OpenAI · 未经 gravit 判断", cleaned, "来源：Benzinga 21:12 (ET)", "未上市"].join("\n")]);
  assert.deepEqual([triggerOf(r.hits()[0]!).about, triggerOf(r.hits()[0]!).judged], ["f_openai", false]);
});
