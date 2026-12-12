/** src/strategy-routes.ts: the Desk Memory panel's two strategy reads - the cards and one strategy's record - served
 * from a stub memory and a temporary root through the route recorder: the cards in the memory's order with each
 * working folder's run count, no folder made; the record's versions, notes, decisions, the folder's runs as the
 * overview served them, its files and its tasks; an unknown name a 404, a name off the shape or a second parameter a
 * 400; not connected an answer, a slow memory a 504, a failing one a 502 naming no library message; a linked folder
 * read as none. Never the operator's strategies/ or memory home: the root is a temporary directory, the memory a stub. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage } from "node:http";
import type { DecisionView, Memory, StrategyRecord, StrategyView } from "gravit-memory";
import { countRuns, readAnalysisRuns } from "../src/channels.ts";
import type { MemoryStanding } from "../src/memory.ts";
import { createStrategyReads, registerStrategyRoutes, type StrategyReads } from "../src/strategy-routes.ts";
import type { TaskView } from "../src/task-view.ts";
import { recorder } from "./route-recorder.ts";

const HOME = "/h";
/** The ellipsis of the void command's placeholder, named by its code point. */
const ELLIPSIS = String.fromCodePoint(0x2026);
const RUN_OLD = "20261026T234404Z-add77a02";
const RUN_NEW = "20261027T202103Z-2f2ca7ca";

const view = (over: Partial<StrategyView> & Pick<StrategyView, "name">): StrategyView => ({
  title: "", markets: ["CN"], status: "idea", one_line: null, next: null, numbers: {},
  opened: "2026-10-01T00:00:00.000Z", last: "2026-10-01T00:00:00.000Z", notes: 0, versions: 0, statusChanges: 0,
  decisions: { count: 0, measured: 0 }, ...over,
});

const S1_VIEW = view({
  name: "s1", title: "S1 repair", status: "paper", one_line: "repairs hold", next: "watch the close",
  numbers: { hit_rate: 0.6, bad: Number.NaN, n: 12 }, last: "2026-12-08T02:00:00.000Z", notes: 3, versions: 2, statusChanges: 2,
  decisions: { count: 2, measured: 1 },
});
const S2_VIEW = view({ name: "s2", title: "", last: "2026-11-01T00:00:00.000Z", versions: 1 });

const decision = (id: string, over: Partial<DecisionView> = {}): DecisionView => ({
  line: { id, t: "2026-12-01T00:00:00.000Z", by: "gravit", symbol: "600000.SH", strategy: "s1" } as unknown as DecisionView["line"],
  amends: [], void: false, open: true, reviewed: false, decidedMs: 0, ...over,
});

const NOTES = [
  { id: "n-3", t: "2026-12-08T02:00:00.000Z", on: "2026-12-07", by: "gravit", text: "third", refs: { runs: [RUN_NEW], decisions: [], views: [] } },
  { id: "n-2", t: "2026-12-05T02:00:00.000Z", on: null, by: "gravit", text: "second", refs: { runs: [], decisions: [], views: [] } },
];

const S1_RECORD: StrategyRecord = {
  view: S1_VIEW,
  versions: [
    { version: 1, t: "2026-10-01T00:00:00.000Z", by: "gravit", thesis: "# S1\n\nfirst thesis line\nmore", wrong_if: "it breaks", reason: null },
    { version: 2, t: "2026-11-01T00:00:00.000Z", by: "gravit", thesis: "# S1\n\n  ## heading\n  current thesis line  \nrest", wrong_if: "the floor goes", reason: "the floor moved" },
  ],
  statuses: [
    { t: "2026-10-01T00:00:00.000Z", by: "gravit", status: "idea", one_line: null, next: null, numbers: {}, reason: null },
    { t: "2026-11-02T00:00:00.000Z", by: "owner", status: "paper", one_line: "repairs hold", next: "watch the close", numbers: {}, reason: "ready" },
  ],
  notes: NOTES,
  more: true,
  decisions: [
    { view: decision("d-20261201-0f3a9c21"), figures: [] },
    { view: decision("d-20261130-1a2b3c4d", { void: true }), figures: [] },
    { view: decision("d-20261129-aaaabbbb", { line: { id: "d-20261129-aaaabbbb", after_retired: true } as unknown as DecisionView["line"] }), figures: [] },
  ],
  source: null,
};
const S2_RECORD: StrategyRecord = {
  view: S2_VIEW,
  versions: [{ version: 1, t: "2026-11-01T00:00:00.000Z", by: "gravit", thesis: "\n\n# only a heading\n#another\n", wrong_if: "", reason: null }],
  statuses: [], notes: [], more: false, decisions: [], source: null,
};

/** A stub memory over `records`; every call recorded. `hang` never answers; `reject` rejects every read. */
function stubMemory(records: Record<string, StrategyRecord>, opts: { hang?: boolean; reject?: unknown } = {}) {
  const calls: Array<[string, unknown[]]> = [];
  const answer = <T>(value: T): Promise<T> => (opts.hang ? new Promise<T>(() => {}) : opts.reject !== undefined ? Promise.reject(opts.reject) : Promise.resolve(value));
  const memory = {
    home: HOME,
    strategies: (...args: unknown[]) => { calls.push(["strategies", args]); return answer({ items: Object.values(records).map((r) => r.view) }); },
    strategyRecord: (name: string, o?: { limit?: number }) => {
      calls.push(["strategyRecord", [name, o]]);
      const r = records[name];
      if (r === undefined) return answer(null);
      return answer({ ...r, notes: r.notes.slice(0, o?.limit ?? 50), more: r.more || r.notes.length > (o?.limit ?? 50) });
    },
  } as unknown as Memory;
  return { memory, calls };
}

const connected = (memory: Memory) => async (): Promise<MemoryStanding> => ({ connected: true, memory, home: HOME });

const task = (id: string, strategy: string | undefined, startedAt: number, state: TaskView["state"] = "running"): TaskView => ({
  id, title: `task ${id}`, ...(strategy === undefined ? {} : { strategy }), origin: "web", state, group: "running",
  steps: [], views: [], eventViews: [], namedViews: [], startedAt, lastEventAt: startedAt, lastSeq: 0,
});

/** A temporary root with strategies/s1 holding two runs, three files and a dot file; strategies/s2 absent. */
async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "strategy-routes-"));
  const s1 = join(root, "strategies", "s1");
  for (const run of [RUN_OLD, RUN_NEW]) {
    await mkdir(join(s1, "analysis", run), { recursive: true });
    await writeFile(join(s1, "analysis", run, "run.json"), JSON.stringify({ as_of: run.slice(0, 8), sealed_at: "2026-10-27T20:30:00Z", artifacts: [] }));
  }
  await writeFile(join(s1, "notes.md"), "abc");
  await writeFile(join(s1, "a.csv"), "1,2\n");
  await writeFile(join(s1, ".DS_Store"), "x");
  await mkdir(join(s1, "sub"));
  await symlink(join(s1, "notes.md"), join(s1, "link.md"));
  return root;
}

/** The routes over reads of `memory` under `root`, a fence refusing one Host, and the lines logged. */
function routes(root: string, open: () => Promise<MemoryStanding>, extra: Partial<Parameters<typeof createStrategyReads>[0]> = {}, bound = true) {
  const reads = createStrategyReads({ open, root, tasks: async () => [], ...extra });
  const rec = recorder();
  const lines: string[] = [];
  const isTrusted = (req: IncomingMessage): boolean => req.headers.host !== "evil.example.com";
  registerStrategyRoutes(rec, { reads: () => (bound ? reads : undefined) as StrategyReads | undefined, log: (line) => { lines.push(line); }, isTrusted });
  const call = async (path: string, options: Parameters<typeof rec.call>[1] = {}) =>
    JSON.parse(await rec.call(path, options)) as { status: number; body: Record<string, unknown> & { strategies?: Array<Record<string, unknown>>; strategy?: Record<string, unknown> } };
  return { rec, call, lines };
}

test("the two paths, in order", async () => {
  const root = await makeRoot();
  try {
    assert.deepEqual(routes(root, connected(stubMemory({}).memory)).rec.paths(), ["/data/memory/strategies", "/data/memory/strategy"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the cards: the memory's views with each folder's run count, newest last first, no folder made", async () => {
  const root = await makeRoot();
  try {
    const { memory, calls } = stubMemory({ s1: S1_RECORD, s2: S2_RECORD });
    const answer = await routes(root, connected(memory)).call("/data/memory/strategies");
    assert.equal(answer.status, 200);
    assert.equal(answer.body.ok, true);
    assert.equal(answer.body.connected, true);
    assert.deepEqual(answer.body.strategies, [
      {
        name: "s1", title: "S1 repair", status: "paper", oneLine: "repairs hold", next: "watch the close",
        numbers: [{ k: "hit_rate", v: 0.6 }, { k: "n", v: 12 }], thesisFirstLine: "current thesis line",
        last: "2026-12-08T02:00:00.000Z", journalLast: "2026-12-07", notes: 3, versions: 2, decisions: { count: 2, measured: 1 },
        runs: { count: 2, newest: RUN_NEW },
      },
      {
        name: "s2", title: null, status: "idea", oneLine: null, next: null, numbers: [], thesisFirstLine: null,
        last: "2026-11-01T00:00:00.000Z", journalLast: null, notes: 0, versions: 1, decisions: { count: 0, measured: 0 },
        runs: { count: 0, newest: null },
      },
    ]);
    assert.deepEqual(calls, [["strategies", []], ["strategyRecord", ["s1", { limit: 1 }]], ["strategyRecord", ["s2", { limit: 1 }]]]);
    assert.deepEqual((await readdir(join(root, "strategies"))).sort(), ["s1"], "strategies/s2 is not made");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a card's journalLast falls back to the note's time's date when the note names no day", async () => {
  const root = await makeRoot();
  try {
    const record = { ...S1_RECORD, notes: [NOTES[1]!, NOTES[0]!] };
    const answer = await routes(root, connected(stubMemory({ s1: record }).memory)).call("/data/memory/strategies");
    assert.equal(answer.body.strategies?.[0]?.journalLast, "2026-12-05");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the record: versions, notes, decisions, the folder's runs as the overview served them, files and tasks", async () => {
  const root = await makeRoot();
  try {
    const { memory, calls } = stubMemory({ s1: S1_RECORD, s2: S2_RECORD });
    const tasks = async () => [task("t1", "s1", 100, "done"), task("t2", "s2", 300), task("t3", undefined, 400), task("t4", "s1", 200)];
    const answer = await routes(root, connected(memory), { tasks }).call("/data/memory/strategy?name=s1");
    assert.equal(answer.status, 200);
    assert.equal(answer.body.ok, true);
    assert.equal(answer.body.connected, true);
    const record = answer.body.strategy!;
    assert.deepEqual(calls, [["strategyRecord", ["s1", { limit: 50 }]]]);
    assert.equal((record.card as Record<string, unknown>).name, "s1");
    assert.deepEqual((record.card as Record<string, unknown>).runs, { count: 2, newest: RUN_NEW });
    assert.equal(record.setBy, "owner");
    assert.equal(record.statusChanges, 2);
    assert.deepEqual(record.thesis, {
      version: 2,
      text: S1_RECORD.versions[1]!.thesis,
      wrongIf: "the floor goes",
      earlier: [{ version: 1, t: "2026-10-01T00:00:00.000Z", by: "gravit", reason: "the floor moved", text: S1_RECORD.versions[0]!.thesis, wrongIf: "it breaks" }],
    });
    assert.deepEqual(record.notes, NOTES, "each note with its id");
    assert.equal(record.notesMore, true);
    const decisions = record.decisions as Array<{ view: DecisionView; figures: unknown[]; command?: string }>;
    assert.deepEqual(decisions.map((d) => d.view.line.id), ["d-20261201-0f3a9c21", "d-20261130-1a2b3c4d", "d-20261129-aaaabbbb"], "void and linked included");
    assert.equal(decisions[0]!.command, `npx --no gravit-memory void d-20261201-0f3a9c21 --reason "${ELLIPSIS}" --home /h`);
    assert.equal(decisions[1]!.command, undefined, "a void decision carries no void command");
    assert.equal((decisions[2]!.view.line as unknown as { after_retired?: boolean }).after_retired, true, "after_retired kept");
    assert.deepEqual(record.analysis, JSON.parse(JSON.stringify(await readAnalysisRuns(join(root, "strategies", "s1")))));
    assert.equal((record.analysis as { runs: unknown[] }).runs.length, 2);
    assert.deepEqual(record.files, [{ path: "a.csv", size: 4 }, { path: "notes.md", size: 3 }], "regular files only, dot names skipped, by name");
    assert.deepEqual(record.tasks, [{ id: "t4", title: "task t4", state: "running" }, { id: "t1", title: "task t1", state: "done" }]);
    assert.equal(record.folder, "strategies/s1/");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a record with one version has no earlier; a throwing task listing is no tasks", async () => {
  const root = await makeRoot();
  try {
    await mkdir(join(root, "strategies", "s2"));
    const tasks = async (): Promise<TaskView[]> => { throw new Error("the registry is gone"); };
    const answer = await routes(root, connected(stubMemory({ s2: S2_RECORD }).memory), { tasks }).call("/data/memory/strategy?name=s2");
    assert.equal(answer.status, 200);
    const record = answer.body.strategy!;
    assert.deepEqual(record.thesis, { version: 1, text: S2_RECORD.versions[0]!.thesis, wrongIf: "", earlier: [] });
    assert.equal(record.setBy, null);
    assert.deepEqual(record.tasks, []);
    assert.equal(record.notesMore, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a record with no analysis/ serves the empty analysis", async () => {
  const root = await makeRoot();
  try {
    const records = { s2: S2_RECORD };
    const none = await routes(root, connected(stubMemory(records).memory)).call("/data/memory/strategy?name=s2");
    assert.equal(none.status, 200);
    assert.deepEqual(none.body.strategy!.analysis, { runs: [], runsOmitted: 0, latestRun: null }, "no folder");
    assert.deepEqual(none.body.strategy!.files, []);
    assert.deepEqual(await readdir(join(root, "strategies")), ["s1"], "the record makes no folder");
    await mkdir(join(root, "strategies", "s2"));
    await writeFile(join(root, "strategies", "s2", "THESIS.md"), "x");
    const empty = await routes(root, connected(stubMemory(records).memory)).call("/data/memory/strategy?name=s2");
    assert.deepEqual(empty.body.strategy!.analysis, { runs: [], runsOmitted: 0, latestRun: null }, "a folder without analysis/");
    assert.deepEqual(empty.body.strategy!.files, [{ path: "THESIS.md", size: 1 }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an unknown name is 404 no such strategy; a name off the shape or a second parameter is 400", async () => {
  const root = await makeRoot();
  try {
    const { memory, calls } = stubMemory({ s1: S1_RECORD });
    const { call } = routes(root, connected(memory));
    assert.deepEqual(await call("/data/memory/strategy?name=nope"), { status: 404, body: { ok: false, error: "no such strategy" } });
    for (const query of ["", "?name=", "?name=S1", "?name=a", "?name=-ab", "?name=..%2Fx", "?name=s1&name=s1", "?name=s1&planted=words", "?planted=words", "?name=%zz"]) {
      const answer = await call(`/data/memory/strategy${query}`);
      assert.equal(answer.status, 400, query);
      assert.deepEqual(answer.body, { ok: false, error: "the request's parameters do not fit" }, query);
    }
    const listed = await call("/data/memory/strategies?planted=words");
    assert.equal(listed.status, 400);
    assert.doesNotMatch(JSON.stringify(listed.body), /planted|words/);
    assert.deepEqual(calls, [["strategyRecord", ["nope", { limit: 50 }]]], "no bad request reads the memory");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the fence refuses with 403; a method other than GET is 405; no reads bound is 503", async () => {
  const root = await makeRoot();
  try {
    const { call } = routes(root, connected(stubMemory({ s1: S1_RECORD }).memory));
    for (const path of ["/data/memory/strategies", "/data/memory/strategy?name=s1"]) {
      assert.equal((await call(path, { host: "evil.example.com" })).status, 403, path);
      assert.equal((await call(path, { method: "POST", json: {} })).status, 405, path);
    }
    const unbound = routes(root, connected(stubMemory({}).memory), {}, false);
    assert.equal((await unbound.call("/data/memory/strategies")).status, 503);
    assert.equal((await unbound.call("/data/memory/strategy?name=s1")).status, 503);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("not connected is an answer; a slow memory is 504, a failing one 502", async () => {
  const root = await makeRoot();
  try {
    const off = async (): Promise<MemoryStanding> => ({ connected: false, why: "disabled", say: "the memory is off" });
    const { call } = routes(root, off);
    assert.deepEqual(await call("/data/memory/strategies"), { status: 200, body: { ok: true, connected: false, why: "disabled", say: "the memory is off" } });
    assert.deepEqual(await call("/data/memory/strategy?name=s1"), { status: 200, body: { ok: true, connected: false, why: "disabled", say: "the memory is off" } });

    const now = { setTimer: (run: () => void) => { queueMicrotask(run); return 0; }, clearTimer: () => {} };
    const slow = routes(root, connected(stubMemory({ s1: S1_RECORD }, { hang: true }).memory), now);
    assert.deepEqual(await slow.call("/data/memory/strategies"), { status: 504, body: { ok: false, error: "the memory did not answer in time" } });
    assert.deepEqual(await slow.call("/data/memory/strategy?name=s1"), { status: 504, body: { ok: false, error: "the memory did not answer in time" } });
    assert.equal(slow.lines.length, 2);

    const cause = Object.assign(new Error("/Users/someone/.gravit-memory/strategies.jsonl is not readable"), { code: "E_IO" });
    const failing = routes(root, connected(stubMemory({ s1: S1_RECORD }, { reject: cause }).memory));
    for (const path of ["/data/memory/strategies", "/data/memory/strategy?name=s1"]) {
      const answer = await failing.call(path);
      assert.deepEqual(answer, { status: 502, body: { ok: false, error: "the memory could not be read", why: "the memory could not be read (E_IO)" } }, path);
      assert.doesNotMatch(JSON.stringify(answer.body), /Users|gravit-memory\/|jsonl/, "no library message served");
    }
    assert.equal(failing.lines.length, 2, "one log line a path");
    assert.deepEqual(failing.lines.map((line) => line.split(" - ")[0]), ["strategies: /data/memory/strategies", "strategies: /data/memory/strategy"],
      "the strategy routes' own prefix, never the memory screen's");
    assert.ok(slow.lines.every((line) => line.startsWith("strategies: ")), "a late read too");

    const noHome = Object.assign(new Error("no home at /Users/someone/.gravit-memory"), { code: "E_NO_HOME" });
    const unmade = routes(root, connected(stubMemory({}, { reject: noHome }).memory));
    const answer = await unmade.call("/data/memory/strategies");
    assert.equal(answer.status, 200);
    assert.equal(answer.body.connected, false);
    assert.equal(answer.body.why, "no home");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a linked folder of a known strategy shows no runs and no files", async () => {
  const root = await makeRoot();
  const elsewhere = await mkdtemp(join(tmpdir(), "strategy-routes-elsewhere-"));
  try {
    await mkdir(join(elsewhere, "analysis", RUN_NEW), { recursive: true });
    await writeFile(join(elsewhere, "secret.txt"), "planted");
    await symlink(elsewhere, join(root, "strategies", "s2"));
    const { call } = routes(root, connected(stubMemory({ s2: S2_RECORD }).memory));
    const cards = await call("/data/memory/strategies");
    assert.deepEqual(cards.body.strategies?.[0]?.runs, { count: 0, newest: null });
    const record = await call("/data/memory/strategy?name=s2");
    assert.equal(record.status, 200);
    assert.deepEqual(record.body.strategy!.analysis, { runs: [], runsOmitted: 0, latestRun: null });
    assert.deepEqual(record.body.strategy!.files, []);
    assert.doesNotMatch(JSON.stringify(record.body), /secret|planted/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(elsewhere, { recursive: true, force: true });
  }
});

test("countRuns: no folder or no analysis/ or a file there is none; else the run count and the newest id", async () => {
  const root = await makeRoot();
  try {
    assert.deepEqual(await countRuns(join(root, "strategies", "s1")), { count: 2, newest: RUN_NEW });
    assert.deepEqual(await countRuns(join(root, "strategies", "missing")), { count: 0, newest: null });
    await mkdir(join(root, "strategies", "bare"));
    assert.deepEqual(await countRuns(join(root, "strategies", "bare")), { count: 0, newest: null });
    await writeFile(join(root, "strategies", "bare", "analysis"), "a file");
    assert.deepEqual(await countRuns(join(root, "strategies", "bare")), { count: 0, newest: null });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
