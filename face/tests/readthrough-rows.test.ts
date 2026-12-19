import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as serviceRow from "../plugins/readthrough/service-row.mjs";
import * as toolRow from "../plugins/readthrough/tool-row.mjs";
import { ReadThroughError } from "../plugins/readthrough/lib/errors.mjs";
import { ID_RE, createRecord } from "../plugins/readthrough/lib/record.mjs";

const AT = "2026-11-09T09:03:10.000Z";          // 04:03 ET, Monday
/** Monday's session began at 04:00 ET: a print before it is not the reaction to a pre-market alert's event. */
const MONDAY_04 = "2026-11-09T09:00:00.000Z";
const code = (c: string) => (e: unknown) => e instanceof ReadThroughError && e.code === c;
const ARGS = {
  symbol: "NVDA", basis: "company", event: "董事会对 CEO 启动独立调查", sources: ["NVIDIA newsroom 11-08 18:00 ET"], logic: "供应不确定 → 客户找备选",
  peers: [{ symbol: "AMD", reason: "数据中心 GPU 的直接替代" }], counter: "调查针对个人", certainty: "medium",
};
const RUN = { pass: "p-1", asks: [{ symbol: "NVDA", ref: "2026-11-06", since: MONDAY_04 }] };
/** A print a minute after the direction was given (`AT`): the "now" a later line measures to. */
const LATER = "2026-11-09T09:04:10.000Z";

/** A mounted, wired service over a scratch record - or over `dir`, an earlier one's, as after a restart; `rows` are
 * the prices by symbol, `state.now` the service's clock and `state.desk` the desk's symbols, each changeable between
 * calls. */
async function mounted(t: { after(fn: () => Promise<unknown>): unknown }, wire = true, dir?: string) {
  const recordDir = dir ?? join(await mkdtemp(join(tmpdir(), "readthrough-rows-")), "readthrough");
  if (dir === undefined) t.after(() => rm(join(recordDir, ".."), { recursive: true, force: true }));
  const state = { on: true, fail: undefined as string | undefined, now: AT, desk: ["CRWV", "SPY"] };
  const service = serviceRow.createReadThrough({ recordDir, universe: ["NVDA", "AMD", "AVGO", "INTC"], now: () => new Date(state.now) }) as any;
  const rows: Record<string, { price: number | null; changePct: number | null; feed?: string; asOf?: string | null }> = {
    NVDA: { price: 173.07, changePct: -7.27 }, AMD: { price: 473.39, changePct: 5.42 }, SPY: { price: 740, changePct: -0.4 }, CRWV: { price: 90, changePct: 1 },
  };
  const asked: string[][] = [];
  if (wire) service.wire({
    prices: async (symbols: string[]) => {
      asked.push(symbols);
      if (state.fail !== undefined) throw new Error(state.fail);
      return symbols.map((symbol) => ({ symbol, price: null, changePct: null, feed: "robinhood", asOf: AT, ...(rows[symbol] as Partial<(typeof rows)[string]> | undefined) }));
    },
    deskSymbols: async () => state.desk, usSessionOn: () => state.on,
  });
  return { service, rows, asked, state, recordDir };
}
test("the service needs an absolute record directory, and refuses until wired", async (t) => {
  assert.throws(() => serviceRow.createReadThrough({ recordDir: "relative" }), /read-through: recordDir must be an absolute path/);
  const { service } = await mounted(t, false);
  assert.equal(service.ready(), false);
  await assert.rejects(service.propose(ARGS, { sessionId: "s-task", desk: false }), code("NOT_READY"));   // Review Focus 5
});

test("under an alert: the call is priced, recorded and kept for the run's close", async (t) => {
  const { service, asked, recordDir } = await mounted(t);
  service.open("s-1", RUN);
  const { id, block } = await service.propose(ARGS, { sessionId: "s-1", desk: true });
  assert.match(id, ID_RE);
  assert.deepEqual(asked, [["NVDA", "AMD", "SPY"]]);
  assert.equal(block.split("\n")[3], "· 盘面：NVDA −7.3% · AMD +5.4% · SPY −0.4%（ROBINHOOD 04:03 ET）");
  assert.equal(block.includes("· 事件："), false, "the reason above the block names the event");
  assert.equal(await service.given("NVDA", "2026-11-06"), false, "not given until the record says it was sent");
  const [line] = (await createRecord(recordDir).all()) as any[];
  assert.deepEqual([line.kind, line.id, line.t], ["direction", id, AT]);
  assert.deepEqual(line.caller, { kind: "annotation", pass: "p-1", sessionId: "s-1", ref: "2026-11-06" });
  assert.deepEqual([line.stricken.changePct, line.peers[0].price, line.peers[0].traded, line.spy.symbol, line.shut], [-7.27, 473.39, true, "SPY", false]);
  assert.deepEqual(service.close("s-other"), [], "another run gets none of it");
  assert.deepEqual(service.close("s-1"), [{ id, text: block }]);
  assert.deepEqual(service.close("s-1"), [], "a run is forgotten once closed");
});

test("a run's refusals: another company, the same event twice, a desk agent with no run, no tape", async (t) => {
  const { service, rows, recordDir } = await mounted(t);
  await assert.rejects(service.propose(ARGS, { sessionId: "s-brief", desk: true }), code("ALERT_ONLY"));
  service.open("s-1", RUN);
  await assert.rejects(service.propose({ ...ARGS, symbol: "INTC" }, { sessionId: "s-1", desk: true }), code("NOT_ALERTED"));
  rows.NVDA = { price: 173.07, changePct: null };
  await assert.rejects(service.propose(ARGS, { sessionId: "s-1", desk: true }), code("NO_TAPE"));
  rows.NVDA = { price: 173.07, changePct: -7.27 };
  const { id } = await service.propose(ARGS, { sessionId: "s-1", desk: true });
  await assert.rejects(service.propose(ARGS, { sessionId: "s-1", desk: true }), code("ALREADY_GIVEN"), "the same run: caught in memory");
  service.close("s-1");
  await service.sent([id], true);
  service.open("s-2", RUN);   // a later alert's run, the same reference close
  await assert.rejects(service.propose(ARGS, { sessionId: "s-2", desk: true }), code("ALREADY_GIVEN"));
});

test("across a restart: a bare direction line is not given; one marked sent is", async (t) => {   // final review I2
  const { service, recordDir } = await mounted(t);
  service.open("s-1", RUN);
  await service.propose(ARGS, { sessionId: "s-1", desk: true });   // the face stops before the reply goes out
  const again = await mounted(t, true, recordDir);   // the face restarted: a new service over the same record
  assert.equal(await again.service.given("NVDA", "2026-11-06"), false);
  assert.deepEqual(await again.service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), []);
  again.service.open("s-2", RUN);
  const { id } = await again.service.propose(ARGS, { sessionId: "s-2", desk: true });
  assert.match(id, ID_RE, "a new run's call is accepted");
  again.service.close("s-2");
  await again.service.sent([id], true);
  const third = await mounted(t, true, recordDir);
  third.rows.AMD = { price: 473.39, changePct: 5.42, asOf: LATER };
  assert.equal(await third.service.given("NVDA", "2026-11-06"), true);
  third.service.open("s-3", RUN);
  await assert.rejects(third.service.propose(ARGS, { sessionId: "s-3", desk: true }), code("ALREADY_GIVEN"));
  assert.deepEqual(await third.service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), ["推演（04:03 ET 已给）：做多 AMD，此后 0.0%"]);
});

test("a block that cannot be rendered records nothing", async (t) => {   // final review I2
  const { service, rows, recordDir } = await mounted(t);
  rows.AMD = { price: 473.39, changePct: 5.42, asOf: "not a time" };
  await assert.rejects(service.propose(ARGS, { sessionId: "s-task", desk: false }), RangeError);
  assert.deepEqual(await createRecord(recordDir).all(), []);
});

test("an index fund is never the company: refused in a run and in a task", async (t) => {   // final review I3
  const { service } = await mounted(t);
  service.open("s-1", { pass: "p-1", asks: [{ symbol: "SPY", ref: "2026-11-06", since: MONDAY_04 }] });
  for (const caller of [{ sessionId: "s-1", desk: true }, { sessionId: "s-task", desk: false }]) {
    await assert.rejects(service.propose({ ...ARGS, symbol: "SPY" }, caller), (e: unknown) => code("INVALID")(e)
      && (e as Error).message === "INVALID symbol: SPY is an index fund, not a company; a direction is for one company's own event");
  }
  await assert.rejects(service.propose({ ...ARGS, symbol: "qqq" }, { sessionId: "s-task", desk: false }), code("INVALID"));
});

test("two calls arriving together for one company: one is accepted", async (t) => {   // Review Focus 1
  const { service } = await mounted(t);
  service.open("s-1", RUN);
  const both = await Promise.allSettled([service.propose(ARGS, { sessionId: "s-1", desk: true }), service.propose(ARGS, { sessionId: "s-1", desk: true })]);
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(service.close("s-1").length, 1);
});

test("the fence: the list, the desk's symbols, never SPY, QQQ or the company itself; the refusal names the symbol", async (t) => {
  const { service } = await mounted(t);
  const task = { sessionId: "s-task", desk: false };
  await service.propose({ ...ARGS, peers: [{ symbol: "CRWV", reason: "in the desk's files" }] }, task);
  for (const symbol of ["NBIS", "SPY", "QQQ"]) {
    await assert.rejects(service.propose({ ...ARGS, peers: [{ symbol, reason: "r" }] }, task),
      (e: unknown) => code("OUTSIDE_FENCE")(e) && (e as Error).message.includes(`${symbol} is not a name`));
  }
});

test("a rival's print from before its event's session began, or with no change, reads 未成交 and stays", async (t) => {   // Review Focus 2, final review I1
  const { service, rows } = await mounted(t);
  rows.AMD = { price: 449.04, changePct: 0.2, asOf: "2026-11-07T00:58:00.000Z" };   // Friday 19:58 ET, after its close but before the weekend's event
  rows.SPY = { price: 740, changePct: null };
  service.open("s-1", RUN);
  const { block } = await service.propose(ARGS, { sessionId: "s-1", desk: true });
  assert.equal(block.split("\n")[3], "· 盘面：NVDA −7.3%（ROBINHOOD 04:03 ET） · AMD 未成交 · SPY 未成交");
});

test("after an after-hours alert, a rival's closing-cross print reads 未成交; one a second past since counts", async (t) => {   // final review I1
  const { service, rows, state } = await mounted(t);
  state.now = "2026-11-09T21:30:00.000Z";   // 16:30 ET
  const since = "2026-11-09T21:01:00.000Z";  // the close plus the closing cross's minute
  rows.NVDA = { price: 160, changePct: -7.5, asOf: "2026-11-09T21:29:00.000Z" };
  rows.AMD = { price: 480, changePct: 6.1, asOf: "2026-11-09T21:00:03.000Z" };   // the closing cross: the whole day's change
  rows.SPY = { price: 740, changePct: -0.4, asOf: "2026-11-09T21:01:01.000Z" };
  service.open("s-1", { pass: "p-1", asks: [{ symbol: "NVDA", ref: "2026-11-09", since }] });
  const { block } = await service.propose(ARGS, { sessionId: "s-1", desk: true });
  assert.equal(block.split("\n")[3], "· 盘面：NVDA −7.5%（ROBINHOOD 16:29 ET） · AMD 未成交 · SPY −0.4%（ROBINHOOD 16:01 ET）");
});

test("a print exactly at since counts", async (t) => {   // second fix
  const { service, rows } = await mounted(t);
  rows.AMD = { price: 473.39, changePct: 5.42, asOf: MONDAY_04 };
  service.open("s-1", RUN);
  const { block } = await service.propose(ARGS, { sessionId: "s-1", desk: true });
  assert.equal(block.split("\n")[3], "· 盘面：NVDA −7.3%（ROBINHOOD 04:03 ET） · AMD +5.4%（ROBINHOOD 04:00 ET） · SPY −0.4%（ROBINHOOD 04:03 ET）");
});

test("a task's tape dates a print of an earlier day", async (t) => {   // final review I1
  const { service, rows } = await mounted(t);
  rows.AMD = { price: 473.39, changePct: 5.42, asOf: "2026-11-07T00:58:00.000Z" };   // Friday 19:58 ET
  const { block } = await service.propose(ARGS, { sessionId: "s-task", desk: false });
  assert.equal(block.split("\n")[4], "· 盘面：NVDA −7.3%（ROBINHOOD 04:03 ET） · AMD +5.4%（ROBINHOOD 11-06 19:58 ET） · SPY −0.4%（ROBINHOOD 04:03 ET）");
});

test("a task: no run needed, the two extra lines, a shut market said, and no event opened", async (t) => {
  const { service, state } = await mounted(t);
  state.on = false;
  const { block } = await service.propose(ARGS, { sessionId: "s-task", desk: false });
  const lines = block.split("\n");
  assert.deepEqual([lines[1], lines[4], lines.at(-1)], ["· 事件：董事会对 CEO 启动独立调查", "· 盘面：休市，事件之后还没有成交", "来源：NVIDIA newsroom 11-08 18:00 ET"]);
  assert.equal(await service.given("NVDA", "2026-11-06"), false);
  assert.equal((await service.propose(ARGS, { sessionId: "s-task", desk: false })).block, block, "a task may ask again");
});

test("the Market down is a refusal by name, and nothing is recorded", async (t) => {   // Review Focus 5
  const { service, state } = await mounted(t);
  state.fail = "the Market read did not answer";
  service.open("s-1", RUN);
  await assert.rejects(service.propose(ARGS, { sessionId: "s-1", desk: true }),
    (e: unknown) => code("NOT_READY")(e) && (e as Error).message.includes("the Market read did not answer"));
  assert.equal(await service.given("NVDA", "2026-11-06"), false);
});

test("later re-prices a recorded direction; a no-direction, an unknown event and a failed read give no line", async (t) => {
  const { service, rows, state } = await mounted(t);
  service.open("s-1", RUN);
  const { id } = await service.propose(ARGS, { sessionId: "s-1", desk: true });
  await service.sent([id], true);
  rows.AMD = { price: 502.8, changePct: 12, asOf: LATER };
  assert.deepEqual(await service.later([{ symbol: "NVDA", ref: "2026-11-06" }, { symbol: "INTC", ref: "2026-11-06" }]), ["推演（04:03 ET 已给）：做多 AMD，此后 +6.2%"]);
  state.now = "2026-11-10T15:00:00.000Z";   // the next day
  assert.deepEqual(await service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), ["推演（11-09 04:03 ET 已给）：做多 AMD，此后 +6.2%"]);
  state.fail = "down";
  assert.deepEqual(await service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), []);
});

test("later measures only from a print the block showed traded, to a print later than the direction", async (t) => {   // second fix N2
  const { service, rows } = await mounted(t);
  rows.AMD = { price: 449.04, changePct: 0.2, asOf: "2026-11-07T00:58:00.000Z" };   // Friday's print: the block read AMD 未成交
  service.open("s-1", RUN);
  const { id, block } = await service.propose(ARGS, { sessionId: "s-1", desk: true });
  assert.ok(block.includes("AMD 未成交"));
  await service.sent([id], true);
  rows.AMD = { price: 473.39, changePct: 5.42, asOf: LATER };
  assert.deepEqual(await service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), ["推演（04:03 ET 已给）：做多 AMD"], "no 此后 from a print never traded");

  const old = await mounted(t);
  old.service.open("s-1", RUN);
  const given = await old.service.propose(ARGS, { sessionId: "s-1", desk: true });
  await old.service.sent([given.id], true);
  old.rows.AMD = { price: 502.8, changePct: 12, asOf: "2026-11-09T09:02:00.000Z" };   // past since, but before the direction
  assert.deepEqual(await old.service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), ["推演（04:03 ET 已给）：做多 AMD"], "no figure from a print older than the direction");
  old.rows.AMD = { price: 502.8, changePct: 12, asOf: AT };
  assert.deepEqual(await old.service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), ["推演（04:03 ET 已给）：做多 AMD"], "nor from one of its own instant");
  old.rows.AMD = { price: 502.8, changePct: 12, asOf: null };
  assert.deepEqual(await old.service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), ["推演（04:03 ET 已给）：做多 AMD"], "nor from one with no time");
  old.rows.AMD = { price: 502.8, changePct: 12, asOf: LATER };
  assert.deepEqual(await old.service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), ["推演（04:03 ET 已给）：做多 AMD，此后 +6.2%"]);
});

test("later compares the instants as times, not as text", async (t) => {   // second fix N2, round 2
  const { service, rows } = await mounted(t);
  service.open("s-1", RUN);
  const { id } = await service.propose(ARGS, { sessionId: "s-1", desk: true });   // given at AT, 09:03:10.000Z
  await service.sent([id], true);
  const event = [{ symbol: "NVDA", ref: "2026-11-06" }];
  for (const asOf of ["2026-11-09T10:03:00+01:00", "2026-11-09T09:03:10Z"]) {   // before, and at, the direction; each sorts after it as text
    rows.AMD = { price: 502.8, changePct: 12, asOf };
    assert.deepEqual(await service.later(event), ["推演（04:03 ET 已给）：做多 AMD"], asOf);
  }
  rows.AMD = { price: 502.8, changePct: 12, asOf: "2026-11-09T04:03:11-05:00" };   // a second after it, sorting before it as text
  assert.deepEqual(await service.later(event), ["推演（04:03 ET 已给）：做多 AMD，此后 +6.2%"]);
});

test("later names only the rivals still inside the fence, and writes no line with none left", async (t) => {   // final review M2
  const { service, rows, state } = await mounted(t);
  service.open("s-1", RUN);
  const { id } = await service.propose({ ...ARGS, peers: [{ symbol: "AMD", reason: "数据中心 GPU 的直接替代" }, { symbol: "CRWV", reason: "在桌面的文件里" }] }, { sessionId: "s-1", desk: true });
  await service.sent([id], true);
  rows.AMD = { ...rows.AMD!, asOf: LATER };
  rows.CRWV = { ...rows.CRWV!, asOf: LATER };
  const event = [{ symbol: "NVDA", ref: "2026-11-06" }];
  assert.deepEqual(await service.later(event), ["推演（04:03 ET 已给）：做多 AMD，此后 0.0%；做多 CRWV，此后 0.0%"]);
  state.desk = [];   // CRWV left the desk's files
  assert.deepEqual(await service.later(event), ["推演（04:03 ET 已给）：做多 AMD，此后 0.0%"]);

  const other = await mounted(t);
  other.service.open("s-1", RUN);
  const only = await other.service.propose({ ...ARGS, peers: [{ symbol: "CRWV", reason: "在桌面的文件里" }] }, { sessionId: "s-1", desk: true });
  await other.service.sent([only.id], true);
  other.state.desk = [];
  assert.deepEqual(await other.service.later(event), [], "no rival left: no line");
});

test("sent writes one line an id", async (t) => {
  const { service, recordDir } = await mounted(t);
  service.open("s-1", RUN);
  const { id } = await service.propose(ARGS, { sessionId: "s-1", desk: true });
  await service.sent([id], true);
  assert.equal(await service.given("NVDA", "2026-11-06"), true);
  assert.ok((await createRecord(recordDir).all()).some((e: any) => e.kind === "sent" && e.id === id && e.sent === true));
});

test("mounted as the face mounts it, with no now of its own, the service runs on the clock it is wired with", async (t) => {
  const recordDir = join(await mkdtemp(join(tmpdir(), "readthrough-rows-")), "readthrough");
  t.after(() => rm(join(recordDir, ".."), { recursive: true, force: true }));
  const service = serviceRow.createReadThrough({ recordDir, universe: ["NVDA", "AMD"] }) as any;   // no now of its own
  const clock = { now: AT };
  const rows: Record<string, { price: number; changePct: number; asOf: string }> = {
    NVDA: { price: 173.07, changePct: -7.27, asOf: AT }, AMD: { price: 473.39, changePct: 5.42, asOf: AT }, SPY: { price: 740, changePct: -0.4, asOf: AT },
  };
  service.wire({
    prices: async (symbols: string[]) => symbols.map((symbol) => ({ symbol, feed: "robinhood", ...rows[symbol]! })),
    deskSymbols: async () => [], usSessionOn: () => true, now: () => Date.parse(clock.now),
  });
  service.open("s-1", RUN);
  const { id, block } = await service.propose(ARGS, { sessionId: "s-1", desk: true });
  assert.match(id, /^rt-20261109-/, "the id carries the wired clock's New York date");
  assert.equal(block.split("\n")[3], "· 盘面：NVDA −7.3% · AMD +5.4% · SPY −0.4%（ROBINHOOD 04:03 ET）", "prints of the wired clock's day are not dated");
  clock.now = "2026-11-09T09:03:40.000Z";
  await service.sent([id], true);
  const lines = (await createRecord(recordDir).all()) as { kind: string; t: string }[];
  assert.deepEqual(lines.map((l) => [l.kind, l.t]), [["direction", AT], ["sent", "2026-11-09T09:03:40.000Z"]], "each line stamped on the wired clock");
  rows.AMD = { price: 502.8, changePct: 12, asOf: LATER };
  assert.deepEqual(await service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), ["推演（04:03 ET 已给）：做多 AMD，此后 +6.2%"],
    "a print a minute after the direction, on the wired clock, re-prices the rival");
});

test("a direction sent false is not given: later is silent and a new run may give one", async (t) => {
  const { service } = await mounted(t);
  service.open("s-1", RUN);
  const { id } = await service.propose(ARGS, { sessionId: "s-1", desk: true });
  service.close("s-1");
  await service.sent([id], false);
  assert.equal(await service.given("NVDA", "2026-11-06"), false);
  assert.deepEqual(await service.later([{ symbol: "NVDA", ref: "2026-11-06" }]), []);
  service.open("s-2", RUN);
  assert.match((await service.propose(ARGS, { sessionId: "s-2", desk: true })).id, ID_RE);
});

test("a run closed while its prices are read: ALERT_ONLY, nothing kept, nothing given", async (t) => {   // review fix
  const { service, recordDir } = await mounted(t);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let asked = () => {};
  const reading = new Promise<void>((resolve) => { asked = resolve; });
  service.wire({
    prices: async (symbols: string[]) => { asked(); await held; return symbols.map((symbol) => ({ symbol, price: 100, changePct: -1, feed: "robinhood", asOf: AT })); },
    deskSymbols: async () => [], usSessionOn: () => true,
  });
  service.open("s-1", RUN);
  const call = service.propose(ARGS, { sessionId: "s-1", desk: true });
  await reading;
  assert.deepEqual(service.close("s-1"), []);
  release();
  await assert.rejects(call, code("ALERT_ONLY"));
  assert.equal(await service.given("NVDA", "2026-11-06"), false);
  assert.deepEqual((await createRecord(recordDir).all()).filter((e: any) => e.kind === "direction"), [], "no direction line at all");
});

test("read_through: its parameters, a task's answer, a desk caller's refusal outside a run, a run's answer", async (t) => {
  const { service } = await mounted(t);
  assert.deepEqual(Object.keys(toolRow.READ_THROUGH_PARAMETERS), ["symbol", "basis", "event", "sources", "logic", "peers", "no_direction", "counter", "certainty"]);
  assert.ok(toolRow.READ_THROUGH_DESCRIPTION.startsWith("Which rivals a company's own bad news points to: your inference, not an order."));
  const answer = JSON.parse(await toolRow.runReadThrough(service, ARGS, { sessionId: "s-task", desk: false }));
  assert.equal(answer.ok, true); assert.match(answer.id, ID_RE); assert.ok(answer.block.startsWith("推演 · gravit 的推断，不是下单 · 确定度 中\n· 事件："));
  await assert.rejects(toolRow.runReadThrough(service, ARGS, { sessionId: "s-desk", desk: true }), code("ALERT_ONLY"));
  service.open("s-run", RUN);
  assert.equal(JSON.parse(await toolRow.runReadThrough(service, ARGS, { sessionId: "s-run", desk: true })).block.includes("· 事件："), false);
});
