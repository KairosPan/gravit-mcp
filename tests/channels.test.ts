import test from "node:test";
import assert from "node:assert/strict";
import fsPromises, { lstat, mkdtemp, mkdir, readdir, readFile, rename, writeFile, realpath, stat, rm, symlink, link } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { WebRoute } from "@deepseek-ai/dsh-host-webserver";
import {
  listChannelDirs, listSessionHeads, mergeSessionHeads,
  ANALYSIS_RUN_RE, MODULE_HEADLINES, countRuns, presetHintsOf, readAnalysisRuns, readRunManifests, reconcileChannels, registerChannelRoutes,
  type ChannelRouteDeps,
  RUN_MANIFEST_MAX_BYTES, WORKBENCH,
} from "../src/channels.ts";
import { MODULES } from "../plugins/lunhui/lib/modules.mjs";
import { addEvidence, openRun, sealRun } from "../plugins/lunhui/lib/runs.mjs";
import { recorder } from "./route-recorder.ts";

/** A throwaway workbench root: strategies/{_template, alpha, 市场情绪,
 * .hidden, __pycache__} plus a stray FILE that must never list. */
export async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "face-channels-"));
  for (const name of ["_template", "alpha", "市场情绪", ".hidden", "__pycache__"]) {
    await mkdir(join(root, "strategies", name), { recursive: true });
  }
  await writeFile(join(root, "strategies", "loose.txt"), "not a channel");
  await writeFile(join(root, "strategies", "alpha", "status.yaml"), "status: researching  # comment\n");
  return root;
}

test("listChannelDirs: repo root first, then strategies; template, dotted, __ and files excluded", async () => {
  const root = await makeRoot();
  const dirs = await listChannelDirs(root);
  assert.deepEqual(dirs.map((d) => d.name), ["workbench", "alpha", "市场情绪"]);
  assert.equal(dirs[0].isRoot, true);
  assert.equal(dirs[0].dir, root);
  assert.equal(dirs[1].isRoot, false);
  assert.equal(dirs[1].dir, join(root, "strategies", "alpha"));
});

test("listChannelDirs: a missing strategies/ still yields the workbench", async () => {
  const root = await mkdtemp(join(tmpdir(), "face-empty-"));
  assert.deepEqual((await listChannelDirs(root)).map((d) => d.name), ["workbench"]);
});

test("listChannelDirs: strategies as a file (not directory) throws ENOTDIR", async () => {
  const root = await mkdtemp(join(tmpdir(), "face-enotdir-"));
  await writeFile(join(root, "strategies"), "not a directory");
  await assert.rejects(
    () => listChannelDirs(root),
    (err: NodeJS.ErrnoException) => err.code === "ENOTDIR",
  );
});

/* ---------- the runs card: analysis/<run>/ (Lunhui modules spec A14, §5.11) ---------- */

/** A strategy directory as `resolveStrategy` returns one: a realpath. */
async function strategyDir(prefix: string): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), prefix)));
}

/** Name `modules` in a run's `run.json` `artifacts[]`, as a module row's submit records what it
 * landed (spec A10). */
async function nameArtifacts(runDir: string, modules: string[]): Promise<void> {
  const manifest = JSON.parse(await readFile(join(runDir, "run.json"), "utf8"));
  await writeFile(join(runDir, "run.json"), `${JSON.stringify({ ...manifest, artifacts: modules }, null, 2)}\n`);
}

/** One run as the server makes it: `openRun` at `now`, one quotes freeze carrying a marker the card
 * must never forward, sealed a second later unless `open`, then the artifacts hand-written,
 * pretty-printed as a module row would, and named in `run.json` unless `unnamed`. */
async function makeRun(
  dir: string, now: Date, opts: { kind?: "market" | "strategy"; open?: boolean; unnamed?: boolean; artifacts?: Record<string, unknown> } = {},
): Promise<{ run: string; runDir: string; manifest: { as_of: string | null; session: string | null; snapshot_id: string | null } | null }> {
  const { run, dir: runDir } = await openRun(dir, opts.kind ?? "strategy", now);
  await addEvidence(runDir, "quotes", [{ symbol: "sh600000", note: "EVIDENCE-ONLY" }], {
    received_at: now.toISOString(), session: now.toISOString().slice(0, 10), host: "qt.gtimg.cn", delayed: false, truncated: false,
  });
  const manifest = opts.open === true ? null : await sealRun(runDir, new Date(now.getTime() + 1000));
  for (const [file, value] of Object.entries(opts.artifacts ?? {})) {
    await writeFile(join(runDir, file), typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  }
  const files = Object.keys(opts.artifacts ?? {});
  if (files.length > 0 && opts.unnamed !== true) await nameArtifacts(runDir, files.map((file) => file.replace(/\.json$/, "")));
  return { run, runDir, manifest };
}

/** Every regular one-link file's lstat size directly in a run directory - the row's `bytes`,
 * evidence included, by the implementation's rule. */
async function filesBytes(runDir: string): Promise<number> {
  let total = 0;
  for (const name of await readdir(runDir)) {
    const info = await lstat(join(runDir, name));
    if (info.isFile() && info.nlink === 1) total += info.size;
  }
  return total;
}

/** Hook `readdir` through the builtin's live ESM exports, so channels.ts's own named import sees
 * it: the first listing of `listed` returns, then `swap` runs - landing between the listing and
 * the reads that follow it. Restored after the test. */
function swapAfterListing(t: { mock: { method: Function; restoreAll(): void }; after(fn: () => void): void }, listed: string, swap: () => Promise<void>): void {
  const original = fsPromises.readdir;
  let fired = false;
  t.mock.method(fsPromises, "readdir", async (...args: unknown[]) => {
    const names = await (original as any)(...args);
    if (!fired && args[0] === listed) {
      fired = true;
      await swap();
    }
    return names;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

const SENTIMENT = {
  module: "sentiment", contract_version: "sentiment-v1", status: "ACCEPTED", run: "r", as_of: "a",
  state: "冰点", money_effect: "weak", freeze_type: "pool", reasoning: "not a headline field",
};
const MODE = {
  module: "mode", contract_version: "mode-v1", mode: "WAIT", preconditions: ["环境未转好"], research_only_matches: [],
  expectation: { trigger: "放量", horizon: "T+1" }, expectation_review: null, market_run: "20261023T010000Z-0000abcd",
};
const ENVIRONMENT_NOT_EVALUABLE = {
  module: "environment", contract_version: "environment-v1", status: "NOT_EVALUABLE",
  index_state: null, liquidity_state: null, missing: ["index"],
};

test("readAnalysisRuns: runs list newest first with sealed, snapshotId and the artifacts' headlines; an open run has snapshotId null", async () => {
  const dir = await strategyDir("face-runs-list-");
  const older = await makeRun(dir, new Date("2026-10-23T01:00:00Z"), { artifacts: { "sentiment.json": SENTIMENT, "mode.json": MODE } });
  const newer = await makeRun(dir, new Date("2026-10-24T01:00:00Z"), { kind: "market", open: true });
  const body = await readAnalysisRuns(dir);
  assert.deepEqual(body.runs, [
    {
      run: newer.run, asOf: null, session: null, snapshotId: null, sealed: false, kind: "market", artifacts: {}, marketRun: null,
      bytes: await filesBytes(newer.runDir),
      openedAt: "2026-10-24T01:00:00.000Z", sealedAt: null, frozen: ["quotes"], boardsProvider: null,
    },
    {
      run: older.run, asOf: older.manifest!.as_of, session: "2026-10-23", snapshotId: older.manifest!.snapshot_id, sealed: true, kind: "strategy",
      artifacts: {
        sentiment: {
          accepted: true, status: "ACCEPTED", contractVersion: "sentiment-v1", headline: { state: "冰点", money_effect: "weak", freeze_type: "pool" },
          missingSources: [], marketRun: null,
        },
        mode: {
          accepted: true, status: null, contractVersion: "mode-v1",
          headline: { mode: "WAIT", preconditions: ["环境未转好"], research_only_matches: [], expectation: MODE.expectation, expectation_review: null },
          missingSources: [], marketRun: "20261023T010000Z-0000abcd",
        },
      },
      marketRun: "20261023T010000Z-0000abcd",
      bytes: await filesBytes(older.runDir),
      openedAt: "2026-10-23T01:00:00.000Z", sealedAt: "2026-10-23T01:00:01.000Z", frozen: ["quotes"], boardsProvider: null,
    },
  ]);
  assert.equal(body.runsOmitted, 0);
  assert.match(older.manifest!.snapshot_id ?? "", /^snap_[0-9a-f]{64}$/);
  // bytes counts the evidence file by its size; its content never reaches the page
  assert.ok(body.runs[0].bytes > (await stat(join(newer.runDir, "run.json"))).size);
  assert.doesNotMatch(JSON.stringify(body), /EVIDENCE-ONLY/);
});

test("readAnalysisRuns: a module file counts as accepted only when run.json's artifacts names its module", async () => {
  const dir = await strategyDir("face-runs-named-");
  const made = await makeRun(dir, new Date("2026-10-23T01:00:00Z"), { unnamed: true, artifacts: { "sentiment.json": SENTIMENT, "mode.json": MODE } });
  let body = await readAnalysisRuns(dir);
  assert.deepEqual(body.runs[0].artifacts, {});
  assert.equal(body.runs[0].marketRun, null);
  assert.equal(body.latestRun, null);
  await nameArtifacts(made.runDir, ["sentiment"]);
  body = await readAnalysisRuns(dir);
  assert.deepEqual(Object.keys(body.runs[0].artifacts), ["sentiment"]);
  assert.deepEqual(Object.keys(body.latestRun?.artifacts ?? {}), ["sentiment"]);
  // a name off the table or a non-string in artifacts[] accepts nothing more
  await nameArtifacts(made.runDir, ["sentiment", "mode.json", 7 as never, "other"]);
  assert.deepEqual(Object.keys((await readAnalysisRuns(dir)).runs[0].artifacts), ["sentiment"]);
});

test("readAnalysisRuns: latestRun is the newest sealed run with an artifact; runs with none are listed but not latest", async () => {
  const dir = await strategyDir("face-runs-latest-");
  const withArtifacts = await makeRun(dir, new Date("2026-10-21T01:00:00Z"), {
    artifacts: { "environment.json": ENVIRONMENT_NOT_EVALUABLE, "mode.json": MODE },
  });
  const sealedBare = await makeRun(dir, new Date("2026-10-22T01:00:00Z"));
  const openWithArtifact = await makeRun(dir, new Date("2026-10-23T01:00:00Z"), { open: true, artifacts: { "sentiment.json": SENTIMENT } });
  const body = await readAnalysisRuns(dir);
  assert.deepEqual(body.runs.map((r) => r.run), [openWithArtifact.run, sealedBare.run, withArtifacts.run]);
  assert.deepEqual(Object.keys(body.runs[0].artifacts), ["sentiment"]);
  assert.deepEqual(body.runs[1].artifacts, {});
  assert.equal(body.runs[2].artifacts.environment?.status, "NOT_EVALUABLE");
  assert.deepEqual(body.latestRun, {
    run: withArtifacts.run, asOf: withArtifacts.manifest!.as_of, session: "2026-10-21", snapshotId: withArtifacts.manifest!.snapshot_id,
    artifacts: {
      environment: { headline: { index_state: null, liquidity_state: null }, json: ENVIRONMENT_NOT_EVALUABLE },
      mode: {
        headline: { mode: "WAIT", preconditions: ["环境未转好"], research_only_matches: [], expectation: MODE.expectation, expectation_review: null },
        json: MODE,
      },
    },
    marketRun: "20261023T010000Z-0000abcd",
  });

  // no sealed run with an artifact at all: listed, never latest
  const none = await strategyDir("face-runs-latest-none-");
  await makeRun(none, new Date("2026-10-21T01:00:00Z"));
  await makeRun(none, new Date("2026-10-22T01:00:00Z"), { open: true, artifacts: { "mode.json": MODE } });
  const bare = await readAnalysisRuns(none);
  assert.equal(bare.runs.length, 2);
  assert.equal(bare.latestRun, null);
});

test("readAnalysisRuns: the listing stops at 50 and counts the rest in runsOmitted", async () => {
  const dir = await strategyDir("face-runs-cap-");
  // 51 runs a second apart, only the OLDEST sealed with an artifact, beside names that are not runs
  const made: string[] = [];
  for (let i = 0; i < 51; i += 1) {
    const now = new Date(Date.UTC(2026, 9, 23, 1, 0, i));
    made.push(i === 0
      ? (await makeRun(dir, now, { artifacts: { "mode.json": MODE } })).run
      : (await openRun(dir, "strategy", now)).run);
  }
  await mkdir(join(dir, "analysis", "notes"));
  await mkdir(join(dir, "analysis", "20261023T010000Z-AAAAAAAA"));
  await writeFile(join(dir, "analysis", "20261024T000000Z-cccccccc"), "{}");
  const body = await readAnalysisRuns(dir);
  assert.equal(body.runs.length, 50);
  assert.deepEqual(body.runs.map((r) => r.run), made.slice(1).reverse());
  assert.equal(body.runsOmitted, 1); // run directories only: the stray names and the file are not counted
  assert.equal(body.latestRun, null); // the only sealed run with an artifact is past the cap

  // exactly 50: every one listed, none left out
  await rm(join(dir, "analysis", made[0]), { recursive: true });
  const full = await readAnalysisRuns(dir);
  assert.equal(full.runs.length, 50);
  assert.equal(full.runsOmitted, 0);
});

test("readAnalysisRuns: a linked analysis/, a linked run file and a hard-linked one are never read", async () => {
  // outside the strategy: a sealed run with an artifact the card must neither list nor forward
  const outside = await strategyDir("face-runs-outside-");
  const foreign = await makeRun(outside, new Date("2026-10-23T01:00:00Z"), { artifacts: { "mode.json": { ...MODE, mode: "OUTSIDE-ONLY" } } });
  const linkedAnalysis = await strategyDir("face-runs-linkdir-");
  await symlink(join(outside, "analysis"), join(linkedAnalysis, "analysis"));
  await assert.rejects(readAnalysisRuns(linkedAnalysis), (err: NodeJS.ErrnoException) => err.code === "ENOTDIR");
  // a file where analysis/ was is refused as a link is; no analysis/ at all is ENOENT
  const filed = await strategyDir("face-runs-filedir-");
  await writeFile(join(filed, "analysis"), "not a directory");
  await assert.rejects(readAnalysisRuns(filed), (err: NodeJS.ErrnoException) => err.code === "ENOTDIR");
  await assert.rejects(readAnalysisRuns(await strategyDir("face-runs-bare-")), (err: NodeJS.ErrnoException) => err.code === "ENOENT");

  const dir = await strategyDir("face-runs-links-");
  // a run directory that is a link: not a run
  await mkdir(join(dir, "analysis"));
  await symlink(foreign.runDir, join(dir, "analysis", "20261025T000000Z-dddddddd"));
  // a run whose run.json is a symbolic link to the foreign one: listed with nulls
  const linkedManifest = await makeRun(dir, new Date("2026-10-22T01:00:00Z"), { artifacts: { "sentiment.json": SENTIMENT } });
  await rm(join(linkedManifest.runDir, "run.json"));
  await symlink(join(foreign.runDir, "run.json"), join(linkedManifest.runDir, "run.json"));
  // a sealed run whose artifacts are a symbolic and a hard link to the foreign mode.json: neither read
  const linkedArtifacts = await makeRun(dir, new Date("2026-10-21T01:00:00Z"));
  await nameArtifacts(linkedArtifacts.runDir, ["mode", "theme"]); // named, so only the links keep them out
  const ownBytes = await filesBytes(linkedArtifacts.runDir);
  await symlink(join(foreign.runDir, "mode.json"), join(linkedArtifacts.runDir, "mode.json"));
  await link(join(foreign.runDir, "mode.json"), join(linkedArtifacts.runDir, "theme.json"));
  const body = await readAnalysisRuns(dir);
  assert.deepEqual(body.runs.map((r) => r.run), [linkedManifest.run, linkedArtifacts.run]);
  const [first, second] = body.runs;
  assert.deepEqual([first.asOf, first.snapshotId, first.sealed, first.kind], [null, null, false, null]);
  assert.deepEqual(first.artifacts, {}); // a run.json lost names no artifact, so none is accepted
  assert.deepEqual(second.artifacts, {});
  assert.equal(second.marketRun, null);
  assert.equal(second.bytes, ownBytes); // a link, symbolic or hard, counts as nothing
  assert.equal(body.latestRun, null); // the one with an artifact is not known sealed
  assert.doesNotMatch(JSON.stringify(body), /OUTSIDE-ONLY/);
});

test("readAnalysisRuns: a run directory swapped for a link after the listing is not listed, its files never read", async (t) => {
  const dir = await strategyDir("face-runs-swap-");
  const kept = await makeRun(dir, new Date("2026-10-22T01:00:00Z"), { artifacts: { "mode.json": MODE } });
  const swapped = await makeRun(dir, new Date("2026-10-23T01:00:00Z"));
  // elsewhere: a valid sealed run with an artifact the card must never forward
  const outside = await strategyDir("face-runs-swap-outside-");
  const foreign = await makeRun(outside, new Date("2026-10-23T01:00:00Z"), { artifacts: { "mode.json": { ...MODE, mode: "OUTSIDE-ONLY" } } });
  swapAfterListing(t, join(dir, "analysis"), async () => {
    await rename(swapped.runDir, `${swapped.runDir}-moved`);
    await symlink(foreign.runDir, swapped.runDir);
  });
  const body = await readAnalysisRuns(dir);
  assert.deepEqual(body.runs.map((r) => r.run), [kept.run]);
  assert.equal(body.latestRun?.run, kept.run);
  assert.doesNotMatch(JSON.stringify(body), /OUTSIDE-ONLY/);
});

test("readAnalysisRuns: an analysis/ swapped for a link after the listing lists nothing from it", async (t) => {
  const dir = await strategyDir("face-runs-swapdir-");
  const made = await makeRun(dir, new Date("2026-10-23T01:00:00Z"));
  const outside = await strategyDir("face-runs-swapdir-outside-");
  await mkdir(join(outside, "analysis", made.run), { recursive: true });
  await writeFile(join(outside, "analysis", made.run, "run.json"), JSON.stringify({ kind: "market", as_of: "OUTSIDE-ONLY", sealed_at: "x" }));
  swapAfterListing(t, join(dir, "analysis"), async () => {
    await rename(join(dir, "analysis"), join(dir, "analysis-moved"));
    await symlink(join(outside, "analysis"), join(dir, "analysis"));
  });
  const body = await readAnalysisRuns(dir);
  assert.deepEqual(body.runs, []);
  assert.doesNotMatch(JSON.stringify(body), /OUTSIDE-ONLY/);
});

test("readAnalysisRuns: a run directory gone between the listing and its read is skipped; the other runs still list", async (t) => {
  const dir = await strategyDir("face-runs-gone-");
  const kept = await makeRun(dir, new Date("2026-10-22T01:00:00Z"));
  const gone = await makeRun(dir, new Date("2026-10-23T01:00:00Z"));
  // removed after its own checks passed, just as its byte count lists it
  const original = fsPromises.readdir;
  t.mock.method(fsPromises, "readdir", async (...args: unknown[]) => {
    if (args[0] === gone.runDir) await rm(gone.runDir, { recursive: true });
    return (original as any)(...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const body = await readAnalysisRuns(dir);
  assert.deepEqual(body.runs.map((r) => r.run), [kept.run]);
});

test("readAnalysisRuns: an artifact over 24 KiB compact or nested past 32 is listed without a headline", async () => {
  const cap = 24 * 1024;
  const frame = Buffer.byteLength(JSON.stringify({ ...SENTIMENT, reasoning: "" }));
  const atCap = { ...SENTIMENT, reasoning: "x".repeat(cap - frame) };
  assert.equal(Buffer.byteLength(JSON.stringify(atCap)), cap);
  const overCap = { ...SENTIMENT, reasoning: "x".repeat(cap - frame + 1) };
  const nested = (levels: number): string => JSON.stringify({ ...MODE, deep: "@" }).replace('"@"', `${"[".repeat(levels - 1)}${"]".repeat(levels - 1)}`);

  // at the cap compact, pretty-printed larger on disk, and 32 levels deep: both accepted
  const dir = await strategyDir("face-runs-art-at-");
  const at = await makeRun(dir, new Date("2026-10-23T01:00:00Z"), { artifacts: { "sentiment.json": atCap, "mode.json": nested(32) } });
  let body = await readAnalysisRuns(dir);
  assert.ok((await stat(join(at.runDir, "sentiment.json"))).size > cap);
  assert.deepEqual(Object.keys(body.runs[0].artifacts), ["sentiment", "mode"]);
  assert.equal(body.latestRun?.run, at.run);

  // one byte past the cap, 33 levels, far past the disk ceiling, and no JSON: none accepted, the run still listed
  const past = await strategyDir("face-runs-art-past-");
  const over = await makeRun(past, new Date("2026-10-23T01:00:00Z"), {
    artifacts: {
      "sentiment.json": overCap, "mode.json": nested(33), "theme.json": JSON.stringify({ items: "长".repeat(100_000) }),
      "leader.json": "{not json", "environment.json": "[".repeat(10000) + "]".repeat(10000),
    },
  });
  body = await readAnalysisRuns(past);
  assert.deepEqual(body.runs.map((r) => [r.run, r.sealed, r.artifacts, r.marketRun]), [[over.run, true, {}, null]]);
  assert.equal(body.runs[0].bytes, await filesBytes(over.runDir)); // every unread file still counted
  assert.equal(body.latestRun, null);
  assert.doesNotThrow(() => JSON.stringify(body));

  // an artifact that parses but is not an object is no artifact either
  const odd = await strategyDir("face-runs-art-odd-");
  await makeRun(odd, new Date("2026-10-23T01:00:00Z"), { artifacts: { "mode.json": "[1,2]", "sentiment.json": "\"冰点\"" } });
  assert.deepEqual((await readAnalysisRuns(odd)).runs[0].artifacts, {});
});

test("readAnalysisRuns: run.json that does not parse lists the run with nulls and bytes still counted", async () => {
  const dir = await strategyDir("face-runs-manifest-");
  const broken = await makeRun(dir, new Date("2026-10-23T01:00:00Z"), { artifacts: { "mode.json": MODE } });
  await writeFile(join(broken.runDir, "run.json"), "{not json");
  const body = await readAnalysisRuns(dir);
  // a manifest that does not parse names no artifact, so the mode.json beside it is not accepted
  assert.deepEqual(body.runs, [{
    run: broken.run, asOf: null, session: null, snapshotId: null, sealed: false, kind: null, artifacts: {}, marketRun: null,
    bytes: await filesBytes(broken.runDir), openedAt: null, sealedAt: null, frozen: [], boardsProvider: null,
  }]);
  assert.equal(body.latestRun, null); // not known sealed

  // over its 8 KiB cap, or off the manifest's types: the same nulls
  const big = await makeRun(await strategyDir("face-runs-manifest-big-"), new Date("2026-10-23T01:00:00Z"));
  await writeFile(join(big.runDir, "run.json"), JSON.stringify({ run: big.run, kind: "strategy", sealed_at: "x", pad: "x".repeat(8 * 1024) }));
  const odd = await makeRun(await strategyDir("face-runs-manifest-odd-"), new Date("2026-10-23T01:00:00Z"));
  await writeFile(join(odd.runDir, "run.json"), JSON.stringify({ kind: "other", as_of: 20261023, snapshot_id: 7, sealed_at: true }));
  for (const runDir of [big.runDir, odd.runDir]) {
    const [row] = (await readAnalysisRuns(join(runDir, "..", ".."))).runs;
    assert.deepEqual([row.asOf, row.snapshotId, row.sealed, row.kind], [null, null, false, null]);
  }
});

test("readAnalysisRuns: frozen is the evidence sources, in order, strings only; openedAt and sealedAt come from the manifest", async () => {
  const dir = await strategyDir("face-runs-frozen-");
  const sealed = await makeRun(dir, new Date("2026-10-25T01:00:00Z"));          // one quotes freeze, sealed a second later
  const open = await makeRun(dir, new Date("2026-10-26T01:00:00Z"), { open: true });
  const { runs } = await readAnalysisRuns(dir);
  assert.deepEqual(runs.map((r) => r.run), [open.run, sealed.run]);
  assert.deepEqual(runs[1].frozen, ["quotes"]);
  assert.equal(runs[1].openedAt, "2026-10-25T01:00:00.000Z");
  assert.equal(runs[1].sealedAt, "2026-10-25T01:00:01.000Z");
  assert.equal(runs[0].sealedAt, null);
  // a manifest whose evidence is not an array, or whose entries lack a string source: frozen is empty, the run still lists
  const manifest = JSON.parse(await readFile(join(open.runDir, "run.json"), "utf8"));
  await writeFile(join(open.runDir, "run.json"), JSON.stringify({ ...manifest, evidence: [{ source: 7 }, "x", { file: "evidence-index.json" }] }));
  assert.deepEqual((await readAnalysisRuns(dir)).runs[0].frozen, []);
  await writeFile(join(open.runDir, "run.json"), JSON.stringify({ ...manifest, evidence: "none" }));
  assert.deepEqual((await readAnalysisRuns(dir)).runs[0].frozen, []);
});

test("readAnalysisRuns: boardsProvider is the boards evidence entry's provider string; an older run, a non-object entry or a non-string reads null", async () => {
  const dir = await strategyDir("face-runs-provider-");
  const made = await makeRun(dir, new Date("2026-10-25T01:00:00Z"));
  const manifest = JSON.parse(await readFile(join(made.runDir, "run.json"), "utf8"));
  const read = async (evidence: unknown) => {
    await writeFile(join(made.runDir, "run.json"), JSON.stringify({ ...manifest, evidence }));
    return (await readAnalysisRuns(dir)).runs[0].boardsProvider;
  };
  assert.equal(await read([{ source: "quotes", provider: "x" }, { source: "boards", provider: "同花顺问财", fallback_from: { provider: "东方财富", code: "e" } }]), "同花顺问财");
  assert.equal(await read([{ source: "boards", provider: "东方财富" }]), "东方财富");
  assert.equal(await read([{ source: "boards" }]), null);
  assert.equal(await read([{ source: "boards", provider: 7 }]), null);
  assert.equal(await read(["boards", null, { source: "quotes", provider: "同花顺问财" }]), null);
  assert.equal(await read("boards"), null);
});

test("readAnalysisRuns: an artifact's missingSources and marketRun; malformed fields read as empty and null", async () => {
  const dir = await strategyDir("face-runs-artifact-fields-");
  const theme = { module: "theme", contract_version: "2", status: "NOT_EVALUABLE", missing_sources: ["boards"], mainline_candidates: [], theme_stage: "UNKNOWN", rotation: "UNKNOWN" };
  const leader = { module: "leader", contract_version: "2", status: "OK", market_run: "20261028T020953Z-f3b89ce6", leader_candidates: [], top_pattern_flags: [] };
  const { run } = await makeRun(dir, new Date("2026-10-28T02:15:00Z"), { artifacts: { "theme.json": theme, "leader.json": leader, "environment.json": ENVIRONMENT_NOT_EVALUABLE } });
  const row = (await readAnalysisRuns(dir)).runs[0];
  assert.equal(row.run, run);
  assert.deepEqual(row.artifacts.theme.missingSources, ["boards"]);
  assert.equal(row.artifacts.theme.marketRun, null);
  assert.equal(row.artifacts.leader.marketRun, "20261028T020953Z-f3b89ce6");
  assert.deepEqual(row.artifacts.environment.missingSources, [], "the old fixture's missing is not missing_sources");
  await writeFile(join(dir, "analysis", run, "leader.json"), JSON.stringify({ ...leader, market_run: 5, missing_sources: ["a", 1] }));
  const again = (await readAnalysisRuns(dir)).runs[0];
  assert.equal(again.artifacts.leader.marketRun, null);
  assert.deepEqual(again.artifacts.leader.missingSources, []);
});

test("readAnalysisRuns: the cap option limits the rows and counts the rest", async () => {
  const dir = await strategyDir("face-runs-cap-");
  for (const day of [21, 22, 23]) await makeRun(dir, new Date(`2026-10-${day}T01:00:00Z`));
  const capped = await readAnalysisRuns(dir, { cap: 2 });
  assert.equal(capped.runs.length, 2);
  assert.equal(capped.runsOmitted, 1);
  assert.equal((await readAnalysisRuns(dir)).runsOmitted, 0);
});

test("MODULE_HEADLINES equals the plugins' MODULES table, name for name and field for field", () => {
  assert.deepEqual(
    MODULE_HEADLINES.map((m) => ({ name: m.name, file: m.file, headline: [...m.headline] })),
    MODULES.map((m) => ({ name: m.name, file: m.file, headline: [...m.headline] })),
  );
});

/** A registry standing in for ctx.workspaceRegistry: the same path
 * canonicalization (via `fs.realpath`) and the same rejection of a
 * nonexistent/non-directory path that the real `create` has, the same
 * create idempotence, the same membership early-out on `attachSession`, and
 * a `status()` that genuinely checks the directory rather than being told
 * what to answer. `attachSession` additionally rejects any session id named
 * in `rejectSessionIds`, standing in for the real header-cwd-mismatch
 * rejection. `setTitle` is here because the real entity has it
 * (`dsh-workspace/lib/types/types.d.ts:49`)
 * and `/api/workspace.rename` is how the operator reaches it - a fake without
 * it could not tell "the reconcile does not rename" from "nothing can rename".
 * Exported because Task 7 reuses it. */
export function fakeRegistry(opts: { rejectSessionIds?: readonly string[] } = {}): { registry: any; attaches: string[] } {
  const rejectSessionIds = new Set(opts.rejectSessionIds ?? []);
  const byRealPath = new Map<string, any>();
  const attaches: string[] = [];
  let next = 0;
  const registry = {
    archivedSessionIds: [] as string[],
    list: () => [...byRealPath.values()],
    async create(path: string, title?: string) {
      // The real registry canonicalizes via fs.realpath and rejects a
      // nonexistent or non-directory path outright (it throws before ever
      // recording anything) - mirror both, so a reconcile racing a deleted
      // directory, or leaning on the raw `join()` spelling instead of the
      // canonical one, can't pass by accident here and only fail for real.
      const real = await realpath(path);
      if (!(await stat(real)).isDirectory()) throw new Error(`not a directory: ${path}`);
      const had = byRealPath.get(real);
      if (had !== undefined) return had; // idempotent; title unchanged
      const ws = {
        id: `ws-${++next}`,
        path: real,
        title: title ?? real.split("/").pop(),
        sessionIds: [] as string[],
        async setTitle(next: string) {
          ws.title = next;
        },
        async attachSession(sessionId: string) {
          if (ws.sessionIds.includes(sessionId)) return; // membership early-out
          if (rejectSessionIds.has(sessionId)) {
            throw new Error(`cwd mismatch: ${sessionId} does not belong to ${ws.path}`);
          }
          attaches.push(`${ws.id}:${sessionId}`);
          ws.sessionIds.push(sessionId);
        },
        async status() {
          // A workspace's directory can vanish after it was created; report
          // that instead of throwing, same as the real registry.
          try {
            return (await stat(ws.path)).isDirectory() ? "ok" as const : "missing-dir" as const;
          } catch {
            return "missing-dir" as const;
          }
        },
      };
      byRealPath.set(real, ws);
      return ws;
    },
  };
  return { registry, attaches };
}

test("the reconcile adopts the workbench alone and never a strategy folder", async () => {
  const root = await makeRoot();
  const { registry: base, attaches } = fakeRegistry();
  const created: string[] = [];
  const registry = { ...base, create: async (path: string) => { created.push(path); return base.create(path); } };
  const sessions = [
    { sessionId: "session-a", cwd: root },
    { sessionId: "session-b", cwd: join(root, "strategies", "alpha") },
    { sessionId: "session-c", cwd: "/Users/pan/Desktop/trend-dragon" },
  ];
  const first = await reconcileChannels({ registry, root, sessions });

  assert.deepEqual(created, [root], "registry.create called once, with the root");
  assert.deepEqual(first.channels.map((c) => c.name), [WORKBENCH]);
  assert.equal("status" in first.channels[0], false, "a row carries no status");
  assert.deepEqual(first.ungrouped.map((s) => s.sessionId), ["session-b", "session-c"], "a strategy's session and a foreign one are counted, never dropped");
  assert.equal(attaches.length, 1, "session-a to the workbench");

  const second = await reconcileChannels({ registry, root, sessions });
  assert.equal(attaches.length, 1, "a repeat listing attaches nothing new");
  assert.deepEqual(second.channels.map((c) => c.workspaceId), first.channels.map((c) => c.workspaceId), "ids are stable");
});

test("a registered workspace under strategies/ is left out of the rows; its sessions are ungrouped", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  /* the records dsh's registry kept from when every strategy folder was a channel, one by a linked spelling of the root */
  const alpha = await registry.create(join(root, "strategies", "alpha"));
  await alpha.attachSession("session-old");
  const linkedRoot = await mkdtemp(join(tmpdir(), "face-linked-root-"));
  await rm(linkedRoot, { recursive: true });
  await symlink(root, linkedRoot);
  const viaLink = { ...(await registry.create(join(linkedRoot, "strategies", "市场情绪"))), path: join(linkedRoot, "strategies", "市场情绪") };
  const elsewhere = await mkdtemp(join(tmpdir(), "face-elsewhere-"));
  const other = await registry.create(elsewhere);
  const listed = registry.list;
  registry.list = () => [...listed().filter((ws: { path: string }) => !ws.path.endsWith("市场情绪")), viaLink];
  const sessions = [{ sessionId: "session-old", cwd: join(root, "strategies", "alpha") }, { sessionId: "session-new", cwd: join(root, "strategies", "alpha") }];

  const out = await reconcileChannels({ registry, root: linkedRoot, sessions });
  assert.deepEqual(out.channels.map((c) => c.workspaceId).sort(), [out.channels.find((c) => c.isRoot)!.workspaceId, other.id].sort(),
    "the workbench and a workspace outside strategies/; none under it, as written or by real path");
  assert.deepEqual(out.ungrouped.map((s) => s.sessionId), ["session-old", "session-new"]);
  assert.deepEqual(alpha.sessionIds, ["session-old"], "the old record stays in the registry, untouched");
  assert.equal(registry.list().length, 4, "nothing removed from the registry");
});

test("reconcileChannels leaves the display title to the registry, so the repo root keeps the basename default", async () => {
  const root = await mkdtemp(join(tmpdir(), "face-title-"));
  const { registry } = fakeRegistry();

  const out = await reconcileChannels({ registry, root, sessions: [] });
  const workbench = out.channels.find((c) => c.isRoot)!;

  assert.equal(workbench.name, WORKBENCH, "the directory-side identity is still the code's");
  assert.equal(
    workbench.title,
    (await realpath(root)).split("/").pop(),
    "the display title is the registry's own basename default - the face passes no title, because a title it passed would be honored on a first listing and silently dropped on every one after",
  );
});

test("reconcileChannels never overwrites a title the operator renamed", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  const first = await reconcileChannels({ registry, root, sessions: [] });
  const workbench = first.channels.find((c) => c.isRoot)!;

  // exactly what `/api/workspace.rename` does: Workspace.setTitle
  await registry.list().find((ws: { id: string }) => ws.id === workbench.workspaceId)!.setTitle("动量");

  const second = await reconcileChannels({ registry, root, sessions: [] });
  const renamed = second.channels.find((c) => c.isRoot)!;
  assert.equal(renamed.title, "动量", "a listing is a read of the title, never a write");
  assert.equal(renamed.name, WORKBENCH, "and the rename never touched the directory-side name");
});

test("reconcileChannels reports a missing directory instead of deleting it", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  // A missing-dir workspace arises only by deleting a directory AFTER a
  // successful create - the real registry rejects `create` on a directory
  // that never existed, so that is the only honest way to set this up.
  const vanishedDir = await mkdtemp(join(tmpdir(), "face-vanished-"));
  await registry.create(vanishedDir);
  await rm(vanishedDir, { recursive: true, force: true });

  const out = await reconcileChannels({ registry, root, sessions: [] });
  const gone = out.channels.find((c) => !c.isRoot);
  assert.equal(gone?.missingDir, true, "a registered workspace whose directory is gone still lists, greyed");
});

test("reconcileChannels attaches only sessions whose cwd IS the channel directory", async () => {
  const root = await makeRoot();
  const { registry, attaches } = fakeRegistry();
  await reconcileChannels({
    registry, root,
    sessions: [{ sessionId: "session-deep", cwd: join(root, "notes") }],
  });
  assert.deepEqual(attaches, [], "a subdirectory is not the channel; the host would reject the attach anyway");
});

test("reconcileChannels: a session the host refuses to attach falls into ungrouped, not vanishes", async () => {
  const root = await makeRoot();
  const { registry, attaches } = fakeRegistry({ rejectSessionIds: ["session-bad"] });
  const sessions = [{ sessionId: "session-bad", cwd: root }];

  const out = await reconcileChannels({ registry, root, sessions });
  assert.deepEqual(attaches, [], "the host's rejection is not forced through");
  assert.deepEqual(
    out.ungrouped.map((s) => s.sessionId),
    ["session-bad"],
    "a session the host refuses to attach is reported, never silently dropped (Rule 5)",
  );
});

/* ---------- C1: the reconcile must see persisted history, not only live
 * sessions (main.ts's `listSessions` now feeds it `mergeSessionHeads`) ---------- */

test("mergeSessionHeads: a persisted-only session is kept, and a live entry wins over a stale persisted one", () => {
  const persisted = [
    { sessionId: "persisted-only", cwd: "/repo/strategies/alpha" },
    { sessionId: "both", cwd: "/stale/cwd" },
  ];
  const live = [{ sessionId: "both", cwd: "/fresh/cwd" }];
  assert.deepEqual(mergeSessionHeads(persisted, live), [
    { sessionId: "persisted-only", cwd: "/repo/strategies/alpha" },
    { sessionId: "both", cwd: "/fresh/cwd" },
  ], "the persisted-only session survives, and the live cwd wins for the shared id");
});

test("listSessionHeads: a durable-read failure degrades to live-only, and is reported not swallowed", async () => {
  const boom = new Error("corrupt header frame");
  const seen: unknown[] = [];
  const heads = await listSessionHeads(
    () => Promise.reject(boom),
    () => [{ sessionId: "live-1", cwd: "/repo" }],
    (err) => seen.push(err),
  );
  // Grouping is INCOMPLETE, never absent: the live sessions still bucket.
  assert.deepEqual(heads, [{ sessionId: "live-1", cwd: "/repo" }]);
  // Rule 5: the failure is surfaced, not eaten.
  assert.deepEqual(seen, [boom]);
});

test("listSessionHeads: the durable listing is unioned in when it works, and nothing is reported", async () => {
  const seen: unknown[] = [];
  const heads = await listSessionHeads(
    () => Promise.resolve([{ sessionId: "old-1", cwd: "/repo/a" }]),
    () => [{ sessionId: "live-1", cwd: "/repo/b" }],
    (err) => seen.push(err),
  );
  assert.deepEqual(heads.map((h) => h.sessionId), ["old-1", "live-1"]);
  assert.equal(seen.length, 0);
});

test("mergeSessionHeads: neither list is favoured for ORDER, only live wins on a shared id", () => {
  assert.deepEqual(mergeSessionHeads([], []), []);
  assert.deepEqual(
    mergeSessionHeads([{ sessionId: "a", cwd: "/x" }], []),
    [{ sessionId: "a", cwd: "/x" }],
    "persisted alone still surfaces",
  );
  assert.deepEqual(
    mergeSessionHeads([], [{ sessionId: "a", cwd: "/x" }]),
    [{ sessionId: "a", cwd: "/x" }],
    "live alone still surfaces",
  );
});

test("reconcileChannels attaches a session that ONLY the persisted listing reports - exactly what main.ts now feeds it", async () => {
  const root = await makeRoot();
  const { registry, attaches } = fakeRegistry();
  // Mirrors main.ts's real wiring: sessionPersistence.list() (durable
  // history) merged with sessions.list() (live only) via mergeSessionHeads.
  // Nothing is live here - the session is on disk only, which is exactly
  // the C1 gap: feeding the reconcile from `sessions.list()` alone would
  // report zero sessions and never attach it.
  const persistedOnly = mergeSessionHeads(
    [{ sessionId: "session-from-disk", cwd: root }],
    [],
  );
  const out = await reconcileChannels({ registry, root, sessions: persistedOnly });
  const workbench = out.channels.find((c) => c.isRoot)!;
  assert.deepEqual(attaches, [`${workbench.workspaceId}:session-from-disk`], "a persisted-only session is attached");
  assert.deepEqual(out.ungrouped, [], "it is not left ungrouped just because it was never live");
});

/* ---------- the routes (Task 7) ---------- */

function fakeRes(): { out: { status: number; body: string }; res: ServerResponse } {
  const out = { status: 0, body: "" };
  const res = {
    writeHead(status: number) { out.status = status; return res; },
    end(body?: string | Buffer) { out.body = String(body ?? ""); return res; },
  };
  return { out, res: res as unknown as ServerResponse };
}

function getReq(host?: string): IncomingMessage {
  return { headers: host === undefined ? {} : { host }, method: "GET" } as unknown as IncomingMessage;
}

function postReq(body: string, host = "127.0.0.1:3090"): IncomingMessage {
  const req = Readable.from([Buffer.from(body)]) as unknown as IncomingMessage;
  (req as { headers: unknown }).headers = { host, "content-type": "application/json" };
  (req as { method: string }).method = "POST";
  return req;
}

/** The memory's names as a strategyNames read answers them: connected with `names`, or the not-connected answer. */
type Names = Awaited<ReturnType<ChannelRouteDeps["strategyNames"]>>;
const named = (...names: string[]): (() => Promise<Names>) => async () => ({ connected: true, names });

async function routesFor(root: string, strategyNames: () => Promise<Names> = named()): Promise<Map<string, WebRoute>> {
  const { registry } = fakeRegistry();
  const routes: WebRoute[] = [];
  registerChannelRoutes({ register: (route) => routes.push(route) }, {
    registry, root,
    listSessions: async () => [],
    lunhuiMounted: () => false,
    strategyNames,
  });
  return new Map(routes.map((r) => [r.path, r]));
}

test("routes: exactly two paths, and every one refuses a forged Host FIRST", async () => {
  const routes = await routesFor(await makeRoot());
  assert.deepEqual([...routes.keys()].sort(), ["/data/channels.json", "/data/modules.json"]);
  for (const [path, route] of routes) {
    const forged = fakeRes();
    await route.handler(postReq('{"name":"x"}', "evil.example.com"), forged.res);
    assert.equal(forged.out.status, 403, path);
    assert.equal(forged.out.body, '{"ok":false,"error":"forbidden"}', `${path} echoes nothing`);
  }
});

/** The retired overview's path, spelled in parts so a search of the tree for it finds no reader. */
const OVERVIEW = ["", "data", "channels", "overview"].join("/");

test("POST of the channel overview is not mounted", async () => {
  const rec = recorder();
  registerChannelRoutes(rec, { registry: fakeRegistry().registry, root: await makeRoot(), listSessions: async () => [], lunhuiMounted: () => true, strategyNames: named() });
  assert.deepEqual(rec.paths(), ["/data/channels.json", "/data/modules.json"]);
  await assert.rejects(rec.call(OVERVIEW, { method: "POST", json: { workspaceId: "ws-1" } }), /no route is registered/);
});

test("/data/modules.json lists the memory's strategies by name, a folder never made", async () => {
  const root = await realpath(await makeRoot());
  const made = await makeRun(join(root, "strategies", "alpha"), new Date("2026-10-23T01:00:00Z"), { artifacts: { "mode.json": MODE } });
  /* beta: no folder; linked: a folder that is a link to one with runs; not-a-name: off the grammar */
  const outside = await strategyDir("face-modules-outside-");
  await makeRun(outside, new Date("2026-10-24T01:00:00Z"), { artifacts: { "mode.json": { ...MODE, mode: "OUTSIDE-ONLY" } } });
  await symlink(outside, join(root, "strategies", "linked"));
  const routes = await routesFor(root, named("beta", "alpha", "linked", "Not_A_Name", "cn-market"));
  const out = fakeRes();
  await routes.get("/data/modules.json")!.handler(getReq("127.0.0.1:3090"), out.res);
  assert.equal(out.out.status, 200);
  const body = JSON.parse(out.out.body);
  assert.deepEqual(Object.keys(body).sort(), ["channels", "mounted", "ok", "root"]);
  assert.deepEqual(body.channels.map((c: { channel: string; kind: string; runs: unknown[] }) => [c.channel, c.kind, c.runs.length]), [
    ["beta", "strategy", 0], ["alpha", "strategy", 1], ["linked", "strategy", 0], ["Not_A_Name", "strategy", 0], ["cn-market", "market", 0],
  ], "the memory's order; a folder missing, a link or a name off the grammar lists with no runs");
  assert.equal(body.channels[1].runs[0].run, made.run);
  assert.ok(body.channels.every((c: object) => !("workspaceId" in c) && !("unreadable" in c)));
  assert.doesNotMatch(out.out.body, /OUTSIDE-ONLY/);
  for (const name of ["beta", "cn-market"]) await assert.rejects(lstat(join(root, "strategies", name)), (err: NodeJS.ErrnoException) => err.code === "ENOENT", `${name} never made`);
});

test("/data/modules.json with the memory not connected: no channels and the memory's answer", async () => {
  const root = await realpath(await makeRoot());
  await makeRun(join(root, "strategies", "alpha"), new Date("2026-10-23T01:00:00Z"));
  const answers: Names[] = [
    { connected: false, why: "not connected", say: "the row is off" },
    { connected: false, why: "late", say: "the memory did not answer in time" },
  ];
  for (const answer of answers) {
    const routes = await routesFor(root, async () => answer);
    const out = fakeRes();
    await routes.get("/data/modules.json")!.handler(getReq("127.0.0.1:3090"), out.res);
    assert.equal(out.out.status, 200);
    assert.deepEqual(JSON.parse(out.out.body), { ok: true, mounted: false, root, channels: [], memory: answer }, "no folder is listed in its place");
  }
});

test("routes: the listing carries channels, the ungrouped count, the archive set, and (empty) preset hints", async () => {
  const routes = await routesFor(await makeRoot());
  const ok = fakeRes();
  await routes.get("/data/channels.json")!.handler(getReq("127.0.0.1:3090"), ok.res);
  assert.equal(ok.out.status, 200);
  const payload = JSON.parse(ok.out.body) as { ok: boolean; channels: { name: string }[]; ungrouped: unknown[]; archived: unknown[]; presets: unknown };
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.channels.map((c) => c.name), ["workbench"]);
  assert.deepEqual(payload.ungrouped, []);
  assert.deepEqual(payload.archived, []);
  assert.deepEqual(payload.presets, {}, "present even when no session names a preset");
});

/* ---------- the preset hints (dsh 0.2: the list summary lost `agentPreset`) ---------- */

test("presetHintsOf: every head that names a preset, by session id; blank and absent are left out", () => {
  assert.deepEqual(presetHintsOf([
    { sessionId: "room", cwd: "/c", agentPreset: "gravit" },
    { sessionId: "m1", cwd: "/c", agentPreset: "buffett" },
    { sessionId: "plain", cwd: "/c" },
    { sessionId: "blank", cwd: "/c", agentPreset: "" },
  ]), { room: "gravit", m1: "buffett" });
  assert.deepEqual(presetHintsOf([]), {});
});

test("presetHintsOf: a session id is a plain key, never the object's prototype", () => {
  const hints = presetHintsOf([{ sessionId: "__proto__", agentPreset: "buffett" }]);
  assert.equal(Object.getPrototypeOf(hints), Object.prototype);
  assert.equal(Object.hasOwn(hints, "__proto__"), true);
  assert.equal(JSON.parse(JSON.stringify(hints)).__proto__, "buffett");
});

test("routes: the listing's presets come from the same merged heads the reconcile ran on - live winning over persisted", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  const routes: WebRoute[] = [];
  registerChannelRoutes({ register: (route) => routes.push(route) }, {
    registry, root,
    // The shape main.ts feeds: persisted heads (from snapshot headers) merged with live ones.
    listSessions: () => listSessionHeads(
      async () => [
        { sessionId: "cold-bot", cwd: root, agentPreset: "buffett" },
        { sessionId: "re-pointed", cwd: root, agentPreset: "gravit" },
      ],
      () => [{ sessionId: "re-pointed", cwd: root, agentPreset: "speculator" }, { sessionId: "live-host", cwd: root }],
      () => { throw new Error("the durable listing did not fail here"); },
    ),
    lunhuiMounted: () => false,
    strategyNames: named(),
  });
  const out = fakeRes();
  await routes.find((r) => r.path === "/data/channels.json")!.handler(getReq("127.0.0.1:3090"), out.res);
  assert.equal(out.out.status, 200);
  const payload = JSON.parse(out.out.body) as { presets: Record<string, string>; channels: { isRoot: boolean; sessionIds: string[] }[] };
  assert.deepEqual(payload.presets, { "cold-bot": "buffett", "re-pointed": "speculator" });
  // The same read fed the reconcile: the cold bot session attached to the workbench.
  assert.deepEqual(payload.channels.find((c) => c.isRoot)!.sessionIds, ["cold-bot", "re-pointed", "live-host"]);
});

test("channels.json names each session's strategy from its cwd", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  const routes: WebRoute[] = [];
  registerChannelRoutes({ register: (route) => routes.push(route) }, {
    registry, root,
    listSessions: async () => [
      { sessionId: "id1", cwd: join(root, "strategies", "s1") },
      { sessionId: "deep", cwd: join(root, "strategies", "a", "b") },
      { sessionId: "home", cwd: root },
      { sessionId: "none" },
      { sessionId: "__proto__", cwd: join(root, "strategies", "s2") },
      { sessionId: "drill", cwd: join(root, "strategies", "room-drill") },
      { sessionId: "template", cwd: join(root, "strategies", "_template") },
      { sessionId: "mood", cwd: join(root, "strategies", "市场情绪") },
    ],
    lunhuiMounted: () => false,
    strategyNames: named(),
  });
  const out = fakeRes();
  await routes.find((r) => r.path === "/data/channels.json")!.handler(getReq("127.0.0.1:3090"), out.res);
  assert.equal(out.out.status, 200);
  const payload = JSON.parse(out.out.body) as { strategies: Record<string, string> };
  assert.equal(Object.getPrototypeOf(payload.strategies), Object.prototype);
  assert.equal(Object.hasOwn(payload.strategies, "__proto__"), true, "a session id is a plain key");
  const { ["__proto__"]: proto, ...rest } = payload.strategies;
  assert.equal(proto, "s2");
  assert.deepEqual(rest, { id1: "s1", drill: "room-drill" },
    "only a cwd that is exactly strategies/<name> with a strategy's name; the root, a deeper folder, no cwd, _template and 市场情绪 name none");
});

test("routes: a body that cannot be serialized answers one clean 500 with fixed text, never a head and then a throw", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  const routes: WebRoute[] = [];
  registerChannelRoutes({ register: (route) => routes.push(route) }, {
    registry, root,
    // a head no channel adopts rides the listing's `ungrouped` verbatim: a value JSON.stringify refuses
    listSessions: async () => [{ sessionId: "stray", cwd: "/nowhere", size: 1n }] as never,
    lunhuiMounted: () => false,
    strategyNames: named(),
  });
  const byPath = new Map(routes.map((r) => [r.path, r]));
  // a response that refuses a second head, as Node's does once the first is written
  const heads: number[] = [];
  let sent = "";
  const res = {
    writeHead(status: number) {
      if (heads.length > 0) throw Object.assign(new Error("Cannot write headers after they are sent"), { code: "ERR_HTTP_HEADERS_SENT" });
      heads.push(status);
      return res;
    },
    end(chunk?: string) { sent = String(chunk ?? ""); return res; },
  };
  await byPath.get("/data/channels.json")!.handler(getReq("127.0.0.1:3090"), res as unknown as ServerResponse);
  assert.deepEqual(heads, [500]);
  assert.deepEqual(JSON.parse(sent), { ok: false, error: "response could not be serialized" });
});

test("the channel roster routes are gone: none of the three POSTs is registered", async () => {
  const routes = await routesFor(await makeRoot());
  for (const path of ["/data/channels", "/data/channels/agents", "/data/channels/bots"]) {
    assert.equal(routes.has(path), false, `${path} answers the web server's own 404`);
  }
});

test("readRunManifests lists run directories by the id form, newest first, and says why a manifest is unusable", async () => {
  assert.equal(RUN_MANIFEST_MAX_BYTES, 8 * 1024);
  assert.ok(ANALYSIS_RUN_RE.test("20261127T081000Z-000000a1") && !ANALYSIS_RUN_RE.test("notes"));
  const outside = await strategyDir("face-manifests-outside-");
  const foreign = await makeRun(outside, new Date("2026-10-23T01:00:00Z"));
  const dir = await strategyDir("face-manifests-");
  const sealed = await makeRun(dir, new Date("2026-10-24T01:00:00Z"), { kind: "market" });
  const open = await makeRun(dir, new Date("2026-10-23T01:00:00Z"), { open: true });
  /* a run directory that is a link, and a stray directory: neither listed */
  await symlink(foreign.runDir, join(dir, "analysis", "20261029T000000Z-dddddddd"));
  await mkdir(join(dir, "analysis", "notes"));
  /* no run.json, a symlinked one, a 20 KiB one, one not JSON, one a list */
  const at = (id: string): string => join(dir, "analysis", id);
  await mkdir(at("20261028T000000Z-0000000e"));
  await mkdir(at("20261027T000000Z-0000000f"));
  await symlink(join(foreign.runDir, "run.json"), join(at("20261027T000000Z-0000000f"), "run.json"));
  await mkdir(at("20261026T000000Z-00000010"));
  await writeFile(join(at("20261026T000000Z-00000010"), "run.json"), JSON.stringify({ pad: "x".repeat(20 * 1024) }));
  await mkdir(at("20261025T000000Z-00000011"));
  await writeFile(join(at("20261025T000000Z-00000011"), "run.json"), "{ not json");
  await mkdir(at("20261025T000000Z-00000012"));
  await writeFile(join(at("20261025T000000Z-00000012"), "run.json"), "[1, 2]");
  const all = await readRunManifests(dir, 200);
  assert.deepEqual(all.map((m) => m.run), [
    "20261028T000000Z-0000000e", "20261027T000000Z-0000000f", "20261026T000000Z-00000010", "20261025T000000Z-00000012", "20261025T000000Z-00000011",
    sealed.run, open.run,
  ]);
  assert.deepEqual(all.slice(0, 5).map((m) => ("missing" in m ? "missing" : "unusable" in m ? "unusable" : "manifest")),
    ["missing", "unusable", "unusable", "unusable", "unusable"]);
  const [s, o] = all.slice(5) as Array<{ run: string; manifest: Record<string, unknown> }>;
  assert.equal(s.manifest.kind, "market");
  assert.equal(typeof s.manifest.sealed_at, "string");
  assert.equal(o.manifest.sealed_at, null);
  assert.deepEqual((await readRunManifests(dir, 2)).map((m) => m.run), ["20261028T000000Z-0000000e", "20261027T000000Z-0000000f"], "the newest cap");
  /* no analysis/, a linked one, a file: thrown as readAnalysisRuns throws */
  await assert.rejects(readRunManifests(await strategyDir("face-manifests-bare-"), 5), (err: NodeJS.ErrnoException) => err.code === "ENOENT");
  const linked = await strategyDir("face-manifests-link-");
  await symlink(join(dir, "analysis"), join(linked, "analysis"));
  await assert.rejects(readRunManifests(linked, 5), (err: NodeJS.ErrnoException) => err.code === "ENOTDIR");
  await assert.rejects(readRunManifests(join(dir, "nowhere"), 5), (err: NodeJS.ErrnoException) => err.code === "ENOENT");
});

test("countRuns: no folder or no analysis/ or a file there is none; else the run count and the newest id", async () => {
  const dir = await strategyDir("face-count-runs-");
  for (const run of ["20261026T234404Z-add77a02", "20261027T202103Z-2f2ca7ca"]) await mkdir(join(dir, "analysis", run), { recursive: true });
  assert.deepEqual(await countRuns(dir), { count: 2, newest: "20261027T202103Z-2f2ca7ca" });
  assert.deepEqual(await countRuns(join(dir, "missing")), { count: 0, newest: null });
  const bare = await strategyDir("face-count-runs-bare-");
  assert.deepEqual(await countRuns(bare), { count: 0, newest: null });
  await writeFile(join(bare, "analysis"), "a file");
  assert.deepEqual(await countRuns(bare), { count: 0, newest: null });
});
