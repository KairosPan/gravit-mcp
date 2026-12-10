/** Channels, as the face keeps them now that a strategy lives in the memory (strategies-in-memory spec §5.2):
 *
 * - the workbench's listing - the repository root, the one channel the dsh workspace registry is asked to adopt
 *   ({@link reconcileChannels}), its sessions grouped under it and every other session counted `ungrouped`, served as
 *   `/data/channels.json`; a registered workspace under `strategies/` stays in the registry, left out of the rows;
 * - the Lunhui run readers of a strategy's working folder `strategies/<name>/analysis/` ({@link readAnalysisRuns},
 *   {@link readRunManifests}, {@link countRuns}) and Discover's modules listing over the memory's names
 *   ({@link readModulesChannels}, `/data/modules.json`);
 * - the watch's lister of the folders under `strategies/` ({@link listChannelDirs}), which reads their `levels.yml`.
 * @module
 */
import { constants } from "node:fs";
import { lstat, open, readdir, realpath, type FileHandle } from "node:fs/promises";
import { join, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { RouteRegistrar } from "./static.ts";
import { FORBIDDEN, isTrustedDataRequest } from "./http.ts";
import { NAME_RE } from "./channel-name.ts";
import { STRATEGY_NAME, StrategyFolderError, strategyFolder, strategyOfCwd, type strategyNames } from "./strategy-memory.ts";

/** The repo root's channel name — it is not under `strategies/`, so every
 * listing adds it by hand. */
export const WORKBENCH = "workbench";

/** One channel's directory, before the registry has said anything about it. */
export interface ChannelDir {
  /** Directory basename, or {@link WORKBENCH} for the repo root. */
  name: string;
  /** Absolute directory. */
  dir: string;
  /** True for the repo root, which has no `strategies/` parent. */
  isRoot: boolean;
}

/**
 * The channel directories: the repo root first, then every directory under
 * `<root>/strategies` except `_template` and hidden names. The watch (src/watch.ts) lists the folders whose
 * `levels.yml` it reads by it; the channels' listing no longer does.
 * @param root - absolute workbench repo root.
 * @throws Error if `strategies` exists but is not a directory, or if access is denied.
 */
export async function listChannelDirs(root: string): Promise<ChannelDir[]> {
  const dirs: ChannelDir[] = [{ name: WORKBENCH, dir: root, isRoot: true }];
  let entries: import("node:fs").Dirent[] = [];
  try {
    entries = await readdir(join(root, "strategies"), { withFileTypes: true });
  } catch (err) {
    /* No arena yet is a real state: the workbench is still a channel. Any
     * OTHER readdir failure - EACCES, ENOTDIR - is NOT "no channels", and
     * reporting it as an empty list would make every channel vanish from
     * the sidebar with nothing saying why (charter Rule 5). Let it throw:
     * the route turns it into a failed listing, which the client degrades
     * on rather than rendering as zero channels. */
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return dirs;
  }
  const found: ChannelDir[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    /* the old copy source is never a strategy's folder */
    if (entry.name === "_template" || entry.name.startsWith(".") || entry.name.startsWith("__")) continue;
    found.push({ name: entry.name, dir: join(root, "strategies", entry.name), isRoot: false });
  }
  found.sort((a, b) => a.name.localeCompare(b.name));
  return [...dirs, ...found];
}

/** A Lunhui research run's directory name under `analysis/`, exactly the form `newRunId` in
 * `face/plugins/lunhui/lib/runs.mjs` makes: the run's UTC second, `Z-`, then eight lowercase hex.
 * Stricter than that module's `RUN_ID_RE`, which `notes` or `2026-10-19` pass too, so a stray
 * directory beside the runs never lists as one. Copied, not imported: the face does not import
 * from `plugins/`; `tests/channels.test.ts` lists directories `openRun` made, which ties the copy
 * to its source. The report (src/report.ts) reads its screen line by it too. */
export const ANALYSIS_RUN_RE = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;

/** The most runs the channel page lists, the newest by id. */
const ANALYSIS_RUNS_CAP = 50;

/** The caps on a run's files the card reads, each measured on the compact JSON as
 * {@link readBoundedJson} does (modules spec §5.11): `run.json` - the manifest, a few hundred bytes
 * per evidence entry and at most eight freezes - and one module artifact. */
export const RUN_MANIFEST_MAX_BYTES = 8 * 1024;
const RUN_ARTIFACT_MAX_BYTES = 24 * 1024;

/** The Lunhui modules in a run's order, each with its artifact's file in the run directory and
 * the headline fields the card shows of it: `MODULES` in `face/plugins/lunhui/lib/modules.mjs`,
 * copied as the run-id form is - the server owns its table, and `tests/channels.test.ts` holds
 * this copy equal to it field for field. */
export const MODULE_HEADLINES: readonly { name: string; file: string; headline: readonly string[] }[] = [
  { name: "environment", file: "environment.json", headline: ["index_state", "liquidity_state", "cycle_anchor"] },
  { name: "sentiment", file: "sentiment.json", headline: ["state", "money_effect", "freeze_type"] },
  { name: "theme", file: "theme.json", headline: ["mainline_candidates", "theme_stage", "rotation"] },
  { name: "leader", file: "leader.json", headline: ["leader_candidates", "top_pattern_flags"] },
  { name: "mode", file: "mode.json", headline: ["mode", "preconditions", "research_only_matches", "expectation", "expectation_review"] },
  { name: "counterevidence", file: "counterevidence.json", headline: ["items"] },
];

/** How deep a run file may nest and still count as parsed. The Lunhui artifacts nest a handful of levels;
 * `JSON.stringify` throws from about 7,000, which would leave a whole answer with nothing but an error. */
const JSON_FILE_MAX_DEPTH = 32;

/** One accepted module artifact as a run's row carries it: its top-level `status`
 * (`"NOT_EVALUABLE"` for a module whose evidence was missing, spec §5.4), its `contract_version`
 * (A19), its headline fields that are present, by {@link MODULE_HEADLINES}, its `missing_sources`
 * (`[]` unless an array of strings only) and its `market_run` (null unless a string). */
export interface RunArtifact {
  accepted: true;
  status: string | null;
  contractVersion: string | null;
  headline: Record<string, unknown>;
  missingSources: string[];
  marketRun: string | null;
}

/** One Lunhui research run under `analysis/` (modules spec A14). `asOf`, `session`, `snapshotId`,
 * `sealed` and `kind` come from `run.json`, null (`sealed` false) when it is absent, not a regular
 * one-link file, unparseable, over its cap, nested too deep, or the field is off its type; `asOf`
 * is the wall clock the newest evidence came in, `session` the trading day it belongs to.
 * `artifacts` holds each module that `run.json`'s `artifacts` names (A10: what a submit landed)
 * whose file is a regular one-link file and parses within its cap and depth as an object; any
 * other is left out, so a run.json that cannot be read accepts none. `marketRun` is the accepted
 * `mode.json`'s `market_run`, else null. `bytes` is every regular one-link file directly in the
 * run directory, by its size - evidence included, its content never read. `openedAt` and
 * `sealedAt` are `run.json`'s `opened_at` and `sealed_at` when strings, and `frozen` the string
 * `source` of each object in its `evidence` array, in order, `[]` when it is not an array. */
export interface RunRow {
  run: string;
  asOf: string | null;
  session: string | null;
  snapshotId: string | null;
  sealed: boolean;
  kind: "market" | "strategy" | null;
  artifacts: { [module: string]: RunArtifact };
  marketRun: string | null;
  bytes: number;
  openedAt: string | null;
  sealedAt: string | null;
  frozen: string[];
  /** The `provider` of `run.json`'s evidence entry whose `source` is `boards` (`"东方财富"` or
   * `"同花顺问财"`); null when absent, an older run, or not a string. */
  boardsProvider: string | null;
}

/** The first `boards` evidence entry's `provider`, when a string; null otherwise. */
function boardsProviderOf(evidence: unknown): string | null {
  if (!Array.isArray(evidence)) return null;
  const entry = evidence.find((e) => isRecord(e) && e.source === "boards");
  return isRecord(entry) && typeof entry.provider === "string" ? entry.provider : null;
}

/** The newest listed run that is sealed and holds an accepted artifact, each artifact whole beside
 * its headline. */
export interface LatestRun {
  run: string;
  asOf: string | null;
  session: string | null;
  snapshotId: string | null;
  artifacts: { [module: string]: { headline: Record<string, unknown>; json: Record<string, unknown> } };
  marketRun: string | null;
}

/** The runs card's blocks from a strategy's `analysis/`: the record route's `analysis` (src/strategy-routes.ts). */
export interface AnalysisRuns {
  /** The Lunhui research runs under a real `analysis/` directory, newest first, at most {@link ANALYSIS_RUNS_CAP}. */
  runs: RunRow[];
  /** How many run directories the cap left out of `runs`, 0 when every one is listed. */
  runsOmitted: number;
  latestRun: LatestRun | null;
}

/** Whether a parsed JSON value nests at most `levels` arrays or objects deep. It stops at the
 * bound, so it never recurses past it however deep the value goes. */
function nestsWithin(value: unknown, levels: number): boolean {
  if (value === null || typeof value !== "object") return true;
  if (levels === 0) return false;
  for (const child of Object.values(value)) if (!nestsWithin(child, levels - 1)) return false;
  return true;
}

/**
 * One Lunhui run file: its size, and its JSON when that parses within `cap` and {@link JSON_FILE_MAX_DEPTH}
 * levels - otherwise `parsed: false`, the size still counted.
 *
 * The file is opened without following a link (O_NOFOLLOW) or waiting on a FIFO (O_NONBLOCK), and
 * read only when the handle is a regular file with one link, as runs.mjs reads its own files.
 * Anything else, or a file that cannot be opened, is null. The cap is measured on the compact
 * JSON - as the Lunhui server measures its files, and as the page is sent - while files on disk
 * are often pretty-printed. So the file is read only up to `diskCap`, and a larger one is never
 * read at all: twice the cap by default; a caller whose files spread more passes its own.
 */
async function readBoundedJson(path: string, cap: number, diskCap = 2 * cap): Promise<{ bytes: number; parsed: boolean; json: unknown } | null> {
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null; // absent, a link, or not openable
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1) return null;
    const unparsed = { bytes: info.size, parsed: false, json: undefined };
    if (info.size > diskCap) return unparsed;
    /* one byte past the size: a file still growing is not one the server finished */
    const raw = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < raw.length) {
      const { bytesRead } = await handle.read(raw, length, raw.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > info.size) return unparsed;
    let json: unknown;
    try {
      json = JSON.parse(raw.toString("utf8", 0, length));
    } catch {
      return unparsed;
    }
    /* the depth first: JSON.stringify of a deeper value throws */
    if (!nestsWithin(json, JSON_FILE_MAX_DEPTH) || Buffer.byteLength(JSON.stringify(json)) > cap) return unparsed;
    return { bytes: info.size, parsed: true, json };
  } catch {
    return null; // the stat or a read failed
  } finally {
    await handle.close().catch(() => {});
  }
}

/** Whether a parsed JSON value is an object, not an array or null. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A field that is a string, else null - nothing off the wire's types passes through. */
function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** A field that is an array of strings only, copied, else `[]` - one non-string member voids it. */
function stringsOrEmpty(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? [...value] : [];
}

/** The headline fields `fields` names that the artifact carries, in the table's order. */
function headlineOf(json: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const headline: Record<string, unknown> = {};
  for (const field of fields) if (Object.hasOwn(json, field)) headline[field] = json[field];
  return headline;
}

/** Whether `path` is still a real directory whose realpath is exactly `expected` - the listed
 * directory, not one swapped for a link since, nor reached through one (the idea of runs.mjs's
 * `stillResolved`). O_NOFOLLOW guards only a path's last component, so each directory a read
 * passes through is checked this way just before the read. Any failure is false. */
async function stillAt(path: string, expected: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory() && (await realpath(path)) === expected;
  } catch {
    return false;
  }
}

/** Every regular one-link file directly in a run directory, by its lstat size - no content read,
 * a link or a hard link counted as nothing, an entry gone since the listing skipped. Null when the
 * directory itself can no longer be listed - gone or unreadable since the listing. */
async function runBytes(runDir: string): Promise<number | null> {
  let names: string[];
  try {
    names = await readdir(runDir);
  } catch {
    return null;
  }
  let total = 0;
  for (const name of names) {
    try {
      const info = await lstat(join(runDir, name));
      if (info.isFile() && info.nlink === 1) total += info.size;
    } catch { /* gone since the listing */ }
  }
  return total;
}

/** A strategy's `analysis/` listed: its path, its real path, and its run directories by the id form, newest
 * first. Throws as {@link readAnalysisRuns} documents. */
async function listRuns(strategyDir: string): Promise<{ analysisDir: string; realAnalysis: string; runs: string[] }> {
  const analysisDir = join(strategyDir, "analysis");
  const realAnalysis = join(await realpath(strategyDir), "analysis");
  /* a file or a link where analysis/ should be is not "no runs yet" but a folder that cannot be
   * read: ENOTDIR, which readModulesChannels lists unreadable */
  if (!(await lstat(analysisDir)).isDirectory()) throw Object.assign(new Error("analysis/ is not a directory"), { code: "ENOTDIR" });
  /* run directories only - a link, a file or a stray name is not a run - newest first by id,
   * which opens with the run's UTC second, so name order is time order */
  const runs = (await readdir(analysisDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && ANALYSIS_RUN_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();
  return { analysisDir, realAnalysis, runs };
}

/** A strategy's runs counted as {@link listRuns} lists them, and the newest run's id: none with no strategy
 * directory, no `analysis/`, or a file or a link there (`ENOENT`, `ENOTDIR`); any other failure throws. Nothing in a
 * run is opened. The Desk Memory panel's strategy cards (src/strategy-routes.ts) read it. */
export async function countRuns(strategyDir: string): Promise<{ count: number; newest: string | null }> {
  try {
    const { runs } = await listRuns(strategyDir);
    return { count: runs.length, newest: runs[0] ?? null };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return { count: 0, newest: null };
    throw error;
  }
}

/** One run's manifest as {@link readRunManifests} reads it: its `run.json` as an object; `unusable` when that is
 * there but cannot be used (a link, a hard link, over the cap, not JSON, not an object); `missing` when there is
 * none - a run still being opened. */
export type RunManifest =
  | { run: string; manifest: Record<string, unknown> }
  | { run: string; unusable: true }
  | { run: string; missing: true };

/**
 * The manifests of a strategy's newest `cap` Lunhui runs, newest first: listed as {@link readAnalysisRuns} lists
 * them - a real `analysis/` only, run directories by the id form, each checked to be still where the listing found
 * it ({@link stillAt}) before its read, and skipped when it is not - each `run.json` read as the runs card reads one
 * ({@link readBoundedJson}, {@link RUN_MANIFEST_MAX_BYTES}). Nothing else in a run is opened. The report's screen
 * line (src/report.ts) reads it.
 * @param strategyDir - the strategy's directory, absolute.
 * @param cap - the most runs read, the newest.
 * @throws as {@link readAnalysisRuns}: `ENOENT` with no strategy directory or no `analysis/`, `ENOTDIR` when
 *   `analysis/` is a file or a link, and the listing's own failure.
 */
export async function readRunManifests(strategyDir: string, cap: number): Promise<RunManifest[]> {
  const { analysisDir, realAnalysis, runs } = await listRuns(strategyDir);
  const out: RunManifest[] = [];
  for (const run of runs.slice(0, Math.max(0, cap))) {
    const runDir = join(analysisDir, run);
    if (!(await stillAt(analysisDir, realAnalysis)) || !(await stillAt(runDir, join(realAnalysis, run)))) continue;
    const path = join(runDir, "run.json");
    const read = await readBoundedJson(path, RUN_MANIFEST_MAX_BYTES);
    if (read === null) {
      let gone = false;
      try {
        await lstat(path);
      } catch (error) {
        gone = (error as NodeJS.ErrnoException).code === "ENOENT";
      }
      out.push(gone ? { run, missing: true } : { run, unusable: true });
    } else if (!read.parsed || !isRecord(read.json)) {
      out.push({ run, unusable: true });
    } else {
      out.push({ run, manifest: read.json });
    }
  }
  return out;
}

/**
 * The runs card's blocks from a channel's `analysis/` (modules spec §5.11): run directories by the
 * id form, newest first, the newest `options.cap` (default {@link ANALYSIS_RUNS_CAP}) read and
 * listed and the rest counted. Only a real directory is read: an `analysis` link could point anywhere outside the
 * strategy, and what is read here reaches the page. Just before a run's reads, `analysis/` and the
 * run directory are checked to be still where the listing found them ({@link stillAt}); a run
 * that fails the check, or whose directory can no longer be listed, is skipped - not listed, not
 * counted. The evidence files are never opened. Throws when the strategy directory or
 * `analysis/` is absent (`ENOENT`) or cannot be read, and `ENOTDIR` when `analysis/` is a file or
 * a link rather than a real directory.
 */
export async function readAnalysisRuns(strategyDir: string, options: { cap?: number } = {}): Promise<AnalysisRuns> {
  const cap = options.cap ?? ANALYSIS_RUNS_CAP;
  const out: AnalysisRuns = { runs: [], runsOmitted: 0, latestRun: null };
  const { analysisDir, realAnalysis, runs } = await listRuns(strategyDir);
  out.runsOmitted = Math.max(0, runs.length - cap);
  for (const run of runs.slice(0, cap)) {
    const runDir = join(analysisDir, run);
    if (!(await stillAt(analysisDir, realAnalysis)) || !(await stillAt(runDir, join(realAnalysis, run)))) continue;
    const read = await readBoundedJson(join(runDir, "run.json"), RUN_MANIFEST_MAX_BYTES);
    const manifest = read?.parsed === true && isRecord(read.json) ? read.json : {};
    const named = Array.isArray(manifest.artifacts) ? manifest.artifacts : [];
    const artifacts: RunRow["artifacts"] = {};
    const whole: LatestRun["artifacts"] = {};
    for (const { name, file, headline: fields } of MODULE_HEADLINES) {
      if (!named.includes(name)) continue;
      const artifact = await readBoundedJson(join(runDir, file), RUN_ARTIFACT_MAX_BYTES);
      if (artifact?.parsed !== true || !isRecord(artifact.json)) continue;
      const headline = headlineOf(artifact.json, fields);
      artifacts[name] = {
        accepted: true, status: stringOrNull(artifact.json.status), contractVersion: stringOrNull(artifact.json.contract_version), headline,
        missingSources: stringsOrEmpty(artifact.json.missing_sources), marketRun: stringOrNull(artifact.json.market_run),
      };
      whole[name] = { headline, json: artifact.json };
    }
    const bytes = await runBytes(runDir);
    if (bytes === null) continue;
    const row: RunRow = {
      run,
      asOf: stringOrNull(manifest.as_of),
      session: stringOrNull(manifest.session),
      snapshotId: stringOrNull(manifest.snapshot_id),
      sealed: typeof manifest.sealed_at === "string" && manifest.sealed_at !== "",
      kind: manifest.kind === "market" || manifest.kind === "strategy" ? manifest.kind : null,
      artifacts,
      marketRun: stringOrNull(whole.mode?.json.market_run),
      bytes,
      openedAt: stringOrNull(manifest.opened_at),
      sealedAt: stringOrNull(manifest.sealed_at),
      frozen: Array.isArray(manifest.evidence)
        ? manifest.evidence.filter(isRecord).map((entry) => entry.source).filter((source): source is string => typeof source === "string")
        : [],
      boardsProvider: boardsProviderOf(manifest.evidence),
    };
    out.runs.push(row);
    if (out.latestRun === null && row.sealed && Object.keys(whole).length > 0) {
      out.latestRun = { run, asOf: row.asOf, session: row.session, snapshotId: row.snapshotId, artifacts: whole, marketRun: row.marketRun };
    }
  }
  return out;
}

/** One workspace as this module uses it - structural, matching
 * `@deepseek-ai/dsh-workspace`'s `Workspace` (NEW packages/workspace/workspace/
 * src/types.ts:63-144, unchanged in the members read here), so the tests drive
 * the reconcile without booting a harness. */
export interface WorkspaceLike {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly sessionIds: readonly string[];
  attachSession(sessionId: string): Promise<void>;
  status(): Promise<"ok" | "missing-dir">;
}

/** `ctx.workspaceRegistry`, narrowed to what the reconcile needs. NOTE:
 * `attachSession` and `resolveByPath` are service-only - neither is on the RPC
 * surface, which is why this runs in the face host and not in the browser. */
export interface RegistryLike {
  /**
   * Adopt a directory, or hand back the record that already owns it.
   *
   * The real signature takes a second `title`, and this one deliberately does
   * not narrow it in. That argument is honored ONLY when `create` MAKES the
   * record - "Repeated calls for the same canonical path return the existing
   * entity without changing its title"
   * (NEW packages/workspace/workspace/src/index.ts:220-236, where upstream now
   * marks the parameter itself for removal) - so a title passed from here
   * would land on a channel's very first listing and be silently ignored on
   * every listing after, for the whole life of the record.
   *
   * That fire-and-forget write is not worth having, because the title is not
   * the face's to set: it is a renameable display field decoupled from the
   * folder name (this module's header), the operator reaches it through the
   * `workspace/rename` Remote (NEW packages/api/workspace-controller/
   * src/index.ts:114-117) -> `Workspace.setTitle`, and the channel design
   * spells the listing rule `workspaceRegistry.create(path)` with no title at
   * all, recording the repo root's own title as "evolving-alpha-us" while
   * still calling it the workbench entry (the channels-design spec's section 2
   * "Existence rule", lines 63-82). The face's {@link WORKBENCH} names the
   * DIRECTORY side - `ChannelRow.name` - and the two fields may differ.
   *
   * The alternative - `setTitle` whenever title and name diverge - was
   * rejected: divergence is exactly what a rename produces, so correcting it
   * on every sidebar poll would overwrite the operator's own rename. The face
   * reads the title and never writes it.
   */
  create(path: string): Promise<WorkspaceLike>;
  list(): readonly WorkspaceLike[];
  readonly archivedSessionIds: readonly string[];
  /** Look up by canonical directory path without creating or mutating
   * anything — the same `fs.realpath` canonicalization `create` applies, but
   * a missing path rejects instead of being adopted as a new channel: asking
   * which workspace a directory belongs to must never conjure one into
   * existence. (A room's place no longer asks it: room.ts's `placeOf` names a
   * folder against the repository root alone.) */
  resolveByPath(path: string): Promise<WorkspaceLike | undefined>;
}

/** The header fields the face reads off a session: the reconcile's id and cwd,
 * and the preset the session was CREATED with, which becomes the client's
 * `presets` hint (see {@link presetHintsOf}). */
export interface SessionHeadLike {
  sessionId: string;
  cwd?: string;
  /** The header's `agentPreset` (NEW packages/core/session/src/types.ts:94-131),
   * when the session names one. Absent, not blank, when it does not. */
  agentPreset?: string;
}

/**
 * Union a persisted session listing with a live one, live winning on a
 * shared id. `sessions.list()` (dsh-session) answers only "All live
 * sessions, in creation order" (NEW packages/core/session/src/index.ts:1232-1235)
 * — sessions loaded into THIS process — never the durable history; feeding the
 * reconcile from that alone means a session attaches only if it happens to be
 * live at the moment the sidebar polls, which strands most of the operator's
 * past sessions in `ungrouped` (C1). `sessionPersistence.list()` is the seam
 * that answers the durable listing instead; at dsh 0.2 it returns SNAPSHOTS
 * `{header, revision, eventCount?, sizeBytes?}` rather than bare headers
 * (NEW packages/session/session-persistence/src/index.ts:50-58, 196-201), and
 * main.ts maps each `snapshot.header` to a head. `dsh-workspace`'s own
 * registry bootstrap reads both this way, live indexed after persisted so a
 * live header overrides a possibly-stale persisted one for the same id
 * (NEW packages/workspace/workspace/src/index.ts:207-214, 825-833).
 *
 * Order is `[...persisted, ...live]` folded through a `Map`, so live entries
 * — later in the array — overwrite a same-id persisted entry rather than the
 * reverse: a just-created session may not be flushed to persistence yet, and
 * a live header is never staler than a persisted one.
 * @param persisted - every materialized session (`sessionPersistence.list()`, mapped).
 * @param live - every session held live by this process (`sessions.list()`, mapped).
 */
export function mergeSessionHeads(
  persisted: readonly SessionHeadLike[],
  live: readonly SessionHeadLike[],
): SessionHeadLike[] {
  return [...new Map([...persisted, ...live].map((s) => [s.sessionId, s] as const)).values()];
}

/** The listing the reconcile runs on: the durable one unioned with the live one,
 * degrading to live-only if the durable read fails.
 *
 * `sessionPersistence.list()` can throw where `sessions.list()` never could - a
 * legacy flat layout, a corrupt header frame, an id collision. Unguarded, that
 * throw fails the whole reconcile, so `/data/channels.json` answers 500 and the
 * sidebar loses ALL grouping until the store is repaired. Falling back to the
 * live listing leaves grouping merely INCOMPLETE for this listing - which is
 * what the face saw before it read persisted sessions at all - and the failure
 * is reported rather than swallowed (charter Rule 5: what is never surfaced is
 * never governed).
 *
 * Cost, since this runs on every listing and the sidebar polls: the durable read
 * is O(sessions on disk across ALL projects), each costing a bounded header read,
 * and it only grows. Nothing caches it today; if that starts to bite, cache here
 * rather than making the reconcile conditional.
 * @param persisted - the durable listing, mapped.
 * @param live - this process's live listing, mapped. Read before the durable one
 *   so a throw cannot cost us the sessions we already had.
 * @param onPersistedError - told about a durable-read failure; never swallowed.
 */
export async function listSessionHeads(
  persisted: () => Promise<readonly SessionHeadLike[]>,
  live: () => readonly SessionHeadLike[],
  onPersistedError: (err: unknown) => void,
): Promise<SessionHeadLike[]> {
  const liveHeads = live();
  try {
    return mergeSessionHeads(await persisted(), liveHeads);
  } catch (err) {
    onPersistedError(err);
    return [...liveHeads];
  }
}

/**
 * sessionId → the preset its header names, for every head that names one: the
 * `presets` field of `/data/channels.json`.
 *
 * WHY THE CLIENT NEEDS IT. dsh 0.2's `session/list` summary dropped the
 * `agentPreset` field 0.1.1's carried (NEW packages/api/session-controller/
 * src/types.ts:177-188); the value now rides the row's projection block,
 * which a COLD row may lack or omit - listing hints are "partial: missing
 * cells and cache rows are never materialized" (list.ts:304-305), and a cache
 * record written by 0.1.1 yields only the predecessor title (list.ts:283). The
 * header still records the creation-time preset, so the client's intake
 * (client/summaries.js) falls back to this map when the projection is silent -
 * otherwise every cold bot or member row would silently read as the host.
 * A blank or non-string value is no preset and is left out.
 * @param heads - the merged persisted + live heads the reconcile already read.
 */
export function presetHintsOf(heads: readonly SessionHeadLike[]): Record<string, string> {
  // fromEntries defines own data properties, so no session id - not even
  // `__proto__` - can reach the object's prototype the way an assignment would.
  return Object.fromEntries(heads
    .filter((head): head is SessionHeadLike & { agentPreset: string } => typeof head.agentPreset === "string" && head.agentPreset !== "")
    .map((head) => [head.sessionId, head.agentPreset]));
}

/**
 * sessionId → the strategy its cwd names, for every head whose cwd is exactly `<root>/strategies/<name>`
 * ({@link strategyOfCwd}) and whose name is a strategy's ({@link STRATEGY_NAME}, so `_template` or `市场情绪` is no
 * label): the `strategies` field of `/data/channels.json`, by which History and search label a
 * session since a strategy is no channel. A name only - never the folder's path. Built as {@link presetHintsOf}
 * builds `presets`, so a session id is an own key, never the object's prototype.
 * @param root - the workbench root the face serves.
 * @param heads - the merged persisted + live heads the reconcile already read.
 */
export function strategyHintsOf(root: string, heads: readonly SessionHeadLike[]): Record<string, string> {
  return Object.fromEntries(heads.flatMap((head) => {
    const name = strategyOfCwd(root, head.cwd);
    return name === undefined || !STRATEGY_NAME.test(name) ? [] : [[head.sessionId, name] as const];
  }));
}

/** One channel as the sidebar and the picker see it. */
export interface ChannelRow {
  workspaceId: string;
  /** Directory basename (or "workbench") - the git-visible identity. */
  name: string;
  /** The registry's display title: the operator's field, defaulting to the
   * basename at create and changed only through the `workspace/rename` Remote.
   * Read here, never written - see {@link RegistryLike.create}. */
  title: string;
  dir: string;
  isRoot: boolean;
  /** The directory is gone but the record remains - greyed, never deleted. */
  missingDir: boolean;
  sessionIds: string[];
}

/** Whether `path` is `<root>/strategies` or lies under it, for any of `roots` (the root as written and by real
 *  path). */
function underStrategies(path: string, roots: readonly string[]): boolean {
  return roots.some((root) => {
    const top = join(root, "strategies");
    return path === top || path.startsWith(top + sep);
  });
}

/**
 * Adopt the workbench, then answer with the channel list.
 *
 * The repository root is the one directory the registry is asked to adopt: no folder under `strategies/` is
 * created as a workspace, since a strategy is the memory's (strategies-in-memory spec §5.2). Idempotent by
 * construction: `create` returns an existing record for a canonical path and is passed no title to change,
 * `attachSession` early-outs on membership before any validation. Safe on every listing; in the steady state it
 * performs no writes.
 *
 * Every other registered workspace is listed as the registry holds it, except one whose path - as written, or
 * under the root's real path - lies under `<root>/strategies/`: those records, from when each strategy folder was a
 * channel, stay in the registry untouched and are left out of the rows, and their sessions fall into `ungrouped`.
 * A workspace whose directory has vanished is REPORTED, never deleted - deleting it would silently drop the
 * operator's history.
 */
export async function reconcileChannels(deps: {
  registry: RegistryLike;
  root: string;
  sessions: readonly SessionHeadLike[];
}): Promise<{ channels: ChannelRow[]; ungrouped: SessionHeadLike[] }> {
  const { registry, root, sessions } = deps;
  /* The real registry canonicalizes `path` (e.g. via fs.realpath) on create,
   * so the record it hands back can spell a directory differently than the
   * string we were given (a symlinked tmp dir or mount point, `..` segments,
   * ...) - macOS alone does this for every `os.tmpdir()` path. Track BOTH
   * spellings: neither the attach match nor the scan below may assume the two
   * are the same string. */
  let realRoot = root;
  try {
    realRoot = await realpath(root);
  } catch { /* the root cannot be resolved: its spelling as written is all there is */ }
  const roots = [root, realRoot];
  const knownPaths = new Set<string>();
  const rows: ChannelRow[] = [];
  const claimed = new Set<string>();

  let ws: WorkspaceLike | undefined;
  try {
    ws = await registry.create(root); // the directory only; the title is the operator's
  } catch {
    /* the root vanished or cannot be adopted now - the next listing tries again */
  }
  if (ws !== undefined) {
    const paths = new Set([root, ws.path]);
    for (const p of paths) knownPaths.add(p);
    for (const session of sessions) {
      if (session.cwd === undefined || !paths.has(session.cwd)) continue; // the root itself, never a subdirectory
      try {
        await ws.attachSession(session.sessionId);
        /* Claimed only once the attach actually lands. The real host
         * validates the session header's cwd against the workspace path and
         * REJECTS a mismatch without writing (caught below) - marking the
         * session claimed before that call would silently drop a refused
         * session from every surface: not in `sessionIds`, not in `ungrouped`
         * either. Falling through to `ungrouped` on rejection is the correct
         * report (charter Rule 5: what is never surfaced is never governed). */
        claimed.add(session.sessionId);
      } catch { /* the host validates the header cwd and refuses; not ours to force */ }
    }
    rows.push({
      workspaceId: ws.id, name: WORKBENCH, title: ws.title, dir: root, isRoot: true,
      missingDir: (await ws.status()) === "missing-dir",
      sessionIds: [...ws.sessionIds],
    });
  }

  /* Registered workspaces elsewhere: keep them visible so nothing the operator
   * made disappears silently - except the old strategy channels. */
  for (const other of registry.list()) {
    if (knownPaths.has(other.path) || underStrategies(other.path, roots)) continue;
    for (const id of other.sessionIds) claimed.add(id);
    rows.push({
      workspaceId: other.id,
      name: other.path.split("/").filter((p) => p !== "").pop() ?? other.title,
      title: other.title, dir: other.path, isRoot: false,
      missingDir: (await other.status()) === "missing-dir",
      sessionIds: [...other.sessionIds],
    });
  }

  /* Rule 5: what is never surfaced is never governed. Sessions belonging to
   * no channel are RETURNED and counted, not filtered away. */
  const ungrouped = sessions.filter((s) => !claimed.has(s.sessionId));
  return { channels: rows, ungrouped };
}

/* NAME_RE, a channel directory's name, lives in the leaf channel-name.ts (imported at the top), so
 * standing.ts can read the rule without loading this module's graph; it is re-exported here. */
export { NAME_RE };

/* ---------- the module cards' listing: /data/modules.json (Lunhui module cards spec 2026-10-28) ---------- */

/** How many runs per channel `/data/modules.json` lists, newest first. */
export const MODULES_RUNS_CAP = 12;

/** The market read's channel - the same string as `MARKET_CHANNEL` in
 * `plugins/lunhui/lib/freeze-tool.mjs` (a test pins the two equal). */
export const MARKET_CHANNEL = "cn-market";

/** One run as a module card reads it: {@link RunRow} without the runs card's `bytes`, `sealed`,
 * `snapshotId`, `kind`, `marketRun` and each artifact's `accepted` and `contractVersion`. */
export interface ModuleRunRow {
  run: string;
  session: string | null;
  asOf: string | null;
  openedAt: string | null;
  sealedAt: string | null;
  frozen: string[];
  boardsProvider: string | null;
  artifacts: { [module: string]: { status: string | null; missingSources: string[]; headline: Record<string, unknown>; marketRun: string | null } };
}

/** One strategy's runs for the module cards, `channel` its name. `unreadable` is set only when its `analysis/`
 * could not be read for a reason other than not existing yet; its runs are then empty. */
export interface ModulesChannel {
  channel: string;
  kind: "market" | "strategy";
  runs: ModuleRunRow[];
  runsOmitted: number;
  unreadable?: true;
}

function moduleRunRow(row: RunRow): ModuleRunRow {
  const artifacts: ModuleRunRow["artifacts"] = {};
  for (const [name, a] of Object.entries(row.artifacts)) {
    artifacts[name] = { status: a.status, missingSources: a.missingSources, headline: a.headline, marketRun: a.marketRun };
  }
  return {
    run: row.run, session: row.session, asOf: row.asOf, openedAt: row.openedAt, sealedAt: row.sealedAt,
    frozen: row.frozen, boardsProvider: row.boardsProvider, artifacts,
  };
}

/** A strategy's channel for the module cards with no runs: a folder missing or refused. */
const noRunsChannel = (name: string): ModulesChannel => ({
  channel: name, kind: name === MARKET_CHANNEL ? "market" : "strategy", runs: [], runsOmitted: 0,
});

/**
 * Each folder, in the order given, with its newest {@link MODULES_RUNS_CAP} runs. `kind` is `"market"` for
 * {@link MARKET_CHANNEL}, else `"strategy"`. A `read` that throws `ENOENT` (no `analysis/` yet) is a channel with no
 * runs; any other throw lists the channel `unreadable`, its runs empty - nothing from the error is kept, and one
 * folder's failure never fails the others.
 * @param folders - each strategy's name and its working folder, `strategies/<name>` under the root.
 */
export async function readModulesChannels(
  folders: readonly { name: string; dir: string }[],
  read: (dir: string, options: { cap: number }) => Promise<AnalysisRuns> = readAnalysisRuns,
): Promise<ModulesChannel[]> {
  const out: ModulesChannel[] = [];
  for (const { name, dir } of folders) {
    const channel = noRunsChannel(name);
    try {
      const { runs, runsOmitted } = await read(dir, { cap: MODULES_RUNS_CAP });
      channel.runs = runs.map(moduleRunRow);
      channel.runsOmitted = runsOmitted;
    } catch (err) {
      if ((err as NodeJS.ErrnoException | null)?.code !== "ENOENT") channel.unreadable = true;
    }
    out.push(channel);
  }
  return out;
}

/** The module cards' listing over the memory's names: each name's folder as it stands, never made
 *  (`strategyFolder(..., { make: false })`); one missing, a link or otherwise refused lists with no runs. */
async function modulesOf(root: string, names: readonly string[]): Promise<ModulesChannel[]> {
  const out: ModulesChannel[] = [];
  for (const name of names) {
    let dir: string;
    try {
      dir = await strategyFolder(root, name, { make: false });
    } catch (error) {
      if (!(error instanceof StrategyFolderError)) throw error;
      out.push(noRunsChannel(name));
      continue;
    }
    out.push(...(await readModulesChannels([{ name, dir }])));
  }
  return out;
}

/** What the routes need of the booted tree. Injected so the tests drive them
 * without a harness. */
export interface ChannelRouteDeps {
  registry: RegistryLike;
  /** Absolute workbench repo root. */
  root: string;
  /** Every persisted and live session's id, cwd and header preset - main.ts
   * maps `sessionPersistence.list()` snapshots and `sessions.list()` through
   * {@link listSessionHeads}. */
  listSessions(): Promise<SessionHeadLike[]>;
  /** Whether the Lunhui runs row is mounted (`lunhuiMounted` in panels.ts over the loader's entries). */
  lunhuiMounted(): boolean;
  /** The memory's strategies by name, bounded; never rejects (src/strategy-memory.ts). */
  strategyNames: ReturnType<typeof strategyNames>;
}

/** Mount the workbench's listing and the module cards' listing, both GETs. Same trust posture as every `/data`
 * route: http.ts's fence runs FIRST on every route, the refusal body is fixed text, and nothing from a failure is
 * ever echoed. */
export function registerChannelRoutes(webServer: RouteRegistrar, deps: ChannelRouteDeps): void {
  /** Serialize first, then write the head. A body JSON.stringify refuses - a value nested too
   * deep, a BigInt - answers one 500 with fixed text; written the other way round, the head went
   * out first, the throw reached the route's catch, its 500 could not be written any more, and the
   * page got a dead socket. */
  const send = (res: ServerResponse, status: number, body: unknown): void => {
    let code = status;
    let text: string;
    try {
      text = typeof body === "string" ? body : JSON.stringify(body);
    } catch {
      code = 500;
      text = JSON.stringify({ ok: false, error: "response could not be serialized" });
    }
    res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
    res.end(text);
  };

  webServer.register({
    kind: "exact",
    path: "/data/channels.json",
    handler: async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      if (!isTrustedDataRequest(req)) return send(res, 403, FORBIDDEN);
      try {
        const heads = await deps.listSessions();
        const { channels, ungrouped } = await reconcileChannels({ registry: deps.registry, root: deps.root, sessions: heads });
        return send(res, 200, {
          ok: true, root: deps.root, channels, ungrouped,
          archived: [...deps.registry.archivedSessionIds],
          // sessionId → header preset: the client's fallback where a 0.2 list
          // row's projection block does not name one (presetHintsOf).
          presets: presetHintsOf(heads),
          // sessionId → the strategy its cwd names: History's and search's label (strategyHintsOf).
          strategies: strategyHintsOf(deps.root, heads),
        });
      } catch {
        /* nothing from the filesystem error reaches the body */
        return send(res, 500, { ok: false, error: "listing failed" });
      }
    },
  });

  /* the memory's strategies by name, each read in its folder; not connected, no channels and the memory's answer
   * (its words name no path) - no folder is listed in its place */
  webServer.register({
    kind: "exact",
    path: "/data/modules.json",
    handler: async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      if (!isTrustedDataRequest(req)) return send(res, 403, FORBIDDEN);
      try {
        const listed = await deps.strategyNames();
        const head = { ok: true, mounted: deps.lunhuiMounted(), root: deps.root };
        if (!listed.connected) return send(res, 200, { ...head, channels: [], memory: { connected: false, why: listed.why, say: listed.say } });
        return send(res, 200, { ...head, channels: await modulesOf(deps.root, listed.names) });
      } catch {
        /* nothing from the error reaches the body */
        return send(res, 500, { ok: false, error: "listing failed" });
      }
    },
  });
}
