// face/tests/client/helpers/strategies.js — the Desk's Memory strategies' fixtures (strategies-in-memory plan 1 Task 1): the
// face's answers a folder source reads (src/channels.ts, src/tasks.ts) - /data/channels.json with the root, two strategies, a
// folder whose name is no strategy's and a vanished one; S01's and S02's POST /data/channels/overview; /data/tasks - and the
// two wires as plan 4's memory routes will serve them (interfaces §B), for the host's, the view model's, the renderers' and
// the corpus' states. Every call builds fresh objects.
import { memoryDecisionRows } from './memory-page.js';

const S01 = 'lunhui-s01-repair';
const S02 = 'lunhui-s02-rotation';

// S01's runs under analysis/, newest first (the newest sealed, one opened and never sealed, an older sealed one), and the
// cn-market runs its notes cite
const RUN_NEW = '20261028T012958Z-3f9a1c2e';
const RUN_OPEN = '20261027T093012Z-77c0de11';
const RUN_OLD = '20261027T013004Z-0a1b2c3d';
const MARKET_NEW = '20261028T012455Z-5a6b7c8d';
const MARKET_OLD = '20261027T012501Z-9e8d7c6b';
const MARKET_26 = '20261026T012458Z-e1f2a3b4';
const MARKET_23 = '20261023T012502Z-b5c6d7e8';

const row = (workspaceId, name, over = {}) => ({ workspaceId, name, title: name, dir: `/r/strategies/${name}`, isRoot: false, missingDir: false, sessionIds: [], ...over });

// /data/channels.json as the face answers it: the repository root, S01 and S02, 市场情绪 (a folder holding only __pycache__,
// whose name is no strategy's) and a registered folder whose directory is gone
export const CHANNELS = {
  ok: true, root: '/r',
  channels: [
    { workspaceId: 'w-root', name: 'workbench', title: 'workbench', dir: '/r', isRoot: true, missingDir: false, sessionIds: ['c1'] },
    row('w-s01', S01, { status: 'researching' }),
    row('w-s02', S02, { status: 'idea' }),
    row('w-mood', '市场情绪'),
    row('w-gone', 'gone', { missingDir: true }),
  ],
  ungrouped: [], archived: [], presets: {},
};

const S01_TITLE = 'S01 主线核心分歧修复';
const S01_FIRST = '**假设**：主线分歧后，核心地位保留、题材恢复且市场亏钱未扩散时，成本后表现可能优于仅看股价反弹。';
const S01_RULES = ['## Rules', '- Universe / screen: 沪深主板非风险警示普通A股；市场允许 `REPAIR / EXPANSION`。', '- Entry: 登记分歧 `D` 后冻结锚点，等待确认 `C`；全部通过才 `PROPOSE`。'];
const S01_WRONG_IF = '**不是见涨就算修复**：先有登记分歧，再有独立确认、核心地位与排除自身的题材改善；只有核心反弹、后排继续崩溃则失败。';
const S01_THESIS = [`# ${S01_TITLE}`, '', '**Status:** researching · **Owner:** agent + operator', '', '## Thesis', S01_FIRST, '', ...S01_RULES, '', '## Falsification', S01_WRONG_IF, ''].join('\n');
const S01_ONE_LINE = 'S01 主线核心分歧修复 — a daily registration: four preconditions from frozen runs, minute confirmation unmet: no source';
const S01_NEXT = "a strategy run citing the day's cn-market run: leader and mode artifacts, the expectation card graded by the next session's run";

const S02_THESIS = ['# S02 旧线退潮后的新方向确认', '', '**Status:** idea · **Owner:** agent + operator', '', '## Thesis',
  '**假设**：旧线负反馈中，有公开独立催化的新方向形成持续、跨个股、可交易响应，可能出现切换机会。', '',
  '## Rules', '- Universe / screen: 沪深主板非风险警示普通A股。', '', '## Falsification', '没有公开独立催化、只有个股轮涨，不算新方向。', ''].join('\n');

// S01's journal.md as the overview reads it, newest first: two entries citing two runs each (the second names one twice),
// then the first, citing none
const s01Journal = () => [
  { date: '2026-10-27', text: `First registration ${RUN_OLD}, citing the cn-market run ${MARKET_OLD}: four preconditions from frozen runs, minute confirmation unmet: no source; mode WAIT.` },
  { date: '2026-10-26', text: `Read the cn-market run ${MARKET_26} against ${MARKET_23} before the first registration; ${MARKET_26} has the fuller boards.` },
  { date: '2026-10-19', text: 'created from _template; thesis copied from evolving-alpha codex/lunhui-agent-design @ 2ae4df0 strategy-spec.md §3 (S01) / §4 (S02).' },
];

// the newest run's three artifacts, each whole (src/channels.ts MODULE_HEADLINES picks the headline fields it carries)
const SNAPSHOT = `snap_${'3f9a'.repeat(16)}`;
const AS_OF = '2026-10-28T01:30:41.512Z';
const envelope = module => ({ module, contract_version: `${module}-v1`, run: RUN_NEW, as_of: AS_OF, session: '2026-10-28', snapshot_id: SNAPSHOT, status: 'OK', market_run: MARKET_NEW });
const ITEMS = ['分钟级确认没有来源', '公告没有来源', '题材广度只来自收盘快照', '核心的封单比较前一日下降', '负尾部只看了跌停家数']
  .map((text, i) => ({ text, evidence_ids: [`ev_boards_${String(i + 1).padStart(4, '0')}`] }));
const artifactsOf = () => {
  const leader = { ...envelope('leader'), leader_candidates: [] };
  const mode = { ...envelope('mode'), mode: 'WAIT' };
  const counterevidence = { ...envelope('counterevidence'), items: ITEMS.map(i => ({ ...i, evidence_ids: [...i.evidence_ids] })) };
  return { leader: { headline: { leader_candidates: [] }, json: leader }, mode: { headline: { mode: 'WAIT' }, json: mode }, counterevidence: { headline: { items: counterevidence.items }, json: counterevidence } };
};
// a module accepted into a run's row (src/channels.ts RunArtifact)
const accepted = ({ headline, json }) => ({ accepted: true, status: json.status, contractVersion: json.contract_version, headline, missingSources: [], marketRun: json.market_run });
const runRow = (run, over) => ({ run, asOf: null, session: null, snapshotId: null, sealed: false, kind: 'strategy', artifacts: {}, marketRun: null, bytes: 0, openedAt: null, sealedAt: null, frozen: [], boardsProvider: null, ...over });

// S01's three run blocks as readAnalysisRuns serves them
function s01Analysis() {
  const whole = artifactsOf();
  const older = artifactsOf();
  return {
    runs: [
      runRow(RUN_NEW, { asOf: AS_OF, session: '2026-10-28', snapshotId: SNAPSHOT, sealed: true, artifacts: { leader: accepted(whole.leader), mode: accepted(whole.mode), counterevidence: accepted(whole.counterevidence) },
        marketRun: MARKET_NEW, bytes: 18432, openedAt: '2026-10-28T01:29:58.104Z', sealedAt: '2026-10-28T01:31:20.377Z', frozen: ['boards', 'quotes'], boardsProvider: '东方财富' }),
      runRow(RUN_OPEN, { bytes: 412, openedAt: '2026-10-27T09:30:12.880Z' }),
      runRow(RUN_OLD, { asOf: '2026-10-27T01:30:39.020Z', session: '2026-10-27', snapshotId: `snap_${'0a1b'.repeat(16)}`, sealed: true, artifacts: { leader: accepted(older.leader), mode: accepted(older.mode) },
        marketRun: MARKET_OLD, bytes: 12288, openedAt: '2026-10-27T01:30:04.311Z', sealedAt: '2026-10-27T01:31:02.950Z', frozen: ['boards', 'quotes'], boardsProvider: '东方财富' }),
    ],
    runsOmitted: 0,
    latestRun: { run: RUN_NEW, asOf: AS_OF, session: '2026-10-28', snapshotId: SNAPSHOT, artifacts: whole, marketRun: MARKET_NEW },
  };
}

/** POST /data/channels/overview's answer for a strategy's row: S01 whole (its status with a number that is no number, its
 *  thesis, journal, files with a dot file and its runs); S02 with an idea's status and a thesis alone - no journal, no files
 *  and no run blocks at all, as the app-dom host's bodies are; any other name a bare overview. */
export function overviewOf(name) {
  const listed = CHANNELS.channels.find(c => c.name === name);
  const channel = listed ? { ...listed, sessionIds: [...listed.sessionIds] } : null;
  if (name === S01) {
    return {
      ok: true, channel,
      status: { status: 'researching', one_line: S01_ONE_LINE, next: S01_NEXT, numbers: { registered_stocks: '4', seal_ratio: '0.7051', note: 'n/a' } },
      body: {
        thesis: { markdown: S01_THESIS, isTemplate: false },
        journal: s01Journal(),
        backtests: [], latest: null,
        files: [
          { name: '.DS_Store', bytes: 6148, mtime: '2026-10-27T02:11:05.000Z' },
          { name: 'journal.md', bytes: 611, mtime: '2026-10-27T02:10:44.000Z' },
          { name: 'status.yaml', bytes: 343, mtime: '2026-10-27T02:10:44.000Z' },
          { name: 'THESIS.md', bytes: 4776, mtime: '2026-10-19T08:00:00.000Z' },
        ],
        ...s01Analysis(),
      },
    };
  }
  if (name === S02) return { ok: true, channel, status: { status: 'idea' }, body: { thesis: { markdown: S02_THESIS, isTemplate: false } } };
  return { ok: true, channel, status: {}, body: {} };
}

// a task as /data/tasks serves it (src/task-view.ts TaskView)
const taskView = (id, title, strategy, startedAt, state) => ({
  id, title, strategy, origin: 'web', state, group: state === 'running' ? 'running' : 'done', steps: [], views: [], eventViews: [], namedViews: [],
  startedAt, lastEventAt: startedAt, lastSeq: 1,
});

// /data/tasks: two of S01's tasks and one of S02's
export const TASKS = {
  ok: true, conversation: 'c1',
  tasks: [
    taskView('t1', 'Register S01 for 2026-10-27', S01, 1, 'done'),
    taskView('t2', 'Register S01 for 2026-10-28', S01, 2, 'running'),
    taskView('t3', 'Draft the S02 rules', S02, 3, 'done'),
  ],
};

/** S01's card as the memory will serve it (StrategyCardWire): a conclusion and a next step, two numbers, no decision under
 *  it, three runs; `over` on top. */
export const cardWire = (over = {}) => ({
  name: S01, title: S01_TITLE, status: 'researching', oneLine: S01_ONE_LINE, next: S01_NEXT,
  numbers: [{ k: 'registered_stocks', v: 4 }, { k: 'seal_ratio', v: 0.7051 }],
  thesisFirstLine: S01_FIRST, last: '2026-10-28T01:40:12.000Z', journalLast: '2026-10-28', notes: 3, versions: 3,
  decisions: { count: 0, measured: 0 }, runs: { count: 3, newest: RUN_NEW },
  ...over,
});

const LONG_NOTE = `Registered ${RUN_NEW} against the cn-market run ${MARKET_NEW}. The four preconditions held in the frozen runs: the theme `
  + 'gate, the candidate before the divergence, the theme not falsified and no widening negative tail. Minute confirmation is still '
  + "unmet: no source, so the registration decides nothing. The expectation card is frozen for the next session's run to grade.";
const refs = (runs = []) => ({ runs, decisions: [], views: [] });

/** S01's record as the memory will serve it (StrategyWire, connected): set by gravit with three changes of status kept, the
 *  thesis in its third version (a Rules section in its text) with the two before it, newest first, the newer replaced for a
 *  reason; three notes, newest first, the newest longer than 240 characters citing two runs; two decisions under it
 *  (helpers/memory-page.js); S01's run blocks as its folder's overview serves them; two files; its two tasks, newest
 *  first; `over` on the record. */
export const recordWire = (over = {}) => {
  const { runs, runsOmitted, latestRun } = overviewOf(S01).body;
  const thesisV1 = [`# ${S01_TITLE}`, '', '## Thesis', S01_FIRST, '', ...S01_RULES.slice(0, 2)].join('\n');
  const thesisV2 = [`# ${S01_TITLE}`, '', '## Thesis', S01_FIRST, '', ...S01_RULES].join('\n');
  const thesisV3 = [thesisV2, '- Daily registration: 每日运行只做登记，不做决定；分钟级确认没有来源，写作 `unmet: no source`。'].join('\n');
  return {
    connected: true,
    strategy: {
      card: cardWire(), setBy: 'gravit', statusChanges: 3,
      thesis: {
        version: 3, text: thesisV3, wrongIf: S01_WRONG_IF,
        earlier: [
          { version: 2, t: '2026-10-24T03:00:00.000Z', by: 'gravit', reason: 'The minute confirmation has no source: the rules register daily and decide nothing.', text: thesisV2, wrongIf: S01_WRONG_IF },
          { version: 1, t: '2026-10-19T08:00:00.000Z', by: 'gravit', reason: null, text: thesisV1, wrongIf: '涨了就算修复，不看登记。' },
        ],
      },
      notes: [
        { t: '2026-10-28T01:40:12.000Z', on: '2026-10-28', by: 'gravit', text: LONG_NOTE, refs: refs([RUN_NEW, MARKET_NEW]) },
        { t: '2026-10-27T02:05:31.000Z', on: '2026-10-27', by: 'gravit', text: s01Journal()[0].text, refs: refs([RUN_OLD, MARKET_OLD]) },
        { t: '2026-10-19T08:00:00.000Z', on: '2026-10-19', by: 'gravit', text: s01Journal()[2].text, refs: refs() },
      ],
      decisions: memoryDecisionRows().slice(0, 2),
      analysis: { runs, runsOmitted, latestRun },
      files: [{ path: 'THESIS.md', size: 4776 }, { path: 'status.yaml', size: 343 }],
      tasks: [{ id: 't2', title: 'Register S01 for 2026-10-28', state: 'running' }, { id: 't1', title: 'Register S01 for 2026-10-27', state: 'done' }],
      folder: `strategies/${S01}/`,
      ...over,
    },
  };
};
