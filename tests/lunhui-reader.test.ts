/** src/lunhui.ts's lunhuiStrategyReader and wireLunhui: the Lunhui rows read a strategy from the memory - its
 * working folder made under the repository's strategies/ and its current thesis and falsification - or a refusal in
 * the face's words, naming no path; on temporary roots and a fake memory, never a real home. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StrategyRecord } from "gravit-memory";
import { MEMORY_NO_HOME_NOTICE, type MemoryStanding } from "../src/memory.ts";
import { lunhuiStrategyReader, wireLunhui } from "../src/lunhui.ts";

/** A repository root holding an empty strategies/, removed after the test. */
async function repoRoot(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "lunhui-reader-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "strategies"));
  return root;
}

/** A thesis version as the memory folds one. */
const version = (n: number, thesis: string, wrongIf: string) => ({ version: n, t: `2026-12-0${n}T00:00:00Z`, by: "gravit", thesis, wrong_if: wrongIf, reason: n === 1 ? null : "sharper" });

/** A connected memory knowing the strategies in `records`, null for any other name. */
function memoryOf(records: Record<string, Partial<StrategyRecord>>): () => Promise<MemoryStanding> {
  const strategyRecord = async (name: string) => {
    const record = records[name];
    return record === undefined ? null : { view: { name }, versions: [], statuses: [], notes: [], more: false, decisions: [], source: null, ...record };
  };
  return async () => ({ connected: true, home: "/h", memory: { strategyRecord } }) as unknown as MemoryStanding;
}

test("lunhuiStrategyReader: a known strategy is its folder, made, with its current version", async (t) => {
  const root = await repoRoot(t);
  const read = lunhuiStrategyReader({
    open: memoryOf({
      alpha: { versions: [version(1, "# first", "old"), version(2, "# second\n\nbody", "不是见涨就算修复。")] } as unknown as StrategyRecord,
      beta: {},
    }),
    root,
  });
  const dir = join(root, "strategies", "alpha");
  assert.deepEqual(await read("alpha"), { dir, thesis: "# second\n\nbody", wrongIf: "不是见涨就算修复。" });
  assert.ok((await stat(dir)).isDirectory(), "the folder is made on demand");
  assert.deepEqual(await read("beta"), { dir: join(root, "strategies", "beta"), thesis: "", wrongIf: "" }, "no version: empty thesis and falsification");
});

test("lunhuiStrategyReader: unknown and not connected are refusals in the face's words", async (t) => {
  const root = await repoRoot(t);
  assert.deepEqual(await lunhuiStrategyReader({ open: memoryOf({}), root })("zz"), { refused: "the memory has no strategy named zz" });
  const notConnected = async (): Promise<MemoryStanding> => ({ connected: false, why: "no home named", say: "the standing's own words" }) as MemoryStanding;
  assert.deepEqual(await lunhuiStrategyReader({ open: notConnected, root })("alpha"), { refused: MEMORY_NO_HOME_NOTICE });
  assert.deepEqual(await readdir(join(root, "strategies")), [], "nothing is made for a refusal");
  // A folder the face cannot use: refused in the folder's words, which name no absolute path.
  const elsewhere = await mkdtemp(join(tmpdir(), "lunhui-reader-elsewhere-"));
  t.after(() => rm(elsewhere, { recursive: true, force: true }));
  await symlink(elsewhere, join(root, "strategies", "alpha"));
  const linked = await lunhuiStrategyReader({ open: memoryOf({ alpha: {} }), root })("alpha");
  assert.deepEqual(linked, { refused: "strategies/alpha is a link" });
  assert.deepEqual(await readdir(elsewhere), []);
});

test("wireLunhui wires the reader into the lunhuiRuns service through ctx.inject, and a missing service is passed over", () => {
  const read = async () => ({ refused: "x" });
  const wired: unknown[] = [];
  let deps: string[] = [];
  wireLunhui({ inject(names, cb) { deps = names; cb({ lunhuiRuns: { wire: (w: unknown) => wired.push(w) } }); cb({}); } }, read);
  assert.deepEqual(deps, ["lunhuiRuns"]);
  assert.deepEqual(wired, [{ strategy: read }]);
});
