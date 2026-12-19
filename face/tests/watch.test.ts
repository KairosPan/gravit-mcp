// face/tests/watch.test.ts
/** The watch row (src/watch.ts) over fakes: one MarketQuoteSource over two tables, one per market, recording each
 * snapshot's ids and answering from the table the test edits; a WallClock; a fake XNYS calendar (2026-11-30 14:30Z-
 * 21:00Z) and a fake XSHG one (2026-11-30 and 2026-12-01, 01:30Z-07:00Z, by the Beijing date); a deliver recording
 * { text, opts } and resolving { sent: ["telegram:<100 + n>"] }; a post resolving { opened: true, sessionId: "s" }; fixtures under
 * face/tests/tmp/watch-<pid>/. Offline: the EDGAR fetch is a fake, and no test reaches the Account or SEC. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALERTS_FILE, deskDir, FILINGS_FILE, readEvents, WATCH_LEASE_FILE, writeMute, writeOff, type BudgetState,
} from "../src/desk.ts";
import { alertText, WHY_INSTRUCTIONS, WHY_OUTSIDE_LINE } from "../src/alert-text.ts";
import type { DeliverResult, PostResult } from "../src/desk-conversation.ts";
import type { DeskLine } from "../src/conversation.ts";
import type { EdgarFetch } from "../src/edgar.ts";
import type { NewsAnswer } from "../src/market-news.ts";
import type { ReadThroughAsk, ReadThroughEvent, ReadThroughLane } from "../src/readthrough.ts";
import { bjDate } from "../src/et.ts";
import { HttpError } from "../src/http.ts";
import { deskCalendars, type DeskCalendars, type MarketCalendar, type MarketSession } from "../src/market-clock.ts";
import type { MarketQuote, MarketQuoteIdentity, MarketQuotePayload, MarketQuoteSource } from "../src/market-quotes.ts";
import type { AlertLessonsAnswer } from "../src/memory-alert.ts";
import type { Market } from "../src/symbols.ts";
import type { AlertHit } from "../src/watch-eval.ts";
import {
  cutAt, installWatch, isAnnotatedRecord, LEASE_STALE_MS, MARKS_MAX, pidAlive, WATCH_CN_MAX, WATCH_US_MAX, type WatchHandle,
} from "../src/watch.ts";
import { fakeCalendar, WallClock } from "./desk-fakes.ts";

const TMP = join(dirname(fileURLToPath(import.meta.url)), "tmp", `watch-${process.pid}`);
after(async () => { await rm(TMP, { recursive: true, force: true }); });

const US_1130: MarketSession = { date: "2026-11-30", open: "2026-11-30T14:30:00Z", close: "2026-11-30T21:00:00Z", early: false };
const cnSession = (date: string): MarketSession => ({ date, open: `${date}T01:30:00Z`, close: `${date}T07:00:00Z`, early: false });

/* ---------- the source ---------- */

type Row = { price: number | null; asOf: string; prev?: number; phase?: "trading" | "midday" | "closed"; feed?: string } | { unavailable: string };

/** One source over two tables; each snapshot's ids and time recorded. */
class FakeSource implements MarketQuoteSource {
  readonly tables: Record<Market, Map<string, Row>> = { us: new Map(), cn: new Map() };
  readonly calls: { at: number; ids: string[] }[] = [];
  reject: Partial<Record<Market, Error>> = {};
  hold: Promise<void> | undefined;
  unavailable: string | undefined;
  constructor(private readonly now: () => number) {}

  async snapshot(assets: MarketQuoteIdentity[]): Promise<MarketQuotePayload> {
    this.calls.push({ at: this.now(), ids: assets.map((a) => a.id) });
    if (this.hold !== undefined) await this.hold;
    const market = assets[0]?.market;
    const rejection = market === undefined ? undefined : this.reject[market];
    if (rejection !== undefined) throw rejection;
    return { ok: true, generated_at: new Date(this.now()).toISOString(), quotes: assets.map((a) => quoteOf(a, this.tables[a.market].get(a.symbol))), providers: [] };
  }

  callsFor(m: Market): { at: number; ids: string[] }[] {
    return this.calls.filter((c) => c.ids.every((id) => id.startsWith(`${m}:`)));
  }
}

function quoteOf(a: MarketQuoteIdentity, row: Row | undefined): MarketQuote {
  const base: MarketQuote = {
    ...a, price: null, prev_close: null, change: null, change_pct: null, volume: null, as_of: null, received_at: null, volume_as_of: null, source: "market",
    feed: a.market === "us" ? "robinhood" : "tencent", basis: "previous_close", quote_status: "unavailable", market_status: "unknown",
    message: a.market === "us" ? `the Market read lists no US share ${a.symbol}` : `no A-share quote for ${a.symbol}`,
  };
  if (row === undefined) return base;
  if ("unavailable" in row) return { ...base, message: row.unavailable };
  const prev = row.prev ?? null;
  const change = prev !== null && row.price !== null ? row.price - prev : null;
  return {
    ...base, price: row.price, prev_close: prev, change, as_of: row.asOf, received_at: row.asOf,
    /* as the Market's wire has it (src/market-quotes.ts): percent, four places */
    change_pct: prev === null || change === null ? null : Math.round((change / prev) * 1e6) / 1e4,
    feed: row.feed ?? base.feed, quote_status: "live", message: "", market_status: a.market === "cn" ? (row.phase === "trading" || row.phase === undefined ? "open" : "closed") : "unknown",
    ...(a.market === "cn" ? { cn: { phase: row.phase ?? "trading", lastSession: null } } : {}),
  };
}

/* ---------- the fixture ---------- */

let cases = 0;
interface Harness {
  wall: WallClock;
  watch: WatchHandle;
  source: FakeSource;
  sent: { text: string; opts: { kind: string; replyTo?: string; what?: string } }[];
  posts: Parameters<NonNullable<HarnessOpts["post"]>>[0][];
  logs: string[];
  home: string;
  root: string;
  calendars: DeskCalendars & { us: MarketCalendar & { asked?: string[] }; cn: MarketCalendar & { asked?: string[] } };
  budgetCalls: () => number;
  lines: (pattern: RegExp) => string[];
  alertRecords: () => Promise<Record<string, unknown>[]>;
  /** What the watch noted for the conversation (`deps.note`). */
  notes: DeskLine[];
}
interface HarnessOpts {
  start: string;
  files?: Record<string, string>;
  home?: string;
  root?: string;
  source?: FakeSource;
  wall?: WallClock;
  deliver?: (text: string, n: number) => DeliverResult | Promise<DeliverResult>;
  post?: (input: { text: string; source: unknown; message: unknown; replyTo?: string; urgent?: boolean; readThrough?: { asks: ReadThroughAsk[]; later: ReadThroughEvent[] } }) => PostResult | Promise<PostResult>;
  readThrough?: Pick<ReadThroughLane, "ready" | "given">;
  lessons?: (hit: AlertHit) => Promise<AlertLessonsAnswer | undefined>;
  budget?: BudgetState;
  news?: (symbols: readonly string[], since: string) => Promise<Map<string, NewsAnswer>>;
  idle?: () => Promise<void>;
  edgar?: { fetch: EdgarFetch; userAgent: string };
  calendars?: Partial<DeskCalendars>;
  pid?: number;
  alive?: (pid: number) => boolean;
  /** gravit-mcp's desk: no annotation lane - no `post`, `idle` or `budget` given to the watch. */
  noLane?: true;
}

async function harness(o: HarnessOpts): Promise<Harness> {
  const base = join(TMP, `case-${++cases}`);
  const root = o.root ?? join(base, "repo");
  const home = o.home ?? join(base, "home");
  for (const [file, text] of Object.entries(o.files ?? {})) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  await mkdir(root, { recursive: true });
  const wall = o.wall ?? new WallClock(o.start);
  const source = o.source ?? new FakeSource(() => wall.now());
  const sent: Harness["sent"] = [];
  const posts: Harness["posts"] = [];
  const logs: string[] = [];
  const notes: DeskLine[] = [];
  let n = 0;
  let budgetCalls = 0;
  const calendars = {
    us: o.calendars?.us ?? fakeCalendar({ "2026-11-30": US_1130, "2026-12-01": "closed" }),
    cn: o.calendars?.cn ?? fakeCalendar({ "2026-11-30": cnSession("2026-11-30"), "2026-12-01": cnSession("2026-12-01"), "2026-12-02": cnSession("2026-12-02") }, "fake XSHG", (t) => bjDate(new Date(t))),
  };
  const watch = installWatch({
    home, root, quotes: source, calendars, clock: wall,
    deliver: async (text, opts) => {
      sent.push({ text, opts });
      const k = n++;
      return o.deliver === undefined ? { sent: [`telegram:${100 + k}`] } : o.deliver(text, k);
    },
    note: (line) => { notes.push(line); },
    ...(o.noLane === true ? {} : {
      post: async (input: Parameters<NonNullable<HarnessOpts["post"]>>[0]) => {
        posts.push(input);
        return o.post === undefined ? { opened: true, sessionId: "s" } : o.post(input);
      },
      budget: async () => {
        budgetCalls += 1;
        return o.budget ?? { used: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, total: 0 }, spent: false };
      },
    }),
    ...(o.edgar === undefined ? {} : { edgar: o.edgar }),
    ...(o.news === undefined ? {} : { news: o.news }),
    ...(o.idle === undefined ? {} : { idle: o.idle }),
    ...(o.readThrough === undefined ? {} : { readThrough: o.readThrough }),
    ...(o.lessons === undefined ? {} : { lessons: o.lessons }),
    pid: o.pid ?? 4242,
    alive: o.alive ?? ((p) => p === (o.pid ?? 4242)),
    log: (line) => { logs.push(line); },
  });
  return {
    wall, watch, source, sent, posts, logs, home, root, calendars, notes,
    budgetCalls: () => budgetCalls,
    lines: (pattern) => sent.map((s) => s.text).filter((t) => pattern.test(t)),
    alertRecords: async () => {
      try {
        return (await readFile(join(deskDir(home), ALERTS_FILE), "utf8")).split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Record<string, unknown>);
      } catch {
        return [];
      }
    },
  };
}

async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 5_000): Promise<void> {
  const limit = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > limit) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 5));
  }
}

/** A level as levels.yml writes it. */
function level(symbol: string, kind: string, price: number, when: "cross_up" | "cross_down", extra = ""): string {
  const quoted = /^\d{6}$/.test(symbol) ? `"${symbol}"` : symbol;
  return `- symbol: ${quoted}\n  kind: ${kind}\n  price: ${price}\n  when: ${when}\n  plan: plan for ${symbol}\n  expires: 2027-12-31\n${extra}`;
}
const us = (price: number | null, asOf: string, prev?: number): Row => ({ price, asOf, ...(prev === undefined ? {} : { prev }) });
const cn = (price: number, asOf: string, phase: "trading" | "midday" | "closed" = "trading", prev?: number): Row => ({ price, asOf, phase, ...(prev === undefined ? {} : { prev }) });
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/* ---------- the US crossing and the A-share crossing ---------- */

test("a US crossing is recorded, sent with its feed's stamp and the plan, and one annotation post replies to it", async () => {
  const h = await harness({
    start: "2026-11-30T15:20:45Z",
    files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down"), "desk/holdings.yml": "- symbol: NVDA\n  qty: 100\n  avg_cost: 120.5\n" },
  });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z", 174.05));
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
  h.source.tables.us.set("NVDA", us(169.82, "2026-11-30T15:21:03Z", 174.05));
  await h.wall.advance(20_000);
  await until("the alert", () => h.sent.length === 1);
  const text = h.sent[0].text;
  assert.ok(text.startsWith("NVDA 169.82 · ROBINHOOD 10:21:03 ET"), text);
  assert.match(text, /plan: plan for NVDA/);
  assert.match(text, /held 100 @ 120\.50/);
  assert.ok(text.endsWith("annotation follows"), text);
  await until("the post", () => h.posts.length === 1);
  assert.deepEqual(h.posts[0].source, { kind: "alert", symbol: "NVDA", rule: "stop" });
  assert.equal(h.posts[0].replyTo, "telegram:100");
  await until("the records", async () => (await h.alertRecords()).some((r) => r.kind === "annotation"));
  const records = await h.alertRecords();
  const alert = records.find((r) => r.kind === "alert");
  assert.equal(alert?.decision, "send");
  assert.equal(alert?.symbol, "NVDA");
  const delivered = records.find((r) => r.kind === "delivered") as { latency: { tradeMs: number } } | undefined;
  assert.equal(delivered?.latency.tradeMs, Date.parse("2026-11-30T15:21:05Z") - Date.parse("2026-11-30T15:21:03Z"));
  assert.equal(h.watch.status().recent[0].latencyMs, 2_000);
  assert.equal(h.watch.status().recent[0].feed, "robinhood");
  await h.watch.dispose();
});

test("an A-share crossing is sent with the TENCENT stamp; the US poll is not asked outside its window", async () => {
  const h = await harness({
    start: "2026-12-01T01:25:00Z",
    files: { "desk/levels.yml": level("600519", "watch", 1400, "cross_down") + level("NVDA", "stop", 170, "cross_down") },
  });
  h.source.tables.cn.set("600519", cn(1405, "2026-12-01T01:24:58Z"));
  await h.wall.advance(0);
  await until("the first cn poll", () => h.source.calls.length === 1);
  assert.equal(h.source.calls[0].at, Date.parse("2026-12-01T01:25:00Z"), "polled at once: its window opened at 01:20Z");
  await h.wall.advance(10_000);
  assert.equal(h.source.calls.length, 2, "and every 10 s");
  assert.equal(h.watch.status().markets.us.state, "after-close", "the 2026-11-30 US session has closed");
  h.wall.set("2026-12-01T02:03:00Z");
  h.source.tables.cn.set("600519", cn(1401, "2026-12-01T02:02:59Z"));
  await h.wall.advance(10_000);
  h.source.tables.cn.set("600519", cn(1398.5, "2026-12-01T02:03:12Z"));
  await h.wall.advance(10_000);
  await until("the alert", () => h.sent.length === 1);
  assert.ok(h.sent[0].text.startsWith("600519 1398.5 · TENCENT 10:03:12 Beijing"), h.sent[0].text);
  for (const call of h.source.calls) assert.deepEqual(call.ids, ["cn:600519"], "each poll one snapshot over the cn ids alone");
  await h.watch.dispose();
});

test("each market polls at its cadence, never two in flight, and only inside its window", async () => {
  const h = await harness({ start: "2026-11-30T08:59:00Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") } });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T08:59:00Z"));
  await h.wall.advance(0);
  await h.wall.advance(55_000);
  assert.equal(h.source.calls.length, 0, "no us poll before 09:00Z, 04:00 ET");
  await h.wall.advance(5_000);
  assert.deepEqual(h.source.calls.map((c) => c.at), [Date.parse("2026-11-30T09:00:00Z")]);
  await h.wall.advance(20_000);
  assert.equal(h.source.calls.length, 2);
  let release!: () => void;
  h.source.hold = new Promise<void>((done) => { release = done; });
  await h.wall.advance(20_000);
  assert.equal(h.source.calls.length, 3, "the third poll hangs");
  await h.wall.advance(30_000);
  assert.equal(h.source.calls.length, 3, "no second poll while one is in flight");
  h.source.hold = undefined;
  release();
  await h.wall.advance(5_000);
  assert.equal(h.source.calls.length, 4, "the next tick after it settles polls");
  h.wall.set("2026-12-01T01:00:00Z");
  const before = h.source.calls.length;
  await h.wall.advance(60_000);
  assert.equal(h.source.calls.length, before, "nothing from 01:00Z, 20:00 ET");
  assert.equal(h.watch.status().markets.us.state, "after-close");
  await h.watch.dispose();

  const c = await harness({ start: "2026-12-01T01:19:00Z", files: { "desk/levels.yml": level("600519", "watch", 1400, "cross_down") } });
  c.source.tables.cn.set("600519", cn(1405, "2026-12-01T01:19:00Z"));
  await c.wall.advance(0);
  await c.wall.advance(55_000);
  assert.equal(c.source.calls.length, 0);
  await c.wall.advance(5_000);
  await c.wall.advance(10_000);
  assert.deepEqual(c.source.calls.map((x) => x.at), [Date.parse("2026-12-01T01:20:00Z"), Date.parse("2026-12-01T01:20:10Z")]);
  await c.watch.dispose();
});

/* ---------- the US window, the reference close and the ledger's five days (why-it-moved task 8) ---------- */

const US_1029: MarketSession = { date: "2026-10-29", open: "2026-10-29T13:30:00Z", close: "2026-10-29T20:00:00Z", early: false };
const US_1030: MarketSession = { date: "2026-10-30", open: "2026-10-30T13:30:00Z", close: "2026-10-30T20:00:00Z", early: false };
const US_1102: MarketSession = { date: "2026-11-02", open: "2026-11-02T14:30:00Z", close: "2026-11-02T21:00:00Z", early: false };
const US_1127: MarketSession = { date: "2026-11-27", open: "2026-11-27T14:30:00Z", close: "2026-11-27T18:00:00Z", early: true };
/** The week daylight saving ends (Sunday 2026-11-01). */
const dstWeek = (): MarketCalendar & { asked: string[] } =>
  fakeCalendar({ "2026-10-29": US_1029, "2026-10-30": US_1030, "2026-10-31": "closed", "2026-11-01": "closed", "2026-11-02": US_1102 });
const INTC_RULE = "- id: watch-intc\n  kind: move_pct\n  symbols: [INTC]\n  move_pct: 5\n  cooldown: 1440m\n";

/** The times of a harness's US polls, as ISO text. */
const usPolls = (h: Harness): string[] => h.source.callsFor("us").map((c) => new Date(c.at).toISOString().replace(".000Z", "Z"));

test("the US watch polls from 04:00 ET to 20:00 ET on a session day, and to 17:00 ET on an early close", async () => {
  const h = await harness({ start: "2026-11-30T08:59:40Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") } });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T08:59:40Z"));
  await h.wall.advance(0);
  await h.wall.advance(15_000);
  assert.deepEqual(usPolls(h), [], "nothing before 04:00 ET");
  assert.equal(h.watch.status().markets.us.state, "waiting");
  await h.wall.advance(5_000);
  assert.deepEqual(usPolls(h), ["2026-11-30T09:00:00Z"]);
  assert.equal(h.watch.status().markets.us.state, "polling");
  h.wall.set("2026-12-01T00:59:40Z");
  const before = usPolls(h).length;
  await h.wall.advance(0);
  assert.equal(usPolls(h).length, before + 1, "19:59:40 ET still polls");
  await h.wall.advance(20_000);
  assert.equal(usPolls(h).length, before + 1, "none at 20:00 ET");
  assert.equal(h.watch.status().markets.us.state, "after-close");
  await h.watch.dispose();

  const early = await harness({
    start: "2026-11-27T21:59:40Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") },
    calendars: { us: fakeCalendar({ "2026-11-25": { date: "2026-11-25", open: "2026-11-25T14:30:00Z", close: "2026-11-25T21:00:00Z", early: false }, "2026-11-26": "closed", "2026-11-27": US_1127 }) },
  });
  early.source.tables.us.set("NVDA", us(171, "2026-11-27T21:59:40Z"));
  await early.wall.advance(0);
  assert.deepEqual(usPolls(early), ["2026-11-27T21:59:40Z"], "16:59:40 ET on an early close polls");
  await early.wall.advance(20_000);
  assert.deepEqual(usPolls(early), ["2026-11-27T21:59:40Z"], "none at 17:00 ET");
  assert.equal(early.watch.status().markets.us.state, "after-close");
  await early.watch.dispose();
});

test("in the week daylight saving ends, the first US poll is 08:00Z on Friday 2026-10-30 and 09:00Z on Monday 2026-11-02", async () => {
  const fri = await harness({ start: "2026-10-30T07:59:40Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, calendars: { us: dstWeek() } });
  fri.source.tables.us.set("NVDA", us(171, "2026-10-30T07:59:40Z"));
  await fri.wall.advance(0);
  await fri.wall.advance(15_000);
  assert.deepEqual(usPolls(fri), []);
  await fri.wall.advance(5_000);
  assert.deepEqual(usPolls(fri), ["2026-10-30T08:00:00Z"]);
  await fri.watch.dispose();

  const mon = await harness({ start: "2026-11-02T08:59:40Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, calendars: { us: dstWeek() } });
  mon.source.tables.us.set("NVDA", us(171, "2026-11-02T08:59:40Z"));
  await mon.wall.advance(0);
  await mon.wall.advance(15_000);
  assert.deepEqual(usPolls(mon), [], "08:00Z on Monday is 03:00 ET");
  await mon.wall.advance(5_000);
  assert.deepEqual(usPolls(mon), ["2026-11-02T09:00:00Z"]);
  await mon.watch.dispose();
});

test("a restart at Monday 04:00 remembers Friday's after-hours alert and stays quiet", async () => {
  const files = { "desk/rules.yml": INTC_RULE };
  const fri = await harness({ start: "2026-10-30T20:05:00Z", files, calendars: { us: dstWeek() } });
  fri.source.tables.us.set("INTC", us(70, "2026-10-30T20:04:59Z", 92.07));
  await fri.wall.advance(0);
  await until("the first poll", () => fri.source.calls.length === 1);
  fri.source.tables.us.set("INTC", us(69.5, "2026-10-30T20:05:19Z", 92.07));
  await fri.wall.advance(20_000);
  await until("the after-hours alert", () => fri.sent.length === 1);
  const lines = fri.sent[0].text.split("\n");
  assert.equal(lines.at(-2), "after hours: -24.51% from today's close 92.07");
  assert.equal(lines.at(-1), "reason follows", "a sent US move whose rule annotates is told a reason follows");
  await until("the record", async () => (await fri.alertRecords()).some((r) => r.kind === "alert"));
  const rec = (await fri.alertRecords()).find((r) => r.kind === "alert");
  assert.deepEqual([rec?.date, rec?.ref, rec?.phase, rec?.onePrint], ["2026-10-30", "2026-10-30", "after", undefined]);
  await fri.watch.dispose();

  const wall = new WallClock("2026-11-02T08:59:55Z");
  const source = new FakeSource(() => wall.now());
  source.tables.us.set("INTC", us(68, "2026-11-02T09:00:00Z", 92.07));
  const mon = await harness({ start: "", wall, source, home: fri.home, root: fri.root, calendars: { us: dstWeek() }, pid: 4343 });
  await wall.advance(0);
  await wall.advance(5_000);
  await until("the first Monday poll", () => source.calls.length === 1);
  assert.equal(source.calls[0].at, Date.parse("2026-11-02T09:00:00Z"));
  for (let i = 1; i <= 8; i++) {
    source.tables.us.set("INTC", us(68 - i / 10, `2026-11-02T09:00:${String(i * 5).padStart(2, "0")}Z`, 92.07));
    await wall.advance(20_000);
  }
  await until("the eighth Monday poll", () => source.calls.length >= 9);
  assert.equal(mon.sent.length, 0, "the pre-market measures from Friday's close, which already alerted");
  assert.equal((await mon.alertRecords()).filter((r) => r.kind === "alert").length, 1);
  await mon.watch.dispose();
});

test("a restart in the regular session remembers a lone pre-market print's alert, and counts its repeat today", async () => {
  const files = { "desk/rules.yml": INTC_RULE };
  const pre = await harness({ start: "2026-10-30T11:00:00Z", files, calendars: { us: dstWeek() } });
  pre.source.tables.us.set("INTC", us(69.05, "2026-10-30T10:59:58Z", 92.07));
  await pre.wall.advance(0);
  await until("the first poll", () => pre.source.calls.length === 1);
  for (let i = 0; i < 6; i++) await pre.wall.advance(20_000);
  await until("the lone print's alert", () => pre.sent.length === 1);
  assert.deepEqual(pre.sent[0].text.split("\n").slice(-3), [
    "pre-market: -25.00% from the 2026-10-29 close 92.07",
    "one print: no second print within 2 minutes",
    "reason follows",
  ]);
  await until("the record", async () => (await pre.alertRecords()).some((r) => r.kind === "alert"));
  const rec = (await pre.alertRecords()).find((r) => r.kind === "alert");
  assert.deepEqual([rec?.date, rec?.ref, rec?.phase, rec?.onePrint], ["2026-10-30", "2026-10-29", "pre", true]);
  await pre.watch.dispose();

  const wall = new WallClock("2026-10-30T14:00:00Z");
  const source = new FakeSource(() => wall.now());
  source.tables.us.set("INTC", us(90, "2026-10-30T13:59:59Z", 92.07));
  const reg = await harness({ start: "", wall, source, home: pre.home, root: pre.root, calendars: { us: dstWeek() }, pid: 4343 });
  await wall.advance(0);
  await until("the first poll", () => source.calls.length === 1);
  source.tables.us.set("INTC", us(86, "2026-10-30T14:00:19Z", 92.07));
  await wall.advance(20_000);
  await until("the second poll", () => source.calls.length === 2);
  await wall.advance(0);
  assert.equal(reg.sent.length, 0, "the session's crossing measures from the 2026-10-29 close, inside the pre-market alert's cooldown");
  assert.equal(reg.watch.status().markets.us.today.repeats, 1, "a repeat judged on today's date counts today, whatever its reference");
  await reg.watch.dispose();
});

test("a closed XSHG day polls no A share; past the table the watch says so once and judges on the Market's phase", async () => {
  const closed = await harness({
    start: "2026-12-01T02:00:00Z", files: { "desk/levels.yml": level("600519", "watch", 1400, "cross_down") },
    calendars: { cn: fakeCalendar({ "2026-12-01": "closed" }, "fake XSHG", (t) => bjDate(new Date(t))) },
  });
  await closed.wall.advance(0);
  await closed.wall.advance(20_000);
  assert.equal(closed.source.calls.length, 0);
  assert.equal(closed.watch.status().markets.cn.state, "closed");
  await closed.watch.dispose();

  const past = await harness({
    start: "2027-01-04T01:25:00Z", files: { "desk/levels.yml": level("600519", "watch", 1400, "cross_down") },
    calendars: { cn: deskCalendars().cn },
  });
  past.source.tables.cn.set("600519", cn(1405, "2027-01-04T01:24:59Z"));
  await past.wall.advance(0);
  await past.wall.advance(20_000);
  const cnStatus = past.watch.status().markets.cn;
  assert.equal(cnStatus.state, "polling");
  assert.equal(cnStatus.uncovered, true);
  assert.deepEqual(cnStatus.session, { date: "2027-01-04", open: "2027-01-04T01:30:00Z", close: "2027-01-04T07:00:00Z" });
  assert.ok(past.source.calls.length >= 2);
  await until("the line", () => past.sent.length >= 1);
  assert.deepEqual(past.lines(/A-share calendar/), [
    "the A-share calendar ends 2026-12-31; the watch judges A shares on the Beijing bands, the close print and the Market's phase for whether the day trades, until face/src/xshg-clock.ts is extended",
  ]);
  await past.watch.dispose();
});

/* ---------- blind, said once ---------- */

test("the Market's read busy or unreachable sends one line per session date per market and judges nothing", async () => {
  const h = await harness({ start: "2026-11-30T14:25:00Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") } });
  h.source.reject.us = new HttpError(429, "busy: the Market read refused for now; try again shortly");
  await h.wall.advance(0);
  await h.wall.advance(40_000);
  await until("the line", () => h.sent.length === 1);
  assert.equal(h.watch.status().markets.us.lastError, "busy");
  assert.deepEqual(h.sent.map((s) => s.text), ["the watch has no US prices today: busy"]);
  assert.ok(h.source.calls.length >= 2);
  assert.deepEqual(await h.alertRecords(), [], "nothing judged");
  h.source.unavailable = "no quote source is wired: this face has no Market read to ask";
  const asked = h.source.calls.length;
  await h.wall.advance(40_000);
  assert.equal(h.source.calls.length, asked, "an unavailable source is asked nothing");
  assert.deepEqual([h.watch.status().markets.us.state, h.watch.status().markets.cn.state], ["off", "off"]);
  await h.watch.dispose();

  const c = await harness({ start: "2026-12-01T01:19:30Z", files: { "desk/levels.yml": level("600519", "watch", 1400, "cross_down") } });
  c.source.reject.cn = new Error("the Account is not reachable");
  await c.wall.advance(0);
  await c.wall.advance(60_000);
  c.wall.set("2026-12-01T05:30:00Z"); // 00:30 ET on 2026-12-01: the same Beijing session
  await c.wall.advance(30_000);
  await until("the line", () => c.sent.length >= 1);
  await c.wall.advance(0);
  assert.deepEqual(c.sent.map((s) => s.text), ["the watch has no A-share prices today: the Account is not reachable"]);
  await c.watch.dispose();
});

test("a poll that prices a quote stamps lastGoodPollAt; a failed poll keeps it beside its lastError", async () => {
  const h = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") } });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z", 174.05));
  assert.equal(h.watch.status().markets.us.lastGoodPollAt, undefined);
  await h.wall.advance(0);
  const first = h.watch.status().markets.us;
  assert.ok(first.lastPollAt !== undefined);
  assert.equal(first.lastGoodPollAt, first.lastPollAt);
  h.source.reject.us = new HttpError(429, "busy: the Market read refused for now; try again shortly");
  await h.wall.advance(20_000);
  const failed = h.watch.status().markets.us;
  assert.equal(failed.lastError, "busy");
  assert.equal(failed.lastGoodPollAt, first.lastGoodPollAt);
  assert.ok(failed.lastPollAt !== undefined && failed.lastPollAt > first.lastPollAt);
  delete h.source.reject.us;
  await h.wall.advance(20_000);
  const healed = h.watch.status().markets.us;
  assert.equal(healed.lastError, undefined);
  assert.equal(healed.lastGoodPollAt, healed.lastPollAt);
  assert.ok(healed.lastGoodPollAt !== undefined && healed.lastGoodPollAt > first.lastGoodPollAt!);
  await h.watch.dispose();
});

test("a poll whose every A-share quote is refused sends noPrices once", async () => {
  const h = await harness({ start: "2026-12-01T02:00:00Z", files: { "desk/levels.yml": level("600519", "watch", 1400, "cross_down") } });
  h.source.tables.cn.set("600519", { unavailable: "the Market read refused: the account layer is not mounted" });
  await h.wall.advance(0);
  await h.wall.advance(20_000);
  await until("three polls", () => h.source.calls.length >= 3);
  await until("the line", () => h.sent.length >= 1);
  assert.equal(h.watch.status().markets.cn.lastError, "the Market read refused: the account layer is not mounted");
  assert.deepEqual(h.sent.map((s) => s.text), ["the watch has no A-share prices today: the Market read refused: the account layer is not mounted"]);
  await h.watch.dispose();
});

test("a watched symbol unpriced on every poll of a session sends one line per (symbol, reason) per session date", async () => {
  const h = await harness({
    start: "2026-12-01T02:00:00Z",
    files: { "desk/levels.yml": level("600519", "watch", 1400, "cross_down") + level("699999", "watch", 10, "cross_down") },
  });
  h.source.tables.cn.set("600519", cn(1405, "2026-12-01T01:59:59Z"));
  const line = "the watch has no price for 699999 this session: no A-share quote for 699999";
  await h.wall.advance(0);
  await h.wall.advance(10_000);
  await h.wall.advance(0);
  assert.equal(h.source.calls.length, 2);
  assert.deepEqual(h.lines(/no price for/), [], "no line after two polls");
  await h.wall.advance(10_000);
  await until("the line", () => h.lines(/no price for/).length === 1);
  h.source.tables.cn.set("699999", { unavailable: "the Market read lists no A share 699999" });
  await h.wall.advance(10_000);
  await h.wall.advance(0);
  assert.deepEqual(h.lines(/no price for/), [line], "none after the fourth, though its reason changed");
  h.wall.set("2026-12-02T02:00:00Z");
  await h.wall.advance(30_000);
  await until("the next session's line", () => h.lines(/no price for/).length === 2);
  await h.watch.dispose();
});

test("an alert sent while the outlet queues records latency null and posts its annotation without replyTo", async () => {
  const h = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, deliver: () => ({ queued: true }) });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  h.source.tables.us.set("NVDA", us(169.82, "2026-11-30T15:21:03Z"));
  await h.wall.advance(20_000);
  await until("the post", () => h.posts.length === 1);
  assert.equal("replyTo" in h.posts[0], false);
  await until("the delivered record", async () => (await h.alertRecords()).some((r) => r.kind === "delivered"));
  const delivered = (await h.alertRecords()).find((r) => r.kind === "delivered");
  assert.deepEqual(delivered?.latency, { tradeMs: null, receivedMs: null });
  assert.equal(h.watch.status().recent[0].latencyMs, null);
  assert.equal(h.watch.status().recent[0].outcome, "queued");
  await h.watch.dispose();
});

test("a symbol cap per market: past 40 US symbols the rest are named once", async () => {
  const names = Array.from({ length: 45 }, (_, i) => `A${i}`);
  const h = await harness({
    start: "2026-11-30T15:00:00Z",
    files: {
      "desk/levels.yml": names.slice(0, 40).map((s) => level(s, "watch", 10, "cross_down")).join(""),
      "strategies/demo/levels.yml": names.slice(40).map((s) => level(s, "watch", 10, "cross_down")).join(""),
    },
  });
  for (const s of names) h.source.tables.us.set(s, us(20, "2026-11-30T14:59:59Z"));
  await h.wall.advance(0);
  await h.wall.advance(20_000);
  await until("the line", () => h.lines(/covers/).length === 1);
  await h.wall.advance(20_000);
  assert.deepEqual(h.lines(/covers/), [`the watch covers ${WATCH_US_MAX} US symbols; not watched: A40, A41, A42, A43, A44`]);
  assert.equal(h.source.calls[0].ids.length, WATCH_US_MAX);
  const status = h.watch.status().markets.us;
  assert.deepEqual([status.watched, status.notWatched], [40, ["A40", "A41", "A42", "A43", "A44"]]);
  assert.equal(WATCH_CN_MAX, 60);
  await h.watch.dispose();
});

/* ---------- the burst, the slow post, the restart ---------- */

test("a 09:30 burst records twelve, sends six, posts one annotation and batches six at 10:00", async () => {
  const names = Array.from({ length: 12 }, (_, i) => `B${i}`);
  const h = await harness({ start: "2026-11-30T14:30:05Z", files: { "desk/levels.yml": names.map((s) => level(s, "stop", 100, "cross_down")).join("") } });
  for (const s of names) h.source.tables.us.set(s, us(90, "2026-11-30T14:30:01Z"));
  await h.wall.advance(0);
  await until("six alerts", () => h.sent.length === 6);
  await until("twelve records", async () => (await h.alertRecords()).filter((r) => r.kind === "alert").length === 12);
  const alerts = (await h.alertRecords()).filter((r) => r.kind === "alert");
  assert.deepEqual(alerts.map((r) => r.decision), [...Array(6).fill("send"), ...Array(6).fill("suppressed")]);
  assert.deepEqual(alerts.slice(6).map((r) => r.suppressed), Array(6).fill("cap"));
  assert.deepEqual(h.sent.map((s) => s.text.split(" ")[0]), names.slice(0, 6), "the six sent in order");
  await until("the post", () => h.posts.length === 1);
  assert.deepEqual(h.posts[0].source, { kind: "alerts", count: 6 });
  assert.equal(h.posts[0].replyTo, "telegram:100");
  assert.equal(h.watch.status().pending, 6);
  h.wall.set("2026-11-30T14:59:58Z");
  await h.wall.advance(5_000);
  await until("the batch", () => h.sent.length === 7);
  assert.equal(h.sent[6].text, "6 more alerts suppressed: B6 stop 09:30 ET, B7 stop 09:30 ET, B8 stop 09:30 ET, B9 stop 09:30 ET, B10 stop 09:30 ET, B11 stop 09:30 ET");
  assert.deepEqual(h.sent[6].opts, { kind: "alert" }, "a batch of levels goes as alert");
  assert.equal(h.watch.status().pending, 0);
  await until("the batch record", async () => (await h.alertRecords()).some((r) => r.kind === "batch"));
  await h.watch.dispose();
});

test("a sent alert is noted once; a suppressed one is not", async () => {
  const names = Array.from({ length: 8 }, (_, i) => `N${i}`);
  const h = await harness({ start: "2026-11-30T14:30:05Z", files: { "desk/levels.yml": names.map((s) => level(s, "stop", 100, "cross_down")).join("") } });
  for (const s of names) h.source.tables.us.set(s, us(90, "2026-11-30T14:30:01Z"));
  await h.wall.advance(0);
  await until("six alerts", () => h.sent.length === 6);
  await until("eight records", async () => (await h.alertRecords()).filter((r) => r.kind === "alert").length === 8);
  const alerts = (await h.alertRecords()).filter((r) => r.kind === "alert");
  const sent = alerts.filter((r) => r.decision === "send");
  assert.deepEqual(h.notes, sent.map((r, i) => ({ kind: "alert", alert: r.id, symbol: r.symbol, label: "stop", text: h.sent[i].text })),
    "each sent alert once, with its id, symbol, rule and the text the phone got; the two the cap held, not");
  /* the cap's batch at 10:00 is one line under the batch's id */
  h.wall.set("2026-11-30T14:59:58Z");
  await h.wall.advance(5_000);
  await until("the batch", () => h.sent.length === 7);
  await until("the batch record", async () => (await h.alertRecords()).some((r) => r.kind === "batch"));
  const batch = (await h.alertRecords()).find((r) => r.kind === "batch");
  assert.equal(h.notes.length, 7);
  assert.deepEqual(h.notes[6], { kind: "alert", alert: batch?.id, symbol: "N6,N7", label: "batch", text: h.sent[6].text });
  await h.watch.dispose();
  /* OFF and an outlet that refuses: suppressed or undelivered, noted nothing */
  const off = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") } });
  await writeOff(off.home, { by: "terminal" }, () => off.wall.now());
  off.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
  await off.wall.advance(0);
  await until("NVDA's record", async () => (await off.alertRecords()).some((r) => r.kind === "alert"));
  assert.deepEqual(off.notes, []);
  await off.watch.dispose();
  const refused = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, deliver: () => ({ undelivered: "paused" }) });
  refused.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
  await refused.wall.advance(0);
  await until("NVDA's delivery record", async () => (await refused.alertRecords()).some((r) => r.kind === "delivered"));
  assert.equal(refused.sent.length, 1);
  assert.deepEqual(refused.notes, []);
  await refused.watch.dispose();
});

test("an annotation post that hangs 5 s does not delay the next pass's alert", async () => {
  let release!: () => void;
  const hang = new Promise<void>((done) => { release = done; });
  const h = await harness({
    start: "2026-11-30T15:20:45Z",
    files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") + level("AMD", "stop", 100, "cross_down") },
    post: async () => { await hang; return { opened: true, sessionId: "s" }; },
  });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z"));
  h.source.tables.us.set("AMD", us(101, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:21:00Z"));
  await h.wall.advance(20_000);
  await until("the first post", () => h.posts.length === 1);
  h.source.tables.us.set("AMD", us(99, "2026-11-30T15:21:20Z"));
  await h.wall.advance(20_000);
  await until("the second alert", () => h.sent.length === 2);
  assert.ok(h.sent[1].text.startsWith("AMD 99"), "delivered while the first post still hangs");
  assert.equal(h.posts.length, 1);
  release();
  await until("the second post", () => h.posts.length === 2);
  await h.watch.dispose();
});

test("a restart over the same ledger fires no second gap and keeps the cooldown and the hour's count", async () => {
  const names = Array.from({ length: 7 }, (_, i) => `C${i}`);
  const files = { "desk/levels.yml": names.map((s) => level(s, "stop", 100, "cross_down")).join("") };
  const first = await harness({ start: "2026-11-30T15:00:00Z", files });
  for (const s of names.slice(0, 6)) first.source.tables.us.set(s, us(99, "2026-11-30T14:59:59Z"));
  first.source.tables.us.set("C6", us(101, "2026-11-30T14:59:59Z"));
  await first.wall.advance(0);
  await until("six alerts", () => first.sent.length === 6);
  await first.watch.dispose();

  const wall = new WallClock("2026-11-30T15:05:00Z");
  const source = new FakeSource(() => wall.now());
  for (const s of names.slice(0, 6)) source.tables.us.set(s, us(99, "2026-11-30T15:04:59Z"));
  source.tables.us.set("C0", us(101, "2026-11-30T15:04:59Z"));
  source.tables.us.set("C6", us(99, "2026-11-30T15:04:59Z"));
  const second = await harness({ start: "", wall, source, home: first.home, root: first.root, pid: 4343 });
  await wall.advance(0);
  await until("the first poll", () => source.calls.length === 1);
  await until("C6's record", async () => (await second.alertRecords()).filter((r) => r.kind === "alert").length === 7);
  const c6 = (await second.alertRecords()).filter((r) => r.kind === "alert").at(-1);
  assert.deepEqual([c6?.symbol, c6?.decision, c6?.suppressed], ["C6", "suppressed", "cap"], "the hour's six sends were rebuilt");
  source.tables.us.set("C0", us(99, "2026-11-30T15:05:19Z"));
  await wall.advance(20_000);
  await until("the second poll", () => source.calls.length === 2);
  await wall.advance(0);
  /* the first face's check never answered (its post is a fake): the restart cut it, and the second face says so once */
  assert.equal(second.lines(/^a restart cut the desk's check of C0 stop 10:00 ET/).length, 1, "one line for the one pass the restart cut");
  assert.equal(second.sent.filter((s) => !s.text.startsWith("a restart cut the desk's check of ")).length, 0, "no second gap, and C0's crossing is inside its cooldown");
  assert.equal(second.watch.status().markets.us.today.repeats, 1);
  assert.equal(second.watch.status().pending, 1);
  await second.watch.dispose();
});

/* ---------- the orphans: a send a restart caught before its delivered record (spec §16 H2) ---------- */

const NVDA_KEY = "level:desk/levels.yml:NVDA:stop:170:cross_down";
/** An `alert` record decided `send` at `t`, as the watch appends one before it delivers. */
function orphan(id: string, t: string): Record<string, unknown> {
  return {
    t, kind: "alert", id, pass: "p-000000000001", date: "2026-11-30", key: NVDA_KEY, market: "us", symbol: "NVDA", label: "stop",
    trigger: { type: "level", kind: "stop", price: 170, when: "cross_down" }, gap: false,
    quote: { market: "us", price: 169.5, asOf: t, feed: "robinhood", status: "live", prevClose: null, chgPct: null, receivedAt: t },
    holding: null, plan: "plan for NVDA", source: { file: "desk/levels.yml", index: 0 }, decision: "send", annotate: true,
  };
}
/** A harness at 15:20:45Z over a home whose ledger holds `lines`, NVDA priced above its stop so no pass fires. */
async function overLedger(lines: Record<string, unknown>[], o: Partial<HarnessOpts> = {}): Promise<Harness> {
  const home = join(TMP, `case-${++cases}`, "home");
  await mkdir(deskDir(home), { recursive: true });
  await writeFile(join(deskDir(home), ALERTS_FILE), lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  const h = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, home, ...o });
  h.source.tables.us.set("NVDA", us(175, "2026-11-30T15:20:44Z"));
  return h;
}
const deliveredOf = async (h: Harness, id: string): Promise<Record<string, unknown>[]> =>
  (await h.alertRecords()).filter((r) => r.kind === "delivered" && r.id === id);

test("an orphan younger than ten minutes is delivered once at the first read, recorded replayed, with no annotation post", async () => {
  const h = await overLedger([orphan("a-young", "2026-11-30T15:16:45.000Z")]);
  await h.wall.advance(0);
  await until("the replay's record", async () => (await deliveredOf(h, "a-young")).length === 1);
  assert.equal(h.sent.length, 1);
  const [first, ...rest] = h.sent[0].text.split("\n");
  assert.equal(first, "late: the face restarted before this alert was sent (raised 10:16 ET)");
  assert.ok(rest[0].startsWith("NVDA 169.5 · ROBINHOOD"), rest[0]);
  assert.ok(!h.sent[0].text.includes("annotation follows"));
  assert.deepEqual(h.sent[0].opts, { kind: "alert" }, "a late level goes as alert");
  const [d] = await deliveredOf(h, "a-young");
  assert.deepEqual([d.delivery, d.latency, d.replayed], [{ sent: ["telegram:100"] }, { tradeMs: null, receivedMs: null }, true]);
  await h.wall.advance(20_000);
  await until("the second poll", () => h.source.calls.length === 2);
  await h.wall.advance(0);
  assert.deepEqual(h.posts, [], "no annotation post follows a replay");
  assert.equal(h.budgetCalls(), 0);
  assert.deepEqual(h.watch.status().recent.map((r) => [r.id, r.outcome]), [["a-young", "sent"]]);
  await h.watch.dispose();
});

test("a news alert is not counted in a market's today", async () => {
  const delivered = (id: string, t: string): Record<string, unknown> => ({
    t, kind: "delivered", id, delivery: { sent: ["telegram:90"] }, latency: { tradeMs: 1000, receivedMs: 1000 },
  });
  /* news alerts as the news step records them: key news:<story>, label news, symbol the message's label - one sent,
   * one held by the cap, one held in quiet hours */
  const news = (id: string, t: string, story: string, gate: Record<string, unknown>): Record<string, unknown> => ({
    t, kind: "alert", id, pass: "p-000000000002", date: "2026-11-30", key: `news:${story}`, market: "us",
    symbol: "NVDA", label: "news", gap: false, quote: null, holding: null, plan: null, source: { file: "desk/rules.yml", index: 0 },
    ...gate, annotate: false,
    trigger: {
      type: "news", story, items: ["benzinga:1"], category: "监管与诉讼", certainty: "媒体报道", about: "NVDA",
      decision: "push", judged: true, label: "NVDA", line: "l", text: "NVDA · 监管与诉讼 · 媒体报道\nl",
    },
  });
  const h = await overLedger([
    orphan("a-sent", "2026-11-30T15:10:00.000Z"), delivered("a-sent", "2026-11-30T15:10:01.000Z"),
    news("a-news-sent", "2026-11-30T15:12:00.000Z", "s-000000000001", { decision: "send" }), delivered("a-news-sent", "2026-11-30T15:12:01.000Z"),
    news("a-news-cap", "2026-11-30T15:14:00.000Z", "s-000000000002", { decision: "suppressed", suppressed: "cap" }),
    news("a-news-quiet", "2026-11-30T15:15:00.000Z", "s-000000000003", { decision: "suppressed", suppressed: "quiet" }),
  ]);
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
  assert.deepEqual(h.watch.status().markets.us.today, { sent: 1, suppressed: { cooldown: 0, cap: 0, muted: 0, off: 0, window: 0 }, repeats: 0 },
    "the one price alert; the news alerts, sent or held, are no market's count");
  await h.watch.dispose();
});

test("noteAnnotated appends the lane's annotated record to alerts.jsonl, and a later read takes it back with the rest", async () => {
  const note = {
    t: "2026-11-30T15:20:50.000Z", kind: "annotated" as const, pass: "p-000000000001", sessionId: "session-annotation-1",
    outcome: "ended" as const, sent: ["telegram:101"], text: "Stop met: 169.50 < 170 (ROBINHOOD 10:16:45 ET).",
  };
  const h = await overLedger([orphan("a-old", "2026-11-30T14:50:45.000Z")]);
  await h.wall.advance(0);
  await until("the orphan's record", async () => (await deliveredOf(h, "a-old")).length === 1);
  h.watch.noteAnnotated(note);
  await until("the annotated record", async () => (await h.alertRecords()).some((r) => r.kind === "annotated"));
  assert.deepEqual((await h.alertRecords()).filter((r) => r.kind === "annotated"), [note], "as reported, one line");
  assert.deepEqual(h.watch.status().recent.map((r) => r.id), ["a-old"], "the alerts the status lists are unchanged");
  await h.watch.dispose();
  assert.equal(isAnnotatedRecord(note), true);
  assert.equal(isAnnotatedRecord({ ...note, sent: [101] }), true, "an older record's number");
  assert.equal(isAnnotatedRecord({ ...note, sent: ["101"] }), false, "a message id names its network");
  assert.equal(isAnnotatedRecord({ ...note, sources: [{ outlet: "CNBC", url: "https://www.cnbc.com/x" }], cut: true }), true, "with sources and cut");

  /* the next face reads the ledger with the annotated line in it: no ledger error, and nothing replayed again */
  const again = await harness({ start: "2026-11-30T15:21:00Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, home: h.home });
  again.source.tables.us.set("NVDA", us(175, "2026-11-30T15:20:59Z"));
  await again.wall.advance(0);
  await until("the first poll", () => again.source.calls.length === 1);
  assert.equal(again.watch.status().ledgerError, undefined);
  assert.deepEqual(again.sent, []);
  await again.watch.dispose();
});

/* ---------- a reply keeps its alert (spec §16 H1b) ---------- */

const PASS = "p-000000000001";
/** A delivered record for `id`, its send gone out as the message ids `sent`. */
const deliveredLine = (id: string, t: string, sent: number[]): Record<string, unknown> =>
  ({ t, kind: "delivered", id, delivery: { sent }, latency: { tradeMs: 2_000, receivedMs: 1_000 } });
/** The pass's annotation post, opened, listing `alerts`. */
const annotationLine = (alerts: string[], t: string): Record<string, unknown> =>
  ({ t, kind: "annotation", pass: PASS, alerts, result: "opened", sessionId: "session-annotation-1" });
/** The lane's record of the pass's check, its reply gone out as `sent`. */
const annotatedLine = (t: string, sent: number[], text: string): Record<string, unknown> =>
  ({ t, kind: "annotated", pass: PASS, sessionId: "session-annotation-1", outcome: "ended", sent, text });
/** The watch's ledger once read: the first poll has run. */
async function read(h: Harness): Promise<void> {
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
}

test("a reply to an alert's message carries that alert's text", async () => {
  const hit = orphan("a-1", "2026-11-30T15:16:45.000Z");
  const plain = orphan("a-2", "2026-11-30T15:17:45.000Z");
  const h = await overLedger([
    hit, deliveredLine("a-1", "2026-11-30T15:16:46.000Z", [555]),
    { ...plain, pass: "p-000000000002" }, deliveredLine("a-2", "2026-11-30T15:17:46.000Z", [556, 557]),
    annotationLine(["a-1"], "2026-11-30T15:16:47.000Z"),
    annotatedLine("2026-11-30T15:17:30.000Z", [560], "Stop met: 169.50 < 170."),
  ]);
  await read(h);
  const now = h.wall.now();
  assert.equal(h.watch.contextFor("telegram:555"), `${alertText(hit as unknown as AlertHit, now, "none")}\n\nannotation:\nStop met: 169.50 < 170.`,
    "the alert, as sent with no note, and its pass's annotation");
  const unannotated = alertText({ ...plain, pass: "p-000000000002" } as unknown as AlertHit, now, "none");
  assert.equal(h.watch.contextFor("telegram:557"), unannotated, "any part of the send, and no annotation when none names its pass");
  assert.ok(!unannotated.includes("annotation follows"));
  await h.watch.dispose();
});

test("a reply to an annotation's message carries its alerts and the annotation", async () => {
  const one = orphan("a-1", "2026-11-30T15:16:45.000Z");
  const two = { ...orphan("a-2", "2026-11-30T15:16:45.000Z"), symbol: "AMD", label: "watch" };
  const h = await overLedger([
    one, two,
    deliveredLine("a-1", "2026-11-30T15:16:46.000Z", [555]), deliveredLine("a-2", "2026-11-30T15:16:46.000Z", [556]),
    annotationLine(["a-1", "a-2"], "2026-11-30T15:16:47.000Z"),
    annotatedLine("2026-11-30T15:17:30.000Z", [560, 561], "Both met."),
  ]);
  await read(h);
  const now = h.wall.now();
  const expected = [one, two].map((a) => alertText(a as unknown as AlertHit, now, "none")).join("\n\n") + "\n\nannotation:\nBoth met.";
  assert.equal(h.watch.contextFor("telegram:560"), expected);
  assert.equal(h.watch.contextFor("telegram:561"), expected, "any part of the reply");
  h.watch.noteAnnotated({ t: "2026-11-30T15:20:46.000Z", kind: "annotated", pass: PASS, sessionId: "s2", outcome: "ended", sent: ["telegram:600"], text: "x".repeat(5_000) });
  const long = h.watch.contextFor("telegram:600");
  assert.equal(long?.length, 4_000, "cut at 4,000 characters");
  assert.ok(long?.startsWith(expected.slice(0, expected.indexOf("annotation:"))), long?.slice(0, 80));
  await h.watch.dispose();
});

test("a reply to a message the watch does not know carries nothing", async () => {
  const h = await overLedger([
    /* older than the watch's memory: let go at the first read */
    orphan("a-old", "2026-11-28T15:00:00.000Z"), deliveredLine("a-old", "2026-11-28T15:00:01.000Z", [400]),
    orphan("a-1", "2026-11-30T15:16:45.000Z"), deliveredLine("a-1", "2026-11-30T15:16:46.000Z", [555]),
  ]);
  await read(h);
  assert.equal(h.watch.contextFor("telegram:999"), undefined, "no record sent it");
  assert.equal(h.watch.contextFor("telegram:400"), undefined, "past the 48 hours the watch keeps");
  assert.ok(h.watch.contextFor("telegram:555") !== undefined);
  await h.watch.dispose();
});

test("a malformed ledger line costs only its own context: the reply resolves from the good records, or carries nothing", async () => {
  const good = orphan("a-1", "2026-11-30T15:16:45.000Z");
  /* passes the rebuild's check, but alertText cannot read it: no trigger, no quote */
  const { trigger: _t, quote: _q, ...bad } = orphan("a-bad", "2026-11-30T15:17:45.000Z");
  const h = await overLedger([
    good, deliveredLine("a-1", "2026-11-30T15:16:46.000Z", [555]),
    bad, deliveredLine("a-bad", "2026-11-30T15:17:46.000Z", [556]),
    /* newer, and sent as 555 as well: tried first, skipped */
    deliveredLine("a-bad", "2026-11-30T15:18:46.000Z", [555]),
    { t: "2026-11-30T15:18:47.000Z", kind: "delivered", id: "a-1", delivery: { sent: "555" }, latency: {} },
    annotationLine(["a-1", "a-bad"], "2026-11-30T15:18:48.000Z"),
    annotatedLine("2026-11-30T15:19:30.000Z", [560], "One met."),
  ]);
  await read(h);
  const now = h.wall.now();
  const goodText = alertText(good as unknown as AlertHit, now, "none");
  assert.equal(h.watch.contextFor("telegram:555"), `${goodText}\n\nannotation:\nOne met.`, "the good alert's send");
  assert.equal(h.watch.contextFor("telegram:556"), undefined, "the bad alert's own send carries nothing, and does not throw");
  assert.equal(h.watch.contextFor("telegram:560"), `${goodText}\n\nannotation:\nOne met.`, "the annotation names the good alert alone");
  await h.watch.dispose();
});

test("contextFor reads a string id, and an older record's number as telegram:<n>", async () => {
  const older = orphan("a-1", "2026-11-30T15:16:45.000Z");
  const newer = { ...orphan("a-2", "2026-11-30T15:17:45.000Z"), pass: "p-000000000002", symbol: "AMD" };
  const h = await overLedger([
    older, deliveredLine("a-1", "2026-11-30T15:16:46.000Z", [41]),
    newer, { t: "2026-11-30T15:17:46.000Z", kind: "delivered", id: "a-2", delivery: { sent: ["telegram:42"] }, latency: { tradeMs: 2_000, receivedMs: 1_000 } },
  ]);
  await read(h);
  const now = h.wall.now();
  assert.equal(h.watch.contextFor("telegram:41"), alertText(older as unknown as AlertHit, now, "none"), "an older record's number");
  assert.equal(h.watch.contextFor("telegram:42"), alertText(newer as unknown as AlertHit, now, "none"), "a string id");
  assert.equal(h.watch.contextFor("slack:41"), undefined, "an id names its network");
  assert.equal(h.watch.contextFor("41"), undefined, "a bare number is no id");
  await h.watch.dispose();
});

test("a batch that carries an urgent rule's hit goes as urgent, and so does a late replay of one", async () => {
  const names = Array.from({ length: 7 }, (_, i) => `R${i}`);
  /* L0 and R0-R4 are plain levels, six sends that fill the hour's cap; R5 and R6 the urgent rule's, held for the batch */
  const h = await harness({
    start: "2026-11-30T14:30:05Z",
    files: {
      "desk/levels.yml": ["L0", ...names.slice(0, 5)].map((x) => level(x, "stop", 100, "cross_down")).join(""),
      "desk/rules.yml": `- id: loud\n  kind: move_pct\n  symbols: [${names.slice(5).join(", ")}]\n  move_pct: 4\n  urgent: true\n`,
    },
  });
  for (const x of ["L0", ...names.slice(0, 5)]) h.source.tables.us.set(x, us(90, "2026-11-30T14:30:01Z"));
  for (const x of names.slice(5)) h.source.tables.us.set(x, us(90, "2026-11-30T14:30:01Z", 100));
  await h.wall.advance(0);
  await until("eight records", async () => (await h.alertRecords()).filter((r) => r.kind === "alert").length === 8);
  const alerts = (await h.alertRecords()).filter((r) => r.kind === "alert");
  const capped = alerts.filter((r) => r.suppressed === "cap");
  assert.ok(capped.some((r) => r.urgent === true), `an urgent hit is held for the batch; saw ${JSON.stringify(alerts.map((r) => [r.symbol, r.decision, r.urgent]))}`);
  const before = h.sent.length;
  h.wall.set("2026-11-30T14:59:58Z");
  await h.wall.advance(5_000);
  await until("the batch", () => h.sent.length === before + 1);
  assert.match(h.sent[before].text, /more alerts? suppressed/);
  assert.deepEqual(h.sent[before].opts, { kind: "urgent" }, "the batch carries an urgent hit");
  await h.watch.dispose();

  const late = await overLedger([{ ...orphan("a-loud", "2026-11-30T15:16:45.000Z"), urgent: true }]);
  await late.wall.advance(0);
  await until("the replay's record", async () => (await deliveredOf(late, "a-loud")).length === 1);
  assert.equal(late.sent.length, 1);
  assert.match(late.sent[0].text, /^late: /);
  assert.deepEqual(late.sent[0].opts, { kind: "urgent" }, "a late replay of an urgent hit goes as urgent");
  await late.watch.dispose();
});

test("an A-share move says annotation follows with a plan, and nothing follows without one", async () => {
  const h = await harness({
    start: "2026-12-01T02:03:00Z",
    files: { "desk/rules.yml": "- id: cn-plan\n  kind: move_pct\n  symbols: [\"600519\"]\n  move_pct: 4\n  plan: trim a third\n- id: cn-bare\n  kind: move_pct\n  symbols: [\"000001\"]\n  move_pct: 4\n" },
  });
  h.source.tables.cn.set("600519", cn(1400, "2026-12-01T02:02:58Z", "trading", 1400));
  h.source.tables.cn.set("000001", cn(10, "2026-12-01T02:02:58Z", "trading", 10));
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
  h.source.tables.cn.set("600519", cn(1330, "2026-12-01T02:03:08Z", "trading", 1400));
  h.source.tables.cn.set("000001", cn(9.5, "2026-12-01T02:03:08Z", "trading", 10));
  await h.wall.advance(10_000);
  await until("two alerts", () => h.sent.length === 2);
  const last = (symbol: string): string | undefined => h.sent.find((x) => x.text.startsWith(`${symbol} `))?.text.split("\n").at(-1);
  assert.equal(last("600519"), "annotation follows");
  assert.equal(last("000001"), "day: -5.00% from the previous close 10");
  await h.watch.dispose();

  const spent = await harness({
    start: "2026-12-01T02:03:00Z", budget: { used: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, total: 0 }, spent: true },
    files: { "desk/rules.yml": "- id: cn-plan\n  kind: move_pct\n  symbols: [\"600519\"]\n  move_pct: 4\n  plan: trim a third\n- id: cn-bare\n  kind: move_pct\n  symbols: [\"000001\"]\n  move_pct: 4\n" },
  });
  spent.source.tables.cn.set("600519", cn(1400, "2026-12-01T02:02:58Z", "trading", 1400));
  spent.source.tables.cn.set("000001", cn(10, "2026-12-01T02:02:58Z", "trading", 10));
  await spent.wall.advance(0);
  await until("the first poll", () => spent.source.calls.length === 1);
  spent.source.tables.cn.set("600519", cn(1330, "2026-12-01T02:03:08Z", "trading", 1400));
  spent.source.tables.cn.set("000001", cn(9.5, "2026-12-01T02:03:08Z", "trading", 10));
  await spent.wall.advance(10_000);
  await until("two alerts", () => spent.sent.length === 2);
  const lastOf = (symbol: string): string | undefined => spent.sent.find((x) => x.text.startsWith(`${symbol} `))?.text.split("\n").at(-1);
  assert.equal(lastOf("600519"), "no annotation: the desk's token budget for today is spent");
  assert.equal(lastOf("000001"), "day: -5.00% from the previous close 10", "nothing would follow it, so the spent budget is not named");
  await spent.watch.dispose();
});

test("with the face's own calendar, whose window starts on the session date, a pre-market alert measures from the session before it", async () => {
  const h = await harness({ start: "2026-10-30T11:00:00Z", files: { "desk/rules.yml": INTC_RULE }, calendars: { us: deskCalendars().us } });
  h.source.tables.us.set("INTC", us(69.05, "2026-10-30T10:59:58Z", 92.07));
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
  assert.equal(h.calendars.us.window()?.from, "2026-10-30", "the window starts on the session date");
  h.source.tables.us.set("INTC", us(69, "2026-10-30T11:00:18Z", 92.07));
  await h.wall.advance(20_000);
  await until("the alert", () => h.sent.length === 1);
  await until("the record", async () => (await h.alertRecords()).some((r) => r.kind === "alert"));
  const rec = (await h.alertRecords()).find((r) => r.kind === "alert");
  assert.deepEqual([rec?.date, rec?.ref, rec?.phase], ["2026-10-30", "2026-10-29", "pre"]);
  assert.match(h.sent[0].text, /^pre-market: -25\.06% from the 2026-10-29 close 92\.07$/m);
  await h.watch.dispose();
});

test("a held alert sixty hours old is not restored: no send and no batch record; one held minutes ago still batches", async () => {
  const capped = (id: string, t: string): Record<string, unknown> => ({ ...orphan(id, t), decision: "suppressed", suppressed: "cap" });
  const old = await overLedger([capped("a-old-cap", "2026-11-28T03:20:45.000Z")]);
  await old.wall.advance(0);
  await old.wall.advance(5_000);
  old.wall.set("2026-11-30T16:00:00Z");
  await old.wall.advance(5_000);
  await old.wall.advance(5_000);
  assert.deepEqual(old.sent, []);
  assert.equal(old.watch.status().pending, 0);
  assert.deepEqual((await old.alertRecords()).filter((r) => r.kind === "batch"), []);
  await old.watch.dispose();

  const fresh = await overLedger([capped("a-fresh-cap", "2026-11-30T15:16:45.000Z")]);
  await fresh.wall.advance(0);
  assert.equal(fresh.watch.status().pending, 1);
  fresh.wall.set("2026-11-30T16:00:00Z");
  await fresh.wall.advance(5_000);
  await until("the batch", () => fresh.sent.length === 1);
  assert.match(fresh.sent[0].text, /^1 more alert suppressed: NVDA stop 10:16 ET/);
  await until("the batch record", async () => (await fresh.alertRecords()).some((r) => r.kind === "batch"));
  const batch = (await fresh.alertRecords()).find((r) => r.kind === "batch");
  assert.deepEqual(batch?.alerts, ["a-fresh-cap"]);
  await fresh.watch.dispose();
});

test("a rule marked urgent sends urgent; a level and an unmarked rule send alert", async () => {
  const h = await harness({
    start: "2026-11-30T15:20:45Z",
    files: {
      "desk/levels.yml": level("NVDA", "stop", 170, "cross_down"),
      "desk/rules.yml": "- id: amd-move\n  kind: move_pct\n  symbols: [AMD]\n  move_pct: 4\n  urgent: true\n- id: intc-move\n  kind: move_pct\n  symbols: [INTC]\n  move_pct: 4\n",
    },
  });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z", 172));
  h.source.tables.us.set("AMD", us(100, "2026-11-30T15:20:44Z", 100));
  h.source.tables.us.set("INTC", us(20, "2026-11-30T15:20:44Z", 20));
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:21:03Z", 172));
  h.source.tables.us.set("AMD", us(90, "2026-11-30T15:21:03Z", 100));
  h.source.tables.us.set("INTC", us(18, "2026-11-30T15:21:03Z", 20));
  await h.wall.advance(20_000);
  await until("three alerts", () => h.sent.length === 3);
  const kindOf = (symbol: string): string | undefined => h.sent.find((x) => x.text.startsWith(`${symbol} `))?.opts.kind;
  assert.deepEqual([kindOf("NVDA"), kindOf("AMD"), kindOf("INTC")], ["alert", "urgent", "alert"]);
  await until("three alert records", async () => (await h.alertRecords()).filter((r) => r.kind === "alert").length === 3);
  const alerts = (await h.alertRecords()).filter((r) => r.kind === "alert");
  assert.deepEqual(alerts.map((r) => [r.symbol, r.urgent]).sort(), [["AMD", true], ["INTC", undefined], ["NVDA", undefined]]);
  await h.watch.dispose();
});

test("the context's cut never splits a surrogate pair", () => {
  assert.equal(cutAt("abc", 4_000), "abc");
  assert.equal(cutAt("ab😀", 3), "ab", "the pair at the edge goes whole");
  assert.equal(cutAt("ab😀c", 4), "ab😀");
  assert.equal(cutAt("abcd", 3), "abc");
});

test("an orphan older than ten minutes is one line and a delivered record 'lost to a restart'", async () => {
  const h = await overLedger([orphan("a-old", "2026-11-30T14:50:45.000Z"), orphan("a-young", "2026-11-30T15:15:45.000Z")]);
  await h.wall.advance(0);
  await until("both records", async () => (await deliveredOf(h, "a-old")).length === 1 && (await deliveredOf(h, "a-young")).length === 1);
  assert.equal(h.sent.length, 2);
  assert.ok(h.sent[0].text.startsWith("late: the face restarted before this alert was sent (raised 10:15 ET)"), "the replay first");
  assert.equal(h.sent[1].text, "1 alert raised before a restart was never sent: NVDA stop 09:50 ET");
  assert.deepEqual([h.sent[0].opts.what, h.sent[1].opts.what], [undefined, "line"], "the replay is the watch's alert; the lost line a line (src/phone.ts PhoneWhat)");
  const [d] = await deliveredOf(h, "a-old");
  assert.deepEqual(d.delivery, { undelivered: "lost to a restart" });
  assert.equal(d.replayed, undefined);
  assert.deepEqual(h.watch.status().recent.map((r) => [r.id, r.outcome]), [["a-young", "sent"], ["a-old", "undelivered"]]);
  await h.watch.dispose();
});

test("a replay while OFF is in force records deliver's answer and sends nothing else", async () => {
  const h = await overLedger([orphan("a-young", "2026-11-30T15:16:45.000Z")], { deliver: () => ({ undelivered: "paused" }) });
  await writeOff(h.home, { by: "terminal" }, () => h.wall.now());
  await h.wall.advance(0);
  await until("the replay's record", async () => (await deliveredOf(h, "a-young")).length === 1);
  const [d] = await deliveredOf(h, "a-young");
  assert.deepEqual([d.delivery, d.replayed], [{ undelivered: "paused" }, true]);
  await h.wall.advance(20_000);
  await until("the second poll", () => h.source.calls.length === 2);
  await h.wall.advance(0);
  assert.equal(h.sent.length, 1, "the held replay is the only text");
  assert.deepEqual(h.posts, []);
  await h.watch.dispose();
});

test("a later ledger read in the same run replays nothing", async () => {
  const h = await overLedger([orphan("a-young", "2026-11-30T15:16:45.000Z"), orphan("a-old", "2026-11-30T14:50:45.000Z")]);
  await h.wall.advance(0);
  await until("both records", async () => (await deliveredOf(h, "a-old")).length === 1 && (await deliveredOf(h, "a-young")).length === 1);
  for (let i = 2; i <= 4; i++) {
    await h.wall.advance(20_000);
    await until(`poll ${i}`, () => h.source.calls.length === i);
  }
  await h.wall.advance(0);
  assert.equal(h.sent.length, 2);
  assert.equal((await h.alertRecords()).filter((r) => r.kind === "delivered").length, 2);
  await h.watch.dispose();

  /* a restart over the same ledger: each orphan now has its delivered record */
  const again = await harness({ start: "2026-11-30T15:22:45Z", home: h.home, root: h.root, pid: 4343 });
  again.source.tables.us.set("NVDA", us(175, "2026-11-30T15:22:44Z"));
  await again.wall.advance(0);
  await until("the first poll", () => again.source.calls.length === 1);
  await again.wall.advance(0);
  assert.equal(again.sent.length, 0);
  assert.equal((await again.alertRecords()).filter((r) => r.kind === "delivered").length, 2);
  await again.watch.dispose();
});

/* ---------- a send that failed: tried again, late, then named lost ---------- */

const SEND_FAILED = "send failed: the account could not be asked: connect ECONNREFUSED 127.0.0.1:4820";

test("an alert whose send failed is tried again on a later tick, late, and recorded once replayed, with no post and no lessons", async () => {
  let down = true;
  const asked: string[] = [];
  const h = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") },
    deliver: (_text, n) => (down ? { undelivered: SEND_FAILED } : { sent: [`telegram:${100 + n}`] }),
    lessons: async (hit) => { asked.push(hit.id); return undefined; },
  });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  h.source.tables.us.set("NVDA", us(169.82, "2026-11-30T15:21:03Z"));
  await h.wall.advance(20_000);
  await until("the first send", () => h.sent.length === 1);
  assert.ok(h.sent[0].text.endsWith("annotation follows"), "the first send promised a check");
  await h.wall.advance(0);
  assert.deepEqual((await h.alertRecords()).filter((r) => r.kind === "delivered"), [], "a failed send writes no delivered record");
  assert.deepEqual(h.watch.status().recent.map((r) => r.outcome), ["pending"]);
  await h.wall.advance(5_000);
  assert.equal(h.sent.length, 1, "not tried again before 20 s");
  down = false;
  await h.wall.advance(15_000);
  await until("the second try", () => h.sent.length === 2);
  const [first, ...rest] = h.sent[1].text.split("\n");
  assert.equal(first, "late: the first send of this alert failed (raised 10:21 ET)");
  assert.ok(rest[0].startsWith("NVDA 169.82 · ROBINHOOD 10:21:03 ET"), rest[0]);
  assert.ok(!h.sent[1].text.includes("follows"), "a late send promises nothing");
  assert.deepEqual(h.sent[1].opts, { kind: "alert" });
  await until("its record", async () => (await h.alertRecords()).some((r) => r.kind === "delivered"));
  const ds = (await h.alertRecords()).filter((r) => r.kind === "delivered");
  assert.equal(ds.length, 1);
  assert.deepEqual([ds[0].delivery, ds[0].latency, ds[0].replayed, ds[0].retried], [{ sent: ["telegram:101"] }, { tradeMs: null, receivedMs: null }, true, SEND_FAILED]);
  for (let i = 0; i < 6; i++) await h.wall.advance(5_000);
  assert.equal(h.sent.length, 2, "sent once");
  assert.deepEqual(h.posts, [], "no check follows a late send");
  assert.deepEqual(asked, [], "no lessons for a late send");
  assert.deepEqual(h.notes, [], "a late send is not noted, as a replay is not");
  assert.deepEqual(h.watch.status().recent.map((r) => r.outcome), ["sent"]);
  await h.watch.dispose();
});

test("a hold, and the account's own refusal, are final: recorded at once and never tried again", async () => {
  const refused = "send failed: Telegram refused the message (Forbidden: bot was blocked by the user): it was not sent, and it is not kept.";
  for (const answer of ["quiet hours", refused]) {
    const h = await harness({
      start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, deliver: () => ({ undelivered: answer }),
    });
    h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
    await h.wall.advance(0);
    await until("its record", async () => (await h.alertRecords()).some((r) => r.kind === "delivered"));
    for (let i = 0; i < 8; i++) await h.wall.advance(5_000);
    assert.equal(h.sent.length, 1, answer);
    assert.deepEqual((await h.alertRecords()).filter((r) => r.kind === "delivered").map((r) => r.delivery), [{ undelivered: answer }]);
    await h.watch.dispose();
  }
});

test("one try a round: the first alert failing again leaves the next for the round after; when the outlet answers both go", async () => {
  let down = true;
  const h = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") + level("AMD", "stop", 100, "cross_down") },
    deliver: (_text, n) => (down ? { undelivered: SEND_FAILED } : { sent: [`telegram:${100 + n}`] }),
  });
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
  h.source.tables.us.set("AMD", us(99, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  await until("both first sends", () => h.sent.length === 2);
  await h.wall.advance(20_000);
  await until("a round", () => h.sent.length === 3);
  await h.wall.advance(0);
  assert.equal(h.sent.length, 3, "the round stops at its first failure");
  assert.match(h.sent[2].text, /^late: .*\nNVDA /);
  down = false;
  await h.wall.advance(20_000);
  await until("both late", () => h.sent.length === 5);
  assert.deepEqual(h.sent.slice(3).map((s) => s.text.split("\n")[1].split(" ")[0]), ["NVDA", "AMD"], "in their order");
  await until("two records", async () => (await h.alertRecords()).filter((r) => r.kind === "delivered").length === 2);
  assert.deepEqual((await h.alertRecords()).filter((r) => r.kind === "delivered").map((r) => r.retried), [SEND_FAILED, SEND_FAILED]);
  await h.watch.dispose();
});

test("sends that fail for ten minutes are recorded lost and give their places in the hour's cap back; their one line waits for the outlet and goes once", async () => {
  const names = Array.from({ length: 7 }, (_, i) => `C${i}`);
  const wall = new WallClock("2026-11-30T15:00:00Z");
  let down = true;
  const tries: number[] = [];
  const got: string[] = [];
  const h = await harness({
    start: "", wall, files: { "desk/levels.yml": names.map((s) => level(s, "stop", 100, "cross_down")).join("") },
    deliver: (text, n) => {
      if (/^(late: [^\n]*\n)?C0 /.test(text)) tries.push(wall.now());
      if (down) return { undelivered: SEND_FAILED };
      got.push(text);
      return { sent: [`telegram:${100 + n}`] };
    },
  });
  for (const s of names.slice(0, 6)) h.source.tables.us.set(s, us(99, "2026-11-30T14:59:59Z"));
  h.source.tables.us.set("C6", us(101, "2026-11-30T14:59:59Z"));
  await wall.advance(0);
  await until("six first sends", () => h.sent.length === 6);
  for (let i = 0; i < 119; i++) await wall.advance(5_000);
  assert.equal(h.lines(/could not be sent/).length, 0, "not yet lost at 9:55");
  assert.ok(tries.length >= 20 && tries.length <= 31, `tried ${tries.length} times`);
  for (let i = 1; i < tries.length; i++) assert.ok(tries[i] - tries[i - 1] >= 20_000, "never two tries 20 s apart or less");
  await wall.advance(5_000);
  const ids = (await h.alertRecords()).filter((r) => r.kind === "alert").map((r) => r.id as string);
  await until("six lost records", async () => (await h.alertRecords()).filter((r) => r.kind === "delivered" && r.lost === true).length === 6);
  const [d] = await deliveredOf(h, ids[0]);
  assert.deepEqual([d.delivery, d.lost, d.replayed], [{ undelivered: SEND_FAILED }, true, undefined], "recorded at the ten minutes, the line or not");
  assert.equal(h.watch.status().recent.find((r) => r.symbol === "C0")?.outcome, "undelivered");
  await wall.advance(5_000);
  await until("the line's first try", () => h.lines(/could not be sent/).length === 1);
  const line = "6 alerts could not be sent in 10 minutes: C0 stop 10:00 ET, C1 stop 10:00 ET, C2 stop 10:00 ET, C3 stop 10:00 ET, C4 stop 10:00 ET, and 1 more";
  assert.equal(h.lines(/could not be sent/)[0], line);
  const before = tries.length;
  h.source.tables.us.set("C6", us(99, "2026-11-30T15:10:01Z"));
  await wall.advance(20_000);
  await until("C6's record", async () => (await h.alertRecords()).some((r) => r.kind === "alert" && r.symbol === "C6"));
  const c6 = (await h.alertRecords()).find((r) => r.kind === "alert" && r.symbol === "C6");
  assert.equal(c6?.decision, "send", "no send left in the hour: the six places are given back");
  await wall.advance(20_000);
  assert.equal(h.lines(/could not be sent/).length, 2, "the line is tried again while the outlet is down, once a round");
  down = false;
  await wall.advance(20_000);
  await until("the line", () => got.includes(line));
  await until("C6 late", () => got.some((t) => /^late: [^\n]*\nC6 /.test(t)));
  for (let i = 0; i < 12; i++) await wall.advance(5_000);
  assert.deepEqual(got.filter((t) => t === line), [line], "the line goes once");
  assert.equal(tries.length, before, "a lost alert is never tried again");
  await h.watch.dispose();
});

test("a send the account did not answer is tried twice more, a minute and then two apart, and no more", async () => {
  const unanswered = "send failed: the account could not be asked: the account did not answer in 30 s";
  const tries: number[] = [];
  const wall = new WallClock("2026-11-30T15:20:45Z");
  const h = await harness({
    start: "", wall, files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") },
    deliver: (text) => {
      if (/^(late: [^\n]*\n)?NVDA /.test(text)) tries.push(wall.now());
      return { undelivered: unanswered };
    },
  });
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
  await wall.advance(0);
  for (let i = 0; i < 115; i++) await wall.advance(5_000);
  assert.deepEqual(tries.map((t) => (t - tries[0]) / 1_000), [0, 60, 180], "the first send, then a minute, then two more");
  await wall.advance(25_000);
  await until("its lost record", async () => (await h.alertRecords()).some((r) => r.kind === "delivered" && r.lost === true));
  assert.equal(tries.length, 3);
  await h.watch.dispose();
});

test("a send a restart cuts while it waits to be tried again is a plain orphan: the next face sends it late", async () => {
  const first = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, deliver: () => ({ undelivered: SEND_FAILED }),
  });
  first.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
  await first.wall.advance(0);
  await until("the failed send", () => first.sent.length === 1);
  await first.wall.advance(5_000);
  await first.watch.dispose();
  assert.deepEqual((await first.alertRecords()).map((r) => [r.kind, r.decision]), [["alert", "send"]], "the stop writes nothing for it");

  const wall = new WallClock("2026-11-30T15:24:00Z");
  const source = new FakeSource(() => wall.now());
  source.tables.us.set("NVDA", us(169, "2026-11-30T15:23:59Z"));
  const second = await harness({ start: "", wall, source, home: first.home, root: first.root, pid: 4343 });
  await wall.advance(0);
  await until("the replay", () => second.sent.length === 1);
  assert.equal(second.sent[0].text.split("\n")[0], "late: the face restarted before this alert was sent (raised 10:20 ET)");
  await until("its record", async () => (await second.alertRecords()).some((r) => r.kind === "delivered"));
  const [d] = (await second.alertRecords()).filter((r) => r.kind === "delivered");
  assert.deepEqual([d.delivery, d.replayed], [{ sent: ["telegram:100"] }, true]);
  await second.watch.dispose();
});

test("an orphan replayed at the first read whose send fails is tried again with its restart line", async () => {
  let n = 0;
  const h = await overLedger([orphan("a-young", "2026-11-30T15:16:45.000Z")], { deliver: (_text, k) => (n++ === 0 ? { undelivered: SEND_FAILED } : { sent: [`telegram:${100 + k}`] }) });
  await h.wall.advance(0);
  await until("the first try", () => h.sent.length === 1);
  await h.wall.advance(0);
  assert.deepEqual(await deliveredOf(h, "a-young"), []);
  await h.wall.advance(20_000);
  await until("the second try", () => h.sent.length === 2);
  assert.equal(h.sent[1].text.split("\n")[0], "late: the face restarted before this alert was sent (raised 10:16 ET)");
  await until("its record", async () => (await deliveredOf(h, "a-young")).length === 1);
  const [d] = await deliveredOf(h, "a-young");
  assert.deepEqual([d.delivery, d.replayed, d.retried], [{ sent: ["telegram:101"] }, true, SEND_FAILED]);
  await h.watch.dispose();
});

test("a batch whose send failed is tried again and recorded once", async () => {
  let n = 0;
  const capped = { ...orphan("a-fresh-cap", "2026-11-30T15:16:45.000Z"), decision: "suppressed", suppressed: "cap" };
  const h = await overLedger([capped], { deliver: (_text, k) => (n++ === 0 ? { undelivered: "the outlet did not answer in 60 s" } : { sent: [`telegram:${100 + k}`] }) });
  await h.wall.advance(0);
  h.wall.set("2026-11-30T16:00:00Z");
  await h.wall.advance(5_000);
  await until("the batch's first try", () => h.sent.length === 1);
  await h.wall.advance(0);
  assert.deepEqual((await h.alertRecords()).filter((r) => r.kind === "batch"), [], "no record while it waits");
  /* the batch goes on the send chain after its flags' reads, so its failure - and the minute counted from it - can
   * land at 16:00:00 or, on a slow disk, after the 5 s advance has ended, at 16:00:05: 50 s on, neither is due; 10 s
   * more, both are */
  await h.wall.advance(50_000);
  assert.equal(h.sent.length, 1, "an unanswered send waits a minute");
  await h.wall.advance(10_000);
  await until("the second try", () => h.sent.length === 2);
  assert.equal(h.sent[1].text, h.sent[0].text);
  await until("the batch record", async () => (await h.alertRecords()).some((r) => r.kind === "batch"));
  const batches = (await h.alertRecords()).filter((r) => r.kind === "batch");
  assert.deepEqual(batches.map((b) => [b.alerts, b.delivery]), [[["a-fresh-cap"], { sent: ["telegram:101"] }]]);
  for (let i = 0; i < 6; i++) await h.wall.advance(5_000);
  assert.equal(h.sent.length, 2);
  await h.watch.dispose();
});

test("while muted, a waiting alert is recorded muted and a waiting batch dropped muted, neither sent", async () => {
  const h = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, deliver: () => ({ undelivered: SEND_FAILED }),
  });
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  await until("the failed send", () => h.sent.length === 1);
  await writeMute(h.home, { by: "telegram", until: Date.parse("2026-11-30T16:00:00Z") }, () => h.wall.now());
  await h.wall.advance(20_000);
  await until("its record", async () => (await h.alertRecords()).some((r) => r.kind === "delivered"));
  assert.deepEqual((await h.alertRecords()).filter((r) => r.kind === "delivered").map((r) => [r.delivery, r.replayed, r.lost]), [[{ undelivered: "muted" }, undefined, undefined]]);
  for (let i = 0; i < 6; i++) await h.wall.advance(5_000);
  assert.equal(h.sent.length, 1, "never tried again");
  await h.watch.dispose();

  let n = 0;
  const capped = { ...orphan("a-fresh-cap", "2026-11-30T15:16:45.000Z"), decision: "suppressed", suppressed: "cap" };
  const b = await overLedger([capped], { deliver: () => (n++ === 0 ? { undelivered: SEND_FAILED } : { sent: ["telegram:1"] }) });
  await b.wall.advance(0);
  b.wall.set("2026-11-30T16:00:00Z");
  await b.wall.advance(5_000);
  await until("the batch's first try", () => b.sent.length === 1);
  await writeMute(b.home, { by: "telegram", until: Date.parse("2026-11-30T17:00:00Z") }, () => b.wall.now());
  await b.wall.advance(20_000);
  await until("the batch record", async () => (await b.alertRecords()).some((r) => r.kind === "batch"));
  assert.deepEqual((await b.alertRecords()).filter((r) => r.kind === "batch").map((r) => [r.alerts, r.dropped, r.delivery]), [[["a-fresh-cap"], "muted", undefined]]);
  assert.equal(b.sent.length, 1);
  await b.watch.dispose();
});

test("waiting alerts a muted round records muted give their places in the hour's cap back, as lost ones do", async () => {
  const names = Array.from({ length: 7 }, (_, i) => `C${i}`);
  const wall = new WallClock("2026-11-30T15:00:00Z");
  const h = await harness({
    start: "", wall, files: { "desk/levels.yml": names.map((s) => level(s, "stop", 100, "cross_down")).join("") },
    deliver: () => ({ undelivered: SEND_FAILED }),
  });
  for (const s of names.slice(0, 6)) h.source.tables.us.set(s, us(99, "2026-11-30T14:59:59Z"));
  h.source.tables.us.set("C6", us(101, "2026-11-30T14:59:59Z"));
  await wall.advance(0);
  await until("six first sends, the hour's cap spent", () => h.sent.length === 6);
  await writeMute(h.home, { by: "telegram", until: Date.parse("2026-11-30T15:01:00Z") }, () => wall.now());
  await wall.advance(20_000);
  await until("six muted records", async () =>
    (await h.alertRecords()).filter((r) => r.kind === "delivered" && (r.delivery as { undelivered?: string })?.undelivered === "muted").length === 6);
  wall.set("2026-11-30T15:01:05Z");
  h.source.tables.us.set("C6", us(99, "2026-11-30T15:01:04Z"));
  await wall.advance(5_000);
  await until("C6's record", async () => (await h.alertRecords()).some((r) => r.kind === "alert" && r.symbol === "C6"));
  const c6 = (await h.alertRecords()).find((r) => r.kind === "alert" && r.symbol === "C6");
  assert.equal(c6?.decision, "send", "never sent, the six spend none of the hour's cap");
  await h.watch.dispose();
});

test("a dispose during a round records nothing more: an alert past its window stays an orphan, and the next face names it", async () => {
  let mode: "down" | "hang" = "down";
  let release!: (r: DeliverResult) => void;
  const h = await overLedger([orphan("a-old", "2026-11-30T15:11:05.000Z"), orphan("a-young", "2026-11-30T15:19:45.000Z")], {
    deliver: () => (mode === "down" ? { undelivered: SEND_FAILED } : new Promise<DeliverResult>((done) => { release = done; })),
  });
  await h.wall.advance(0);
  await until("both replays tried", () => h.sent.length === 2);
  await h.wall.advance(15_000);
  mode = "hang";
  await h.wall.advance(5_000);
  await until("a-young tried as a-old passes its window", () => h.sent.length === 3);
  assert.match(h.sent[2].text, /raised 10:19 ET/);
  const disposed = h.watch.dispose();
  release({ undelivered: SEND_FAILED });
  await disposed;
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual((await h.alertRecords()).filter((r) => r.kind === "delivered"), [], "no lost record once dispose began");

  const again = await harness({ start: "2026-11-30T15:22:00Z", home: h.home, root: h.root, pid: 4343 });
  again.source.tables.us.set("NVDA", us(175, "2026-11-30T15:21:59Z"));
  await read(again);
  await until("the next face's lines", () => again.sent.length === 2);
  assert.deepEqual(again.sent.map((s) => s.text.split("\n")[0]), [
    "late: the face restarted before this alert was sent (raised 10:19 ET)", "1 alert raised before a restart was never sent: NVDA stop 10:11 ET",
  ]);
  await again.watch.dispose();
});

test("a dispose during the first read's orphans leaves the lost ones unrecorded, for the next face", async () => {
  let release!: (r: DeliverResult) => void;
  const h = await overLedger([orphan("a-young", "2026-11-30T15:16:45.000Z"), orphan("a-old", "2026-11-30T14:50:45.000Z")], {
    deliver: () => new Promise<DeliverResult>((done) => { release = done; }),
  });
  await h.wall.advance(0);
  await until("the replay", () => h.sent.length === 1);
  const disposed = h.watch.dispose();
  release({ sent: ["telegram:100"] });
  await disposed;
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual((await h.alertRecords()).filter((r) => r.kind === "delivered").map((r) => [r.id, r.replayed]), [["a-young", true]], "the replay went and is recorded");
  assert.equal(h.sent.length, 1, "no lost line once dispose began");
  const again = await harness({ start: "2026-11-30T15:22:00Z", home: h.home, root: h.root, pid: 4343 });
  again.source.tables.us.set("NVDA", us(175, "2026-11-30T15:21:59Z"));
  await read(again);
  await until("the lost line", () => again.sent.length === 1);
  assert.equal(again.sent[0].text, "1 alert raised before a restart was never sent: NVDA stop 09:50 ET");
  await again.watch.dispose();
});

test("an orphan's lost line that fails is owed: tried again until the outlet answers, then once", async () => {
  let down = true;
  const got: string[] = [];
  const h = await overLedger([orphan("a-old", "2026-11-30T14:50:45.000Z")], {
    deliver: (text) => {
      if (down) return { undelivered: SEND_FAILED };
      got.push(text);
      return { sent: ["telegram:1"] };
    },
  });
  await h.wall.advance(0);
  await until("the lost record", async () => (await deliveredOf(h, "a-old")).length === 1);
  await h.wall.advance(20_000);
  assert.equal(h.lines(/never sent/).length, 2, "tried again 20 s on");
  down = false;
  await h.wall.advance(20_000);
  await until("the line", () => got.length === 1);
  for (let i = 0; i < 8; i++) await h.wall.advance(5_000);
  assert.deepEqual(got, ["1 alert raised before a restart was never sent: NVDA stop 09:50 ET"]);
  await h.watch.dispose();
});

test("a face that loses the lease drops its waiting sends to the face that took it, one log line each", async () => {
  const h = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, deliver: () => ({ undelivered: SEND_FAILED }),
    alive: () => true,
  });
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  await until("the failed send", () => h.sent.length === 1);
  /* the alert's record is appended on its own chain: on a slow disk it lands after the send */
  await until("the alert's record", async () => (await h.alertRecords()).some((r) => r.kind === "alert"));
  const id = (await h.alertRecords()).find((r) => r.kind === "alert")?.id as string;
  await h.wall.advance(5_000);
  await writeFile(join(deskDir(h.home), WATCH_LEASE_FILE), `${JSON.stringify({ pid: 999, since: new Date(h.wall.now()).toISOString(), beat: new Date(h.wall.now()).toISOString() })}\n`);
  await h.wall.advance(25_000);
  assert.equal(h.watch.status().state, "held-elsewhere");
  assert.equal(h.logs.filter((l) => l.includes(`drops the alert ${id} (NVDA stop)`)).length, 1);
  const tries = h.sent.filter((s) => s.text.startsWith("late: ")).length;
  for (let i = 0; i < 12; i++) await h.wall.advance(5_000);
  assert.equal(h.sent.filter((s) => s.text.startsWith("late: ")).length, tries, "never tried again here");
  await h.watch.dispose();
});

/* ---------- a reason a restart cut: closed at the first read with one line under its alert ---------- */

/** An alert of `pass` like {@link orphan}'s, from a US move rule: it gets a why turn. */
const moveHit = (id: string, t: string, pass = PASS): Record<string, unknown> =>
  ({ ...orphan(id, t), pass, key: "rule:watch-nvda:NVDA", label: "watch-nvda", trigger: { type: "move", rule: "watch-nvda", pct: 5 } });
/** The annotated records in the ledger, each without its `t`. */
const annotatedOf = async (h: Harness): Promise<Record<string, unknown>[]> =>
  (await h.alertRecords()).filter((r) => r.kind === "annotated").map(({ t: _t, ...r }) => r);

test("a check a restart cut is closed at the first read: one line under its alert, an annotated record restart, and only once", async () => {
  const hit = orphan("a-1", "2026-11-30T15:00:45.000Z");
  const h = await overLedger([hit, deliveredLine("a-1", "2026-11-30T15:00:46.000Z", [555]), annotationLine(["a-1"], "2026-11-30T15:00:47.000Z")]);
  await read(h);
  await until("the line", () => h.sent.length === 1);
  const line = "a restart cut the desk's check of NVDA stop 10:00 ET; reply to the alert to ask again";
  assert.deepEqual(h.sent[0], { text: line, opts: { kind: "alert", replyTo: "telegram:555", what: "line" } });
  await until("the record", async () => (await annotatedOf(h)).length === 1);
  assert.deepEqual(await annotatedOf(h), [{ kind: "annotated", pass: PASS, sessionId: "session-annotation-1", outcome: "restart", sent: ["telegram:100"], text: line }]);
  const alone = alertText(hit as unknown as AlertHit, h.wall.now(), "none");
  assert.equal(h.watch.contextFor("telegram:100"), `${alone}\n\nannotation:\n${line}`, "a reply to the line carries its alert");
  assert.equal(h.watch.contextFor("telegram:555"), `${alone}\n\nannotation:\n${line}`, "and a reply to the alert the line");
  assert.deepEqual([h.posts, h.notes], [[], []], "nothing posted, nothing noted");
  await h.watch.dispose();

  const again = await harness({ start: "2026-11-30T15:22:00Z", home: h.home, root: h.root, pid: 4343 });
  again.source.tables.us.set("NVDA", us(175, "2026-11-30T15:21:59Z"));
  await read(again);
  await again.wall.advance(5_000);
  assert.deepEqual(again.sent, [], "once a pass: its record is the idempotence");
  assert.equal((await annotatedOf(again)).length, 1);
  await again.watch.dispose();
});

test("a cut line that fails is tried again, its pass closed only once it goes; one whose hour runs out first is closed with the record alone", async () => {
  let down = true;
  const h = await overLedger([
    moveHit("a-0", "2026-11-30T14:20:50.000Z", "p-000000000000"), deliveredLine("a-0", "2026-11-30T14:20:51.000Z", [400]),
    { t: "2026-11-30T14:20:55.000Z", kind: "annotation", pass: "p-000000000000", alerts: ["a-0"], result: "opened", sessionId: "session-old" },
    orphan("a-1", "2026-11-30T15:00:45.000Z"), deliveredLine("a-1", "2026-11-30T15:00:46.000Z", [555]), annotationLine(["a-1"], "2026-11-30T15:00:47.000Z"),
  ], { deliver: (_text, n) => (down ? { undelivered: SEND_FAILED } : { sent: [`telegram:${100 + n}`] }) });
  await read(h);
  await until("the first line tried", () => h.sent.length === 1);
  await h.wall.advance(0);
  assert.equal(h.sent.length, 1, "the account failed the first: the second waits for a round");
  assert.deepEqual(await annotatedOf(h), [], "a line that failed, or waits, closes nothing");
  await h.wall.advance(10_000);
  await until("the older one's record, its hour out", async () => (await annotatedOf(h)).length === 1);
  down = false;
  await h.wall.advance(10_000);
  await until("both records", async () => (await annotatedOf(h)).length === 2);
  assert.deepEqual((await annotatedOf(h)).map((r) => [r.pass, r.outcome, r.sent]), [["p-000000000000", "restart", []], [PASS, "restart", ["telegram:101"]]]);
  for (let i = 0; i < 6; i++) await h.wall.advance(5_000);
  assert.equal(h.lines(/watch-nvda 09:20 ET/).length, 1, "the older line tried once");
  assert.equal(h.lines(/NVDA stop 10:00 ET/).length, 1, "the younger one sent once, at the round after the quiet");
  await h.watch.dispose();
});

test("a why turn a restart cut says reason; one cut over an hour ago gets its record alone, no line", async () => {
  const h = await overLedger([
    moveHit("a-0", "2026-11-30T13:00:45.000Z", "p-000000000000"), deliveredLine("a-0", "2026-11-30T13:00:46.000Z", [400]),
    { t: "2026-11-30T13:00:47.000Z", kind: "annotation", pass: "p-000000000000", alerts: ["a-0"], result: "opened", sessionId: "session-old" },
    moveHit("a-1", "2026-11-30T15:05:45.000Z"), deliveredLine("a-1", "2026-11-30T15:05:46.000Z", [555]), annotationLine(["a-1"], "2026-11-30T15:05:47.000Z"),
  ]);
  await read(h);
  await until("both records", async () => (await annotatedOf(h)).length === 2);
  assert.deepEqual(h.sent, [{ text: "a restart cut the desk's reason for NVDA watch-nvda 10:05 ET; reply to the alert to ask again", opts: { kind: "alert", replyTo: "telegram:555", what: "line" } }]);
  assert.deepEqual((await annotatedOf(h)).map((r) => [r.pass, r.sessionId, r.outcome, r.sent]), [
    ["p-000000000000", "session-old", "restart", []],
    [PASS, "session-annotation-1", "restart", ["telegram:100"]],
  ]);
  await h.watch.dispose();
});

test("a post a stop cut before it opened - a delivered alert that promised a reason, named by no annotation - is closed the same way", async () => {
  const hit = moveHit("a-1", "2026-11-30T15:15:45.000Z");
  const h = await overLedger([hit, { ...deliveredLine("a-1", "2026-11-30T15:15:46.000Z", [555]), note: "why" }]);
  await read(h);
  await until("the line", () => h.sent.length === 1);
  const line = "a restart cut the desk's reason for NVDA watch-nvda 10:15 ET; reply to the alert to ask again";
  assert.deepEqual(h.sent[0], { text: line, opts: { kind: "alert", replyTo: "telegram:555", what: "line" } });
  await until("the record", async () => (await annotatedOf(h)).length === 1);
  assert.deepEqual(await annotatedOf(h), [{ kind: "annotated", pass: PASS, sessionId: "", outcome: "restart", sent: ["telegram:100"], text: line }]);
  const both = `${alertText(hit as unknown as AlertHit, h.wall.now(), "none")}\n\nannotation:\n${line}`;
  assert.equal(h.watch.contextFor("telegram:100"), both, "with no annotation record, a reply to the line finds the alert by its pass");
  assert.equal(h.watch.contextFor("telegram:555"), both, "and a reply to the alert the line");
  await h.watch.dispose();
});

test("a delivered alert whose record names no note is not guessed at: nothing is sent or recorded", async () => {
  const h = await overLedger([moveHit("a-1", "2026-11-30T15:15:45.000Z"), deliveredLine("a-1", "2026-11-30T15:15:46.000Z", [555])]);
  await read(h);
  await h.wall.advance(5_000);
  assert.deepEqual(h.sent, []);
  assert.deepEqual(await annotatedOf(h), []);
  await h.watch.dispose();
});

test("a delivered record keeps the note its alert ended with: why before a why turn, follows before a plan check, none for neither", async () => {
  const h = await harness({
    start: "2026-11-30T15:20:45Z",
    files: {
      "desk/levels.yml": level("NVDA", "stop", 170, "cross_down"),
      "desk/rules.yml": "- id: amd-move\n  kind: move_pct\n  symbols: [AMD]\n  move_pct: 4\n- id: intc-quiet\n  kind: move_pct\n  symbols: [INTC]\n  move_pct: 4\n  annotate: false\n",
    },
  });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z", 172));
  h.source.tables.us.set("AMD", us(100, "2026-11-30T15:20:44Z", 100));
  h.source.tables.us.set("INTC", us(20, "2026-11-30T15:20:44Z", 20));
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:21:03Z", 172));
  h.source.tables.us.set("AMD", us(90, "2026-11-30T15:21:03Z", 100));
  h.source.tables.us.set("INTC", us(18, "2026-11-30T15:21:03Z", 20));
  await h.wall.advance(20_000);
  await until("three delivered records", async () => (await h.alertRecords()).filter((r) => r.kind === "delivered").length === 3);
  const records = await h.alertRecords();
  const noteOf = (symbol: string): unknown => {
    const id = records.find((r) => r.kind === "alert" && r.symbol === symbol)?.id;
    return records.find((r) => r.kind === "delivered" && r.id === id)?.note;
  };
  assert.deepEqual([noteOf("NVDA"), noteOf("AMD"), noteOf("INTC")], ["follows", "why", undefined]);
  await h.watch.dispose();
});

test("a refused post answered once dispose has begun is not recorded, and the next face closes its pass with the line", async () => {
  let refuse!: (r: PostResult) => void;
  const first = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") },
    post: () => new Promise<PostResult>((done) => { refuse = done; }),
  });
  first.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
  await first.wall.advance(0);
  await until("the post", () => first.posts.length === 1);
  const disposed = first.watch.dispose();
  refuse({ refused: "error", line: "the desk could not annotate this alert: the desk is shut down" });
  await disposed;
  await new Promise((done) => setTimeout(done, 50));
  const records = await first.alertRecords();
  assert.deepEqual(records.filter((r) => r.kind === "annotation"), [], "the refusal the stop brought is not recorded");
  assert.equal(records.find((r) => r.kind === "delivered")?.note, "follows");
  assert.equal(first.sent.length, 1, "nor its line sent");

  const second = await harness({ start: "2026-11-30T15:22:00Z", home: first.home, root: first.root, pid: 4343 });
  second.source.tables.us.set("NVDA", us(169, "2026-11-30T15:21:59Z"));
  await read(second);
  await until("the line", () => second.sent.length === 1);
  assert.deepEqual(second.sent[0], { text: "a restart cut the desk's check of NVDA stop 10:20 ET; reply to the alert to ask again", opts: { kind: "alert", replyTo: "telegram:100", what: "line" } });
  await second.watch.dispose();
});

/* ---------- the lease ---------- */

test("a stale lease is taken over: its pid gone, EPERM, or its beat two minutes old", async () => {
  assert.equal(pidAlive(1, () => { throw Object.assign(new Error("kill EPERM"), { code: "EPERM" }); }), false);
  assert.equal(pidAlive(1, () => { throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" }); }), false);
  assert.equal(pidAlive(1, () => true), true);
  for (const [label, lease, alive] of [
    ["pid gone", { pid: 999, beatAgo: 0 }, (p: number) => p === 4242],
    ["beat two minutes old", { pid: 999, beatAgo: LEASE_STALE_MS }, () => true],
  ] as const) {
    const h = await harness({ start: "2026-11-30T15:00:00Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, alive });
    await mkdir(deskDir(h.home), { recursive: true });
    const beat = new Date(Date.parse("2026-11-30T15:00:00Z") - lease.beatAgo).toISOString();
    await writeFile(join(deskDir(h.home), WATCH_LEASE_FILE), JSON.stringify({ pid: lease.pid, since: beat, beat }));
    await h.wall.advance(0);
    assert.equal(h.watch.status().state, "watching", label);
    const held = JSON.parse(await readFile(join(deskDir(h.home), WATCH_LEASE_FILE), "utf8")) as { pid: number };
    assert.equal(held.pid, 4242, label);
    await h.watch.dispose();
    await assert.rejects(readFile(join(deskDir(h.home), WATCH_LEASE_FILE)), "released at dispose");
  }
});

test("a second watch on the same home stays off while the first face beats, and says so once", async () => {
  const files = { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") };
  const first = await harness({ start: "2026-11-30T15:00:00Z", files, pid: 11, alive: () => true });
  await first.wall.advance(0);
  assert.equal(first.watch.status().state, "watching");
  const second = await harness({ start: "", wall: first.wall, home: first.home, root: first.root, pid: 12, alive: () => true });
  await first.wall.advance(60_000);
  await until("the line", () => second.sent.length === 1);
  await first.wall.advance(60_000);
  const status = second.watch.status();
  assert.equal(status.state, "held-elsewhere");
  assert.equal(status.holder?.pid, 11);
  assert.deepEqual(second.sent.map((s) => s.text), ["this face does not watch: another face (pid 11) holds the watch on this home"]);
  assert.deepEqual(second.logs.filter((l) => l.includes("another face")), ["gravit-face: desk: another face (pid 11) runs the watch on this home; this one does not"]);
  assert.equal(second.source.calls.length, 0);
  const lease = JSON.parse(await readFile(join(deskDir(first.home), WATCH_LEASE_FILE), "utf8")) as { pid: number; beat: string };
  assert.equal(lease.pid, 11);
  assert.ok(Date.parse(lease.beat) >= Date.parse("2026-11-30T15:01:30Z"), "the first face beats");
  await second.watch.dispose();
  await first.watch.dispose();
});

test("two watches started together over a stale lease: one holds it, the other says held-elsewhere once", async () => {
  const files = { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") };
  const a = await harness({ start: "2026-11-30T15:00:00Z", files, pid: 11, alive: (p) => p === 11 || p === 12 });
  await mkdir(deskDir(a.home), { recursive: true });
  await writeFile(join(deskDir(a.home), WATCH_LEASE_FILE), JSON.stringify({ pid: 7, since: "2026-11-30T14:00:00Z", beat: "2026-11-30T14:59:50Z" }));
  const b = await harness({ start: "", wall: a.wall, home: a.home, root: a.root, pid: 12, alive: (p) => p === 11 || p === 12 });
  await Promise.all([a.watch.tick(), b.watch.tick()]);
  const states = [a.watch.status().state, b.watch.status().state].sort();
  assert.deepEqual(states, ["held-elsewhere", "watching"]);
  const loser = a.watch.status().state === "held-elsewhere" ? a : b;
  await Promise.all([a.watch.tick(), b.watch.tick()]);
  await until("the line", () => loser.sent.length === 1);
  await a.wall.advance(120_000);
  await Promise.all([a.watch.tick(), b.watch.tick()]);
  await a.wall.advance(0);
  assert.equal(loser.sent.length, 1, "no second held-elsewhere line");
  assert.match(loser.sent[0].text, /^this face does not watch: another face \(pid 1[12]\) holds the watch on this home$/);
  await a.watch.dispose();
  await b.watch.dispose();
});

/* ---------- the files ---------- */

test("levels.yml edited while the face runs is reloaded on the next tick; a broken edit keeps the last good load with one line", async () => {
  const four = ["NVDA", "AMD", "AAPL", "MSFT"].map((s) => level(s, "stop", 100, "cross_down")).join("");
  const h = await harness({ start: "2026-11-30T08:00:00Z", files: { "desk/levels.yml": four } });
  await h.wall.advance(0);
  assert.equal(h.sent.length, 0, "the boot's load is the baseline");
  assert.equal(h.watch.status().files.find((f) => f.file === "desk/levels.yml")?.entries, 4);
  const edited = ["NVDA", "AMD", "AAPL", "MSFT"].map((s) => level(s, "stop", 90, "cross_down")).join("");
  const path = join(h.root, "desk", "levels.yml");
  await writeFile(path, edited);
  await utimes(path, new Date(), new Date(Date.now() + 10_000));
  await h.wall.advance(5_000);
  await until("the changed line", () => h.sent.length === 1);
  assert.equal(h.sent[0].text, `desk/levels.yml changed (sha256 ${sha(edited).slice(0, 8)}): 4 loaded`);
  assert.deepEqual(h.sent[0].opts, { kind: "alert", what: "notice" }, "the watch's own line");

  await writeFile(path, "- symbol: NVDA\n\tkind: stop\n");
  await utimes(path, new Date(), new Date(Date.now() + 20_000));
  await h.wall.advance(5_000);
  await h.wall.advance(5_000);
  await until("the refused line", () => h.sent.length === 2);
  assert.match(h.sent[1].text, /^desk\/levels\.yml is refused, so the watch keeps its last good load: /);
  const file = h.watch.status().files.find((f) => f.file === "desk/levels.yml");
  assert.equal(file?.entries, 4, "the last good load is kept");
  assert.ok(file?.error !== undefined);

  const demo = level("TSLA", "target", 400, "cross_up");
  await mkdir(join(h.root, "strategies", "demo"), { recursive: true });
  await writeFile(join(h.root, "strategies", "demo", "levels.yml"), demo);
  await h.wall.advance(5_000);
  await until("the strategy's line", () => h.sent.length === 3);
  assert.equal(h.sent[2].text, `strategies/demo/levels.yml changed (sha256 ${sha(demo).slice(0, 8)}): 1 loaded`);
  await h.watch.dispose();
  const loads = (await readEvents(h.home)).events.filter((e) => e.kind === "watch-load");
  assert.deepEqual(loads.map((e) => e.kind === "watch-load" && [e.file, e.loaded, e.error !== undefined]), [
    ["desk/levels.yml", 4, false], ["desk/levels.yml", 4, true], ["strategies/demo/levels.yml", 1, false],
  ]);
});

test("nothing to watch: no calendar ask, no poll, no line", async () => {
  const h = await harness({ start: "2026-11-30T15:00:00Z", files: { "desk/README.md": "nothing here\n" } });
  await h.wall.advance(0);
  await h.wall.advance(60_000);
  assert.equal(h.watch.status().state, "idle");
  assert.deepEqual([h.calendars.us.asked, h.calendars.cn.asked], [[], []]);
  assert.equal(h.source.calls.length, 0);
  assert.equal(h.sent.length, 0);
  assert.equal(await h.watch.stateText(), undefined);
  await h.watch.dispose();
});

/* ---------- the gates ---------- */

test("OFF and MUTE record suppressed and send nothing; a tick lifts an expired mute", async () => {
  const h = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") + level("AMD", "stop", 100, "cross_down") } });
  await writeOff(h.home, { by: "terminal" }, () => h.wall.now());
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
  h.source.tables.us.set("AMD", us(101, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  await until("NVDA's record", async () => (await h.alertRecords()).some((r) => r.kind === "alert"));
  assert.equal((await h.alertRecords())[0].suppressed, "off");
  await rm(join(deskDir(h.home), "OFF"));
  await writeMute(h.home, { by: "telegram", until: Date.parse("2026-11-30T15:30:00Z") }, () => h.wall.now());
  h.source.tables.us.set("AMD", us(99, "2026-11-30T15:21:04Z"));
  await h.wall.advance(20_000);
  await until("AMD's record", async () => (await h.alertRecords()).filter((r) => r.kind === "alert").length === 2);
  assert.equal((await h.alertRecords()).filter((r) => r.kind === "alert")[1].suppressed, "muted");
  assert.equal(h.watch.status().muted?.by, "telegram");
  assert.equal(h.sent.length, 0);
  h.wall.set("2026-11-30T15:30:00Z");
  await h.wall.advance(5_000);
  await assert.rejects(readFile(join(deskDir(h.home), "MUTE")), "the expired mute is lifted");
  assert.ok((await readEvents(h.home)).events.some((e) => e.kind === "mute-cleared" && e.by === "expiry"));
  assert.equal(h.watch.status().muted, undefined);
  await h.watch.dispose();
});

test("with no annotation lane, an annotated alert with a plan is sent with no note, and nothing is posted or budgeted", async () => {
  const h = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, noLane: true });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  await h.wall.advance(20_000);
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:21:20Z"));
  await h.wall.advance(20_000);
  await until("the alert", () => h.sent.length === 1);
  for (const note of ["annotation follows", "reason follows", "no annotation"]) assert.ok(!h.sent[0]!.text.includes(note), h.sent[0]!.text);
  await h.wall.advance(5_000);
  assert.equal(h.posts.length, 0);
  assert.equal(h.budgetCalls(), 0);
  await h.watch.dispose();
});

test("a spent budget: the alert says so and is sent, and nothing is posted; a pass with no hit reads no budget", async () => {
  const h = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") },
    budget: { dailyTokens: 10, used: { uncachedInputTokens: 10, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, total: 10 }, spent: true },
  });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  await h.wall.advance(20_000);
  assert.equal(h.budgetCalls(), 0, "no hit, no budget read");
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:21:20Z"));
  await h.wall.advance(20_000);
  await until("the alert", () => h.sent.length === 1);
  assert.ok(h.sent[0].text.endsWith("no annotation: the desk's token budget for today is spent"));
  assert.equal(h.budgetCalls(), 1);
  await h.wall.advance(5_000);
  assert.equal(h.posts.length, 0);
  await h.watch.dispose();
});

test("a refused annotation post sends its line once a day as a reply", async () => {
  const line = "the desk could not open a turn: the desk agent is busy";
  const h = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") + level("AMD", "stop", 100, "cross_down") },
    post: () => ({ refused: "error", line }),
  });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z"));
  h.source.tables.us.set("AMD", us(101, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:21:00Z"));
  await h.wall.advance(20_000);
  await until("the line", () => h.sent.length === 2);
  assert.deepEqual(h.sent[1], { text: line, opts: { kind: "alert", replyTo: "telegram:100", what: "notice" } });
  h.source.tables.us.set("AMD", us(99, "2026-11-30T15:21:20Z"));
  await h.wall.advance(20_000);
  await until("the second post", () => h.posts.length === 2);
  await until("its record", async () => (await h.alertRecords()).filter((r) => r.kind === "annotation").length === 2);
  await h.wall.advance(0);
  assert.equal(h.sent.length, 3, "the second alert, and no second line");
  const annotations = (await h.alertRecords()).filter((r) => r.kind === "annotation");
  assert.deepEqual(annotations.map((r) => [r.result, r.reason]), [["refused", "error"], ["refused", "error"]]);
  await h.watch.dispose();
});

/* ---------- the filings ---------- */

/** A fake SEC: NVDA's CIK, and its submissions from `filings`; `refuse` answers 403 to the submissions. */
function fakeSec(): { fetch: EdgarFetch; urls: string[]; filings: { accession: string; accepted: string; form?: string }[]; refuse: boolean } {
  const sec = {
    urls: [] as string[],
    filings: [] as { accession: string; accepted: string; form?: string }[],
    refuse: false,
    fetch: (async (url: string) => {
      sec.urls.push(url);
      if (url.endsWith("company_tickers.json")) return new Response(JSON.stringify({ 0: { cik_str: 1045810, ticker: "NVDA", title: "NVIDIA CORP" } }));
      if (sec.refuse) return new Response("no", { status: 403 });
      const f = sec.filings;
      return new Response(JSON.stringify({
        filings: {
          recent: {
            form: f.map((x) => x.form ?? "8-K"), filingDate: f.map((x) => x.accepted.slice(0, 10)), accessionNumber: f.map((x) => x.accession),
            acceptanceDateTime: f.map((x) => x.accepted), items: f.map(() => "2.02"), primaryDocument: f.map(() => "doc.htm"),
          },
        },
      }));
    }) as EdgarFetch,
  };
  return sec;
}

test("filings: no contact says so once; seeded silently; a new 8-K today alerts; one at 06:30 is suppressed window; all refused off until tomorrow", async () => {
  const files = {
    "desk/holdings.yml": "- symbol: NVDA\n  qty: 10\n  avg_cost: 100\n- symbol: \"600519\"\n  qty: 100\n  avg_cost: 1400\n",
    "desk/rules.yml": "- id: filing\n  kind: filing\n  symbols: holdings\n  forms: [8-K]\n",
  };
  const none = await harness({ start: "2026-11-30T14:00:00Z", files });
  await none.wall.advance(0);
  await none.wall.advance(10_000);
  await until("the line", () => none.sent.length === 1);
  assert.deepEqual(none.sent.map((s) => s.text), ["the watch's filings are off: set ALPHA_EDGAR_USER_AGENT to a contact email (SEC asks for one)"]);
  assert.deepEqual([none.watch.status().filings.state, none.watch.status().filings.symbols, none.watch.status().filings.aShares], ["no-contact", 1, 1]);
  await none.watch.dispose();

  const sec = fakeSec();
  sec.filings.push({ accession: "0001045810-26-000001", accepted: "2026-11-20T16:05:00.000Z" });
  const h = await harness({ start: "2026-11-30T14:00:00Z", files, edgar: { fetch: sec.fetch, userAgent: "ops@example.com" } });
  await h.wall.advance(0);
  await until("the seed", async () => {
    try {
      return (await readFile(join(deskDir(h.home), FILINGS_FILE), "utf8")).includes("seeded");
    } catch {
      return false;
    }
  });
  assert.equal(h.sent.length, 0, "seeded silently");
  assert.ok(sec.urls.every((u) => !u.includes("600519")), "an A share is never fetched");
  await until("the poll's end", () => h.watch.status().filings.seeded === 1 || h.watch.status().filings.lastPollAt !== undefined);
  sec.filings.unshift(
    { accession: "0001045810-26-000002", accepted: "2026-11-30T10:05:12.000Z" },
    { accession: "0001045810-26-000003", accepted: "2026-11-30T06:30:00.000Z" },
  );
  await h.wall.advance(300_000);
  await until("the alert", () => h.sent.length === 1, 10_000);
  assert.ok(h.sent[0].text.startsWith("NVDA 8-K · accepted 10:05:12 ET · filed 2026-11-30"), h.sent[0].text);
  await until("both records", async () => (await h.alertRecords()).filter((r) => r.kind === "alert").length === 2);
  const alerts = (await h.alertRecords()).filter((r) => r.kind === "alert");
  assert.deepEqual(alerts.map((r) => [r.decision, r.suppressed]), [["send", undefined], ["suppressed", "window"]]);

  sec.refuse = true;
  await h.wall.advance(300_000);
  await until("the refused line", () => h.sent.length === 2, 10_000);
  assert.equal(h.sent[1].text, "the watch's filings are off until tomorrow: SEC refused every request (refused: HTTP 403); check ALPHA_EDGAR_USER_AGENT");
  assert.equal(h.watch.status().filings.state, "refused-today");
  const asked = sec.urls.length;
  await h.wall.advance(600_000);
  assert.equal(sec.urls.length, asked, "no poll until tomorrow");
  await h.watch.dispose();
});

/* ---------- the ledger, the state, the marks ---------- */

test("an unreadable alerts.jsonl judges nothing and says why once", async () => {
  const h = await harness({ start: "2026-11-30T15:00:00Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") } });
  await mkdir(join(deskDir(h.home), ALERTS_FILE), { recursive: true });
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T14:59:59Z"));
  await h.wall.advance(0);
  await h.wall.advance(20_000);
  await until("the line", () => h.sent.length === 1);
  assert.deepEqual(h.sent.map((s) => s.text), [`the alert ledger ${join(deskDir(h.home), ALERTS_FILE)} cannot be read (EISDIR), so the watch sends nothing until it can`]);
  assert.equal(h.watch.status().ledgerError, "EISDIR");
  assert.equal(h.source.calls.length, 0, "nothing judged");
  await rm(join(deskDir(h.home), ALERTS_FILE), { recursive: true });
  await h.wall.advance(5_000);
  await until("the alert", () => h.sent.length === 2);
  assert.equal(h.watch.status().ledgerError, undefined);
  await h.watch.dispose();
});

test("stateText lists both markets' holdings, the levels within 2% and today's counts; a source slower than 3 s gives the counts without its prices", async () => {
  const h = await harness({
    start: "2026-11-30T08:00:00Z",
    files: {
      "desk/holdings.yml": "- symbol: NVDA\n  qty: 10\n  avg_cost: 100\n- symbol: \"600519\"\n  qty: 100\n  avg_cost: 1400\n",
      "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") + level("600519", "watch", 1400, "cross_down"),
    },
  });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T07:59:00Z", 170));
  h.source.tables.cn.set("600519", cn(1500, "2026-11-30T07:00:00Z", "closed"));
  await h.wall.advance(0);
  const view = JSON.parse((await h.watch.stateText()) ?? "null") as {
    holdings: { symbol: string; last: number | null; at: string | null }[]; near: { symbol: string; distancePct: number }[]; alerts: unknown; prices?: string;
  };
  assert.deepEqual(view.holdings.map((x) => [x.symbol, x.last]), [["NVDA", 171], ["600519", 1500]]);
  assert.equal(view.holdings[0].at, "ROBINHOOD 02:59:00 ET");
  assert.deepEqual(view.near.map((x) => [x.symbol, x.distancePct]), [["NVDA", -0.58]]);
  assert.deepEqual(view.alerts, { sent: 0, suppressed: 0 });
  assert.equal(view.prices, undefined);
  assert.equal(h.source.calls.length, 2, "one snapshot per market");

  h.source.hold = new Promise<void>(() => {});
  const late = h.watch.stateText();
  await h.wall.advance(3_000);
  const slow = JSON.parse((await late) ?? "null") as typeof view;
  assert.deepEqual(slow.holdings.map((x) => x.last), [null, null]);
  assert.equal(slow.prices, "US unavailable: it did not answer in 3 s; A-share unavailable: it did not answer in 3 s");
  assert.deepEqual(slow.alerts, { sent: 0, suppressed: 0 });
  h.source.hold = undefined;
  await h.watch.dispose();
});

test("status carries marks nearest first, at most 100, for the Markets rows", async () => {
  const names = Array.from({ length: 105 }, (_, i) => `M${i}`);
  const files: Record<string, string> = {};
  for (const [i, file] of ["desk/levels.yml", "strategies/a/levels.yml", "strategies/b/levels.yml"].entries()) {
    files[file] = names.slice(i * 40, i * 40 + 40).map((s, j) => level(s, "watch", 100 + (i * 40 + j) * 0.5, "cross_up")).join("");
  }
  const h = await harness({ start: "2026-11-30T15:00:00Z", files });
  for (const s of names) h.source.tables.us.set(s, us(100, "2026-11-30T14:59:59Z"));
  await h.wall.advance(0);
  await until("the poll", () => h.source.calls.length === 1);
  await h.wall.advance(0);
  const marks = h.watch.status().marks;
  assert.equal(marks.length, MARKS_MAX);
  assert.deepEqual([marks[0].symbol, marks[0].distancePct], ["M0", 0]);
  const priced = marks.filter((m) => m.distancePct !== null);
  assert.equal(priced.length, WATCH_US_MAX, "only the polled symbols are priced");
  for (let i = 1; i < priced.length; i++) assert.ok(Math.abs(priced[i].distancePct ?? 0) >= Math.abs(priced[i - 1].distancePct ?? 0));
  assert.ok(marks.slice(priced.length).every((m) => m.distancePct === null), "the unpriced last");
  await h.watch.dispose();
});

/* ---------- the T9 review's hardening round ---------- */

test("a face held elsewhere with nothing to watch sends no line; once the book names something it says so once", async () => {
  const first = await harness({ start: "2026-11-30T15:00:00Z", files: { "desk/README.md": "empty\n" }, pid: 11, alive: () => true });
  await first.wall.advance(0);
  const second = await harness({ start: "", wall: first.wall, home: first.home, root: first.root, pid: 12, alive: () => true });
  await first.wall.advance(30_000);
  assert.equal(second.watch.status().state, "held-elsewhere");
  assert.equal(second.sent.length, 0, "nothing to watch: no line");
  await writeFile(join(first.root, "desk", "levels.yml"), level("NVDA", "stop", 170, "cross_down"));
  await first.wall.advance(5_000);
  await until("the line", () => second.sent.length === 1);
  await first.wall.advance(30_000);
  assert.deepEqual(second.sent.map((x) => x.text), ["this face does not watch: another face (pid 11) holds the watch on this home"]);
  await second.watch.dispose();
  await first.watch.dispose();
});

test("an A-share calendar that fails inside the table is one log line", async () => {
  const h = await harness({
    start: "2026-12-01T02:00:00Z", files: { "desk/levels.yml": level("600519", "watch", 1400, "cross_down") },
    calendars: { cn: fakeCalendar({}, "fake XSHG", (t) => bjDate(new Date(t))) },
  });
  await h.wall.advance(0);
  await h.wall.advance(20_000);
  assert.equal(h.watch.status().markets.cn.state, "no-calendar");
  assert.deepEqual(h.logs.filter((l) => l.includes("cn calendar")), ["gravit-face: desk: watch cn calendar: 2026-12-01: the fake calendar has no 2026-12-01"]);
  assert.deepEqual(h.sent, [], "no phone line: the table has no A-share calendar row");
  await h.watch.dispose();
});

test("the desk state asks each market at most its watch cap, a symbol past it priced from its last poll or counted", async () => {
  const names = Array.from({ length: 45 }, (_, i) => `A${i}`);
  const h = await harness({
    start: "2026-11-30T08:00:00Z",
    files: {
      "desk/levels.yml": names.slice(0, 40).map((x) => level(x, "watch", 10, "cross_down")).join(""),
      "strategies/demo/levels.yml": names.slice(40).map((x) => level(x, "watch", 10, "cross_down")).join(""),
    },
  });
  for (const x of names) h.source.tables.us.set(x, us(20, "2026-11-30T07:59:00Z"));
  await h.wall.advance(0);
  const view = JSON.parse((await h.watch.stateText()) ?? "null") as { prices?: string };
  assert.deepEqual(h.source.calls.map((c) => c.ids.length), [WATCH_US_MAX]);
  assert.equal(view.prices, "5 US symbols past the cap of 40 not priced");
  await h.watch.dispose();
});

/** Holdings NVDA, a filing rule on holdings, SEC listing NVDA. */
const FILING_FILES = {
  "desk/holdings.yml": "- symbol: NVDA\n  qty: 10\n  avg_cost: 100\n",
  "desk/rules.yml": "- id: filing\n  kind: filing\n  symbols: holdings\n  forms: [8-K]\n",
};
const decisions = async (h: Harness): Promise<unknown[][]> =>
  (await h.alertRecords()).filter((r) => r.kind === "alert").map((r) => [r.decision, r.suppressed]);

test("a filing suppressed window starts no cooldown, live or rebuilt from the ledger", async () => {
  const sec = fakeSec();
  const live = await harness({ start: "2026-11-30T14:00:00Z", files: FILING_FILES, edgar: { fetch: sec.fetch, userAgent: "ops@example.com" } });
  await live.wall.advance(0);
  await until("the seed", async () => {
    try {
      return (await readFile(join(deskDir(live.home), FILINGS_FILE), "utf8")).includes("seeded");
    } catch {
      return false;
    }
  }, 10_000);
  sec.filings.push({ accession: "0001045810-26-000010", accepted: "2026-11-30T06:50:00.000Z" }, { accession: "0001045810-26-000011", accepted: "2026-11-30T07:10:00.000Z" });
  await live.wall.advance(300_000);
  await until("both records", async () => (await decisions(live)).length === 2, 10_000);
  assert.deepEqual(await decisions(live), [["suppressed", "window"], ["send", undefined]]);
  await live.watch.dispose();

  const sec2 = fakeSec();
  sec2.filings.push({ accession: "0001045810-26-000011", accepted: "2026-11-30T07:10:00.000Z" });
  const base = join(TMP, `case-${++cases}`);
  const home = join(base, "home");
  await mkdir(deskDir(home), { recursive: true });
  await writeFile(join(deskDir(home), FILINGS_FILE), `${JSON.stringify({ t: "2026-11-30T13:50:00.000Z", kind: "seeded", symbol: "NVDA", accessions: [] })}\n`);
  await writeFile(join(deskDir(home), ALERTS_FILE), `${JSON.stringify({
    t: "2026-11-30T13:55:00.000Z", kind: "alert", id: "a-000000000001", pass: "p-000000000001", date: "2026-11-30", key: "filing:filing:NVDA", market: "us",
    symbol: "NVDA", label: "8-K", gap: false, quote: null, holding: null, plan: null, source: { file: "desk/rules.yml", index: 0 },
    decision: "suppressed", suppressed: "window", annotate: false,
    trigger: { type: "filing", rule: "filing", form: "8-K", accession: "0001045810-26-000010", accepted: null, filingDate: "2026-11-30", items: null, url: "u" },
  })}\n`);
  const rebuilt = await harness({ start: "2026-11-30T14:00:00Z", files: FILING_FILES, home, edgar: { fetch: sec2.fetch, userAgent: "ops@example.com" } });
  await rebuilt.wall.advance(0);
  await until("the alert", () => rebuilt.sent.length === 1, 10_000);
  assert.ok(rebuilt.sent[0].text.startsWith("NVDA 8-K · accepted 07:10:00 ET"));
  await rebuilt.watch.dispose();
});

test("no deliver goes out once dispose has begun", async () => {
  let release!: (r: DeliverResult) => void;
  const names = ["D0", "D1"];
  const h = await harness({
    start: "2026-11-30T15:00:00Z", files: { "desk/levels.yml": names.map((x) => level(x, "stop", 100, "cross_down")).join("") },
    deliver: (_text, n) => (n === 0 ? new Promise<DeliverResult>((done) => { release = done; }) : { sent: [`telegram:${100 + n}`] }),
  });
  for (const x of names) h.source.tables.us.set(x, us(90, "2026-11-30T14:59:59Z"));
  await h.wall.advance(0);
  await until("the first send", () => h.sent.length === 1);
  const disposed = h.watch.dispose();
  release({ sent: ["telegram:100"] });
  await disposed;
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(h.sent.length, 1, "the second alert is not delivered after dispose began");
  assert.deepEqual(h.posts, []);
  /* the send cut off by dispose is recorded undelivered, so it is not pending forever */
  const records = await h.alertRecords();
  const ids = Object.fromEntries(records.filter((r) => r.kind === "alert").map((r) => [r.symbol, r.id]));
  const deliveredOf = (id: unknown): unknown => records.find((r) => r.kind === "delivered" && r.id === id)?.delivery;
  assert.deepEqual(deliveredOf(ids.D0), { sent: ["telegram:100"] });
  assert.deepEqual(deliveredOf(ids.D1), { undelivered: "the face shut down" });
  assert.deepEqual(h.watch.status().recent.map((r) => [r.symbol, r.outcome]).sort(), [["D0", "sent"], ["D1", "undelivered"]]);
});

test("dispose waits at most 2 s for a hanging post, then releases the lease", async () => {
  const h = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") },
    post: () => new Promise<PostResult>(() => {}),
  });
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  await until("the post", () => h.posts.length === 1);
  const started = Date.now();
  const keep = setInterval(() => {}, 100); // the bound's own timer is unref'd: hold the loop open while it runs
  await h.watch.dispose();
  clearInterval(keep);
  const took = Date.now() - started;
  assert.ok(took >= 1_900 && took < 4_000, `dispose took ${took} ms`);
  assert.equal(h.watch.status().state, "stopped");
  await assert.rejects(readFile(join(deskDir(h.home), WATCH_LEASE_FILE)));
});

test("filings past 60 symbols poll the first 60 and name the rest once", async () => {
  const names = Array.from({ length: 61 }, (_, i) => `F${String(i).padStart(2, "0")}`);
  const sec = fakeSec();
  const h = await harness({
    start: "2026-11-30T14:00:00Z",
    files: {
      "desk/levels.yml": names.slice(0, 40).map((x) => level(x, "watch", 10, "cross_down")).join(""),
      "strategies/demo/levels.yml": names.slice(40).map((x) => level(x, "watch", 10, "cross_down")).join(""),
      "desk/rules.yml": "- id: filing\n  kind: filing\n  symbols: levels\n  forms: [8-K]\n",
    },
    edgar: { fetch: sec.fetch, userAgent: "ops@example.com" },
  });
  await h.wall.advance(0);
  await h.wall.advance(10_000);
  await until("the line", () => h.lines(/filings cover/).length === 1);
  await h.wall.advance(10_000);
  assert.deepEqual(h.lines(/filings cover/), ["the watch's filings cover 60 symbols; not polled: F60"]);
  assert.equal(h.watch.status().filings.symbols, 60);
  await h.watch.dispose();
});

test("a filings poll still running at 120 s is aborted", async () => {
  const fetch: EdgarFetch = (_url, init) => new Promise<Response>((_done, fail) => {
    init.signal.addEventListener("abort", () => { fail(init.signal.reason); });
  });
  const h = await harness({ start: "2026-11-30T14:00:00Z", files: FILING_FILES, edgar: { fetch, userAgent: "ops@example.com" } });
  await h.wall.advance(0);
  await h.wall.advance(119_000);
  assert.equal(h.watch.status().filings.lastError, undefined, "still under way");
  await h.wall.advance(1_000);
  await until("the abort", () => h.watch.status().filings.lastError !== undefined);
  assert.equal(h.watch.status().filings.lastError, "NVDA: the filings poll ran past 120 s");
  assert.equal(h.watch.status().filings.seeded, 0, "a failed symbol is not seeded");
  await h.watch.dispose();
});

test("a level that expires at the ET date change is refused with its line", async () => {
  const text = "- symbol: NVDA\n  kind: stop\n  price: 170\n  when: cross_down\n  plan: sell half\n  expires: 2026-11-30\n";
  const h = await harness({ start: "2026-12-01T01:30:00Z", files: { "desk/levels.yml": text } });
  await h.wall.advance(0);
  assert.equal(h.watch.status().files.find((f) => f.file === "desk/levels.yml")?.entries, 1);
  assert.equal(h.sent.length, 0);
  h.wall.set("2026-12-01T05:01:00Z");
  await h.wall.advance(5_000);
  await until("the line", () => h.sent.length === 1);
  assert.match(h.sent[0].text, /^desk\/levels\.yml: 0 loaded, 1 refused - #1 NVDA: .*2026-11-30/);
  assert.equal(h.watch.status().state, "idle", "nothing left to watch");
  await h.watch.dispose();
});

test("an edited plan keeps its level's cooldown", async () => {
  const h = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") } });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z"));
  await h.wall.advance(0);
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:21:00Z"));
  await h.wall.advance(20_000);
  await until("the alert", () => h.sent.length === 1);
  const path = join(h.root, "desk", "levels.yml");
  await writeFile(path, level("NVDA", "stop", 170, "cross_down").replace("plan for NVDA", "sell all of it"));
  await utimes(path, new Date(), new Date(Date.now() + 10_000));
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:21:20Z"));
  await h.wall.advance(20_000);
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:21:40Z"));
  await h.wall.advance(20_000);
  await until("the changed line", () => h.lines(/changed/).length === 1);
  await h.wall.advance(0);
  assert.equal(h.lines(/^NVDA/).length, 1, "the second crossing is inside the cooldown");
  assert.equal(h.watch.status().markets.us.today.repeats, 1);
  await h.watch.dispose();
});

/* ---------- the final review's fix wave ---------- */

/** chmod cannot shut root out, so the unwritable case is skipped when the suite runs as root. */
const AS_ROOT = process.getuid?.() === 0 ? "root writes past a mode of 500" : false;

test("a lease that cannot be written: the watch is off today, says so once, and polls nothing", { skip: AS_ROOT }, async () => {
  const home = join(TMP, "lease-unwritable", "home");
  await mkdir(deskDir(home), { recursive: true });
  await chmod(deskDir(home), 0o500);
  try {
    const h = await harness({ start: "2026-11-30T15:20:45Z", home, files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") } });
    h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:20:44Z"));
    await h.wall.advance(0);
    await until("the line", () => h.sent.length === 1);
    await h.wall.advance(20_000);
    await h.wall.advance(20_000);
    assert.deepEqual(h.sent.map((x) => x.text), ["the watch is off today: its lease cannot be written (EACCES)"]);
    const status = h.watch.status();
    assert.equal(status.state, "lease-failed");
    assert.equal(status.leaseError, "EACCES");
    assert.equal(h.source.calls.length, 0, "no poll");
    assert.deepEqual(h.calendars.us.asked ?? [], []);
    await chmod(deskDir(home), 0o700);
    await h.wall.advance(20_000);
    await until("watching", () => h.watch.status().state === "watching");
    assert.equal(h.watch.status().leaseError, undefined);
    await h.watch.dispose();
  } finally {
    await chmod(deskDir(home), 0o700).catch(() => {});
  }
});

test("an idle watch still lifts an expired mute, and its status shows the mute until then", async () => {
  const h = await harness({ start: "2026-11-30T15:00:00Z", files: { "desk/README.md": "nothing here\n" } });
  await writeMute(h.home, { by: "telegram", until: Date.parse("2026-11-30T15:10:00Z") }, () => h.wall.now());
  await h.wall.advance(0);
  assert.equal(h.watch.status().state, "idle");
  assert.equal(h.watch.status().muted?.by, "telegram");
  h.wall.set("2026-11-30T15:10:00Z");
  await h.wall.advance(5_000);
  await assert.rejects(readFile(join(deskDir(h.home), "MUTE")), "the expired mute is lifted");
  assert.ok((await readEvents(h.home)).events.some((e) => e.kind === "mute-cleared" && e.by === "expiry"));
  assert.equal(h.watch.status().muted, undefined);
  assert.equal(h.sent.length, 0);
  await h.watch.dispose();
});

/* ---------- the why post (why-it-moved task 10) ---------- */

const NVDA_MOVE = "- id: nvda-move\n  kind: move_pct\n  symbols: [NVDA]\n  move_pct: 5\n";
/** A headline read that records what it was asked and answers each symbol from `answer`. */
function fakeNews(answer: (symbol: string) => NewsAnswer = () => ({ headlines: [] })): { asked: { symbols: string[]; since: string }[]; read: (symbols: readonly string[], since: string) => Promise<Map<string, NewsAnswer>> } {
  const asked: { symbols: string[]; since: string }[] = [];
  return {
    asked,
    read: async (symbols, since) => {
      asked.push({ symbols: [...symbols], since });
      return new Map(symbols.map((s) => [s.toUpperCase(), answer(s.toUpperCase())] as const));
    },
  };
}
/** NVDA's gap at the first poll of 2026-11-30 15:20:45Z: 94 against Friday's close 100. */
async function nvdaGap(h: Harness): Promise<void> {
  h.source.tables.us.set("NVDA", us(94, "2026-11-30T15:20:44Z", 100));
  await h.wall.advance(0);
  await until("the alert", () => h.sent.length === 1);
}

test("a US move alert's post is a why post: its alert, its headlines since its reference close, its filings of the last 24 hours and the instructions", async () => {
  const news = fakeNews(() => ({ headlines: [{ time: "2026-11-30T13:05:00Z", outlet: "Reuters", title: "Nvidia cuts its outlook", url: "https://example.com/a" }] }));
  const sec = fakeSec();
  /* SEC's acceptanceDateTime is New York wall time marked Z: 07:00 ET today, and 09:00 ET yesterday - 30 hours back */
  sec.filings.push(
    { accession: "0001045810-26-000010", accepted: "2026-11-30T07:00:00.000Z" },
    { accession: "0001045810-26-000009", accepted: "2026-11-29T09:00:00.000Z" },
  );
  const h = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": NVDA_MOVE }, news: news.read, edgar: { fetch: sec.fetch, userAgent: "ops@example.com" } });
  await nvdaGap(h);
  assert.equal(h.sent[0].text.split("\n").at(-1), "reason follows");
  await until("the post", () => h.posts.length === 1);
  /* the reference close is Friday 2026-11-27's, an early close at 13:00 ET */
  assert.deepEqual(news.asked, [{ symbols: ["NVDA"], since: "2026-11-27T18:00:00.000Z" }]);
  const post = h.posts[0];
  const text = post.text;
  assert.ok(text.startsWith("NVDA 94"), text);
  assert.ok(text.includes(WHY_OUTSIDE_LINE));
  assert.ok(text.includes("Headlines for NVDA:\n- 08:05 ET · Reuters · Nvidia cuts its outlook · https://example.com/a"), text);
  assert.ok(text.includes("Filings for NVDA in the last 24 h:\n- 8-K · items 2.02 · accepted 07:00 ET"), text);
  assert.ok(!text.includes("0001045810-26-000009"), "a filing accepted 30 hours ago is left out");
  /* the headlines and filings inside one news-data fence right under the outside line, the instructions after it */
  const fence = new RegExp(`\\n${WHY_OUTSIDE_LINE.replace(/\./g, "\\.")}\\n<<<news-data ([0-9a-f]{16})>>>\\nHeadlines for NVDA:\\n[^]*\\nFilings for NVDA in the last 24 h:\\n- 8-K [^\\n]*\\n<<<end \\1>>>\\n\\n`).exec(text);
  assert.ok(fence !== null, text);
  assert.ok(!text.includes("Stories gravit pushed"), "no story pushed: no block");
  assert.ok(text.endsWith(WHY_INSTRUCTIONS), "the instructions close it");
  assert.ok(sec.urls.some((u) => u.includes("CIK0001045810")), "the filings were read from SEC");
  assert.deepEqual([(post.source as { kind: string }).kind, (post.source as { symbol: string }).symbol], ["alert", "NVDA"]);
  assert.equal(post.replyTo, "telegram:100");
  assert.equal(post.urgent, undefined, "an alert of a rule not marked urgent posts no urgent");
  await until("the annotation record", async () => (await h.alertRecords()).some((r) => r.kind === "annotation"));
  await h.watch.dispose();
});

const FALL_START = { start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": NVDA_MOVE } };
const NVDA_EVENT = { symbol: "NVDA", ref: "2026-11-27" };
/** A regular-session hit's ask: its event, and since 04:00 ET of the hit's date. */
const NVDA_ASK = { ...NVDA_EVENT, since: "2026-11-30T09:00:00.000Z" };

test("a fall on a company with nothing on record carries the ask and names the company", async () => {
  const asked: [string, string][] = [];
  const h = await harness({ ...FALL_START, news: fakeNews().read, readThrough: { ready: () => true, given: async (symbol, ref) => { asked.push([symbol, ref]); return false; } } });
  await nvdaGap(h);
  await until("the post", () => h.posts.length === 1);
  assert.ok(h.posts[0].text.endsWith("It may be called for: NVDA."), h.posts[0].text.slice(-200));
  assert.deepEqual(h.posts[0].readThrough, { asks: [NVDA_ASK], later: [] });
  assert.deepEqual(asked, [["NVDA", "2026-11-27"]]);
  await h.watch.dispose();
});

test("an after-hours fall's ask counts prints from the close plus the closing cross's minute", async () => {   // final review I1
  const h = await harness({ start: "2026-10-30T20:05:00Z", files: { "desk/rules.yml": INTC_RULE }, calendars: { us: dstWeek() }, news: fakeNews().read,
    readThrough: { ready: () => true, given: async () => false } });
  h.source.tables.us.set("INTC", us(70, "2026-10-30T20:04:59Z", 92.07));
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
  h.source.tables.us.set("INTC", us(69.5, "2026-10-30T20:05:19Z", 92.07));
  await h.wall.advance(20_000);
  await until("the post", () => h.posts.length === 1);
  /* 16:00 EDT is 20:00Z; the closing cross's minute after it */
  assert.deepEqual(h.posts[0].readThrough, { asks: [{ symbol: "INTC", ref: "2026-10-30", since: "2026-10-30T20:01:00.000Z" }], later: [] });
  await h.watch.dispose();
});

test("an after-hours fall on an early-close day counts prints from that close plus the closing cross's minute", async () => {   // second fix
  const calendar = fakeCalendar({ "2026-11-25": { date: "2026-11-25", open: "2026-11-25T14:30:00Z", close: "2026-11-25T21:00:00Z", early: false }, "2026-11-26": "closed", "2026-11-27": US_1127 });
  const h = await harness({ start: "2026-11-27T18:05:00Z", files: { "desk/rules.yml": INTC_RULE }, calendars: { us: calendar }, news: fakeNews().read,
    readThrough: { ready: () => true, given: async () => false } });
  h.source.tables.us.set("INTC", us(70, "2026-11-27T18:04:59Z", 92.07));
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
  h.source.tables.us.set("INTC", us(69.5, "2026-11-27T18:05:19Z", 92.07));
  await h.wall.advance(20_000);
  await until("the post", () => h.posts.length === 1);
  /* 13:00 EST is 18:00Z; the closing cross's minute after it */
  assert.deepEqual(h.posts[0].readThrough, { asks: [{ symbol: "INTC", ref: "2026-11-27", since: "2026-11-27T18:01:00.000Z" }], later: [] });
  await h.watch.dispose();
});

test("an after-hours fall whose close cannot be told counts prints from the alert's own print", async () => {   // second fix
  /* a session the face's calendar gives for a day the XNYS rules close (Thanksgiving), with no window to read its close from */
  const calendar = { ...fakeCalendar({ "2026-11-26": { date: "2026-11-26", open: "2026-11-26T14:30:00Z", close: "2026-11-26T21:00:00Z", early: false } }), window: () => undefined };
  const h = await harness({ start: "2026-11-26T21:05:00Z", files: { "desk/rules.yml": INTC_RULE }, calendars: { us: calendar }, news: fakeNews().read,
    readThrough: { ready: () => true, given: async () => false } });
  h.source.tables.us.set("INTC", us(70, "2026-11-26T21:04:59Z", 92.07));
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
  h.source.tables.us.set("INTC", us(69.5, "2026-11-26T21:05:19Z", 92.07));
  await h.wall.advance(20_000);
  await until("the post", () => h.posts.length === 1);
  assert.deepEqual(h.posts[0].readThrough, { asks: [{ symbol: "INTC", ref: "2026-11-26", since: "2026-11-26T21:05:19Z" }], later: [] });
  await h.watch.dispose();
});

test("an index fund's fall asks no read-through; with a company in the pass, the company alone is asked", async () => {   // final review I3
  const lane = { ready: () => true, given: async () => false };
  const spy = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": "- id: index-move\n  kind: move_pct\n  symbols: [SPY, QQQ]\n  move_pct: 1.5\n" }, news: fakeNews().read, readThrough: lane });
  spy.source.tables.us.set("SPY", us(580, "2026-11-30T15:20:44Z", 600));
  await spy.wall.advance(0);
  await until("the post", () => spy.posts.length === 1);
  assert.equal("readThrough" in spy.posts[0], false);
  assert.ok(spy.posts[0].text.endsWith(WHY_INSTRUCTIONS), spy.posts[0].text.slice(-200));
  await spy.watch.dispose();

  const both = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": "- id: fall\n  kind: move_pct\n  symbols: [SPY, NVDA]\n  move_pct: 1.5\n" }, news: fakeNews().read, readThrough: lane });
  both.source.tables.us.set("SPY", us(580, "2026-11-30T15:20:44Z", 600));
  both.source.tables.us.set("NVDA", us(94, "2026-11-30T15:20:44Z", 100));
  await both.wall.advance(0);
  await until("the post", () => both.posts.length === 1);
  assert.deepEqual(both.posts[0].readThrough, { asks: [{ symbol: "NVDA", ref: "2026-11-27", since: "2026-11-30T09:00:00.000Z" }], later: [] });
  assert.ok(both.posts[0].text.endsWith("It may be called for: NVDA."), both.posts[0].text.slice(-200));
  await both.watch.dispose();
});

test("a later fall of the same event carries no ask and is listed for the face's line", async () => {
  const h = await harness({ ...FALL_START, news: fakeNews().read, readThrough: { ready: () => true, given: async () => true } });
  await nvdaGap(h);
  await until("the post", () => h.posts.length === 1);
  assert.ok(h.posts[0].text.endsWith(WHY_INSTRUCTIONS));
  assert.deepEqual(h.posts[0].readThrough, { asks: [], later: [NVDA_EVENT] });
  await h.watch.dispose();
});

test("a rise, a lane that is not ready, and no lane leave the post as it is", async () => {
  const lane = (ready: boolean) => ({ ready: () => ready, given: async () => false });
  const rise = await harness({ ...FALL_START, news: fakeNews().read, readThrough: lane(true) });
  rise.source.tables.us.set("NVDA", us(106, "2026-11-30T15:20:44Z", 100));
  await rise.wall.advance(0);
  const notReady = await harness({ ...FALL_START, news: fakeNews().read, readThrough: lane(false) });
  await nvdaGap(notReady);
  const none = await harness({ ...FALL_START, news: fakeNews().read });
  await nvdaGap(none);
  for (const h of [rise, notReady, none]) {
    await until("the post", () => h.posts.length === 1);
    assert.equal("readThrough" in h.posts[0], false);
    assert.ok(h.posts[0].text.endsWith(WHY_INSTRUCTIONS));
    await h.watch.dispose();
  }
});

test("a record that cannot be read leaves the company out of both lists, with one line", async () => {
  const h = await harness({ ...FALL_START, news: fakeNews().read, readThrough: { ready: () => true, given: async () => { throw new Error("EIO"); } } });
  await nvdaGap(h);
  await until("the post", () => h.posts.length === 1);
  assert.equal("readThrough" in h.posts[0], false);
  assert.ok(h.posts[0].text.endsWith(WHY_INSTRUCTIONS));
  assert.equal(h.logs.filter((line) => line.includes("read-through") && line.includes("EIO")).length, 1);
  await h.watch.dispose();
});

test("a lane that fails outright costs the read-through, never the reason: the plain why post goes, with one line", async () => {
  const h = await harness({ ...FALL_START, news: fakeNews().read, readThrough: { ready: () => { throw new Error("row gone"); }, given: async () => false } });
  await nvdaGap(h);
  await until("the post", () => h.posts.length === 1);
  assert.equal("readThrough" in h.posts[0], false);
  assert.ok(h.posts[0].text.endsWith(WHY_INSTRUCTIONS));
  assert.equal(h.logs.filter((line) => line.includes("read-through") && line.includes("row gone")).length, 1);
  await h.watch.dispose();
});

test("an A-share move alert from a rule with no plan gets no post; a level alert's post is the plan check as before", async () => {
  const h = await harness({
    start: "2026-12-01T02:03:00Z",
    files: { "desk/rules.yml": "- id: cn-bare\n  kind: move_pct\n  symbols: [\"000001\"]\n  move_pct: 4\n" },
  });
  h.source.tables.cn.set("000001", cn(10, "2026-12-01T02:02:58Z", "trading", 10));
  await h.wall.advance(0);
  await until("the first poll", () => h.source.calls.length === 1);
  h.source.tables.cn.set("000001", cn(9.5, "2026-12-01T02:03:08Z", "trading", 10));
  await h.wall.advance(10_000);
  await until("the alert", () => h.sent.length === 1);
  await until("its delivered record", async () => (await h.alertRecords()).some((r) => r.kind === "delivered"));
  await h.wall.advance(0);
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(h.posts, [], "nothing is posted for it");
  assert.ok(!(await h.alertRecords()).some((r) => r.kind === "annotation"));
  await h.watch.dispose();
  assert.deepEqual(h.posts, [], "nor at dispose");

  const news = fakeNews();
  const lv = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") }, news: news.read });
  lv.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z", 174.05));
  await lv.wall.advance(0);
  lv.source.tables.us.set("NVDA", us(169.82, "2026-11-30T15:21:03Z", 174.05));
  await lv.wall.advance(20_000);
  await until("the post", () => lv.posts.length === 1);
  assert.ok(lv.sent[0].text.endsWith("annotation follows"));
  // The alert record is appended on the ledger's own chain, which nothing orders before the post: wait for it.
  await until("its alert record", async () => (await lv.alertRecords()).some((r) => r.kind === "alert"));
  assert.equal(lv.posts[0].text, alertText(JSON.parse(JSON.stringify((await lv.alertRecords()).find((r) => r.kind === "alert"))) as AlertHit, lv.wall.now(), "none"));
  assert.deepEqual(news.asked, [], "a plan check reads no headline");
  await lv.watch.dispose();
});

test("passes that come while a turn runs are folded into one post when the lane is idle, and share one annotation record", async () => {
  let busy: Promise<void> = Promise.resolve();
  let free!: () => void;
  const idleCalls: number[] = [];
  const h = await harness({
    start: "2026-11-30T15:20:45Z",
    files: {
      "desk/levels.yml": level("NVDA", "stop", 170, "cross_down") + level("AMD", "stop", 100, "cross_down"),
      "desk/rules.yml": "- id: intc-move\n  kind: move_pct\n  symbols: [INTC]\n  move_pct: 5\n  urgent: true\n",
    },
    news: fakeNews().read,
    idle: () => { idleCalls.push(h.wall.now()); return busy; },
  });
  h.source.tables.us.set("NVDA", us(171, "2026-11-30T15:20:44Z"));
  h.source.tables.us.set("AMD", us(101, "2026-11-30T15:20:44Z"));
  h.source.tables.us.set("INTC", us(100, "2026-11-30T15:20:44Z", 100));
  await h.wall.advance(0);
  h.source.tables.us.set("NVDA", us(169, "2026-11-30T15:21:00Z"));
  await h.wall.advance(20_000);
  await until("the first post", () => h.posts.length === 1);
  assert.equal(idleCalls.length, 1, "the first post asked the lane once, and it was idle");
  /* a turn runs now: the lane is busy until `free` */
  busy = new Promise<void>((done) => { free = done; });
  h.source.tables.us.set("AMD", us(99, "2026-11-30T15:21:20Z"));
  await h.wall.advance(20_000);
  await until("AMD's alert", () => h.sent.length === 2);
  h.source.tables.us.set("INTC", us(94, "2026-11-30T15:21:40Z", 100));
  await h.wall.advance(20_000);
  await until("INTC's alert", () => h.sent.length === 3);
  await h.wall.advance(0);
  assert.equal(h.posts.length, 1, "nothing posts while the turn runs");
  free();
  await until("the folded post", () => h.posts.length === 2);
  await h.wall.advance(0);
  assert.equal(h.posts.length, 2, "one post for both passes");
  const folded = h.posts[1];
  assert.deepEqual(folded.source, { kind: "alerts", count: 2 });
  assert.equal(folded.replyTo, "telegram:101", "it replies to the first entry's alert");
  assert.equal(folded.urgent, true, "urgent, since one of its alerts is");
  assert.ok(folded.text.startsWith("AMD 99"), folded.text);
  assert.ok(folded.text.includes("\n\nINTC 94"), "both alerts");
  assert.ok(folded.text.endsWith(WHY_INSTRUCTIONS), "a fold holding a US move is a why post");
  await until("two annotation records", async () => (await h.alertRecords()).filter((r) => r.kind === "annotation").length === 2);
  const records = await h.alertRecords();
  const ids = (symbol: string): unknown => records.find((r) => r.kind === "alert" && r.symbol === symbol)?.id;
  const second = records.filter((r) => r.kind === "annotation")[1];
  assert.deepEqual(second.alerts, [ids("AMD"), ids("INTC")]);
  assert.equal(second.pass, records.find((r) => r.kind === "alert" && r.symbol === "AMD")?.pass, "the record names the first entry's pass");
  await h.watch.dispose();
});

test("alerts the hourly cap batches get no post", async () => {
  const names = Array.from({ length: 8 }, (_, i) => `M${i}`);
  const news = fakeNews();
  const h = await harness({
    start: "2026-11-30T14:30:05Z",
    files: { "desk/rules.yml": `- id: burst\n  kind: move_pct\n  symbols: [${names.join(", ")}]\n  move_pct: 5\n` },
    news: news.read,
  });
  for (const s of names) h.source.tables.us.set(s, us(90, "2026-11-30T14:30:01Z", 100));
  await h.wall.advance(0);
  await until("six alerts", () => h.sent.length === 6);
  await until("the post", () => h.posts.length === 1);
  assert.deepEqual(h.posts[0].source, { kind: "alerts", count: 6 });
  h.wall.set("2026-11-30T14:59:58Z");
  await h.wall.advance(5_000);
  await until("the batch", () => h.sent.length === 7);
  await until("the batch record", async () => (await h.alertRecords()).some((r) => r.kind === "batch"));
  await h.wall.advance(0);
  assert.equal(h.posts.length, 1, "the batch is posted nothing");
  assert.equal(news.asked.length, 1);
  await h.watch.dispose();
});

test("a headline read that fails or times out leaves the post saying headlines unavailable, and the post still goes", async () => {
  const failing = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": NVDA_MOVE }, news: async () => { throw new Error("socket hang up"); } });
  await nvdaGap(failing);
  await until("the post", () => failing.posts.length === 1);
  assert.ok(failing.posts[0].text.includes("Headlines for NVDA: unavailable: the headline read failed: socket hang up"), failing.posts[0].text);
  await failing.watch.dispose();

  const hanging = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": NVDA_MOVE }, news: () => new Promise(() => {}) });
  await nvdaGap(hanging);
  await hanging.wall.advance(9_000);
  assert.equal(hanging.posts.length, 0, "it waits for the read");
  await hanging.wall.advance(1_000);
  await until("the post", () => hanging.posts.length === 1);
  assert.ok(hanging.posts[0].text.includes("Headlines for NVDA: unavailable: the headline read passed 10 s"), hanging.posts[0].text);
  await hanging.watch.dispose();
});

test("a filings read with no SEC contact, or one that fails or passes 10 s, is said in the post, and the post still goes", async () => {
  const none = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": NVDA_MOVE }, news: fakeNews().read });
  await nvdaGap(none);
  await until("the post", () => none.posts.length === 1);
  assert.ok(none.posts[0].text.includes("Filings for NVDA in the last 24 h: unavailable: no SEC contact: ALPHA_EDGAR_USER_AGENT is not set"), none.posts[0].text);
  await none.watch.dispose();

  const refused = fakeSec();
  refused.refuse = true;
  const failing = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": NVDA_MOVE }, news: fakeNews().read, edgar: { fetch: refused.fetch, userAgent: "ops@example.com" } });
  await nvdaGap(failing);
  await until("the post", () => failing.posts.length === 1);
  assert.match(failing.posts[0].text, /Filings for NVDA in the last 24 h: unavailable: EDGAR could not read it: .*403/);
  await failing.watch.dispose();

  const hang: EdgarFetch = async (url) => {
    if (url.endsWith("company_tickers.json")) return new Response(JSON.stringify({ 0: { cik_str: 1045810, ticker: "NVDA", title: "NVIDIA CORP" } }));
    return new Promise<Response>(() => {});
  };
  const slow = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": NVDA_MOVE }, news: fakeNews().read, edgar: { fetch: hang, userAgent: "ops@example.com" } });
  await nvdaGap(slow);
  await slow.wall.advance(9_000);
  assert.equal(slow.posts.length, 0, "it waits for the read");
  await slow.wall.advance(1_000);
  await until("the post", () => slow.posts.length === 1);
  assert.ok(slow.posts[0].text.includes("Filings for NVDA in the last 24 h: unavailable: the EDGAR read passed 10 s"), slow.posts[0].text);
  await slow.watch.dispose();
});

/** A fake SEC knowing NVDA (CIK 1045810) and AMD (CIK 2488): each one's submissions from `subs`, a status for a
 * failing one. SEC's acceptanceDateTime is New York wall time marked Z; "" is none. */
function twoSec(subs: Record<"NVDA" | "AMD", { accession: string; filingDate: string; accepted: string }[] | number>): EdgarFetch {
  const ciks: Record<string, "NVDA" | "AMD"> = { CIK0001045810: "NVDA", CIK0000002488: "AMD" };
  return (async (url: string) => {
    if (url.endsWith("company_tickers.json")) {
      return new Response(JSON.stringify({ 0: { cik_str: 1045810, ticker: "NVDA", title: "NVIDIA CORP" }, 1: { cik_str: 2488, ticker: "AMD", title: "ADVANCED MICRO DEVICES" } }));
    }
    const symbol = Object.entries(ciks).find(([cik]) => url.includes(cik))?.[1];
    const answer = symbol === undefined ? 404 : subs[symbol];
    if (typeof answer === "number") return new Response("no", { status: answer });
    return new Response(JSON.stringify({
      filings: {
        recent: {
          form: answer.map(() => "8-K"), filingDate: answer.map((f) => f.filingDate), accessionNumber: answer.map((f) => f.accession),
          acceptanceDateTime: answer.map((f) => f.accepted), items: answer.map(() => "7.01"), primaryDocument: answer.map(() => "doc.htm"),
        },
      },
    }));
  }) as EdgarFetch;
}
const MOVES = "- id: moves\n  kind: move_pct\n  symbols: [NVDA, AMD]\n  move_pct: 5\n";
/** NVDA's and AMD's gaps in one pass at 2026-11-30 15:20:45Z. */
async function twoGaps(h: Harness): Promise<void> {
  h.source.tables.us.set("NVDA", us(94, "2026-11-30T15:20:44Z", 100));
  h.source.tables.us.set("AMD", us(94, "2026-11-30T15:20:44Z", 100));
  await h.wall.advance(0);
  await until("the post", () => h.posts.length === 1);
}

test("each symbol's filings read is said on its own: one failing beside one with a filing, and beside one read cleanly with none", async () => {
  const mixed = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": MOVES }, news: fakeNews().read,
    edgar: { fetch: twoSec({ NVDA: [{ accession: "0001045810-26-000020", filingDate: "2026-11-30", accepted: "2026-11-30T07:00:00.000Z" }], AMD: 500 }), userAgent: "ops@example.com" },
  });
  await twoGaps(mixed);
  const text = mixed.posts[0].text;
  assert.ok(text.includes("Filings for NVDA in the last 24 h:\n- 8-K · items 7.01 · accepted 07:00 ET"), text);
  assert.match(text, /Filings for AMD in the last 24 h: unavailable: EDGAR could not read it: .*500/);
  await mixed.watch.dispose();

  const clean = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": MOVES }, news: fakeNews().read,
    edgar: { fetch: twoSec({ NVDA: 503, AMD: [] }), userAgent: "ops@example.com" },
  });
  await twoGaps(clean);
  const plain = clean.posts[0].text;
  assert.match(plain, /Filings for NVDA in the last 24 h: unavailable: EDGAR could not read it: .*503/);
  assert.ok(plain.includes("Filings for AMD in the last 24 h: none"), "AMD read cleanly, with nothing, and not NVDA's failure");
  await clean.watch.dispose();
});

test("a filing with no acceptance time, filed inside the lookback, is kept and said so", async () => {
  const h = await harness({
    start: "2026-11-30T15:20:45Z", files: { "desk/rules.yml": NVDA_MOVE }, news: fakeNews().read,
    edgar: { fetch: twoSec({ NVDA: [{ accession: "0001045810-26-000030", filingDate: "2026-11-30", accepted: "" }], AMD: [] }), userAgent: "ops@example.com" },
  });
  await nvdaGap(h);
  await until("the post", () => h.posts.length === 1);
  assert.ok(h.posts[0].text.includes("Filings for NVDA in the last 24 h:\n- 8-K · items 7.01 · accepted time unknown"), h.posts[0].text);
  await h.watch.dispose();
});

test("a fold of an A-share alert and a US move is one why post: the A share's headlines said unavailable, and no filings line for it", async () => {
  let free!: () => void;
  const busy = new Promise<void>((done) => { free = done; });
  const sec = fakeSec();
  const h = await harness({
    start: "2026-11-30T01:59:50Z",
    files: { "desk/levels.yml": level("600519", "stop", 1400, "cross_down"), "desk/rules.yml": NVDA_MOVE },
    news: fakeNews().read, idle: () => busy, edgar: { fetch: sec.fetch, userAgent: "ops@example.com" },
    calendars: { us: fakeCalendar({ "2026-11-29": "closed", "2026-11-30": US_1130 }) },
  });
  h.source.tables.cn.set("600519", cn(1410, "2026-11-30T01:59:48Z"));
  await h.wall.advance(0);
  await until("the first A-share poll", () => h.source.callsFor("cn").length === 1);
  h.source.tables.cn.set("600519", cn(1390, "2026-11-30T02:00:00Z"));
  await h.wall.advance(10_000);
  await until("the A-share alert", () => h.sent.length === 1);
  /* the pre-market: NVDA's gap on two distinct prints */
  h.wall.set("2026-11-30T08:59:55Z");
  h.source.tables.us.set("NVDA", us(94, "2026-11-30T09:00:00Z", 100));
  await h.wall.advance(5_000);
  h.source.tables.us.set("NVDA", us(94.1, "2026-11-30T09:00:20Z", 100));
  await h.wall.advance(20_000);
  await until("NVDA's alert", () => h.sent.length === 2);
  assert.equal(h.posts.length, 0, "the lane is busy");
  free();
  await until("the folded post", () => h.posts.length === 1);
  const text = h.posts[0].text;
  assert.deepEqual(h.posts[0].source, { kind: "alerts", count: 2 });
  assert.equal(h.posts[0].replyTo, "telegram:100", "it replies to the A-share alert, the first entry's");
  assert.ok(text.includes("Headlines for 600519: unavailable: an A share: the headline read covers US shares"), text);
  assert.ok(!text.includes("Filings for 600519"), "no filings line for an A share");
  assert.ok(text.includes("Filings for NVDA in the last 24 h: none"), text);
  assert.ok(text.endsWith(WHY_INSTRUCTIONS));
  assert.ok(sec.urls.every((u) => !u.includes("600519")), "an A share is never asked of SEC");
  await h.watch.dispose();
});

/* ---------- the lessons: the memory asked after a price alert is sent (memory plan 2b, task 3) ---------- */

const HELD_NVDA = "- symbol: NVDA\n  qty: 100\n  avg_cost: 120.5\n";
const nvdaRule = (id: string, pct: number, extra = ""): string => `- id: ${id}\n  kind: move_pct\n  symbols: [NVDA]\n  move_pct: ${pct}\n${extra}`;
const BLOCK = "Your own lessons on NVDA, not advice:\n· red line (don't): \"no adds into a gap down\" · fired 1 · followed 1 · overridden 0";
const NOTE = "Your own lessons on NVDA, not advice:\n· red line (don't): \"no adds into a gap down\"\nrecall r-1";
const ANSWER: AlertLessonsAnswer = { phone: BLOCK, note: NOTE, key: "NVDA:2026-11-30:no-adds|" };

/** A recording `lessons`: each hit it was asked, what the watch had sent and recorded by then, and `answer`'s reply. */
function lessonsFake(answer: (hit: AlertHit, n: number) => Promise<AlertLessonsAnswer | undefined>): {
  fn: (hit: AlertHit) => Promise<AlertLessonsAnswer | undefined>; calls: { hit: AlertHit; sentBefore: number; outcome: string | undefined }[]; watch?: WatchHandle; sent?: Harness["sent"];
} {
  const fake = {
    calls: [] as { hit: AlertHit; sentBefore: number; outcome: string | undefined }[],
    watch: undefined as WatchHandle | undefined,
    sent: undefined as Harness["sent"] | undefined,
    fn: (hit: AlertHit) => {
      fake.calls.push({ hit, sentBefore: fake.sent?.length ?? -1, outcome: fake.watch?.status().recent.find((r) => r.id === hit.id)?.outcome });
      return answer(hit, fake.calls.length - 1);
    },
  };
  return fake;
}

/** A harness at 15:20:45Z holding NVDA, its rules `rules`, NVDA's first print 165 against a 175 close (-5.7%). */
async function moveHarness(rules: string, o: Omit<Partial<HarnessOpts>, "lessons"> & { lessons: ReturnType<typeof lessonsFake> }): Promise<Harness> {
  const fake = o.lessons;
  const h = await harness({ start: "2026-11-30T15:20:45Z", files: { "desk/holdings.yml": HELD_NVDA, "desk/rules.yml": rules }, ...o, lessons: fake.fn });
  fake.watch = h.watch;
  fake.sent = h.sent;
  h.source.tables.us.set("NVDA", us(165, "2026-11-30T15:20:44Z", 175));
  return h;
}
const telegram7 = (_text: string, n: number): DeliverResult => ({ sent: [n === 0 ? "telegram:7" : `telegram:${100 + n}`] });
const lessonLines = (h: Harness): string[] => h.logs.filter((l) => l.startsWith("gravit-face: desk: watch lessons:"));

test("a held name's move alert: lessons is asked after its delivery, its block goes as a reply under it, then the conversation is told", async () => {
  const fake = lessonsFake(async () => ANSWER);
  const h = await moveHarness(nvdaRule("nvda-move", 4), { lessons: fake, deliver: telegram7 });
  await h.wall.advance(0);
  await until("the block", () => h.sent.length === 2);
  await until("the lessons note", () => h.notes.length === 2);
  /* the record goes on the ledger's own append chain, which no send, ask or note waits for: wait for it */
  await until("the alert record", async () => (await h.alertRecords()).some((r) => r.kind === "alert"));
  assert.equal(fake.calls.length, 1);
  const [call] = fake.calls;
  const alert = (await h.alertRecords()).find((r) => r.kind === "alert");
  assert.equal(call.hit.id, alert?.id);
  assert.deepEqual([call.hit.symbol, call.hit.decision, call.hit.trigger.type], ["NVDA", "send", "move"]);
  assert.deepEqual([call.sentBefore, call.outcome], [1, "sent"], "asked once the alert was sent and its delivery recorded");
  assert.deepEqual(h.sent[1], { text: BLOCK, opts: { kind: "alert", replyTo: "telegram:7", what: "lessons" } });
  assert.deepEqual(h.notes[1], { kind: "alert", alert: alert?.id, symbol: "NVDA", lessons: true, text: NOTE });
  await until("the post", () => h.posts.length === 1);
  assert.equal(h.posts[0].replyTo, "telegram:7", "the annotation post still replies to the alert");
  await h.watch.dispose();
  assert.deepEqual(lessonLines(h), []);
});

test("an urgent rule's block goes urgent; an alert the outlet queued gets its block with no reply", async () => {
  const urgent = lessonsFake(async () => ANSWER);
  const u = await moveHarness(nvdaRule("nvda-move", 4, "  urgent: true\n"), { lessons: urgent, deliver: telegram7 });
  await u.wall.advance(0);
  await until("the block", () => u.sent.length === 2);
  assert.deepEqual(u.sent[1].opts, { kind: "urgent", replyTo: "telegram:7", what: "lessons" });
  await until("the note", () => u.notes.length === 2);
  await u.watch.dispose();

  const queued = lessonsFake(async () => ANSWER);
  const q = await moveHarness(nvdaRule("nvda-move", 4), { lessons: queued, deliver: () => ({ queued: true }) });
  await q.wall.advance(0);
  await until("the block", () => q.sent.length === 2);
  assert.deepEqual(q.sent[1], { text: BLOCK, opts: { kind: "alert", what: "lessons" } });
  await until("the note", () => q.notes.length === 2);
  assert.equal(q.notes[1].kind === "alert" && q.notes[1].lessons, true, "a queued block is not refused: noted");
  await q.watch.dispose();
});

test("a note with no block is noted and nothing more is sent; an answer of nothing sends and notes nothing", async () => {
  const noteOnly = lessonsFake(async () => ({ note: NOTE, key: ANSWER.key }));
  const h = await moveHarness(nvdaRule("nvda-move", 4), { lessons: noteOnly, deliver: telegram7 });
  await h.wall.advance(0);
  await until("the lessons note", () => h.notes.length === 2);
  await h.watch.dispose();
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.notes[1], { kind: "alert", alert: noteOnly.calls[0].hit.id, symbol: "NVDA", lessons: true, text: NOTE });

  const nothing = lessonsFake(async () => undefined);
  const n = await moveHarness(nvdaRule("nvda-move", 4), { lessons: nothing, deliver: telegram7 });
  await n.wall.advance(0);
  await until("the ask", () => nothing.calls.length === 1);
  await until("the post", () => n.posts.length === 1);
  await n.watch.dispose();
  assert.equal(n.sent.length, 1);
  assert.equal(n.notes.length, 1, "the alert's own note alone");
});

test("one block per key a day: a refused block is not marked and the next hit sends again; one that went is neither sent nor noted again", async () => {
  /* two rules on NVDA fire in one pass: two alerts, two asks, one key */
  const rules = nvdaRule("nvda-move", 4) + nvdaRule("nvda-big", 5);
  const refusedFirst = lessonsFake(async () => ANSWER);
  const r = await moveHarness(rules, { lessons: refusedFirst, deliver: (_t, n) => (n === 2 ? { undelivered: "paused" } : { sent: [`telegram:${100 + n}`] }) });
  await r.wall.advance(0);
  await until("both blocks", () => r.sent.length === 4);
  await r.watch.dispose();
  assert.equal(refusedFirst.calls.length, 2);
  assert.deepEqual(r.sent.slice(2).map((s) => s.text), [BLOCK, BLOCK], "the refused block, then the second hit's");
  assert.deepEqual(r.sent[3].opts, { kind: "alert", replyTo: "telegram:101", what: "lessons" }, "under the second alert");
  const rNotes = r.notes.filter((x) => x.kind === "alert" && x.lessons === true);
  assert.deepEqual(rNotes.map((x) => x.kind === "alert" && x.alert), [refusedFirst.calls[1].hit.id], "noted once, for the block that went");

  const sentFirst = lessonsFake(async () => ANSWER);
  const s = await moveHarness(rules, { lessons: sentFirst, deliver: (_t, n) => ({ sent: [`telegram:${100 + n}`] }) });
  await s.wall.advance(0);
  await until("both asks", () => sentFirst.calls.length === 2);
  await until("the block", () => s.sent.length === 3);
  await s.watch.dispose();
  assert.equal(s.sent.length, 3, "the second hit's block is not sent");
  assert.equal(s.notes.filter((x) => x.kind === "alert" && x.lessons === true).length, 1, "nor noted");
});

test("lessons is not asked for a held, refused, capped, filed, batched or replayed alert", async () => {
  const off = lessonsFake(async () => ANSWER);
  const o = await moveHarness(nvdaRule("nvda-move", 4), { lessons: off });
  await writeOff(o.home, { by: "terminal" }, () => o.wall.now());
  await o.wall.advance(0);
  await until("the record", async () => (await o.alertRecords()).some((x) => x.kind === "alert"));
  await o.watch.dispose();
  assert.equal((await o.alertRecords()).find((x) => x.kind === "alert")?.suppressed, "off");
  assert.equal(off.calls.length, 0, "OFF");

  const muted = lessonsFake(async () => ANSWER);
  const m = await moveHarness(nvdaRule("nvda-move", 4), { lessons: muted });
  await writeMute(m.home, { by: "telegram", until: Date.parse("2026-11-30T16:00:00Z") }, () => m.wall.now());
  await m.wall.advance(0);
  await until("the record", async () => (await m.alertRecords()).some((x) => x.kind === "alert"));
  await m.watch.dispose();
  assert.equal((await m.alertRecords()).find((x) => x.kind === "alert")?.suppressed, "muted");
  assert.equal(muted.calls.length, 0, "MUTE");

  const refused = lessonsFake(async () => ANSWER);
  const u = await moveHarness(nvdaRule("nvda-move", 4), { lessons: refused, deliver: () => ({ undelivered: "paused" }) });
  await u.wall.advance(0);
  await until("the delivery record", async () => (await u.alertRecords()).some((x) => x.kind === "delivered"));
  await u.watch.dispose();
  assert.equal(refused.calls.length, 0, "an undelivered alert");

  /* eight levels at once: six sent and asked, two capped; the cap's batch at 10:00 asks nothing */
  const names = Array.from({ length: 8 }, (_, i) => `C${i}`);
  const capped = lessonsFake(async () => undefined);
  const c = await harness({ start: "2026-11-30T14:30:05Z", files: { "desk/levels.yml": names.map((x) => level(x, "stop", 100, "cross_down")).join("") }, lessons: capped.fn });
  for (const x of names) c.source.tables.us.set(x, us(90, "2026-11-30T14:30:01Z"));
  await c.wall.advance(0);
  await until("six alerts", () => c.sent.length === 6);
  await until("six asks", () => capped.calls.length === 6);
  c.wall.set("2026-11-30T14:59:58Z");
  await c.wall.advance(5_000);
  await until("the batch", () => c.sent.length === 7);
  await c.watch.dispose();
  assert.deepEqual(capped.calls.map((x) => x.hit.symbol), names.slice(0, 6), "the capped two and the batch asked nothing");

  const replayed = lessonsFake(async () => ANSWER);
  const late = await overLedger([orphan("a-late", "2026-11-30T15:16:45.000Z")], { lessons: replayed.fn });
  await late.wall.advance(0);
  await until("the replay's record", async () => (await deliveredOf(late, "a-late")).length === 1);
  await late.watch.dispose();
  assert.equal(replayed.calls.length, 0, "a late replay");

  const filed = lessonsFake(async () => ANSWER);
  const sec = fakeSec();
  sec.filings.push({ accession: "0001045810-26-000001", accepted: "2026-11-20T16:05:00.000Z" });
  const f = await harness({
    start: "2026-11-30T14:00:00Z", files: { "desk/holdings.yml": HELD_NVDA, "desk/rules.yml": "- id: filing\n  kind: filing\n  symbols: holdings\n  forms: [8-K]\n" },
    edgar: { fetch: sec.fetch, userAgent: "ops@example.com" }, lessons: filed.fn,
  });
  await f.wall.advance(0);
  await until("the seed", async () => {
    try {
      return (await readFile(join(deskDir(f.home), FILINGS_FILE), "utf8")).includes("seeded");
    } catch {
      return false;
    }
  });
  await until("the poll's end", () => f.watch.status().filings.seeded === 1 || f.watch.status().filings.lastPollAt !== undefined);
  sec.filings.unshift({ accession: "0001045810-26-000002", accepted: "2026-11-30T10:05:12.000Z" });
  await f.wall.advance(300_000);
  await until("the filing alert", () => f.sent.length === 1, 10_000);
  await until("its delivery record", async () => (await f.alertRecords()).some((x) => x.kind === "delivered"));
  await f.watch.dispose();
  assert.equal(filed.calls.length, 0, "a filing");
});

test("lessons that reject or throw cost one line each, and the pass's post goes as without them", async () => {
  const rejects = lessonsFake(async () => { throw new Error("the memory fell over"); });
  const r = await moveHarness(nvdaRule("nvda-move", 4), { lessons: rejects, deliver: telegram7 });
  await r.wall.advance(0);
  await until("the post", () => r.posts.length === 1);
  await until("the line", () => lessonLines(r).length === 1);
  await r.watch.dispose();
  assert.deepEqual(lessonLines(r), ["gravit-face: desk: watch lessons: the memory fell over"]);
  assert.equal(r.posts[0].replyTo, "telegram:7");
  assert.equal(r.sent.length, 1);
  assert.equal(r.notes.length, 1);

  const throws = lessonsFake(() => { throw new Error("thrown at once"); });
  const t = await moveHarness(nvdaRule("nvda-move", 4), { lessons: throws, deliver: telegram7 });
  await t.wall.advance(0);
  await until("the post", () => t.posts.length === 1);
  await until("the line", () => lessonLines(t).length === 1);
  await t.watch.dispose();
  assert.deepEqual(lessonLines(t), ["gravit-face: desk: watch lessons: thrown at once"]);
  assert.equal(t.sent.length, 1);
});

test("lessons that never settle hold no alert, no post and no dispose", async () => {
  const hangs = lessonsFake(() => new Promise<AlertLessonsAnswer | undefined>(() => {}));
  const h = await moveHarness(nvdaRule("nvda-move", 4) + nvdaRule("nvda-big", 5), { lessons: hangs, deliver: telegram7 });
  await h.wall.advance(0);
  await until("both alerts", () => h.sent.length === 2);
  await until("the post", () => h.posts.length === 1);
  assert.equal(hangs.calls.length, 2, "the second alert went while the first ask hung");
  assert.equal(h.posts[0].source && (h.posts[0].source as { count?: number }).count, 2, "one post over both");
  const started = Date.now();
  const keep = setInterval(() => {}, 100); // the bound's own timer is unref'd: hold the loop open while it runs
  await h.watch.dispose();
  clearInterval(keep);
  const took = Date.now() - started;
  assert.ok(took < 1_000, `dispose took ${took} ms: it waited on the ask`);
  assert.equal(h.watch.status().state, "stopped");
});

test("with an ask in flight at dispose, the send chain and the ledger still settle before the lease is released", async () => {
  let release!: (r: DeliverResult) => void;
  const hangs = lessonsFake(() => new Promise<AlertLessonsAnswer | undefined>(() => {}));
  /* the first alert is sent and its ask hangs; the second alert's send is held until dispose has begun */
  const h = await moveHarness(nvdaRule("nvda-move", 4) + nvdaRule("nvda-big", 5), {
    lessons: hangs,
    deliver: (_text, n) => (n === 1 ? new Promise<DeliverResult>((done) => { release = done; }) : { sent: [`telegram:${100 + n}`] }),
  });
  await h.wall.advance(0);
  await until("the first ask and the held send", () => hangs.calls.length === 1 && h.sent.length === 2);
  const started = Date.now();
  const keep = setInterval(() => {}, 100); // the bound's own timer is unref'd: hold the loop open while it runs
  const disposed = h.watch.dispose();
  release({ sent: ["telegram:101"] });
  await disposed;
  clearInterval(keep);
  const took = Date.now() - started;
  assert.ok(took < 1_000, `dispose took ${took} ms: it waited on the ask`);
  const records = await h.alertRecords();
  const delivered = records.filter((r) => r.kind === "delivered").map((r) => r.delivery);
  assert.deepEqual(delivered, [{ sent: ["telegram:100"] }, { sent: ["telegram:101"] }], "the held send settled and its record was written before dispose resolved");
  await assert.rejects(readFile(join(deskDir(h.home), WATCH_LEASE_FILE)), "the lease is released");
  assert.equal(h.watch.status().state, "stopped");
});

test("lessons that answer after dispose began send and note nothing", async () => {
  let answer!: (a: AlertLessonsAnswer) => void;
  const slow = lessonsFake(() => new Promise<AlertLessonsAnswer | undefined>((done) => { answer = done; }));
  const h = await moveHarness(nvdaRule("nvda-move", 4), { lessons: slow, deliver: telegram7 });
  await h.wall.advance(0);
  await until("the ask", () => slow.calls.length === 1);
  const disposed = h.watch.dispose();
  answer(ANSWER);
  await disposed;
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(h.sent.length, 1);
  assert.equal(h.notes.length, 1, "the alert's own note alone");
});

test("one block a phoneKey a day: a later alert with the same lessons but other untold ones sends no block and is still noted", async () => {
  const rules = nvdaRule("nvda-move", 4) + nvdaRule("nvda-big", 5);
  const first: AlertLessonsAnswer = { phone: BLOCK, phoneKey: "NVDA:2026-11-30:no-adds", note: NOTE, key: "NVDA:2026-11-30:no-adds|" };
  const second: AlertLessonsAnswer = { ...first, note: `${NOTE}\ncould not be checked on NVDA: x-need needs market`, key: "NVDA:2026-11-30:no-adds|x-need" };
  const fake = lessonsFake(async (_hit, n) => (n === 0 ? first : second));
  const h = await moveHarness(rules, { lessons: fake, deliver: (_t, n) => ({ sent: [`telegram:${100 + n}`] }) });
  await h.wall.advance(0);
  await until("both asks", () => fake.calls.length === 2);
  await until("both notes", () => h.notes.filter((x) => x.kind === "alert" && x.lessons === true).length === 2);
  await until("the post", () => h.posts.length === 1);
  await h.watch.dispose();
  assert.deepEqual(h.sent.map((s) => s.text).filter((t) => t === BLOCK), [BLOCK], "the block went once");
  const notes = h.notes.filter((x) => x.kind === "alert" && x.lessons === true).map((x) => x.kind === "alert" && x.text);
  assert.deepEqual(notes, [first.note, second.note]);
});

test("a block whose own deliver throws: one watch lessons line, nothing noted, not marked, and the pass goes on", async () => {
  const rules = nvdaRule("nvda-move", 4) + nvdaRule("nvda-big", 5);
  const fake = lessonsFake(async () => ANSWER);
  const h = await moveHarness(rules, {
    lessons: fake,
    deliver: (_t, n) => { if (n === 2) throw new Error("the outlet broke"); return { sent: [`telegram:${100 + n}`] }; },
  });
  await h.wall.advance(0);
  await until("both blocks tried", () => h.sent.length === 4);
  await until("the post", () => h.posts.length === 1);
  await until("the second note", () => h.notes.filter((x) => x.kind === "alert" && x.lessons === true).length === 1);
  await h.watch.dispose();
  assert.deepEqual(lessonLines(h), ["gravit-face: desk: watch lessons: the outlet broke"]);
  assert.deepEqual(h.sent.slice(2).map((s) => s.text), [BLOCK, BLOCK], "not marked: the second alert's block went");
  const noted = h.notes.filter((x) => x.kind === "alert" && x.lessons === true).map((x) => x.kind === "alert" && x.alert);
  assert.deepEqual(noted, [fake.calls[1].hit.id], "the thrown block noted nothing");
});

test("a throw while the ask begins costs one line and none of the pass's other sends", async () => {
  const rules = nvdaRule("nvda-move", 4) + nvdaRule("nvda-big", 5);
  const fake = lessonsFake(async () => undefined);
  /* the first send's answer throws the second time it is asked whether it was sent - the ask's own asking, the
   * delivery record's being the first */
  let asked = 0;
  const odd = new Proxy({ sent: ["telegram:100"] }, {
    has: (target, key) => { if (key === "sent" && ++asked === 2) throw new Error("odd answer"); return key in target; },
  });
  const h = await moveHarness(rules, { lessons: fake, deliver: (_t, n) => (n === 0 ? (odd as DeliverResult) : { sent: [`telegram:${100 + n}`] }) });
  await h.wall.advance(0);
  await until("both alerts", () => h.sent.length === 2);
  await until("the post", () => h.posts.length === 1);
  await until("the line", () => lessonLines(h).length === 1);
  await h.watch.dispose();
  assert.deepEqual(lessonLines(h), ["gravit-face: desk: watch lessons: odd answer"]);
  assert.equal(h.sent.length, 2, "the second alert still went");
});

/* ---------- a reply's context with lessons (memory plan 2b, the final wave) ---------- */

/** A harness whose NVDA move alert went as telegram:7 and its lessons block as telegram:101, the note made. */
async function lessonsSentHarness(answer: () => Promise<AlertLessonsAnswer | undefined> = async () => ANSWER): Promise<{ h: Harness; hit: AlertHit }> {
  const fake = lessonsFake(answer);
  const h = await moveHarness(nvdaRule("nvda-move", 4), { lessons: fake, deliver: telegram7 });
  await h.wall.advance(0);
  await until("the ask", () => fake.calls.length === 1);
  await until("the post", () => h.posts.length === 1);
  /* the record goes on the ledger's own append chain, which neither the ask nor the post waits for */
  await until("the alert record", async () => (await h.alertRecords()).some((r) => r.kind === "alert"));
  const hit = (await h.alertRecords()).find((r) => r.kind === "alert") as unknown as AlertHit;
  return { h, hit };
}

test("a reply to the lessons block carries the alert's text as sent, then the lessons note", async () => {
  const { h, hit } = await lessonsSentHarness();
  await until("the lessons note", () => h.notes.length === 2);
  assert.equal(h.sent[1].text, BLOCK);
  assert.equal(h.watch.contextFor("telegram:101"), `${alertText(hit, h.wall.now(), "none")}\n\nlessons:\n${NOTE}`);
  await h.watch.dispose();
});

test("a reply to the alert's own message carries its lessons note after its annotation, or after its text with none", async () => {
  const { h, hit } = await lessonsSentHarness();
  await until("the lessons note", () => h.notes.length === 2);
  const text = alertText(hit, h.wall.now(), "none");
  assert.equal(h.watch.contextFor("telegram:7"), `${text}\n\nlessons:\n${NOTE}`, "no annotation yet");
  await until("the annotation record", async () => (await h.alertRecords()).some((r) => r.kind === "annotation"));
  h.watch.noteAnnotated({ t: new Date(h.wall.now()).toISOString(), kind: "annotated", pass: hit.pass, sessionId: "s", outcome: "ended", sent: ["telegram:900"], text: "It fell on guidance." });
  assert.equal(h.watch.contextFor("telegram:7"), `${text}\n\nannotation:\nIt fell on guidance.\n\nlessons:\n${NOTE}`);
  await h.watch.dispose();
});

test("an alert with no lessons note: a reply to it carries what it did before", async () => {
  const { h, hit } = await lessonsSentHarness(async () => undefined);
  assert.equal(h.watch.contextFor("telegram:7"), alertText(hit, h.wall.now(), "none"));
  assert.equal(h.watch.contextFor("telegram:101"), undefined, "no block went");
  await h.watch.dispose();
});

test("past the watch's memory the block's id answers nothing", async () => {
  const { h } = await lessonsSentHarness();
  await until("the lessons note", () => h.notes.length === 2);
  assert.ok(h.watch.contextFor("telegram:101") !== undefined);
  await h.watch.dispose();
  (h.wall as unknown as { t: number }).t += 48 * 3_600_000 + 1;
  assert.equal(h.watch.contextFor("telegram:101"), undefined);
  assert.equal(h.watch.contextFor("telegram:7"), undefined);
});
