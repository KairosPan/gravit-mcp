// face/client/js/host/strategy-sources.js — where the Desk's Memory reads its strategies (strategies-in-memory interfaces
// §B): the wire shapes its cards and a strategy's record are drawn from, and memorySource, which reads them from the memory
// through the face's two routes (face/src/strategy-routes.ts), GET /data/memory/strategies and GET
// /data/memory/strategy?name=. The strategies come from the memory alone. The view model and the renderers never import
// this file, so they never see where a wire came from. Only memorySource reads; nothing here draws or touches the store.

/**
 * The memory not connected, in the face's words (face/src/memory-screen.ts): why, what to say, and the command that makes
 * its home when there is one.
 * @typedef {object} NotConnected
 * @property {false} connected
 * @property {string} why
 * @property {string} say
 * @property {string} [command]
 */

/**
 * One strategy's card.
 * @typedef {object} StrategyCardWire
 * @property {string} name - a lowercase letter or digit, then 1 to 39 more of them or `-`.
 * @property {string | null} title
 * @property {'idea' | 'researching' | 'validated' | 'paper' | 'retired'} status
 * @property {string | null} oneLine - the conclusion, one sentence.
 * @property {string | null} next - the next step.
 * @property {Array<{ k: string, v: number }>} numbers
 * @property {string | null} thesisFirstLine - shown under Thesis when oneLine is null.
 * @property {string | null} last - the ISO time of the strategy's newest line.
 * @property {string | null} journalLast - the YYYY-MM-DD of the newest note.
 * @property {number} notes
 * @property {number} versions - the thesis' versions.
 * @property {{ count: number, measured: number }} decisions
 * @property {{ count: number, newest: string | null }} runs - the working folder's analysis/ runs; newest, a run id.
 */

/**
 * The strategies, newest `last` first.
 * @typedef {NotConnected | { connected: true, strategies: StrategyCardWire[] }} StrategiesWire
 */

/**
 * A strategy's research runs: face/src/channels.ts AnalysisRuns, readAnalysisRuns' shape (its RunRow and LatestRun objects),
 * drawn by host/runs-view.js runsView.
 * @typedef {{ runs: object[], runsOmitted: number, latestRun: object | null }} AnalysisRuns
 */

/**
 * A decision under a strategy, as /data/memory/decisions serves a row: face/src/memory-screen.ts DecisionRow.
 * @typedef {{ view: object, figures: object[], command?: string }} DecisionRow
 */

/**
 * One strategy's record.
 * @typedef {object} StrategyRecordWire
 * @property {StrategyCardWire} card
 * @property {string | null} setBy - `by` of the newest status entry.
 * @property {number} statusChanges
 * @property {{ version: number, text: string | null, wrongIf: string | null, earlier: Array<{ version: number, t: string, by: string, reason: string | null, text: string, wrongIf: string }> }} thesis
 *   - version 1-based, 0 when none; earlier newest first, each with the reason that replaced it.
 * @property {Array<{ id: string, t: string, on: string | null, by: string, text: string, refs: { runs: string[], decisions: string[], views: string[] } }>} notes
 *   - newest first, each with its id.
 * @property {boolean} notesMore - older notes left out of `notes`.
 * @property {DecisionRow[]} decisions
 * @property {AnalysisRuns} analysis - { runs: [], runsOmitted: 0, latestRun: null } when the working folder has no analysis/.
 * @property {Array<{ path: string, size: number }>} files - the working folder's top level, dot files skipped.
 * @property {Array<{ id: string, title: string, state: string }>} tasks - the tasks whose cwd is the folder, newest first.
 * @property {string} folder - "strategies/<name>/".
 */

/**
 * A strategy's record, or the memory not connected.
 * @typedef {NotConnected | { connected: true, strategy: StrategyRecordWire }} StrategyWire
 */

// an answer without its `ok`: the wire; anything else as it came, for the view model to read as empty
const wireOf = answer => {
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) return answer;
  const { ok, ...wire } = answer;
  return wire;
};

/**
 * The strategies from the memory: `list()` reads GET /data/memory/strategies, `record(name)` GET
 * /data/memory/strategy?name= with the name encoded whole, each answer without its `ok` - a not-connected answer passed
 * through as it is. A refusal rejects as getJson rejects it, its status and the route's body on it: a name the memory has
 * no strategy of is a 404 `{ error: 'no such strategy' }`, one off a name's shape a 400; the memory not ready, failing or
 * late a 503, 502 or 504.
 * @param {{ getJson: (path: string) => Promise<any> }} io
 * @returns {{ list(): Promise<StrategiesWire>, record(name: string): Promise<StrategyWire> }}
 */
export function memorySource({ getJson }) {
  return {
    list: async () => wireOf(await getJson('/data/memory/strategies')),
    record: async name => wireOf(await getJson('/data/memory/strategy?name=' + encodeURIComponent(name))),
  };
}
