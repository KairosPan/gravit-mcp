// face/tests/report.test.ts
/** The pre-market report (src/report.ts): `builtin:report`'s block - the strategy's status as the memory holds it, its
 * verified levels and one snapshot per market, each print judged on its own market's date - and the report example
 * order, desk/STANDING.report.example.md. Offline: a fake quote source priced from one table per market, and fixtures
 * under tests/tmp/report-<pid>/, removed afterwards. */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import fsPromises, { mkdir, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HttpError } from "../src/http.ts";
import type { MarketQuote, MarketQuoteIdentity, MarketQuotePayload } from "../src/market-quotes.ts";
import type { ProducerInput } from "../src/producer.ts";
import {
  STATUS_NUMBERS_MAX, STATUS_TEXT_MAX, buildReport, previousSessionDate, reportProducer,
  type Report, type StrategyStatusRead,
} from "../src/report.ts";
import { sha256Hex, STANDING_TEXT_MAX_BYTES } from "../src/standing.ts";
import type { Market } from "../src/symbols.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const ROOT = join(HERE, "tmp", `report-${process.pid}`);
const DEMO = join(ROOT, "strategies", "demo");

const ONE_LINE = "NVDA's breakout holds while the semis lead";
/** demo's status as the memory holds it. */
const DEMO_STATUS: StrategyStatusRead = { from: "memory", status: "researching", one_line: ONE_LINE, next: "re-test the stop after the earnings", numbers: { hit_rate: 0.54 } };

/** A reader of the memory answering each strategy from `table`, a name it does not hold `missing`; `asked` records
 * each name it was asked for. */
function memoryStatus(table: Record<string, StrategyStatusRead> = { demo: DEMO_STATUS }) {
  const asked: string[] = [];
  const read = async (name: string): Promise<StrategyStatusRead> => {
    asked.push(name);
    return table[name] ?? { from: "missing", why: `the memory has no strategy named ${name}` };
  };
  return { read, asked };
}

before(async () => {
  await rm(ROOT, { recursive: true, force: true });
  await mkdir(DEMO, { recursive: true });
});
after(() => rm(ROOT, { recursive: true, force: true }));

/* ---------- the fake source ---------- */

/** A quote as the Market's read gives one, `fields` over a priceless default. */
function mq(id: string, fields: Partial<MarketQuote> = {}): MarketQuote {
  const [market, symbol] = id.split(":") as [Market, string];
  return {
    id, market, symbol, price: null, prev_close: null, change: null, change_pct: null, volume: null, as_of: null, received_at: null,
    volume_as_of: null, source: "market", feed: market === "cn" ? "tencent" : "robinhood", basis: "previous_close", quote_status: "live",
    market_status: "unknown", message: "", ...fields,
  };
}

/** A source priced from `table` by id, recording each snapshot's assets; a market in `reject` rejects with its error. */
function fakeSource(table: Record<string, Partial<MarketQuote>>, opts: { reject?: Partial<Record<Market, unknown>>; unavailable?: string } = {}) {
  const calls: MarketQuoteIdentity[][] = [];
  return {
    calls,
    ...(opts.unavailable === undefined ? {} : { unavailable: opts.unavailable }),
    async snapshot(assets: MarketQuoteIdentity[]): Promise<MarketQuotePayload> {
      calls.push(assets);
      const market = assets[0]?.market;
      if (market !== undefined && opts.reject?.[market] !== undefined) throw opts.reject[market];
      return {
        ok: true, generated_at: new Date(0).toISOString(), providers: [],
        quotes: assets.filter((a) => table[a.id] !== undefined).map((a) => mq(a.id, table[a.id])),
      };
    },
  };
}

const NOW = (): number => Date.parse("2026-11-27T13:00:05Z");

const LEVELS = [
  "- symbol: NVDA\n  kind: target\n  price: 180\n  when: cross_up\n  plan: sell a third, raise the stop\n  expires: 2026-12-31\n",
  "- symbol: AAPL\n  kind: buy_zone\n  range: [218, 222]\n  when: enter\n  plan: buy 10 shares\n  source: the October base\n  expires: 2026-12-31\n",
  "- symbol: IBM\n  kind: watch\n  price: 230\n  when: cross_up\n  plan: read the news\n  expires: 2026-12-31\n",
  '- symbol: "600519"\n  kind: stop\n  price: 1400\n  when: cross_down\n  plan: reread the thesis\n  expires: 2026-12-31\n',
].join("");

const TABLE: Record<string, Partial<MarketQuote>> = {
  "us:NVDA": { price: 181.5, prev_close: 178.2, as_of: "2026-11-27T12:58:03Z" },
  "us:AAPL": { price: 236.1, prev_close: 234, as_of: "2026-11-25T20:59:58Z" },
  "us:IBM": { price: 231, prev_close: 229, as_of: "2026-11-24T20:59:58Z" },
  "cn:600519": { price: 1398.5, prev_close: 1420, as_of: "2026-11-27T07:00:03Z" },
};

const levelsOf = (text: string | null) => ({ file: "strategies/demo/levels.yml", sha256: text === null ? "none" : sha256Hex(Buffer.from(text)), text });

const INPUT: ProducerInput = {
  order: "demo-report", firing: "demo-report:2026-11-27", date: "2026-11-27", dir: "strategies/demo", market: "us",
  session: { open: "2026-11-27T14:30:00Z", close: "2026-11-27T18:00:00Z", early: true },
  levels: levelsOf(LEVELS),
};

async function report(deps: Parameters<typeof buildReport>[0], input: ProducerInput = INPUT): Promise<{ out: Awaited<ReturnType<typeof buildReport>>; r: Report; text: string }> {
  const out = await buildReport(deps, input);
  const text = (out as { text: string }).text;
  return { out, r: JSON.parse(text) as Report, text };
}

/* ---------- the block ---------- */

test("buildReport quotes both markets from one snapshot each, each print on its own market's date", async () => {
  const memory = memoryStatus();
  const source = fakeSource(TABLE);
  const { out, r, text } = await report({ quotes: source, now: NOW, strategy: memory.read });
  assert.equal(out.ok, true);
  assert.deepEqual(source.calls.map((c) => c.map((a) => a.id)).sort(), [["cn:600519"], ["us:NVDA", "us:AAPL", "us:IBM"]]);
  assert.deepEqual(r.quotes, [
    { symbol: "NVDA", market: "us", feed: "robinhood", last: 181.5, at: "ROBINHOOD 07:58:03 ET", print: "pre-market", prevClose: 178.2, sinceClosePct: 1.85, status: "live" },
    { symbol: "AAPL", market: "us", feed: "robinhood", last: 236.1, at: "ROBINHOOD 2026-11-25 15:59:58 ET", print: "close", prevClose: null, sinceClosePct: null, status: "live" },
    { symbol: "IBM", market: "us", feed: "robinhood", last: 231, at: "ROBINHOOD 2026-11-24 15:59:58 ET", print: "earlier", prevClose: null, sinceClosePct: null, status: "live" },
    { symbol: "600519", market: "cn", feed: "tencent", last: 1398.5, at: "TENCENT 15:00:03 Beijing", print: "session", prevClose: 1420, sinceClosePct: -1.51, status: "live" },
  ]);
  assert.deepEqual(r.levels.rows.map((row) => [row.symbol, row.market, row.distancePct, row.closeDistancePct, row.crossedSinceClose]), [
    ["NVDA", "us", -0.83, 1.01, true], ["AAPL", "us", -5.97, -5.97, null], ["IBM", "us", -0.43, null, null], ["600519", "cn", 0.11, -1.41, true],
  ]);
  assert.deepEqual(r.levels.rows[1], {
    symbol: "AAPL", market: "us", kind: "buy_zone", range: [218, 222], when: "enter", plan: "buy 10 shares", source: "the October base", expires: "2026-12-31",
    distancePct: -5.97, closeDistancePct: -5.97, crossedSinceClose: null,
  });
  assert.equal(r.takenAt, "08:00:05 ET");
  assert.deepEqual(r.session, { open: "09:30 ET", close: "13:00 ET", early: true });
  assert.equal(r.market, "us");
  assert.equal(r.strategy, "strategies/demo");
  assert.equal(r.date, "2026-11-27");
  assert.equal(r.statusFrom, "memory");
  assert.equal(r.statusWhy, undefined);
  assert.deepEqual(r.status, { status: "researching", one_line: ONE_LINE, next: "re-test the stop after the earnings", numbers: { hit_rate: "0.54" } });
  assert.deepEqual(memory.asked, ["demo"], "the strategy is the firing's folder's name");
  assert.equal("screen" in r, false);
  assert.equal(r.quotesError, undefined);
  assert.doesNotMatch(text, /Account/);

  const cn = await report({ quotes: fakeSource(TABLE), now: NOW }, {
    ...INPUT, market: "cn", session: { open: "2026-11-27T01:30:00Z", close: "2026-11-27T07:00:00Z", early: false },
  });
  assert.deepEqual(cn.r.session, { open: "09:30 Beijing (20:30 ET)", close: "15:00 Beijing (02:00 ET)", early: false });
  assert.equal(cn.r.market, "cn");
  assert.deepEqual(cn.r.quotes.map((q) => q.print), ["pre-market", "close", "earlier", "session"], "each print on its own market, whatever the order's");

  const noMarket: ProducerInput = { ...INPUT };
  delete noMarket.market;
  assert.equal((await report({ quotes: fakeSource(TABLE), now: NOW }, noMarket)).r.market, "us", "absent is us");
});

test("a stale print is never pre-market or session, an unreadable time is no print, and a closed market date judges the close", async () => {
  const table: Record<string, Partial<MarketQuote>> = {
    ...TABLE,
    "us:NVDA": { ...TABLE["us:NVDA"], quote_status: "stale" },
    "us:AAPL": { price: 236.1, prev_close: 234, as_of: "not a time" },
  };
  const { r } = await report({ quotes: fakeSource(table), now: NOW });
  assert.deepEqual(r.quotes[0], { symbol: "NVDA", market: "us", feed: "robinhood", last: 181.5, at: "ROBINHOOD 07:58:03 ET", print: "earlier", prevClose: null, sinceClosePct: null, status: "stale" });
  assert.deepEqual(r.quotes[1], { symbol: "AAPL", market: "us", feed: "robinhood", last: null, at: null, print: "none", prevClose: null, sinceClosePct: null, status: "live" });
  /* Saturday 2026-11-28 in both markets: Friday's prints are the close */
  const sat = (): number => Date.parse("2026-11-28T15:00:00Z");
  const weekend = await report({ quotes: fakeSource({ "us:NVDA": { price: 181.5, prev_close: 178.2, as_of: "2026-11-27T17:59:58Z" }, "cn:600519": TABLE["cn:600519"] }), now: sat },
    { ...INPUT, date: "2026-11-28" });
  assert.deepEqual(weekend.r.quotes.map((q) => [q.symbol, q.print]), [["NVDA", "close"], ["AAPL", "none"], ["IBM", "none"], ["600519", "close"]]);
});

test("the report carries no screen", async () => {
  const dir = "strategies/cn-old";
  const run = join(ROOT, dir, "analysis", "20261127T081000Z-000000a1");
  await mkdir(run, { recursive: true });
  await writeFile(join(run, "run.json"), JSON.stringify({ kind: "market", session: "2026-11-27", sealed_at: "2026-11-27T08:10:00Z", artifacts: ["environment"] }));
  const { out, r, text } = await report({ quotes: fakeSource(TABLE), now: NOW, strategy: memoryStatus({ "cn-old": DEMO_STATUS }).read }, {
    ...INPUT, dir, market: "cn", session: { open: "2026-11-27T01:30:00Z", close: "2026-11-27T07:00:00Z", early: false },
    levels: { ...levelsOf(LEVELS), file: `${dir}/levels.yml` },
  });
  assert.equal(out.ok, true);
  assert.equal("screen" in r, false);
  assert.doesNotMatch(text, /screen|Lunhui|analysis/i);
});

test("previousSessionDate walks back over weekends and holidays, and refuses past the XSHG table", () => {
  assert.equal(previousSessionDate("cn", "2026-10-08"), "2026-09-30");
  assert.equal(previousSessionDate("us", "2026-11-30"), "2026-11-27");
  assert.equal(previousSessionDate("us", "2026-11-27"), "2026-11-25");
  assert.equal(previousSessionDate("cn", "2026-11-30"), "2026-11-27");
  assert.deepEqual(previousSessionDate("cn", "2027-01-04"), { error: "the A-share calendar does not cover 2027-01-03" });
  assert.deepEqual(previousSessionDate("cn", "2026-01-01"), { error: "the A-share calendar does not cover 2025-12-31" });
});

/** A status the memory holds with a 5,000-character one_line and next and 25 numbers. */
const FULL_STATUS: StrategyStatusRead = {
  from: "memory", status: "researching", one_line: "o".repeat(5_000), next: "n".repeat(5_000),
  numbers: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`k${i}`, i])),
};

test("the report's status is the memory's: statusFrom memory, the fields clipped as before", async () => {
  const { r, out } = await report({ quotes: fakeSource(TABLE), now: NOW, strategy: memoryStatus({ demo: FULL_STATUS }).read });
  assert.equal(out.ok, true);
  assert.equal(r.statusFrom, "memory");
  assert.equal(r.status.status, "researching");
  assert.equal([...(r.status.one_line ?? "")].length, STATUS_TEXT_MAX);
  assert.equal(r.status.one_line, `${"o".repeat(STATUS_TEXT_MAX - 1)}…`);
  assert.equal(r.status.next, `${"n".repeat(STATUS_TEXT_MAX - 1)}…`);
  assert.equal(Object.keys(r.status.numbers ?? {}).length, STATUS_NUMBERS_MAX + 1);
  assert.equal(r.status.numbers?.["…"], "5 more");
  assert.equal(r.status.numbers?.k19, "19");
  assert.equal(r.status.numbers?.k20, undefined);

  const bare = await report({ quotes: fakeSource(TABLE), now: NOW, strategy: memoryStatus({ demo: { from: "memory", status: "idea", one_line: null, next: null, numbers: {} } }).read });
  assert.deepEqual(bare.r.status, { status: "idea", numbers: {} }, "a null one_line and next are left out");
});

test("a retired strategy reads as the memory holds it: statusFrom memory, status retired", async () => {
  const retired: StrategyStatusRead = { from: "memory", status: "retired", one_line: "retired after the falsification hit", next: null, numbers: {} };
  const { r, out } = await report({ quotes: fakeSource(TABLE), now: NOW, strategy: memoryStatus({ demo: retired }).read });
  assert.equal(out.ok, true);
  assert.equal(r.statusFrom, "memory");
  assert.equal("statusWhy" in r, false);
  assert.deepEqual(r.status, { status: "retired", one_line: "retired after the falsification hit", numbers: {} });
});

test("the block's keys, in order", async () => {
  const { r } = await report({ quotes: fakeSource(TABLE), now: NOW, strategy: memoryStatus().read });
  assert.deepEqual(Object.keys(r), ["strategy", "market", "date", "takenAt", "session", "statusFrom", "status", "quotes", "levels"]);
  const missing = await report({ quotes: fakeSource(TABLE), now: NOW, strategy: memoryStatus({}).read });
  assert.deepEqual(Object.keys(missing.r), ["strategy", "market", "date", "takenAt", "session", "statusFrom", "statusWhy", "status", "quotes", "levels"]);
});

test("a full levels file with a 5,000-character next keeps the status inside the cap", async () => {
  const dir = "strategies/full";
  await mkdir(join(ROOT, dir), { recursive: true });
  const levels = Array.from({ length: 40 }, (_, i) =>
    `- symbol: NVDA\n  kind: watch\n  price: ${100 + i}\n  when: cross_up\n  plan: ${"p".repeat(300)}\n  source: ${"s".repeat(200)}\n  expires: 2026-12-31\n`).join("");
  const { r, text } = await report({ quotes: fakeSource(TABLE), now: NOW, strategy: memoryStatus({ full: FULL_STATUS }).read },
    { ...INPUT, dir, levels: { ...levelsOf(levels), file: `${dir}/levels.yml` } });
  assert.deepEqual(Object.keys(r), ["strategy", "market", "date", "takenAt", "session", "statusFrom", "status", "quotes", "levels"]);
  assert.ok(text.slice(0, 32_768).includes('"status":{"status":'));
  assert.equal(r.status.next?.length, STATUS_TEXT_MAX);
  assert.ok(r.status.next?.endsWith("…"));
  assert.equal(Object.keys(r.status.numbers ?? {}).length, STATUS_NUMBERS_MAX + 1);
  assert.equal(r.status.numbers?.["…"], "5 more");
  assert.equal(r.status.numbers?.k19, "19");
  assert.equal(r.levels.rows.length, 40);
});

test("an unavailable source says so; a rejected market stands alone; a strategy with no levels calls no source", async () => {
  const unwired = fakeSource(TABLE, { unavailable: "no Market read is wired" });
  const u = await report({ quotes: unwired, now: NOW });
  assert.deepEqual({ ok: u.out.ok, error: (u.out as { error?: string }).error }, { ok: false, error: "quotes unavailable: no Market read is wired" });
  assert.equal(unwired.calls.length, 0);
  assert.equal(u.r.quotesError, "quotes unavailable: no Market read is wired");
  assert.ok(u.r.quotes.every((q) => q.last === null && q.print === "none" && q.status === "unavailable" && q.feed === ""));
  assert.ok(u.r.levels.rows.every((row) => row.distancePct === null && row.closeDistancePct === null && row.crossedSinceClose === null));

  const cnBusy = await report({ quotes: fakeSource(TABLE, { reject: { cn: new HttpError(429, "busy") } }), now: NOW });
  assert.equal(cnBusy.out.ok, true);
  assert.equal(cnBusy.r.quotesError, "A-share quotes unavailable: busy");
  assert.deepEqual(cnBusy.r.quotes[3], { symbol: "600519", market: "cn", feed: "", last: null, at: null, print: "none", prevClose: null, sinceClosePct: null, status: "unavailable" });
  assert.equal(cnBusy.r.quotes[0].last, 181.5);

  const usDown = await report({ quotes: fakeSource(TABLE, { reject: { us: new Error("the Account is not reachable") } }), now: NOW });
  assert.equal(usDown.out.ok, true);
  assert.equal(usDown.r.quotesError, "US quotes unavailable: the Account is not reachable");
  assert.equal(usDown.r.quotes[3].last, 1398.5);

  const both = await report({ quotes: fakeSource(TABLE, { reject: { us: new HttpError(429, "x"), cn: new Error("timed out") } }), now: NOW });
  assert.deepEqual({ ok: both.out.ok, error: (both.out as { error?: string }).error },
    { ok: false, error: "US quotes unavailable: busy; A-share quotes unavailable: timed out" });

  const priceless = await report({ quotes: fakeSource({ "us:NVDA": { quote_status: "unavailable" } }), now: NOW });
  assert.deepEqual({ ok: priceless.out.ok, error: (priceless.out as { error?: string }).error },
    { ok: false, error: "quotes unavailable: the Market's read has no price for any symbol" });
  assert.equal(priceless.r.quotesError, "quotes unavailable: the Market's read has no price for any symbol");
  assert.deepEqual(priceless.r.quotes[0], { symbol: "NVDA", market: "us", feed: "robinhood", last: null, at: null, print: "none", prevClose: null, sinceClosePct: null, status: "unavailable" });
  assert.deepEqual(priceless.r.quotes[1], { symbol: "AAPL", market: "us", feed: "", last: null, at: null, print: "none", prevClose: null, sinceClosePct: null, status: "unavailable" });

  const quiet = fakeSource(TABLE);
  const none = await report({ quotes: quiet, now: NOW }, { ...INPUT, levels: levelsOf(null) });
  assert.equal(none.out.ok, true);
  assert.equal(quiet.calls.length, 0);
  assert.deepEqual(none.r.quotes, []);
  assert.deepEqual(none.r.levels, { file: "strategies/demo/levels.yml", rows: [], refusals: [], missing: true });
});

test("a strategy the memory does not know is missing; no reader is not connected; a failed read is unreadable", async () => {
  const cases: Array<[string, Parameters<typeof buildReport>[0]["strategy"], string, string]> = [
    ["missing", memoryStatus({}).read, "missing", "the memory has no strategy named demo"],
    ["no reader", undefined, "not connected", "the report has no handle on the memory"],
    ["not connected", async () => ({ from: "not connected", why: "the memory is off" }), "not connected", "the memory is off"],
    ["late", async () => ({ from: "unreadable", why: "the memory did not answer in time" }), "unreadable", "the memory did not answer in time"],
    ["a reader that throws", async () => { throw new Error("EACCES: permission denied, open '/somewhere/.gravit-memory/ledger.jsonl'"); }, "unreadable", "the memory could not be read"],
  ];
  for (const [label, strategy, from, why] of cases) {
    const { out, r, text } = await report({ quotes: fakeSource(TABLE), now: NOW, ...(strategy === undefined ? {} : { strategy }) });
    assert.equal(out.ok, true, `${label}: the report stands`);
    assert.deepEqual([r.statusFrom, r.statusWhy, r.status], [from, why, {}], label);
    assert.equal(r.quotes[0].last, 181.5, `${label}: the quotes are read all the same`);
    assert.doesNotMatch(text, /somewhere|EACCES/, `${label}: no library message, no path`);
  }
});

test("status.yaml is no longer read: a file in the folder changes nothing", async (t) => {
  const dir = join(ROOT, "strategies", "st-file");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "status.yaml"), "status: validated\none_line: from the file\n");
  const original = fsPromises.readFile;
  const read: string[] = [];
  t.mock.method(fsPromises, "readFile", async (...args: unknown[]) => {
    read.push(String(args[0]));
    return (original as (...a: unknown[]) => Promise<unknown>)(...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const memory = memoryStatus();
  const { r } = await report({ quotes: fakeSource(TABLE), now: NOW, strategy: memory.read }, { ...INPUT, dir: "strategies/st-file", levels: levelsOf(null) });
  assert.deepEqual([r.statusFrom, r.statusWhy, r.status], ["missing", "the memory has no strategy named st-file", {}]);
  assert.deepEqual(memory.asked, ["st-file"]);
  assert.deepEqual(read.filter((path) => path.endsWith("status.yaml")), []);
});

test("refused and expired levels are listed, not quoted", async () => {
  const text = `${LEVELS}- symbol: NVDA\n  kind: stop\n  price: 168\n  when: cross_down\n  plan: sell\n  expires: 2026-11-26\n- symbol: NVDA\n  kind: stop\n  price: 160\n  when: cross_down\n  expires: 2026-12-31\n`;
  const { r } = await report({ quotes: fakeSource(TABLE), now: NOW }, { ...INPUT, levels: levelsOf(text) });
  assert.equal(r.levels.rows.length, 4);
  assert.deepEqual(r.levels.refusals.map((x) => [x.index, x.symbol, x.reason]), [
    [4, "NVDA", "expired 2026-11-26"], [5, "NVDA", "a level without a plan is refused: write what to do when it is reached"],
  ]);
  const bad = await report({ quotes: fakeSource(TABLE), now: NOW }, { ...INPUT, levels: levelsOf("{ not a list") });
  assert.match(bad.r.levels.error ?? "", /^strategies\/demo\/levels\.yml is not YAML/);
  assert.deepEqual(bad.r.quotes, []);
});

test("the report reads the verified bytes, never the file, and refuses what is not its own", async () => {
  await writeFile(join(DEMO, "levels.yml"), "- symbol: MSFT\n  kind: watch\n  price: 400\n  when: cross_up\n  plan: x\n  expires: 2026-12-31\n");
  const source = fakeSource(TABLE);
  const { r } = await report({ quotes: source, now: NOW });
  assert.deepEqual(r.levels.rows.map((row) => row.symbol), ["NVDA", "AAPL", "IBM", "600519"]);
  assert.doesNotMatch(JSON.stringify(source.calls), /MSFT/);
  const noLevels: ProducerInput = { ...INPUT };
  delete noLevels.levels;
  assert.deepEqual(await buildReport({ quotes: source, now: NOW }, noLevels), { ok: false, error: "the firing carried no verified levels.yml" });
  for (const dir of ["desk", "strategies/_template", "strategies/../desk", "elsewhere/demo"]) {
    assert.deepEqual(await buildReport({ quotes: source, now: NOW }, { ...INPUT, dir }), { ok: false, error: "builtin:report runs only in strategies/<name>" }, dir);
  }
});

test("reportProducer stops at its signal and never rejects", async () => {
  const gone = new AbortController();
  gone.abort(new Error("the deadline"));
  assert.deepEqual(await reportProducer({ quotes: fakeSource(TABLE), now: NOW })(INPUT, gone.signal), { ok: false, error: "stopped: the deadline" });
  const hanging = { snapshot: () => new Promise<MarketQuotePayload>(() => {}) };
  const live = new AbortController();
  const pending = reportProducer({ quotes: hanging, now: NOW })(INPUT, live.signal);
  setTimeout(() => live.abort(new Error("dispose")), 20);
  assert.deepEqual(await pending, { ok: false, error: "stopped: dispose" });
  const ok = await reportProducer({ quotes: fakeSource(TABLE), now: NOW })(INPUT, new AbortController().signal);
  assert.equal(ok.ok, true);
  const thrower = { get unavailable(): string { throw new Error("boom"); }, snapshot: () => Promise.reject(new Error("never")) };
  assert.deepEqual(await reportProducer({ quotes: thrower, now: NOW })(INPUT, new AbortController().signal), { ok: false, error: "the report failed: boom" });
});

/* ---------- the report example ---------- */

test("the report example STANDING.md is the pre-market order, the strategy first", () => {
  const bytes = readFileSync(join(REPO, "desk", "STANDING.report.example.md"));
  assert.ok(bytes.length <= STANDING_TEXT_MAX_BYTES);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  for (const phrase of ["before the open", "broker app", "desk_quotes", "1,500 characters", "crossedSinceClose", "sinceClosePct", "no print since",
    "ROBINHOOD 07:58:03 ET, TENCENT 15:00:03 Beijing", "Never recommend a trade", "reports/<date>-premarket.md", "nothing else to report",
    "closeDistancePct", "with its feed and time", "status, levels and prices"]) assert.ok(text.includes(phrase), phrase);
  assert.match(text, /\n1\. The strategy:/);
  assert.ok(text.indexOf("1. The strategy") < text.indexOf("2. Levels") && text.indexOf("2. Levels") < text.indexOf("3. Whatever"));
  assert.doesNotMatch(text, /screen/i);
  assert.doesNotMatch(text, /Account/);
});
