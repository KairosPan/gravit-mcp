// face/client/js/host/strategy-sources.js — where the Desk's Memory reads its strategies (strategies-in-memory interfaces
// §B): the wire shapes its cards and a strategy's record are drawn from, and folderSource, which builds them from today's
// strategy folders through the face's routes - /data/channels.json, POST /data/channels/overview and /data/tasks - filling
// what a folder lacks with 0, [], null or '' and inventing nothing. Plan 4 replaces folderSource with memorySource, which
// reads the same shapes from the memory's routes, and deletes it; the view model and the renderers never import this file,
// so they never see which source is in use. Only folderSource reads; nothing here draws or touches the store.

/** A strategy's name: a lowercase letter or digit, then 1 to 39 more of them or `-`. A folder of another name is no strategy. */
export const NAME_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** A strategy's statuses; a folder's word off them reads `idea`, the memory's own default. */
export const STATUSES = Object.freeze(['idea', 'researching', 'validated', 'paper', 'retired']);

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
 * @property {string} name - of {@link NAME_RE}'s shape.
 * @property {string | null} title
 * @property {'idea' | 'researching' | 'validated' | 'paper' | 'retired'} status
 * @property {string | null} oneLine - the conclusion, one sentence.
 * @property {string | null} next - the next step.
 * @property {Array<{ k: string, v: number }>} numbers
 * @property {string | null} thesisFirstLine - shown under Thesis when oneLine is null.
 * @property {string | null} last - the ISO time of the newest line (folders: the newest journal date at 00:00Z).
 * @property {string | null} journalLast - the YYYY-MM-DD of the newest note.
 * @property {number} notes
 * @property {number} versions - the thesis' versions (folders: 1 with a thesis, else 0).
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
 * @property {Array<{ t: string, on: string | null, by: string, text: string, refs: { runs: string[], decisions: string[], views: string[] } }>} notes
 *   - newest first.
 * @property {DecisionRow[]} decisions
 * @property {AnalysisRuns} analysis - { runs: [], runsOmitted: 0, latestRun: null } when the folder has no analysis/.
 * @property {Array<{ path: string, size: number }>} files - the working folder's top level, dot files skipped.
 * @property {Array<{ id: string, title: string, state: string }>} tasks - the tasks whose cwd is the folder, newest first.
 * @property {string} folder - "strategies/<name>/".
 */

/**
 * A strategy's record, or the memory not connected.
 * @typedef {NotConnected | { connected: true, strategy: StrategyRecordWire }} StrategyWire
 */

/**
 * One row of /data/channels.json (face/src/channels.ts ChannelRow), the fields read here.
 * @typedef {{ workspaceId: string, name: string, isRoot: boolean, missingDir: boolean, status?: string }} ChannelRow
 */

/**
 * POST /data/channels/overview's answer: the folder's status.yaml read (ChannelStatus) and its files read (ChannelBody).
 * @typedef {{ status?: object, body?: object }} Overview
 */

/**
 * One task as /data/tasks serves it (face/src/task-view.ts TaskView), the fields read here.
 * @typedef {{ id: string, title: string, state: string, strategy?: string, startedAt: number }} TaskView
 */

const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
// a string with something in it, else null
const words = v => (typeof v === 'string' && v.trim() !== '' ? v : null);
const orNull = text => (text === '' ? null : text);

const FALSIFICATION = '## Falsification';
const THESIS = '## Thesis';
// a line opening the next section
const opens = line => line.startsWith('## ');

/**
 * A THESIS.md read: `title` the first `# ` heading's text; `wrongIf` the body of the section running from a line that is
 * exactly `## Falsification` to the next line opening with `## ` or the end, trimmed; `text` the markdown without that
 * section, trimmed; `firstLine` the first non-empty line under `## Thesis`, before the next `## `. Each null when absent or
 * empty.
 * @param {string | null} markdown
 * @returns {{ title: string | null, text: string | null, wrongIf: string | null, firstLine: string | null }}
 */
export function thesisOfMarkdown(markdown) {
  if (typeof markdown !== 'string') return { title: null, text: null, wrongIf: null, firstLine: null };
  const lines = markdown.split('\n');
  const heading = lines.find(line => line.startsWith('# '));
  const from = lines.findIndex(line => line.trim() === FALSIFICATION);
  const end = from < 0 ? -1 : lines.findIndex((line, i) => i > from && opens(line));
  const to = end < 0 ? lines.length : end;
  const under = lines.findIndex(line => line.trim() === THESIS);
  const section = under < 0 ? [] : lines.slice(under + 1);
  const stop = section.findIndex(opens);
  const first = (stop < 0 ? section : section.slice(0, stop)).find(line => line.trim() !== '');
  return {
    title: heading === undefined ? null : orNull(heading.slice(2).trim()),
    text: orNull((from < 0 ? lines : [...lines.slice(0, from), ...lines.slice(to)]).join('\n').trim()),
    wrongIf: from < 0 ? null : orNull(lines.slice(from + 1, to).join('\n').trim()),
    firstLine: first === undefined ? null : first.trim(),
  };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// a run id as Lunhui makes one (face/src/channels.ts ANALYSIS_RUN_RE), anywhere in a note
const RUN_REF_RE = /\d{8}T\d{6}Z-[0-9a-f]{8}/g;
const RUN_REFS_MAX = 10;
const midnight = day => `${day}T00:00:00.000Z`;

// the thesis a folder holds - its THESIS.md when there, not the template and not blank - as its one version
function thesisOf(body) {
  const doc = body.thesis;
  const held = plain(doc) && doc.isTemplate !== true && words(doc.markdown) !== null;
  return { ...thesisOfMarkdown(held ? doc.markdown : null), version: held ? 1 : 0 };
}
// journal.md's entries as the overview reads them, each a day and its words
const journalOf = body => (Array.isArray(body.journal) ? body.journal : []).filter(e => plain(e) && typeof e.date === 'string' && DAY_RE.test(e.date) && typeof e.text === 'string');
// the three run blocks as the overview serves them, each its empty value when absent or of another type
const analysisOf = body => ({
  runs: Array.isArray(body.runs) ? body.runs : [],
  runsOmitted: Number.isInteger(body.runsOmitted) && body.runsOmitted >= 0 ? body.runsOmitted : 0,
  latestRun: plain(body.latestRun) ? body.latestRun : null,
});
// status.yaml's numbers, stringified by the face: those reading as a finite number, in the file's order (an empty value is
// no zero)
const numberOf = v => (typeof v === 'number' ? v : words(v) !== null ? Number(v) : NaN);
const numbersOf = numbers => (plain(numbers) ? Object.entries(numbers).map(([k, v]) => ({ k, v: numberOf(v) })).filter(n => Number.isFinite(n.v)) : []);

// a row and its overview read once: the card, and the reads the record takes besides
function folderOf(row, overview) {
  const status = plain(overview?.status) ? overview.status : {};
  const body = plain(overview?.body) ? overview.body : {};
  const thesis = thesisOf(body);
  const journal = journalOf(body);
  const analysis = analysisOf(body);
  const newest = journal.reduce((day, e) => (day === null || e.date > day ? e.date : day), null);
  const word = status.status ?? row.status;
  const card = {
    name: row.name,
    title: thesis.title,
    status: STATUSES.includes(word) ? word : 'idea',
    oneLine: words(status.one_line),
    next: words(status.next),
    numbers: numbersOf(status.numbers),
    thesisFirstLine: thesis.firstLine,
    last: newest === null ? null : midnight(newest),
    journalLast: newest,
    notes: journal.length,
    versions: thesis.version,
    decisions: { count: 0, measured: 0 },
    runs: { count: analysis.runs.length + analysis.runsOmitted, newest: typeof analysis.runs[0]?.run === 'string' ? analysis.runs[0].run : null },
  };
  return { card, body, thesis, journal, analysis };
}

/**
 * A strategy folder's card, from its listing row and its overview - or the row alone when the overview failed (null): the
 * title and the first line under Thesis from THESIS.md, the status, conclusion, next step and numbers from status.yaml (the
 * row's status when the overview has none), the newest journal day, the run blocks' count; no decision.
 * @param {ChannelRow} row
 * @param {Overview | null} overview
 * @returns {StrategyCardWire}
 */
export function cardOfFolder(row, overview) {
  return folderOf(row, overview).card;
}

// newest day first; the sort is stable, so one day's entries keep journal.md's order
const newestDay = (a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1);
// a journal entry as a note: its day at midnight UTC, no writer, the runs it names - each once, in the order first named,
// at most RUN_REFS_MAX
const noteOf = e => ({
  t: midnight(e.date), on: e.date, by: '', text: e.text,
  refs: { runs: [...new Set(e.text.match(RUN_REF_RE) ?? [])].slice(0, RUN_REFS_MAX), decisions: [], views: [] },
});
// the folder's top-level files, a dot file skipped
const filesOf = body => (Array.isArray(body.files) ? body.files : [])
  .filter(f => plain(f) && typeof f.name === 'string' && f.name !== '' && !f.name.startsWith('.'))
  .map(f => ({ path: f.name, size: Number.isFinite(f.bytes) ? f.bytes : 0 }));
// the tasks naming the strategy, the newest started first
const startedOf = task => (Number.isFinite(task.startedAt) ? task.startedAt : 0);
const tasksOf = (tasks, name) => (Array.isArray(tasks) ? tasks : [])
  .filter(task => plain(task) && task.strategy === name && typeof task.id === 'string' && task.id !== '')
  .sort((a, b) => startedOf(b) - startedOf(a))
  .map(task => ({ id: task.id, title: typeof task.title === 'string' ? task.title : '', state: typeof task.state === 'string' ? task.state : '' }));

/**
 * A strategy folder's record: its card; no status history and one thesis version, with no earlier one; each journal entry
 * a note, newest first; no decision; the overview's run blocks passed through; the folder's files and the tasks naming it.
 * @param {ChannelRow} row
 * @param {Overview | null} overview
 * @param {TaskView[]} tasks - /data/tasks' tasks.
 * @returns {StrategyRecordWire}
 */
export function recordOfFolder(row, overview, tasks) {
  const { card, body, thesis, journal, analysis } = folderOf(row, overview);
  return {
    card,
    setBy: null,
    statusChanges: 0,
    thesis: { version: thesis.version, text: thesis.text, wrongIf: thesis.wrongIf, earlier: [] },
    notes: [...journal].sort(newestDay).map(noteOf),
    decisions: [],
    analysis,
    files: filesOf(body),
    tasks: tasksOf(tasks, row.name),
    folder: `strategies/${row.name}/`,
  };
}

// a listing row that is a strategy: not the repository root, its directory there, its name of NAME_RE's shape
const isStrategy = row => plain(row) && row.isRoot !== true && row.missingDir !== true && typeof row.name === 'string' && NAME_RE.test(row.name);
// newest `last` first, the cards with none after them, one `last` by name
function newestFirst(a, b) {
  if (a.last !== b.last) {
    if (a.last === null) return 1;
    if (b.last === null) return -1;
    return a.last < b.last ? 1 : -1;
  }
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/**
 * The strategies from today's folders: `list()` reads the listing once and each strategy's overview, a card each (a failed
 * overview's from its row alone), newest `last` first, a card with none after, one `last` by name; `record(name)` refuses a
 * name off NAME_RE with a 400 and a name the listing holds no strategy of with a 404 `{ error: 'no such strategy' }`, then
 * reads its overview (a failure rejects as it failed) and the tasks (a failure is none). A listing that throws, or answers
 * without `ok: true`, rejects either read.
 * @param {{ getJson: (path: string) => Promise<any>, postJson: (path: string, body: object) => Promise<any> }} io
 * @returns {{ list(): Promise<StrategiesWire>, record(name: string): Promise<StrategyWire> }}
 */
export function folderSource({ getJson, postJson }) {
  // the listing's strategy rows; an answer that is not ok rejects in the words the listing route gives a failed listing
  // (face/src/channels.ts), carrying the answer as a failed read carries the route's body
  async function strategyRows() {
    const listing = await getJson('/data/channels.json');
    if (listing?.ok !== true) throw Object.assign(new Error('listing failed'), { body: listing }); // en-kept: the listing route's own words for a failed listing
    return (Array.isArray(listing.channels) ? listing.channels : []).filter(isStrategy);
  }
  // a row's overview; a refusal at once rejects too
  const overview = async row => postJson('/data/channels/overview', { workspaceId: row.workspaceId });
  // the conversation's tasks; a failed read is none
  async function tasks() {
    try {
      const body = await getJson('/data/tasks');
      return Array.isArray(body?.tasks) ? body.tasks : [];
    } catch {
      return [];
    }
  }
  return {
    async list() {
      const rows = await strategyRows();
      const read = await Promise.allSettled(rows.map(overview));
      const strategies = rows.map((row, i) => cardOfFolder(row, read[i].status === 'fulfilled' ? read[i].value : null)).sort(newestFirst);
      return { connected: true, strategies };
    },
    async record(name) {
      if (typeof name !== 'string' || !NAME_RE.test(name)) throw Object.assign(new Error('not a strategy name'), { status: 400 }); // en-kept: never on screen: an ill-shaped name reads Strategy not found
      const row = (await strategyRows()).find(r => r.name === name);
      // refused as plan 4's route refuses a name no strategy holds (interfaces §B)
      if (row === undefined) throw Object.assign(new Error('no such strategy'), { status: 404, body: { error: 'no such strategy' } }); // en-kept: the strategy route's refusal; never on screen: a missing record reads Strategy not found
      const [answer, named] = await Promise.all([overview(row), tasks()]);
      return { connected: true, strategy: recordOfFolder(row, answer, named) };
    },
  };
}
