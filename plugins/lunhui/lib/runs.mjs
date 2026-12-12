// face/plugins/lunhui/lib/runs.mjs
/**
 * The Lunhui run-directory contract (spec D4, D5, §5.1 "Anchoring"): the Lunhui rows' only
 * file-system boundary, reached through the `lunhuiRuns` service of `runs-row.mjs`. Every
 * `strategy` and `run` argument a tool receives is resolved here, so a model's argument names a
 * strategy and a run, never a path. New in the graft, not a port: the source plugin was handed
 * one private run directory per process (spec D5).
 *
 * A strategy is a name in the face's channel grammar - `NAME_RE` in `face/src/channels.ts`,
 * compared in NFC as the face compares and creates channels - that the wired reader knows: the
 * face's reader asks the memory, the strategy's only source, and answers its working folder, its
 * thesis and its falsification (`resolveStrategy`), and that folder must be a real directory under
 * the strategies root. No reader wired, nothing resolves. A run is an id in
 * `RUN_ID_RE` naming a real directory under the strategy's own real `analysis/` directory. Each
 * check `lstat`s the entry, so a symbolic link is refused, never followed, and containment compares
 * `realpath`s, so the temp directory's own link on macOS (`/var` -> `/private/var`) is neither an
 * escape nor a false refusal. The returned names and directories are the on-disk ones, so on a
 * case-insensitive volume `foo` and `Foo` resolve to one strategy under one name. A directory this
 * module returned is checked again before every use: `createRun` and `resolveRun` check the strategy
 * directory, and every file operation checks the run directory it is given, that it still is that
 * real directory - its own realpath, not since swapped for a link, itself or above - before anything
 * is made, found, read or written under it.
 *
 * On top of the anchoring sit the run's states (modules spec §5.1, A4): `openRun` makes the run
 * with its `run.json` and `metrics.json`, `addEvidence` freezes one `evidence-<source>.json` per
 * source into an open run and lists it in `run.json`, `sealRun` fixes the run's `as_of` and
 * `snapshot_id`, after which no evidence lands, and `readRun` reads both files back, `metrics.json`
 * fail-open (A7). For the modules, `readEvidence` reads one source's file back under its own cap,
 * and `writeArtifact` lands a module's artifact and names it in `run.json` (A10); for the mode,
 * `listRuns` names a strategy's runs (A11).
 *
 * A refusal is a `LunhuiError` whose message opens with its stable code - `NOT_A_STRATEGY`,
 * `BAD_RUN_ID`, `NO_SUCH_RUN`, `RUN_EXISTS`, and for the run's states `RUN_SEALED`,
 * `SOURCE_FROZEN`, `EVIDENCE_TOO_LARGE`, `RUN_TOO_LARGE` - followed by a Chinese reason, like the
 * tool descriptions it reaches (spec D14), that names no path. Any other file-system failure is
 * thrown as Node raised it, absolute path included, so a row must not forward its message
 * (spec §5.1 "Errors").
 *
 * No write goes through an existing inode, so neither a symbolic nor a hard link carries one out of
 * the run. A new file is opened `wx` (O_EXCL, which no link survives). A replaced file -
 * `analysis.json`, `run.json`, `metrics.json` - is written fresh, `wx` and 0o600, under a staging
 * name, then renamed over the old one: `analysis.pending.json` for the analysis, as spec §5.1 names
 * it, `run.pending.json` for the run's manifest, and a unique `metrics.json.<hex>.tmp` for each
 * metrics write, so concurrent writers never share one. A link, a directory or any other non-file
 * at one of those names is `NO_SUCH_RUN`. A read opens with O_NOFOLLOW and O_NONBLOCK, as
 * `src/bot-journal.ts` does, and reads from the opened handle only if it is a regular file with
 * exactly one link and at most `MAX_READ_BYTES`, 256 KiB: every file the rows read they wrote
 * itself, and what it reads goes to a remote model. Residuals: a check and the use after it are two
 * calls (Node has no `openat`), so a concurrent writer inside the strategy tree can still race them;
 * a hard-link copy of the tree (`cp -al`) cannot read its runs; a metrics write killed between its
 * staging write and its rename leaves its `metrics.json.<hex>.tmp` behind - inside the run, mode
 * 0o600, read by nothing - and it is not swept, since a sweep would race a concurrent writer's
 * staging file; and the order of two writes to one run - which metrics write lands last, two
 * submits at once, two evidence files at once - is the caller's.
 */

import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { hash } from "./contract.mjs";
import { MODULE_NAMES } from "./modules.mjs";

/** A refusal with a stable code word; the message is `<code>: <reason>`. */
export class LunhuiError extends Error {
  /**
   * @param {string} code the stable code word the message opens with
   * @param {string} reason what was refused, naming no path
   */
  constructor(code, reason) {
    super(`${code}: ${reason}`);
    this.name = "LunhuiError";
    /** The stable code word the message opens with. */
    this.code = code;
  }
}

/**
 * A strategy name: exactly the face's channel-name grammar, the literal of `NAME_RE` in
 * `face/src/channels.ts` - a letter or digit in any script first, then letters, digits, combining
 * marks, `-` and `_`, at most 41 code points - so a strategy is any channel the face can create and
 * one segment that is never `.`, `..` or a separator. `resolveStrategy` tests it in NFC.
 */
export const STRATEGY_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_-]{0,40}$/u;

/** A run id, as `newRunId` makes one and as a tool's `run` argument must be (spec D5). */
export const RUN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** A file of a run: one plain segment, never dot-led. The names are the rows' own, never a model's. */
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** The largest run file `readText` reads: spec §8 bounds a whole run at 256 KiB of JSON, and what is read reaches a model. */
const MAX_READ_BYTES = 256 * 1024;

const NOT_A_STRATEGY = {
  grammar: "策略名须合频道名规则：首字是任一文字的字母或数字，其后是字母、数字、- 或 _，至多 41 个字符。",
  directory: "策略根目录下没有这个策略的真实目录（不存在、是符号链接，或解析到根目录之外）。",
  /** @param {string} refused the reader's words, naming no path */
  memory: (refused) => `策略只存在记忆里，这里读不到它：${refused}`,
  unwired: "策略只存在记忆里，而 Lunhui 还没有接上记忆。",
  analysis: "策略目录里的 analysis/ 不是真实目录（是文件或符号链接），不能存放运行。",
};

/** A `run` argument off `RUN_ID_RE`; the rows' `refuse.badRunId` throws this one text too. @returns {LunhuiError} */
export function badRunId() {
  return new LunhuiError("BAD_RUN_ID", "运行编号须匹配 ^[A-Za-z0-9_-]{1,64}$，即冻结工具回复或 lunhui_read_run 里的 run。");
}

/** @returns {LunhuiError} */
function noSuchRun() {
  return new LunhuiError("NO_SUCH_RUN", "这个策略下没有这个运行目录（不存在、是符号链接，或不是目录）。");
}

/**
 * A run file that is missing, is not a regular file the run wrote itself, or is too large to read.
 * Its `unusableFile` names the file, so a caller can tell it from the run directory itself gone
 * (`noSuchRun`), which shares the code.
 * @param {string} name
 * @param {number} [maxBytes] the read's cap, which the reason states
 * @returns {LunhuiError & { unusableFile: string }}
 */
function unusableFile(name, maxBytes = MAX_READ_BYTES) {
  const error = new LunhuiError(
    "NO_SUCH_RUN",
    `运行目录里没有可用的 ${name}：须是这个运行自己写下、不超过 ${sizeWord(maxBytes)} 的普通文件，不是符号链接、目录或另有硬链接的文件。`,
  );
  return Object.assign(error, { unusableFile: name });
}

/**
 * Whether `path` lies strictly inside `base`; both are realpaths.
 * @param {string} base
 * @param {string} path
 */
function within(base, path) {
  return path.startsWith(base.endsWith(sep) ? base : base + sep);
}

/**
 * The realpath of `path` when `lstat` finds a real directory there - never a link - whose realpath
 * lies inside `base`, itself a realpath; null when there is none.
 * @param {string} path
 * @param {string} base
 * @returns {Promise<string | null>}
 */
async function directoryInside(path, base) {
  try {
    if (!(await lstat(path)).isDirectory()) return null;
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null;
    throw error;
  }
  const real = await realpath(path);
  return within(base, real) ? real : null;
}

/**
 * Whether `dir`, a directory this module returned (`resolveStrategy`, `createRun`, `resolveRun`),
 * still is that directory: `lstat` finds a real directory there, not a link, and its realpath is
 * itself, so no part of it became a link.
 * @param {string} dir
 */
async function stillResolved(dir) {
  try {
    return (await lstat(dir)).isDirectory() && (await realpath(dir)) === dir;
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return false;
    throw error;
  }
}

/**
 * What `lstat` finds at `path`: a regular file, nothing, or another entry (a link, a directory, a FIFO).
 * @param {string} path
 * @returns {Promise<"file" | "none" | "other">}
 */
async function entryKind(path) {
  try {
    return (await lstat(path)).isFile() ? "file" : "other";
  } catch (error) {
    if (error?.code === "ENOENT") return "none";
    throw error;
  }
}

/**
 * `name` inside `dir`. The name is one plain segment; anything else is a host bug, not a refusal.
 * @param {string} dir
 * @param {string} name
 */
function fileIn(dir, name) {
  if (typeof name !== "string" || !FILE_NAME_RE.test(name)) {
    throw new TypeError(`lunhui: a run file name is one plain segment, not ${JSON.stringify(name)}`);
  }
  return join(dir, name);
}

/**
 * Replace `name` in the run directory `dir` with `text`: written fresh at `staging` - `wx`, mode
 * 0o600 - then renamed over `name`, so no write goes through an existing inode and a reader sees the
 * old file or the new one, whole. `NO_SUCH_RUN` when `dir` is no longer the run directory it was,
 * or anything but a regular file holds `name` or `staging`; a regular file an interrupted write left
 * at `staging` is removed first, and a failed write or rename removes the staging file it made.
 * @param {string} dir a run directory `createRun` or `resolveRun` returned
 * @param {string} name
 * @param {string} staging
 * @param {string} text
 * @returns {Promise<void>}
 */
async function replaceFile(dir, name, staging, text) {
  const target = fileIn(dir, name);
  const temp = fileIn(dir, staging);
  if (!(await stillResolved(dir))) throw noSuchRun();
  if ((await entryKind(target)) === "other") throw unusableFile(name);
  if ((await entryKind(temp)) === "other") throw unusableFile(staging);
  await rm(temp, { force: true });
  try {
    await writeFile(temp, text, { flag: "wx", mode: 0o600 });
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * A strategy as the wired reader answers it: its working folder, its thesis and its falsification,
 * or the reader's refusal in words that name no path, with its reason when the reader gives one
 * (`MEMORY_UNAVAILABLE`'s keys tell a memory that could not answer from a strategy it does not know).
 * @typedef {{ dir: string, thesis: string, wrongIf: string } | { refused: string, why?: string }} StrategyReading
 */

/**
 * A reader's reason for a memory that could not answer, as the code the refusal opens with - not
 * ready (not connected, or no home made), late (past the read's bound), or a fault - so a route
 * answers 503, 504 or 502 rather than "no such strategy". Any other refusal is `NOT_A_STRATEGY`.
 * @type {Readonly<Record<string, string>>}
 */
export const MEMORY_UNAVAILABLE = Object.freeze({
  "not connected": "MEMORY_NOT_READY",
  "no home": "MEMORY_NOT_READY",
  late: "MEMORY_LATE",
  fault: "MEMORY_FAULT",
});

/**
 * Resolve a tool's `strategy` argument (spec D4) through `read`, the reader the face wires.
 * `NOT_A_STRATEGY` when the name fails the grammar (the reader is not asked), when no reader is
 * wired, when the reader refuses - its words after the reason; `MEMORY_NOT_READY`, `MEMORY_LATE` or
 * `MEMORY_FAULT` instead when its reason says the memory could not answer - or when the folder it answers is
 * missing, is a symbolic link or resolves outside the root (or is the root itself).
 * @param {string} root the strategies root, the `lunhui-runs` row's `config.strategiesRoot`
 * @param {unknown} name the tool's `strategy` argument
 * @param {((name: string) => Promise<StrategyReading>) | undefined} read the wired reader, or undefined
 * @returns {Promise<{ name: string, dir: string, thesis: string, wrongIf: string }>} the on-disk
 *   name, the directory's realpath, and the reader's thesis and falsification
 */
export async function resolveStrategy(root, name, read) {
  const wanted = typeof name === "string" ? name.normalize("NFC") : "";
  if (!STRATEGY_NAME_RE.test(wanted)) throw new LunhuiError("NOT_A_STRATEGY", NOT_A_STRATEGY.grammar);
  if (typeof read !== "function") throw new LunhuiError("NOT_A_STRATEGY", NOT_A_STRATEGY.unwired);
  const reading = await read(wanted);
  if (typeof reading?.refused === "string") {
    const code = typeof reading.why === "string" && Object.hasOwn(MEMORY_UNAVAILABLE, reading.why) ? MEMORY_UNAVAILABLE[reading.why] : "NOT_A_STRATEGY";
    throw new LunhuiError(code, NOT_A_STRATEGY.memory(reading.refused));
  }
  if (typeof reading?.dir !== "string" || typeof reading.thesis !== "string" || typeof reading.wrongIf !== "string") {
    throw new TypeError("lunhui: a strategy reading is { dir, thesis, wrongIf } or { refused }");
  }
  const base = await realpath(resolve(root));
  const dir = await directoryInside(resolve(reading.dir), base);
  if (!dir) throw new LunhuiError("NOT_A_STRATEGY", NOT_A_STRATEGY.directory);
  return { name: basename(dir), dir, thesis: reading.thesis, wrongIf: reading.wrongIf };
}

/**
 * The run ids under the strategy's `analysis/`, unsorted, for a module reading the strategy's
 * earlier runs (A11, A12: the mode's previous card): each entry's name in `RUN_ID_RE`, unchecked -
 * `resolveRun` checks the one a caller reads. None when `analysis/` is missing, a link or not a
 * directory. `NO_SUCH_RUN` when the strategy directory is no longer the real directory
 * `resolveStrategy` returned.
 * @param {string} strategyDir the directory `resolveStrategy` returned
 * @returns {Promise<string[]>}
 */
export async function listRuns(strategyDir) {
  if (!(await stillResolved(strategyDir))) throw noSuchRun();
  const analysis = await directoryInside(join(strategyDir, "analysis"), strategyDir);
  if (!analysis) return [];
  return (await readdir(analysis)).filter((name) => RUN_ID_RE.test(name));
}

/**
 * A new run id, `YYYYMMDDTHHMMSSZ-xxxxxxxx`: the UTC second of `now`, then eight lowercase hex from
 * `crypto.randomBytes`, so ids sort by time and two freezes in one second get distinct ids (a 1 in
 * 2^32 collision is `createRun`'s `RUN_EXISTS`). An invalid date throws `RangeError`.
 * @param {Date} [now]
 * @returns {string}
 */
export function newRunId(now = new Date()) {
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, "");
  return `${stamp}Z-${randomBytes(4).toString("hex")}`;
}

/**
 * Resolve a tool's `run` argument under the strategy's `analysis/` (spec D5). `BAD_RUN_ID` when the
 * id fails `RUN_ID_RE`; `NO_SUCH_RUN` when the strategy directory is no longer the real directory
 * `resolveStrategy` returned, or `analysis/` or the run directory is missing, is a symbolic link or
 * is not a directory.
 * @param {string} strategyDir the directory `resolveStrategy` returned
 * @param {unknown} run the tool's `run` argument
 * @returns {Promise<{ run: string, dir: string }>} the on-disk id and the run directory's realpath
 */
export async function resolveRun(strategyDir, run) {
  if (typeof run !== "string" || !RUN_ID_RE.test(run)) throw badRunId();
  if (!(await stillResolved(strategyDir))) throw noSuchRun();
  const analysis = await directoryInside(join(strategyDir, "analysis"), strategyDir);
  const dir = analysis && (await directoryInside(join(analysis, run), analysis));
  if (!dir) throw noSuchRun();
  return { run: basename(dir), dir };
}

/**
 * Create a new run directory (spec §5.1): `analysis/` with `recursive: true` and mode 0o700 when it
 * is absent, then the run directory, mode 0o700, without `recursive`, so an existing one - a link
 * included - is `RUN_EXISTS`. `BAD_RUN_ID` when the id fails `RUN_ID_RE`; `NOT_A_STRATEGY` when the
 * strategy directory is no longer the real directory `resolveStrategy` returned, or `analysis/` is
 * a file or a symbolic link, since the strategy then cannot hold a run.
 * @param {string} strategyDir the directory `resolveStrategy` returned
 * @param {string} run a fresh `newRunId()`
 * @returns {Promise<string>} the run directory
 */
export async function createRun(strategyDir, run) {
  if (typeof run !== "string" || !RUN_ID_RE.test(run)) throw badRunId();
  // Before the mkdir, which would make analysis/ through a strategy directory swapped for a link.
  if (!(await stillResolved(strategyDir))) throw new LunhuiError("NOT_A_STRATEGY", NOT_A_STRATEGY.directory);
  const analysisPath = join(strategyDir, "analysis");
  // A file or a dangling link at analysis/ fails the mkdir and a link to a directory passes it;
  // the lstat that follows refuses all three.
  await mkdir(analysisPath, { recursive: true, mode: 0o700 }).catch((error) => {
    if (error?.code !== "EEXIST" && error?.code !== "ENOENT") throw error;
  });
  const analysis = await directoryInside(analysisPath, strategyDir);
  if (!analysis) throw new LunhuiError("NOT_A_STRATEGY", NOT_A_STRATEGY.analysis);
  const dir = join(analysis, run);
  try {
    await mkdir(dir, { mode: 0o700 });
  } catch (error) {
    if (error?.code === "EEXIST") throw new LunhuiError("RUN_EXISTS", "这个运行目录已存在；每次冻结使用新的运行编号。");
    throw error;
  }
  return dir;
}

/**
 * Write a new file into a run directory: flag `wx`, mode 0o600, never an overwrite. `NO_SUCH_RUN`
 * when `dir` is no longer the run directory it was; a name already taken - by a file or a link -
 * rejects with Node's `EEXIST`.
 * @param {string} dir a run directory `createRun` or `resolveRun` returned
 * @param {string} name a plain file name, e.g. `snapshot.json`
 * @param {string} text
 * @returns {Promise<void>}
 */
export async function writeNew(dir, name, text) {
  const file = fileIn(dir, name);
  if (!(await stillResolved(dir))) throw noSuchRun();
  await writeFile(file, text, { flag: "wx", mode: 0o600 });
}

/**
 * Read a run's file as UTF-8 text, from the handle it opened (O_NOFOLLOW, O_NONBLOCK) once that
 * handle is a regular file with exactly one link and at most `MAX_READ_BYTES`. `NO_SUCH_RUN` when
 * `dir` is no longer the run directory it was, or the file is missing, a symbolic link, a
 * directory, a socket or a FIFO, a file with another hard link, or larger than 256 KiB - refused
 * from the handle's `stat`, before a byte of it is read.
 * @param {string} dir a run directory `createRun` or `resolveRun` returned
 * @param {string} name a plain file name, e.g. `context.json`
 * @returns {Promise<string>}
 */
export async function readText(dir, name) {
  return readBounded(dir, name, MAX_READ_BYTES);
}

/**
 * `readText` under a cap of the caller's: `readText`'s 256 KiB, or an evidence source's own
 * (`readEvidence`).
 * @param {string} dir
 * @param {string} name
 * @param {number} maxBytes
 * @returns {Promise<string>}
 */
async function readBounded(dir, name, maxBytes) {
  const file = fileIn(dir, name);
  if (!(await stillResolved(dir))) throw noSuchRun();
  if ((await entryKind(file)) !== "file") throw unusableFile(name, maxBytes);
  let handle;
  try {
    handle = await open(file, READ_FLAGS);
  } catch (error) {
    // removed, or swapped for a link, since the lstat
    if (error?.code === "ENOENT" || error?.code === "ELOOP") throw unusableFile(name, maxBytes);
    throw error;
  }
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.nlink !== 1 || opened.size > maxBytes) throw unusableFile(name, maxBytes);
    return await handle.readFile({ encoding: "utf8" });
  } finally {
    await handle.close();
  }
}

/**
 * Land an accepted analysis: written fresh as `analysis.pending.json` (`wx`, 0o600), then renamed to
 * `analysis.json`, so a reader sees no analysis or the whole one. `NO_SUCH_RUN` when `dir` is no
 * longer the run directory it was, or a link or a directory holds either name; a regular file an
 * interrupted write left at `analysis.pending.json` is removed first. That a run is submitted once
 * is the caller's rule.
 * @param {string} dir a run directory `resolveRun` returned
 * @param {unknown} analysis the analysis `validateAnalysis` returned
 * @returns {Promise<void>}
 */
export async function writeAnalysis(dir, analysis) {
  await replaceFile(dir, "analysis.json", "analysis.pending.json", `${JSON.stringify(analysis, null, 2)}\n`);
}

/**
 * Write the run's `metrics.json`: created, or replaced, by a fresh 0o600 file under a unique
 * `metrics.json.<hex>.tmp` renamed over it, so a hard link at `metrics.json` is unlinked from the
 * run, never written through, and concurrent writers never tear it. `NO_SUCH_RUN` when `dir` is no
 * longer the run directory it was, or a link or a directory holds the name.
 * @param {string} dir a run directory `createRun` or `resolveRun` returned
 * @param {unknown} metrics `{ freezes, calls, rejections, submitted }` (modules spec §5.1)
 * @returns {Promise<void>}
 */
export async function writeMetrics(dir, metrics) {
  const staging = `metrics.json.${randomBytes(4).toString("hex")}.tmp`;
  await replaceFile(dir, "metrics.json", staging, JSON.stringify(metrics));
}

// -------------------------------------------------------------------------------------------------
// The run's states (modules spec §5.1, A4, A7, A26): open, evidence added, sealed.
// -------------------------------------------------------------------------------------------------

/**
 * A run's `run.json` (spec §5.1).
 * @typedef {{ source: string, file: string, sha256: string, bytes: number, received_at: string, session: string, host: string, delayed: boolean }} EvidenceEntry
 * @typedef {{ run: string, strategy: string, kind: "market" | "strategy", as_of: string | null, session: string | null, opened_at: string,
 *   sealed_at: string | null, snapshot_id: string | null, evidence: EvidenceEntry[], artifacts: string[] }} RunManifest
 * @typedef {{ freezes: number, calls: Record<string, number>, rejections: Record<string, string[]>, submitted: string[] }} RunMetrics
 */

/** A source's name, as a freeze row hands it: the host's own, so a bad one is host code's bug. */
const SOURCE_RE = /^[a-z][a-z-]{0,30}$/;

/** The largest evidence file `addEvidence` writes for a source with no cap of its own (spec §5.3). */
const MAX_EVIDENCE_BYTES = 256 * 1024;

/**
 * The sources with a cap of their own: `limit-up`'s three pools of up to 500 stamped rows each come
 * to about 585 KB, so its file may reach 1 MiB (spec §12). `readText`'s 256 KiB bound does not
 * reach such a file; `readEvidence` reads each source back under the cap it was written under.
 */
export const EVIDENCE_CAPS = new Map([["limit-up", 1024 * 1024]]);

/** A trading day, `YYYY-MM-DD`. */
const SESSION_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A byte count as the refusals say it: whole MiB when it is one, else KiB. */
function sizeWord(bytes) {
  return bytes % (1024 * 1024) === 0 ? `${bytes / 1024 / 1024} MiB` : `${bytes / 1024} KiB`;
}

/** The largest a run's evidence files grow together (spec §5.3). */
const MAX_RUN_EVIDENCE_BYTES = 2 * 1024 * 1024;

/** @returns {RunMetrics} a run's metrics before any call */
function zeroMetrics() {
  return { freezes: 0, calls: {}, rejections: {}, submitted: [] };
}

/**
 * Whether `value` has `metrics.json`'s shape: a whole `freezes` count, `calls` and `rejections`
 * objects, a `submitted` array.
 * @param {unknown} value
 */
function metricsShaped(value) {
  const isObject = (field) => field !== null && typeof field === "object" && !Array.isArray(field);
  return isObject(value) && Number.isInteger(value.freezes) && value.freezes >= 0 && isObject(value.calls)
    && isObject(value.rejections) && Array.isArray(value.submitted);
}

/**
 * Replace the run's `run.json` through `replaceFile`, staged at `run.pending.json`.
 * @param {string} dir
 * @param {unknown} manifest
 */
async function writeManifest(dir, manifest) {
  await replaceFile(dir, "run.json", "run.pending.json", `${JSON.stringify(manifest, null, 2)}\n`);
}

/**
 * The run's `run.json`, parsed. `NO_SUCH_RUN` when it is missing, unusable (`readText`), not JSON
 * or not an object with an `evidence` array.
 * @param {string} dir
 * @returns {Promise<RunManifest>}
 */
async function readManifest(dir) {
  let manifest;
  try {
    manifest = JSON.parse(await readText(dir, "run.json"));
  } catch (error) {
    if (error instanceof SyntaxError) throw noSuchRun();
    throw error;
  }
  if (manifest === null || typeof manifest !== "object" || !Array.isArray(manifest.evidence)) throw noSuchRun();
  return manifest;
}

/**
 * An evidence item's id: stage 0's `ev_<sha256-24>` over the canonical item (contract.mjs `hash`).
 * @param {unknown} item
 * @returns {string}
 */
export function evidenceId(item) {
  return `ev_${hash(item).slice(0, 24)}`;
}

/**
 * Open a new run of the strategy (spec §5.1): `createRun` under a fresh `newRunId(now)`, then
 * `run.json` - open, no evidence - and zeroed `metrics.json`, both written new. `kind` is the host's
 * own; anything but `"market"` or `"strategy"` is host code's bug, a `TypeError`.
 * @param {string} strategyDir the directory `resolveStrategy` returned
 * @param {"market" | "strategy"} kind
 * @param {Date} [now]
 * @returns {Promise<{ run: string, dir: string }>}
 */
export async function openRun(strategyDir, kind, now = new Date()) {
  if (kind !== "market" && kind !== "strategy") throw new TypeError(`lunhui: a run's kind is market or strategy, not ${JSON.stringify(kind)}`);
  const run = newRunId(now);
  const dir = await createRun(strategyDir, run);
  const manifest = {
    run, strategy: basename(strategyDir), kind, as_of: null, session: null, opened_at: now.toISOString(), sealed_at: null,
    snapshot_id: null, evidence: [], artifacts: [],
  };
  await writeNew(dir, "run.json", `${JSON.stringify(manifest, null, 2)}\n`);
  await writeNew(dir, "metrics.json", JSON.stringify(zeroMetrics()));
  return { run, dir };
}

/**
 * Freeze one source's reply into an open run: `evidence-<source>.json` holding `{ source,
 * received_at, session, host, delayed, truncated, items }`, each item given its `evidenceId`
 * (computed before the id is added), written new, then listed in `run.json` with its sha256, size
 * and `session` - the trading day its data belongs to, `YYYY-MM-DD`. Refusals, each writing
 * nothing: `RUN_SEALED` when the run is sealed; `SOURCE_FROZEN` when the run already lists the
 * source or a file holds its name; `EVIDENCE_TOO_LARGE` when the file would pass the source's cap -
 * 256 KiB, 1 MiB for `limit-up` (`EVIDENCE_CAPS`); `RUN_TOO_LARGE` when the run's evidence would
 * pass 2 MiB. A source off `SOURCE_RE`, items that are not an array of plain objects without an
 * `id` of their own, a `received_at` that is no date, a `session` that is no `YYYY-MM-DD` date, an
 * empty `host` or a `delayed` or `truncated` that is not a boolean are host code's bug, a
 * `TypeError`. The meta's optional fields (boards stand-in spec S6), each a `TypeError` when
 * present and malformed, each absent from the file when absent: `provider`, a non-empty string,
 * and `fallback_from`, `{ provider: "东方财富", code }` with a non-empty code, both also written into
 * the run.json entry; `query`, a string, and `reply_sha256`, 64 lowercase hex, the file's alone;
 * `via`, exactly `"market"` - the evidence came through the market (plan A2) - on both the file and
 * its run.json entry, a file-level field: the items' shapes and ids do not change with it. A sealed
 * run written before A2 says `"account"`; it is read as it is, and nothing reads `via` back. A
 * `run.json` write that fails removes the evidence file it followed. Not serialized here: two
 * calls on one run at once are the caller's to order (the service's run mutex).
 * @param {string} dir a run directory `openRun` or `resolveRun` returned
 * @param {string} source e.g. `limit-up`
 * @param {unknown[]} items the source's rows
 * @param {EvidenceMeta} meta
 * @returns {Promise<{ file: string, sha256: string, bytes: number, ids: string[] }>}
 */
export async function addEvidence(dir, source, items, meta) {
  if (typeof source !== "string" || !SOURCE_RE.test(source)) throw new TypeError(`lunhui: an evidence source matches ${SOURCE_RE}, not ${JSON.stringify(source)}`);
  if (!Array.isArray(items)) throw new TypeError("lunhui: evidence items are an array");
  items.forEach((item, i) => {
    if (!plainObject(item)) throw new TypeError(`lunhui: evidence item ${i} is a plain object, not ${JSON.stringify(item)}`);
    // The id is addEvidence's to give, so a stored item and its id always agree.
    if (Object.hasOwn(item, "id")) throw new TypeError(`lunhui: evidence item ${i} carries an id of its own`);
  });
  const { received_at, session, host, delayed, truncated } = meta ?? {};
  if (typeof received_at !== "string" || Number.isNaN(Date.parse(received_at))) throw new TypeError(`lunhui: received_at is a date, not ${JSON.stringify(received_at)}`);
  if (typeof session !== "string" || !SESSION_RE.test(session) || Number.isNaN(Date.parse(session))) throw new TypeError(`lunhui: session is a YYYY-MM-DD date, not ${JSON.stringify(session)}`);
  if (typeof host !== "string" || host === "") throw new TypeError(`lunhui: host is a non-empty string, not ${JSON.stringify(host)}`);
  if (typeof delayed !== "boolean" || typeof truncated !== "boolean") throw new TypeError("lunhui: delayed and truncated are booleans");
  const { stamped, listed } = optionalMeta(meta);
  const manifest = await readManifest(dir);
  if (manifest.sealed_at) throw new LunhuiError("RUN_SEALED", "这个运行已封存（已读过上下文），不再接受证据；不带 run 冻结即开启新运行。");
  if (manifest.evidence.some((entry) => entry?.source === source)) throw sourceFrozen();
  const ids = items.map(evidenceId);
  const text = JSON.stringify({ source, received_at, session, host, delayed, truncated, ...stamped, items: items.map((item, i) => ({ ...item, id: ids[i] })) });
  const bytes = Buffer.byteLength(text, "utf8");
  const cap = EVIDENCE_CAPS.get(source) ?? MAX_EVIDENCE_BYTES;
  if (bytes > cap) throw new LunhuiError("EVIDENCE_TOO_LARGE", `这一来源冻结下来的回复超过单个证据文件的上限 ${sizeWord(cap)}，什么也没有写入。`);
  const total = manifest.evidence.reduce((sum, entry) => sum + (Number(entry?.bytes) || 0), 0);
  if (total + bytes > MAX_RUN_EVIDENCE_BYTES) throw new LunhuiError("RUN_TOO_LARGE", `这个运行的证据合计将超过 ${MAX_RUN_EVIDENCE_BYTES / 1024 / 1024} MiB，未写入；请开启新运行。`);
  const file = `evidence-${source}.json`;
  try {
    await writeNew(dir, file, text);
  } catch (error) {
    if (error?.code === "EEXIST") throw sourceFrozen();
    throw error;
  }
  const sha256 = createHash("sha256").update(text).digest("hex");
  try {
    await writeManifest(dir, { ...manifest, evidence: [...manifest.evidence, { source, file, sha256, bytes, received_at, session, host, delayed, ...listed }] });
  } catch (error) {
    // Never through a run directory since swapped for a link. A cleanup that fails is swallowed,
    // so the run.json error is the one thrown; the orphan file left behind then makes every later
    // freeze of this source on this run refuse SOURCE_FROZEN, while the run reads as before.
    if (await stillResolved(dir).catch(() => false)) await rm(join(dir, file), { force: true }).catch(() => {});
    throw error;
  }
  return { file, sha256, bytes, ids };
}

/**
 * The meta `addEvidence` takes: the reply's stamps, the optional source fields only the boards
 * freeze sets (boards stand-in spec S6), and `via`, which every freeze fetching through the market sets.
 * @typedef {{ received_at: string, session: string, host: string, delayed: boolean, truncated: boolean,
 *   provider?: string, fallback_from?: { provider: "东方财富", code: string }, query?: string, reply_sha256?: string,
 *   via?: "market" }} EvidenceMeta
 */

const SHA256_RE = /^[0-9a-f]{64}$/;

/**
 * `addEvidence`'s optional meta, checked: `stamped` for the evidence file, `listed` - `provider`,
 * `fallback_from` and `via` - for its run.json entry; a field absent from `meta` is absent from both.
 * @param {EvidenceMeta} meta
 */
function optionalMeta(meta) {
  const { provider, fallback_from, query, reply_sha256, via } = meta;
  /** @type {Record<string, unknown>} */
  const stamped = {};
  /** @type {Record<string, unknown>} */
  const listed = {};
  if (provider !== undefined) {
    if (typeof provider !== "string" || provider === "") throw new TypeError(`lunhui: provider is a non-empty string, not ${JSON.stringify(provider)}`);
    stamped.provider = listed.provider = provider;
  }
  if (fallback_from !== undefined) {
    if (!plainObject(fallback_from) || fallback_from.provider !== "东方财富" || typeof fallback_from.code !== "string" || fallback_from.code === "")
      throw new TypeError(`lunhui: fallback_from is { provider: "东方财富", code }, not ${JSON.stringify(fallback_from)}`);
    stamped.fallback_from = listed.fallback_from = { provider: fallback_from.provider, code: fallback_from.code };
  }
  if (query !== undefined) {
    if (typeof query !== "string") throw new TypeError(`lunhui: query is a string, not ${JSON.stringify(query)}`);
    stamped.query = query;
  }
  if (reply_sha256 !== undefined) {
    if (typeof reply_sha256 !== "string" || !SHA256_RE.test(reply_sha256)) throw new TypeError(`lunhui: reply_sha256 is 64 lowercase hex, not ${JSON.stringify(reply_sha256)}`);
    stamped.reply_sha256 = reply_sha256;
  }
  if (via !== undefined) {
    if (via !== "market") throw new TypeError(`lunhui: via is "market", not ${JSON.stringify(via)}`);
    stamped.via = listed.via = via;
  }
  return { stamped, listed };
}

/**
 * Whether `value` is a plain object: made by a literal or `Object.create(null)`, not an array, a
 * class instance or a primitive.
 * @param {unknown} value
 */
function plainObject(value) {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** @returns {LunhuiError} */
function sourceFrozen() {
  return new LunhuiError("SOURCE_FROZEN", "这个运行已冻结过这一来源；每个来源每个运行只冻结一次。");
}

/**
 * Seal the run (spec §5.1, A4): `sealed_at` is `now`, `as_of` the latest `received_at` among its
 * evidence (null with none), `session` the latest evidence `session` - the trading day the run's
 * newest data belongs to, which a weekend, holiday or pre-open freeze stamps with the previous
 * session while its `received_at` is the wall clock - (null with none), and `snapshot_id` `snap_` plus the sha256 of the evidence files'
 * sha256s, sorted and joined by newlines, so it depends on the files' bytes, not the order they
 * came in. A sealed run is returned as it stands.
 * @param {string} dir a run directory `openRun` or `resolveRun` returned
 * @param {Date} [now]
 * @returns {Promise<RunManifest>} the sealed `run.json`
 */
export async function sealRun(dir, now = new Date()) {
  const manifest = await readManifest(dir);
  if (manifest.sealed_at) return manifest;
  const latest = manifest.evidence.reduce(
    (best, entry) => (best === null || Date.parse(entry.received_at) > Date.parse(best) ? entry.received_at : best),
    null,
  );
  // YYYY-MM-DD sorts as it reads, so the greatest string is the latest day.
  const session = manifest.evidence.reduce(
    (best, entry) => (typeof entry.session === "string" && (best === null || entry.session > best) ? entry.session : best),
    null,
  );
  const digests = manifest.evidence.map((entry) => entry.sha256).sort().join("\n");
  const sealed = {
    ...manifest, as_of: latest, session, sealed_at: now.toISOString(),
    snapshot_id: `snap_${createHash("sha256").update(digests).digest("hex")}`,
  };
  await writeManifest(dir, sealed);
  return sealed;
}

/**
 * Read a run back: `run.json` and `metrics.json`, both through `readText`. `NO_SUCH_RUN` when
 * `run.json` is missing or unusable; a `metrics.json` missing, unreadable or not in its shape reads
 * as zeroed counts with `metricsReset: true` - A7's fail-open - and the caller's next `writeMetrics`
 * mirrors them back.
 * @param {string} dir a run directory `openRun` or `resolveRun` returned
 * @returns {Promise<{ manifest: RunManifest, metrics: RunMetrics, metricsReset: boolean }>}
 */
export async function readRun(dir) {
  const manifest = await readManifest(dir);
  let metrics;
  try {
    metrics = JSON.parse(await readText(dir, "metrics.json"));
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof LunhuiError)) throw error;
  }
  return metricsShaped(metrics)
    ? { manifest, metrics, metricsReset: false }
    : { manifest, metrics: zeroMetrics(), metricsReset: true };
}

/**
 * Read one source's evidence file back, `evidence-<source>.json`, parsed: through `readText`'s
 * checks - the run directory still itself, O_NOFOLLOW, a regular file with one link - under the
 * cap the file was written under (`EVIDENCE_CAPS`, else 256 KiB). `NO_SUCH_RUN` when the file is
 * missing, unusable, over its cap or not JSON. A source off `SOURCE_RE` is host code's bug, a
 * `TypeError`.
 * @param {string} dir a run directory `openRun` or `resolveRun` returned
 * @param {string} source e.g. `limit-up`
 * @returns {Promise<any>} `{ source, received_at, session, host, delayed, truncated, items }` as `addEvidence` wrote it
 */
export async function readEvidence(dir, source) {
  if (typeof source !== "string" || !SOURCE_RE.test(source)) throw new TypeError(`lunhui: an evidence source matches ${SOURCE_RE}, not ${JSON.stringify(source)}`);
  const file = `evidence-${source}.json`;
  const cap = EVIDENCE_CAPS.get(source) ?? MAX_EVIDENCE_BYTES;
  try {
    return JSON.parse(await readBounded(dir, file, cap));
  } catch (error) {
    if (error instanceof SyntaxError) throw unusableFile(file, cap);
    throw error;
  }
}

/**
 * Land a module's accepted artifact (spec A10): written fresh as `<module>.pending.json` (`wx`,
 * 0o600), renamed to `<module>.json`, then the module appended to `run.json` `artifacts[]` - the
 * record that makes the file an accepted artifact, so a file without it never reads as one. One
 * artifact per module per run is the caller's rule (the service's `ALREADY_SUBMITTED`, under its
 * run mutex). A module outside `MODULES` is host code's bug, a `TypeError`.
 * @param {string} dir a run directory `resolveRun` returned
 * @param {string} module e.g. `environment`
 * @param {unknown} artifact the artifact the module's validator returned
 * @returns {Promise<void>}
 */
export async function writeArtifact(dir, module, artifact) {
  if (!MODULE_NAMES.has(module)) throw new TypeError(`lunhui: an artifact's module is one of MODULES, not ${JSON.stringify(module)}`);
  await replaceFile(dir, `${module}.json`, `${module}.pending.json`, `${JSON.stringify(artifact, null, 2)}\n`);
  const manifest = await readManifest(dir);
  const artifacts = Array.isArray(manifest.artifacts) ? manifest.artifacts : [];
  if (!artifacts.includes(module)) await writeManifest(dir, { ...manifest, artifacts: [...artifacts, module] });
}
