/** A strategy as the face meets it: its name ({@link STRATEGY_NAME}), the session's working folder
 * `strategies/<name>` under the repository ({@link strategyFolder}: made 0700, never made or entered through a
 * link), the strategy a session's cwd names ({@link strategyOfCwd}), and the memory's answer for one name
 * ({@link lookupStrategy}): its record, or why not in the face's words; and every name the memory holds
 * ({@link strategyNames}). The memory is the strategy's only source:
 * nothing here falls back to the folder. No word here carries an absolute path: a refusal names the strategy and
 * the cause, a repository-relative path at most.
 * @module
 */
import { lstat, mkdir, realpath } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { StrategyRecord } from "gravit-memory";
import { NO_MEMORY_HERE, type MemoryStanding } from "./memory.ts";
import { briefFaultWords } from "./memory-brief.ts";
import { SCREEN_READ_MS, commandOf, notConnectedSay } from "./memory-screen.ts";
import type { StrategyStatusRead } from "./report.ts";
import type { WorkerDeps } from "./task-worker.ts";

/** A strategy's name: 2 to 40 lower-case letters, digits and -, a letter or digit first. */
export const STRATEGY_NAME = /^[a-z0-9][a-z0-9-]{1,39}$/;

/** The words for a name off {@link STRATEGY_NAME}. */
const BAD_NAME = "a strategy's name is 2 to 40 lower-case letters, digits and -, a letter or digit first";

/** The strategy a session's cwd names: `<root>/strategies/<name>` exactly, nothing deeper or elsewhere. */
export function strategyOfCwd(root: string, cwd: string | undefined): string | undefined {
  if (cwd === undefined) return undefined;
  const parts = relative(root, cwd).split(sep);
  if (parts.length !== 2 || parts[0] !== "strategies") return undefined;
  const name = parts[1]!;
  return name === "" || name === "." || name === ".." ? undefined : name;
}

/** A strategy's working folder refused; its message names the strategy and the cause, never an absolute path. */
export class StrategyFolderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StrategyFolderError";
  }
}

/** The `code` of a file-system error, or "an error". */
const codeOf = (error: unknown): string => {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : "an error";
};

/** `path`'s lstat, or undefined when it is missing; any other failure refused in `label`'s words. */
async function lstatOf(path: string, label: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return undefined;
    throw new StrategyFolderError(`${label} could not be read (${codeOf(error)})`);
  }
}

/** `<root>/strategies/<name>`: made (mkdir, mode 0o700, never recursive) when `make` is not false and it is
 *  missing; refused when the name is off {@link STRATEGY_NAME}, when strategies/ or the folder is not a real
 *  directory (lstat: a link, a file), with make false when it is missing, and, last, when the folder's real path is
 *  not `<real root>/strategies/<name>` (a strategies/ swapped for a link between its check and the mkdir). That last
 *  check comes after the mkdir, so in such a swap an empty folder may already have been made in the link's target
 *  before the refusal; nothing is written into it and no path is handed out. */
export async function strategyFolder(root: string, name: string, opts: { make?: boolean } = {}): Promise<string> {
  if (!STRATEGY_NAME.test(name)) throw new StrategyFolderError(BAD_NAME);
  const top = join(root, "strategies");
  const topStat = await lstatOf(top, "strategies/");
  if (topStat === undefined) throw new StrategyFolderError("strategies/ is missing");
  if (topStat.isSymbolicLink()) throw new StrategyFolderError("strategies/ is a link");
  if (!topStat.isDirectory()) throw new StrategyFolderError("strategies/ is not a folder");
  const dir = join(top, name);
  const label = `strategies/${name}`;
  if (opts.make !== false) {
    try {
      await mkdir(dir, { mode: 0o700 });
    } catch (error) {
      if (codeOf(error) !== "EEXIST") throw new StrategyFolderError(`${label} could not be made (${codeOf(error)})`);
    }
  }
  const dirStat = await lstatOf(dir, label);
  if (dirStat === undefined) throw new StrategyFolderError(`${label} is missing`);
  if (dirStat.isSymbolicLink()) throw new StrategyFolderError(`${label} is a link`);
  if (!dirStat.isDirectory()) throw new StrategyFolderError(`${label} is not a folder`);
  let real: string;
  let expected: string;
  try {
    [real, expected] = await Promise.all([realpath(dir), realpath(root).then((r) => join(r, "strategies", name))]);
  } catch (error) {
    throw new StrategyFolderError(`${label} could not be read (${codeOf(error)})`);
  }
  if (real !== expected) throw new StrategyFolderError(`${label} is reached through a link`);
  return dir;
}

/** The memory's answer for one strategy: its record, or why not and the words that say so. */
export type StrategyLookup =
  | { ok: true; record: StrategyRecord }
  | { ok: false; why: "bad name" | "unknown" | "not connected" | "no home" | "late" | "fault"; say: string };

/** Whether `error` is the package's for a home that was never made, judged by its `code`. */
const noHome = (error: unknown): boolean => codeOf(error) === "E_NO_HOME";

/** The words for a home never made: the init command, no home path. */
const NO_HOME_SAY = `${NO_MEMORY_HERE} (${commandOf(undefined, ["init"])})`;

/** The words for a read that loses the race against {@link SCREEN_READ_MS}. */
const LATE = "the memory did not answer in time";

/** The timer seams a bounded read takes. */
type Timers = { setTimer?: (run: () => void, ms: number) => unknown; clearTimer?: (t: unknown) => void };

/** `read` raced against {@link SCREEN_READ_MS}: its answer, `late` when it loses (the read left to finish), or
 *  `fault(error)` when it throws or the timer cannot be set. Never rejects. */
function bounded<T>(read: () => Promise<T>, late: T, fault: (error: unknown) => T, timers: Timers): Promise<T> {
  const setTimer = timers.setTimer ?? ((run: () => void, ms: number): unknown => setTimeout(run, ms));
  const clearTimer = timers.clearTimer ?? ((t: unknown): void => clearTimeout(t as ReturnType<typeof setTimeout>));
  return new Promise<T>((resolve) => {
    let done = false;
    let timer: unknown;
    const finish = (answer: T): void => {
      if (done) return;
      done = true;
      try {
        clearTimer(timer);
      } catch {
        /* a timer that cannot be cleared fires into an answer already given, which ignores it */
      }
      resolve(answer);
    };
    const failed = (error: unknown): void => finish(fault(error));
    read().then(finish, failed);
    try {
      timer = setTimer(() => finish(late), SCREEN_READ_MS);
    } catch (error) {
      failed(error);
    }
  });
}

/** One strategyRecord(name, { limit: 1 }) through `open`, the open included, raced against
 *  {@link SCREEN_READ_MS}; a read that loses the race is left to finish. A name off {@link STRATEGY_NAME} never
 *  opens the memory. Never rejects. */
export async function lookupStrategy(
  open: () => Promise<MemoryStanding>,
  name: string,
  timers: Timers = {},
): Promise<StrategyLookup> {
  if (!STRATEGY_NAME.test(name)) return { ok: false, why: "bad name", say: BAD_NAME };
  const read = async (): Promise<StrategyLookup> => {
    const standing = await open();
    if (standing.connected !== true) return { ok: false, why: "not connected", say: notConnectedSay(standing.why, standing.say) };
    try {
      const record = await standing.memory.strategyRecord(name, { limit: 1 });
      return record === null ? { ok: false, why: "unknown", say: `the memory has no strategy named ${name}` } : { ok: true, record };
    } catch (error) {
      if (noHome(error)) return { ok: false, why: "no home", say: NO_HOME_SAY };
      throw error;
    }
  };
  /* a fixed sentence and the package's code at most: the library's message may hold a home path */
  return bounded<StrategyLookup>(read, { ok: false, why: "late", say: LATE }, (error) => ({ ok: false, why: "fault", say: briefFaultWords(error) }), timers);
}

/** The memory's strategies by name, or why not in {@link lookupStrategy}'s words. */
export type StrategyNames =
  | { connected: true; names: string[] }
  | { connected: false; why: "not connected" | "no home" | "late" | "fault"; say: string };

/** Discover's modules listing's names (src/channels.ts `ChannelRouteDeps.strategyNames`): memory.strategies()' names
 *  through `open`, in its order, bounded at {@link SCREEN_READ_MS}; not connected, never made, a late read or a fault
 *  each `connected: false` with {@link lookupStrategy}'s words, which name no path. Never rejects. `timers`, for tests. */
export function strategyNames(open: () => Promise<MemoryStanding>, timers: Timers = {}): () => Promise<StrategyNames> {
  return () => bounded<StrategyNames>(
    async () => {
      const standing = await open();
      if (standing.connected !== true) return { connected: false, why: "not connected", say: notConnectedSay(standing.why, standing.say) };
      let items: unknown;
      try {
        ({ items } = await standing.memory.strategies());
      } catch (error) {
        if (noHome(error)) return { connected: false, why: "no home", say: NO_HOME_SAY };
        throw error;
      }
      if (!Array.isArray(items)) throw new Error("the strategies are not a list");
      const names = items.map((view: { name?: unknown } | null) => view?.name)
        .filter((name): name is string => typeof name === "string" && STRATEGY_NAME.test(name));
      return { connected: true, names };
    },
    { connected: false, why: "late", say: LATE },
    (error) => ({ connected: false, why: "fault", say: briefFaultWords(error) }),
    timers,
  );
}

/** The pre-market report's reader of a strategy's status (src/report.ts `ReportDeps.strategy`): one
 *  {@link lookupStrategy} through `open`, bounded as it is - the record's view (status, one_line, next, numbers)
 *  from the memory; an unknown name or one off {@link STRATEGY_NAME} `missing`; a memory not connected or never made
 *  `not connected`; a late read or a fault `unreadable`; each `why` the lookup's words, which name no path. Never
 *  rejects. `timers`, for tests. */
export function reportStatusReader(open: () => Promise<MemoryStanding>, timers: Timers = {}): (name: string) => Promise<StrategyStatusRead> {
  return async (name) => {
    const lookup = await lookupStrategy(open, name, timers);
    if (lookup.ok) {
      const { status, one_line, next, numbers } = lookup.record.view;
      return { from: "memory", status, one_line, next, numbers };
    }
    switch (lookup.why) {
      case "unknown":
      case "bad name":
        return { from: "missing", why: lookup.say };
      case "not connected":
      case "no home":
        return { from: "not connected", why: lookup.say };
      case "late":
      case "fault":
        return { from: "unreadable", why: lookup.say };
    }
  };
}

/** The order gate's strategy of a session (src/memory-gate.ts `MemoryGateDeps.strategyOf`): the strategy the session's
 *  cwd names ({@link strategyOfCwd} under `root`, the cwd from `cwdOf`), kept only when {@link lookupStrategy} through
 *  `open` finds it, any status (a retired strategy is a known one): a folder the memory never opened, a memory not
 *  connected, late or at fault, and a cwd that cannot be read name none. The lookup is bounded at {@link SCREEN_READ_MS};
 *  `cwdOf` is not, so the caller bounds the whole (the gate, under its own clock). Never rejects. */
export function callStrategy(deps: {
  open: () => Promise<MemoryStanding>;
  root: string;
  cwdOf: (sessionId: string) => Promise<string | undefined>;
}): (sessionId: string) => Promise<string | undefined> {
  return async (sessionId) => {
    let name: string | undefined;
    try {
      name = strategyOfCwd(deps.root, await deps.cwdOf(sessionId));
    } catch {
      return undefined;
    }
    if (name === undefined) return undefined;
    const lookup = await lookupStrategy(deps.open, name);
    return lookup.ok ? name : undefined;
  };
}

/** A strategy the memory knows with its working folder, or why not: the lookup's `why`, or "folder" when the
 *  folder was refused, with words naming no absolute path. */
export type OpenedStrategy =
  | { dir: string; record: StrategyRecord }
  | { refused: string; why: Exclude<StrategyLookup, { ok: true }>["why"] | "folder" };

/** {@link lookupStrategy} through `open`, any status (a retired strategy is a known one), then {@link strategyFolder}
 *  under `root`, made on demand: the record and the folder, or the lookup's words or the
 *  {@link StrategyFolderError}'s. What the workers ({@link workerStrategy}) and the Lunhui rows
 *  (src/lunhui.ts `lunhuiStrategyReader`) both start from. */
export async function openStrategy(open: () => Promise<MemoryStanding>, root: string, name: string): Promise<OpenedStrategy> {
  const lookup = await lookupStrategy(open, name);
  if (!lookup.ok) return { refused: lookup.say, why: lookup.why };
  try {
    return { dir: await strategyFolder(root, name), record: lookup.record };
  } catch (error) {
    if (error instanceof StrategyFolderError) return { refused: error.message, why: "folder" };
    throw error;
  }
}

/** The workers' strategy (src/task-worker.ts `WorkerDeps.strategy`): {@link openStrategy}'s folder or its refusal's
 *  words, neither naming an absolute path. */
export function workerStrategy(open: () => Promise<MemoryStanding>, root: string): NonNullable<WorkerDeps["strategy"]> {
  return async (name) => {
    const opened = await openStrategy(open, root, name);
    return "dir" in opened ? { dir: opened.dir } : { refused: opened.refused };
  };
}
