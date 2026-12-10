/** src/strategy-memory.ts: a strategy's name, its working folder under the repository's strategies/ (made 0700,
 * never through a link) and the memory's answer for one strategy (its record, or the face's words for why not),
 * on temporary roots and a fake memory. task-view.test.ts keeps a task's label cases; the cwd rule's edges are here. */
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StrategyRecord } from "gravit-memory";
import { MEMORY_NO_HOME_NOTICE, type MemoryStanding } from "../src/memory.ts";
import {
  STRATEGY_NAME, StrategyFolderError, callStrategy, lookupStrategy, reportStatusReader, strategyFolder, strategyNames, strategyOfCwd, workerStrategy,
} from "../src/strategy-memory.ts";

/** A temporary directory, removed after the test. */
async function tempDir(t: { after: (fn: () => Promise<void>) => void }, prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A repository root holding an empty strategies/. */
async function repoRoot(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const root = await tempDir(t, "strategy-memory-");
  await mkdir(join(root, "strategies"));
  return root;
}

const RECORD = { view: { name: "s1" }, versions: [], statuses: [], notes: [], more: false, decisions: [] } as unknown as StrategyRecord;

/** A connected memory whose strategyRecord answers `read` (by default s1's record, null for any other name);
 *  `opens` counts the opens and `asks` each strategyRecord call. */
function fakeMemory(read?: (name: string, opts: unknown) => Promise<StrategyRecord | null>) {
  const asks: Array<[string, unknown]> = [];
  let opens = 0;
  const strategyRecord = (name: string, opts: unknown): Promise<StrategyRecord | null> => {
    asks.push([name, opts]);
    return read ? read(name, opts) : Promise.resolve(name === "s1" ? RECORD : null);
  };
  const open = async (): Promise<MemoryStanding> => {
    opens += 1;
    return { connected: true, home: "/h", memory: { strategyRecord } } as unknown as MemoryStanding;
  };
  return { open, asks, opens: () => opens };
}

test("STRATEGY_NAME is 2 to 40 lower-case letters, digits and -, a letter or digit first", () => {
  for (const ok of ["s1", "cn-market", "lunhui-s01-repair", "0a", "a".repeat(40)]) assert.ok(STRATEGY_NAME.test(ok), ok);
  for (const bad of ["a", "S01", "a b", "-a", "a".repeat(41), "a/b", "..", "a_b", "市场情绪"]) assert.ok(!STRATEGY_NAME.test(bad), bad);
});

test("strategyOfCwd reads strategies/<name> under the root, nothing deeper or elsewhere", () => {
  const root = join(tmpdir(), "repo");
  assert.equal(strategyOfCwd(root, undefined), undefined);
  assert.equal(strategyOfCwd(root, join(root, "strategies", "x") + "/"), "x", "a trailing separator is the same folder");
  assert.equal(strategyOfCwd(root, join(root, "strategies")), undefined, "strategies/ itself is no strategy");
  assert.equal(strategyOfCwd(root, join(root, "desk", "journal")), undefined);
  assert.equal(strategyOfCwd(root, join(root, "..", "strategies", "x")), undefined, "a sibling of the root's strategies/");
  assert.equal(strategyOfCwd(root, join(root, "strategies", "x", "..", "y")), "y", "the cwd is read normalized");
});

test("strategyFolder makes the folder 0700 and returns it; an existing one is returned as is", async (t) => {
  const root = await repoRoot(t);
  const dir = await strategyFolder(root, "s1");
  assert.equal(dir, join(root, "strategies", "s1"));
  assert.ok((await stat(dir)).isDirectory());
  if (process.platform !== "win32") assert.equal((await stat(dir)).mode & 0o777, 0o700);
  await writeFile(join(dir, "kept.md"), "kept");
  const before = await stat(dir);
  assert.equal(await strategyFolder(root, "s1"), dir);
  assert.equal(await strategyFolder(root, "s1", { make: false }), dir, "with make false an existing folder is returned");
  assert.deepEqual(await readdir(dir), ["kept.md"]);
  assert.equal((await stat(dir)).mtimeMs, before.mtimeMs);
});

test("strategyFolder refuses a link, a file, a linked strategies/ root and a name off the shape, creating nothing", async (t) => {
  const root = await repoRoot(t);
  const elsewhere = await tempDir(t, "strategy-elsewhere-");
  await symlink(elsewhere, join(root, "strategies", "linked"));
  await writeFile(join(root, "strategies", "afile"), "not a folder");

  const refused = async (r: string, name: string, words: RegExp): Promise<void> => {
    await assert.rejects(strategyFolder(r, name), (error: unknown) => {
      assert.ok(error instanceof StrategyFolderError, name);
      assert.match(error.message, words);
      assert.ok(!error.message.includes(r), `no absolute path in "${error.message}"`);
      assert.ok(!error.message.includes(elsewhere), `no absolute path in "${error.message}"`);
      return true;
    });
  };
  await refused(root, "linked", /^strategies\/linked is a link/);
  await refused(root, "afile", /^strategies\/afile is not a folder/);
  for (const name of ["S01", "a", "a b", "../x", ""]) await refused(root, name, /^a strategy's name is 2 to 40/);

  const linkedRoot = await tempDir(t, "strategy-linked-root-");
  await symlink(elsewhere, join(linkedRoot, "strategies"));
  await refused(linkedRoot, "s1", /^strategies\/ is a link/);
  const noRoot = await tempDir(t, "strategy-no-root-");
  await refused(noRoot, "s1", /^strategies\/ is missing/);

  assert.deepEqual(await readdir(elsewhere), []);
  assert.deepEqual((await readdir(join(root, "strategies"))).sort(), ["afile", "linked"]);
  assert.deepEqual(await readdir(noRoot), []);
});

test("strategyFolder with make false refuses a missing folder", async (t) => {
  const root = await repoRoot(t);
  await assert.rejects(strategyFolder(root, "s1", { make: false }), (error: unknown) => {
    assert.ok(error instanceof StrategyFolderError);
    assert.equal(error.message, "strategies/s1 is missing");
    return true;
  });
  assert.deepEqual(await readdir(join(root, "strategies")), []);
});

test("lookupStrategy: a known strategy is its record; an unknown one is the memory's words", async () => {
  const { open, asks } = fakeMemory();
  assert.deepEqual(await lookupStrategy(open, "s1"), { ok: true, record: RECORD });
  assert.deepEqual(await lookupStrategy(open, "zz"), { ok: false, why: "unknown", say: "the memory has no strategy named zz" });
  assert.deepEqual(asks, [["s1", { limit: 1 }], ["zz", { limit: 1 }]]);
});

test("lookupStrategy: a name off the shape never opens the memory", async () => {
  const memory = fakeMemory();
  for (const name of ["S01", "a", "a b", "../x"]) {
    assert.deepEqual(await lookupStrategy(memory.open, name), {
      ok: false, why: "bad name", say: "a strategy's name is 2 to 40 lower-case letters, digits and -, a letter or digit first",
    });
  }
  assert.equal(memory.opens(), 0);
});

test("lookupStrategy: not connected and never made say so, with the init command and no home path", async () => {
  const notConnected = async (): Promise<MemoryStanding> => ({ connected: false, why: "no home named", say: "the standing's own words" });
  assert.deepEqual(await lookupStrategy(notConnected, "s1"), { ok: false, why: "not connected", say: MEMORY_NO_HOME_NOTICE });
  const disabled = async (): Promise<MemoryStanding> => ({ connected: false, why: "disabled", say: "the row is off" });
  assert.deepEqual(await lookupStrategy(disabled, "s1"), { ok: false, why: "not connected", say: "the row is off" });

  const { open } = fakeMemory(() => Promise.reject(Object.assign(new Error("x"), { code: "E_NO_HOME" })));
  const answer = await lookupStrategy(open, "s1");
  assert.deepEqual(answer, { ok: false, why: "no home", say: "no memory here: run gravit-memory init (npx --no gravit-memory init)" });
  assert.ok(!JSON.stringify(answer).includes("/h"), "no home path");
});

test("lookupStrategy: a read past its bound is late, a throw is a fault", async () => {
  const bounds: number[] = [];
  const atOnce = { setTimer: (run: () => void, ms: number) => { bounds.push(ms); run(); return 0; }, clearTimer: () => {} };
  const never = { setTimer: () => 0, clearTimer: () => {} };

  const hanging = fakeMemory(() => new Promise<StrategyRecord | null>(() => {}));
  assert.deepEqual(await lookupStrategy(hanging.open, "s1", atOnce), { ok: false, why: "late", say: "the memory did not answer in time" });
  assert.deepEqual(bounds, [5_000]);

  const fault = (say: string) => ({ ok: false, why: "fault", say });
  const throwing = fakeMemory(() => { throw new Error("the ledger\nbroke"); });
  assert.deepEqual(await lookupStrategy(throwing.open, "s1", never), fault("the memory could not be read"));
  const rejecting = fakeMemory(() => Promise.reject(Object.assign(new Error("bad line"), { code: "E_LEDGER" })));
  assert.deepEqual(await lookupStrategy(rejecting.open, "s1", never), fault("the memory could not be read (E_LEDGER)"));
  const openFails = async (): Promise<MemoryStanding> => { throw new Error("open failed"); };
  assert.deepEqual(await lookupStrategy(openFails, "s1", never), fault("the memory could not be read"));
  const timerFails = { setTimer: () => { throw new Error("no timer"); }, clearTimer: () => {} };
  assert.deepEqual(await lookupStrategy(hanging.open, "s1", timerFails), fault("the memory could not be read"));
});

test("lookupStrategy: a fault never passes on the library's message, which may hold a home path", async () => {
  const never = { setTimer: () => 0, clearTimer: () => {} };
  const home = join(tmpdir(), "a-home", ".gravit-memory");
  const leaking = fakeMemory(() => Promise.reject(Object.assign(new Error(`EACCES: permission denied, open '${home}/ledger.jsonl'`), { code: "EACCES" })));
  const answer = await lookupStrategy(leaking.open, "s1", never);
  assert.deepEqual(answer, { ok: false, why: "fault", say: "the memory could not be read" });
  assert.ok(!JSON.stringify(answer).includes(home), "no home path");
});

test("reportStatusReader maps the lookup", async () => {
  const view = { name: "s1", status: "researching", one_line: "holds its base", next: null, numbers: { hit_rate: 0.54 } };
  const known = { ...RECORD, view } as unknown as StrategyRecord;
  const { open } = fakeMemory((name) => Promise.resolve(name === "s1" ? known : null));
  const read = reportStatusReader(open);
  assert.deepEqual(await read("s1"), { from: "memory", status: "researching", one_line: "holds its base", next: null, numbers: { hit_rate: 0.54 } });
  assert.deepEqual(await read("zz"), { from: "missing", why: "the memory has no strategy named zz" });
  assert.deepEqual(await read("_template"), {
    from: "missing", why: "a strategy's name is 2 to 40 lower-case letters, digits and -, a letter or digit first",
  });

  const notConnected = async (): Promise<MemoryStanding> => ({ connected: false, why: "no home named", say: "the standing's own words" });
  assert.deepEqual(await reportStatusReader(notConnected)("s1"), { from: "not connected", why: MEMORY_NO_HOME_NOTICE });
  const noHome = fakeMemory(() => Promise.reject(Object.assign(new Error("x"), { code: "E_NO_HOME" })));
  assert.deepEqual(await reportStatusReader(noHome.open)("s1"),
    { from: "not connected", why: "no memory here: run gravit-memory init (npx --no gravit-memory init)" });

  const atOnce = { setTimer: (run: () => void) => { run(); return 0; }, clearTimer: () => {} };
  const never = { setTimer: () => 0, clearTimer: () => {} };
  const hanging = fakeMemory(() => new Promise<StrategyRecord | null>(() => {}));
  assert.deepEqual(await reportStatusReader(hanging.open, atOnce)("s1"), { from: "unreadable", why: "the memory did not answer in time" });
  const home = join(tmpdir(), "a-home", ".gravit-memory");
  const leaking = fakeMemory(() => Promise.reject(new Error(`EACCES: permission denied, open '${home}/ledger.jsonl'`)));
  const fault = await reportStatusReader(leaking.open, never)("s1");
  assert.deepEqual(fault, { from: "unreadable", why: "the memory could not be read" });
  assert.ok(!JSON.stringify(fault).includes(home), "no home path");
});

test("strategyFolder refuses a strategies/ root swapped for a link between its check and the mkdir", async (t) => {
  const root = await repoRoot(t);
  const elsewhere = await tempDir(t, "strategy-swap-elsewhere-");
  const fsPromises = createRequire(import.meta.url)("node:fs/promises") as typeof import("node:fs/promises");
  const realMkdir = fsPromises.mkdir;
  mock.method(fsPromises, "mkdir", async (path: string, opts: unknown) => {
    await rename(join(root, "strategies"), join(root, "strategies-was"));
    await symlink(elsewhere, join(root, "strategies"));
    return realMkdir(path, opts as never);
  });
  syncBuiltinESMExports();
  t.after(() => { mock.restoreAll(); syncBuiltinESMExports(); });
  await assert.rejects(strategyFolder(root, "s1"), (error: unknown) => {
    assert.ok(error instanceof StrategyFolderError);
    assert.equal(error.message, "strategies/s1 is reached through a link");
    assert.ok(!error.message.includes(root) && !error.message.includes(elsewhere), "no absolute path");
    return true;
  });
  mock.restoreAll();
  syncBuiltinESMExports();
  /* a root that is itself reached through a link, the strategies/ under it real, is no swap */
  const linkedTop = await tempDir(t, "strategy-linked-top-");
  await symlink(await repoRoot(t), join(linkedTop, "repo"));
  assert.equal(await strategyFolder(join(linkedTop, "repo"), "s1"), join(linkedTop, "repo", "strategies", "s1"));
});

/** A connected memory knowing `known`, each with `status` (active by default), null for any other name. */
function knowing(known: Record<string, string>) {
  return fakeMemory((name) => Promise.resolve(name in known
    ? ({ ...RECORD, view: { name, status: known[name] } } as unknown as StrategyRecord) : null));
}

test("workerStrategy: a strategy the memory knows, retired too, is its folder, made on demand", async (t) => {
  const root = await repoRoot(t);
  const strategy = workerStrategy(knowing({ alpha: "active", old: "retired" }).open, root);
  assert.deepEqual(await strategy("alpha"), { dir: join(root, "strategies", "alpha") });
  assert.ok((await stat(join(root, "strategies", "alpha"))).isDirectory());
  assert.deepEqual(await strategy("old"), { dir: join(root, "strategies", "old") });
  assert.deepEqual(await strategy("alpha"), { dir: join(root, "strategies", "alpha") }, "an existing folder is kept");
});

test("workerStrategy: an unknown strategy, a bad name and a memory not connected are refused in their words, creating nothing", async (t) => {
  const root = await repoRoot(t);
  const strategy = workerStrategy(knowing({ alpha: "active" }).open, root);
  assert.deepEqual(await strategy("zz"), { refused: "the memory has no strategy named zz" });
  assert.deepEqual(await strategy("../x"), { refused: "a strategy's name is 2 to 40 lower-case letters, digits and -, a letter or digit first" });
  const notConnected = async (): Promise<MemoryStanding> => ({ connected: false, why: "no home named", say: "x" });
  assert.deepEqual(await workerStrategy(notConnected, root)("alpha"), { refused: MEMORY_NO_HOME_NOTICE });
  assert.deepEqual(await readdir(join(root, "strategies")), []);
});

test("workerStrategy refuses a linked folder of a known strategy, creating nothing", async (t) => {
  const root = await repoRoot(t);
  const elsewhere = await tempDir(t, "strategy-worker-elsewhere-");
  await symlink(elsewhere, join(root, "strategies", "alpha"));
  const strategy = workerStrategy(knowing({ alpha: "active" }).open, root);
  assert.deepEqual(await strategy("alpha"), { refused: "strategies/alpha is a link" });
  const linkedRoot = await tempDir(t, "strategy-worker-linked-root-");
  await symlink(elsewhere, join(linkedRoot, "strategies"));
  assert.deepEqual(await workerStrategy(knowing({ alpha: "active" }).open, linkedRoot)("alpha"), { refused: "strategies/ is a link" });
  assert.deepEqual(await readdir(elsewhere), []);
});

test("callStrategy names only a strategy the memory knows", async () => {
  const root = join(tmpdir(), "repo");
  const cwds: Record<string, string> = {
    made: join(root, "strategies", "hand-made"), s1: join(root, "strategies", "s1"), old: join(root, "strategies", "old"),
    desk: join(root, "desk", "journal"), deep: join(root, "strategies", "s1", "analysis"),
  };
  const memory = knowing({ s1: "active", old: "retired" });
  const strategyOf = callStrategy({ open: memory.open, root, cwdOf: async (id) => cwds[id] });
  assert.equal(await strategyOf("made"), undefined, "a folder the memory never opened is no strategy");
  assert.equal(await strategyOf("s1"), "s1");
  assert.equal(await strategyOf("old"), "old", "a retired strategy is a known one");
  assert.equal(await strategyOf("desk"), undefined);
  assert.equal(await strategyOf("deep"), undefined);
  assert.equal(await strategyOf("gone"), undefined, "a session with no cwd");
  assert.deepEqual(memory.asks.map(([name]) => name), ["hand-made", "s1", "old"], "only a strategy's folder asks the memory");
  const notConnected = async (): Promise<MemoryStanding> => ({ connected: false, why: "no home named", say: "x" });
  assert.equal(await callStrategy({ open: notConnected, root, cwdOf: async () => cwds.s1 })("x"), undefined);
  const throwing = callStrategy({ open: memory.open, root, cwdOf: async () => { throw new Error("listing failed"); } });
  assert.equal(await throwing("s1"), undefined, "a cwd that cannot be read names none");
  const faulty = callStrategy({ open: async () => { throw new Error("E_IO /home/x"); }, root, cwdOf: async () => cwds.s1 });
  assert.equal(await faulty("s1"), undefined, "a memory fault names none");
});

/** A connected memory whose strategies() answers `list`. */
function listingMemory(list: () => Promise<{ items: Array<{ name: string }> }>) {
  let opens = 0;
  const open = async (): Promise<MemoryStanding> => {
    opens += 1;
    return { connected: true, home: "/h", memory: { strategies: list } } as unknown as MemoryStanding;
  };
  return { open, opens: () => opens };
}

test("strategyNames: the memory's strategies by name, in its order", async () => {
  const { open, opens } = listingMemory(async () => ({ items: [{ name: "s2" }, { name: "s1" }] }));
  assert.deepEqual(await strategyNames(open)(), { connected: true, names: ["s2", "s1"] });
  assert.deepEqual(await strategyNames(listingMemory(async () => ({ items: [] })).open)(), { connected: true, names: [] });
  assert.equal(opens(), 1);
});

test("strategyNames: keeps only entries whose name is a string of a strategy's shape", async () => {
  const items = [{ name: "s2" }, { name: 7 }, {}, null, { name: "_template" }, { name: "市场情绪" }, { name: "room-drill" }];
  const { open } = listingMemory(async () => ({ items }) as never);
  assert.deepEqual(await strategyNames(open)(), { connected: true, names: ["s2", "room-drill"] });
});

test("strategyNames: not connected and never made as lookupStrategy words them, no home path", async () => {
  const notConnected = async (): Promise<MemoryStanding> => ({ connected: false, why: "no home named", say: "the standing's own words" });
  assert.deepEqual(await strategyNames(notConnected)(), { connected: false, why: "not connected", say: MEMORY_NO_HOME_NOTICE });
  const disabled = async (): Promise<MemoryStanding> => ({ connected: false, why: "disabled", say: "the row is off" });
  assert.deepEqual(await strategyNames(disabled)(), { connected: false, why: "not connected", say: "the row is off" });
  const never = listingMemory(() => Promise.reject(Object.assign(new Error("x /h"), { code: "E_NO_HOME" })));
  const answer = await strategyNames(never.open)();
  assert.deepEqual(answer, { connected: false, why: "no home", say: "no memory here: run gravit-memory init (npx --no gravit-memory init)" });
  assert.ok(!JSON.stringify(answer).includes("/h"), "no home path");
});

test("strategyNames: a read past its bound is late, a throw a fault in lookupStrategy's words; it never rejects", async () => {
  const bounds: number[] = [];
  const atOnce = { setTimer: (run: () => void, ms: number) => { bounds.push(ms); run(); return 0; }, clearTimer: () => {} };
  const never = { setTimer: () => 0, clearTimer: () => {} };
  const hanging = listingMemory(() => new Promise(() => {}));
  assert.deepEqual(await strategyNames(hanging.open, atOnce)(), { connected: false, why: "late", say: "the memory did not answer in time" });
  assert.deepEqual(bounds, [5_000]);
  const home = join(tmpdir(), "a-home", ".gravit-memory");
  const leaking = listingMemory(() => Promise.reject(Object.assign(new Error(`EACCES: open '${home}/strategies.jsonl'`), { code: "EACCES" })));
  const answer = await strategyNames(leaking.open, never)();
  assert.deepEqual(answer, { connected: false, why: "fault", say: "the memory could not be read" });
  assert.ok(!JSON.stringify(answer).includes(home), "no home path");
  const coded = listingMemory(() => Promise.reject(Object.assign(new Error("bad line"), { code: "E_LEDGER" })));
  assert.deepEqual(await strategyNames(coded.open, never)(), { connected: false, why: "fault", say: "the memory could not be read (E_LEDGER)" });
  const openFails = async (): Promise<MemoryStanding> => { throw new Error("open failed"); };
  assert.deepEqual(await strategyNames(openFails, never)(), { connected: false, why: "fault", say: "the memory could not be read" });
  const odd = listingMemory(async () => ({ items: "x" }) as never);
  assert.equal((await strategyNames(odd.open, never)()).connected, false, "an answer off its shape is a fault");
});
