/** The Desk Memory panel's strategies, read from the memory (strategies-in-memory interfaces §B), each a GET behind the
 * `/data` fence answering `{ ok: true, ...wire }`:
 *
 * - `GET /data/memory/strategies` - every strategy's card ({@link StrategiesWire}), in the memory's order (the newest
 *   `last` first);
 * - `GET /data/memory/strategy?name=<name>` - one strategy's record ({@link StrategyWire}), `name` once and of
 *   {@link STRATEGY_NAME}'s shape.
 *
 * The memory is the only source of a strategy: its views, versions, statuses, notes and decisions. The working folder
 * `strategies/<name>/` adds only what lives there - its `analysis/` runs and its top-level files - and is never made
 * here (`strategyFolder(..., { make: false })`): a folder missing, a link or otherwise refused reads as no runs and no
 * files. Each read, the memory's calls, the folder's reads and the task listing together, is bounded as the memory
 * screen's are (src/memory-screen.ts `boundedMemoryReads`, kinds `strategies` and `strategy <name>`), and answers as
 * its routes do (src/memory-screen-routes.ts `memoryReadRoutes`): not connected an answer, a 400 for parameters that
 * do not fit, a 404 `no such strategy` for a name the memory never opened, a 503 with no reads bound, a 502 for a
 * fault - its `why` a fixed sentence and the package's code at most (src/memory-brief.ts `briefFaultWords`), never the
 * library's message, which can name a path - a 504 for a late read, a 500 otherwise.
 * @module
 */
import type { IncomingMessage } from "node:http";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { StrategyRecord, StrategyStatus, StrategyView } from "gravit-memory";
import { countRuns, readAnalysisRuns, type AnalysisRuns } from "./channels.ts";
import { HttpError, type isTrustedDataRequest } from "./http.ts";
import type { MemoryStanding } from "./memory.ts";
import { briefFaultWords } from "./memory-brief.ts";
import { boundedMemoryReads, decisionRowOf, type DecisionRow, type NotConnected, type ReadTimers } from "./memory-screen.ts";
import { BAD_QUERY, NOT_READY, memoryReadRoutes, paramsOf } from "./memory-screen-routes.ts";
import type { RouteRegistrar } from "./static.ts";
import { STRATEGY_NAME, StrategyFolderError, strategyFolder } from "./strategy-memory.ts";
import type { TaskView } from "./task-view.ts";

export type { NotConnected } from "./memory-screen.ts";

/** The 404's words for a name the memory never opened. */
const NO_SUCH_STRATEGY = "no such strategy";
/** The most characters of a thesis' first line on a card. */
const FIRST_LINE_MAX = 200;
/** The notes a record carries, the newest; older ones are `notesMore`. */
const RECORD_NOTES = 50;
/** The analysis of a folder that has none, or cannot be read. */
const noAnalysis = (): AnalysisRuns => ({ runs: [], runsOmitted: 0, latestRun: null });

/** One strategy's card. */
export interface StrategyCardWire {
  name: string;
  title: string | null;
  status: StrategyStatus;
  oneLine: string | null;
  next: string | null;
  numbers: Array<{ k: string; v: number }>;
  /** The current thesis' first line that is neither blank nor a heading; shown under Thesis when oneLine is null. */
  thesisFirstLine: string | null;
  /** The ISO time of the newest line. */
  last: string | null;
  /** The YYYY-MM-DD of the newest note: the day it is on, else the day it was written. */
  journalLast: string | null;
  notes: number;
  versions: number;
  decisions: { count: number; measured: number };
  /** The working folder's analysis/ runs; newest, a run id. */
  runs: { count: number; newest: string | null };
}

/** One strategy's record. */
export interface StrategyRecordWire {
  card: StrategyCardWire;
  /** `by` of the newest status entry. */
  setBy: string | null;
  statusChanges: number;
  /** `version` 1-based, 0 when none; `earlier` newest first, each with the reason of the version that replaced it. */
  thesis: {
    version: number;
    text: string | null;
    wrongIf: string | null;
    earlier: Array<{ version: number; t: string; by: string; reason: string | null; text: string; wrongIf: string }>;
  };
  /** Newest first, each with its id. */
  notes: Array<{ id: string; t: string; on: string | null; by: string; text: string; refs: { runs: string[]; decisions: string[]; views: string[] } }>;
  /** Older notes left out. */
  notesMore: boolean;
  decisions: DecisionRow[];
  /** readAnalysisRuns' shape; empty when the folder or its analysis/ is missing or refused. */
  analysis: AnalysisRuns;
  /** The working folder's top-level regular files, dot names skipped, by name. */
  files: Array<{ path: string; size: number }>;
  /** The tasks under the strategy, newest first. */
  tasks: Array<{ id: string; title: string; state: string }>;
  /** "strategies/<name>/". */
  folder: string;
}

/** The strategies, newest `last` first. */
export type StrategiesWire = NotConnected | { connected: true; strategies: StrategyCardWire[] };
/** A strategy's record, or the memory not connected. */
export type StrategyWire = NotConnected | { connected: true; strategy: StrategyRecordWire };

/** The two reads; `record` answers null for a name the memory never opened. */
export interface StrategyReads {
  list(): Promise<StrategiesWire>;
  record(name: string): Promise<StrategyWire | null>;
}

/** The current thesis' first line that is neither blank nor a heading, trimmed, at most {@link FIRST_LINE_MAX}
 *  characters (whole code points); null with none. */
function thesisFirstLine(record: StrategyRecord | null): string | null {
  const current = record?.versions.at(-1);
  if (current === undefined) return null;
  for (const raw of current.thesis.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    return Array.from(line).slice(0, FIRST_LINE_MAX).join("");
  }
  return null;
}

/** The strategy's working folder as it stands, never made; null when it is missing, a link or otherwise refused. */
async function folderOf(root: string, name: string): Promise<string | null> {
  try {
    return await strategyFolder(root, name, { make: false });
  } catch (error) {
    if (error instanceof StrategyFolderError) return null;
    throw error;
  }
}

/** The folder's runs counted; none for a folder refused or one whose analysis/ cannot be listed. */
async function runsOf(dir: string | null): Promise<StrategyCardWire["runs"]> {
  if (dir === null) return { count: 0, newest: null };
  try {
    return await countRuns(dir);
  } catch {
    return { count: 0, newest: null };
  }
}

/** The folder's analysis as the overview served it; empty for a folder refused or an analysis/ missing or refused. */
async function analysisOf(dir: string | null): Promise<AnalysisRuns> {
  if (dir === null) return noAnalysis();
  try {
    return await readAnalysisRuns(dir);
  } catch {
    return noAnalysis();
  }
}

/** The folder's top-level regular files by lstat, dot names skipped, sorted by name; none when it cannot be listed. */
async function filesOf(dir: string | null): Promise<StrategyRecordWire["files"]> {
  if (dir === null) return [];
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const files: StrategyRecordWire["files"] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    try {
      const info = await lstat(join(dir, name));
      if (info.isFile()) files.push({ path: name, size: info.size });
    } catch { /* gone since the listing */ }
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** A card from the memory's view, a record of it (its newest note and current thesis; null when the memory no
 *  longer knows it) and the folder's runs. */
function cardOf(view: StrategyView, record: StrategyRecord | null, runs: StrategyCardWire["runs"]): StrategyCardWire {
  const note = record?.notes[0];
  return {
    name: view.name,
    title: view.title || null,
    status: view.status,
    oneLine: view.one_line,
    next: view.next,
    numbers: Object.entries(view.numbers)
      .filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]))
      .map(([k, v]) => ({ k, v })),
    thesisFirstLine: thesisFirstLine(record),
    last: view.last,
    journalLast: note?.on ?? note?.t.slice(0, 10) ?? null,
    notes: view.notes,
    versions: view.versions,
    decisions: { count: view.decisions.count, measured: view.decisions.measured },
    runs,
  };
}

/** The thesis of a record: the current version and every earlier one newest first, each earlier one with the reason
 *  of the version that replaced it (the memory keeps each version's own reason). */
function thesisOf(record: StrategyRecord): StrategyRecordWire["thesis"] {
  const versions = record.versions;
  const current = versions.at(-1);
  const earlier: StrategyRecordWire["thesis"]["earlier"] = [];
  for (let i = versions.length - 2; i >= 0; i -= 1) {
    const v = versions[i]!;
    earlier.push({ version: v.version, t: v.t, by: v.by, reason: versions[i + 1]!.reason, text: v.thesis, wrongIf: v.wrong_if });
  }
  return { version: versions.length, text: current?.thesis ?? null, wrongIf: current?.wrong_if ?? null, earlier };
}

/** The reads over `open`, the folders under `root` and the tasks `tasks` lists, each bounded; timers for a test. */
export function createStrategyReads(deps: { open: () => Promise<MemoryStanding>; root: string; tasks: () => Promise<readonly TaskView[]> } & ReadTimers): StrategyReads {
  const within = boundedMemoryReads(deps);

  /** The tasks under `name`, newest first; none when the listing throws. */
  const tasksOf = async (name: string): Promise<StrategyRecordWire["tasks"]> => {
    let all: readonly TaskView[];
    try {
      all = await deps.tasks();
    } catch {
      return [];
    }
    return all
      .filter((task) => task.strategy === name)
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((task) => ({ id: task.id, title: task.title, state: task.state }));
  };

  return {
    list: () => within("strategies", async (memory) => {
      const { items } = await memory.strategies();
      const strategies = await Promise.all(items.map(async (view) => {
        const [record, runs] = await Promise.all([
          memory.strategyRecord(view.name, { limit: 1 }),
          folderOf(deps.root, view.name).then(runsOf),
        ]);
        return cardOf(view, record, runs);
      }));
      return { connected: true as const, strategies };
    }),
    record: async (name) => {
      if (!STRATEGY_NAME.test(name)) return null;
      return within(`strategy ${name}`, async (memory, home) => {
        const record = await memory.strategyRecord(name, { limit: RECORD_NOTES });
        if (record === null) return null;
        const dir = await folderOf(deps.root, name);
        const [runs, analysis, files, tasks] = await Promise.all([runsOf(dir), analysisOf(dir), filesOf(dir), tasksOf(name)]);
        const strategy: StrategyRecordWire = {
          card: cardOf(record.view, record, runs),
          setBy: record.statuses.at(-1)?.by ?? null,
          statusChanges: record.view.statusChanges,
          thesis: thesisOf(record),
          notes: record.notes.map((n) => ({ id: n.id, t: n.t, on: n.on, by: n.by, text: n.text, refs: { runs: [...n.refs.runs], decisions: [...n.refs.decisions], views: [...n.refs.views] } })),
          notesMore: record.more === true,
          decisions: record.decisions.map(({ view, figures }) => decisionRowOf(view, figures, home)),
          analysis,
          files,
          tasks,
          folder: `strategies/${name}/`,
        };
        return { connected: true as const, strategy };
      });
    },
  };
}

/**
 * Mount the two reads.
 * @param webServer - the host webserver service, or a test recorder.
 * @param deps - `reads`, the reads as bound now (undefined: none, every answer a 503); `log`, one line a refusal,
 *   opening `strategies:` (the memory screen's open `memory screen:`); `isTrusted`, the fence.
 */
export function registerStrategyRoutes(
  webServer: RouteRegistrar,
  deps: { reads: () => StrategyReads | undefined; log: (line: string) => void; isTrusted?: typeof isTrustedDataRequest },
): void {
  const route = memoryReadRoutes(webServer, { log: deps.log, servedWhy: briefFaultWords, prefix: "strategies", ...(deps.isTrusted === undefined ? {} : { isTrusted: deps.isTrusted }) });
  /** The reads as bound now; none, a 503. */
  const reads = (): StrategyReads => {
    const bound = deps.reads();
    if (bound === undefined) throw new HttpError(503, NOT_READY);
    return bound;
  };

  route("/data/memory/strategies", (req: IncomingMessage) => { const r = reads(); paramsOf(req, []); return r.list(); });
  route("/data/memory/strategy", async (req: IncomingMessage) => {
    const r = reads();
    const name = paramsOf(req, ["name"]).get("name");
    if (name === undefined || !STRATEGY_NAME.test(name)) throw new HttpError(400, BAD_QUERY);
    const wire = await r.record(name);
    if (wire === null) throw new HttpError(404, NO_SUCH_STRATEGY);
    return wire;
  });
}
