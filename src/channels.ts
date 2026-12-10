/** Channels, as the face keeps them now that a strategy lives in the memory (strategies-in-memory spec §5.2):
 *
 * - the workbench's listing - the repository root, the one channel the dsh workspace registry is asked to adopt
 *   ({@link reconcileChannels}), its sessions grouped under it and every other session counted `ungrouped`, served as
 *   `/data/channels.json`; a registered workspace under `strategies/` stays in the registry, left out of the rows;
 * - the watch's lister of the folders under `strategies/` ({@link listChannelDirs}), which reads their `levels.yml`.
 * @module
 */
import { readdir, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { RouteRegistrar } from "./static.ts";
import { FORBIDDEN, isTrustedDataRequest } from "./http.ts";
import { NAME_RE } from "./channel-name.ts";
import { STRATEGY_NAME, strategyOfCwd } from "./strategy-memory.ts";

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
}

/** Mount the workbench's listing, a GET. Same trust posture as every `/data` route: http.ts's fence runs FIRST, the
 * refusal body is fixed text, and nothing from a failure is ever echoed. */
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
}
