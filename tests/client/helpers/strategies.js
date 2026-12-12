// face/tests/client/helpers/strategies.js — the Desk's Memory strategies' fixtures (strategies-in-memory plan 1 Task 1; plan 4
// Task 9): the two wires as the memory's routes serve them (interfaces §B, face/src/strategy-routes.ts) - S01's card and
// record, S02's card, S01's record at its first thesis version - for the source's, the host's, the view model's, the
// renderers' and the corpus' states. Every call builds fresh objects.
import { memoryDecisionRows } from './memory-page.js';

const S01 = 'lunhui-s01-repair';
const S02 = 'lunhui-s02-rotation';

// the runs S01's notes cite
const RUN_NEW = '20261028T012958Z-3f9a1c2e';
const RUN_OLD = '20261027T013004Z-0a1b2c3d';
const MARKET_NEW = '20261028T012455Z-5a6b7c8d';
const MARKET_OLD = '20261027T012501Z-9e8d7c6b';
const MARKET_26 = '20261026T012458Z-e1f2a3b4';
const MARKET_23 = '20261023T012502Z-b5c6d7e8';

const S01_TITLE = 'S01 主线核心分歧修复';
const S01_FIRST = '**假设**：主线分歧后，核心地位保留、题材恢复且市场亏钱未扩散时，成本后表现可能优于仅看股价反弹。';
const S01_RULES = ['## Rules', '- Universe / screen: 沪深主板非风险警示普通A股；市场允许 `REPAIR / EXPANSION`。', '- Entry: 登记分歧 `D` 后冻结锚点，等待确认 `C`；全部通过才 `PROPOSE`。'];
const S01_WRONG_IF = '**不是见涨就算修复**：先有登记分歧，再有独立确认、核心地位与排除自身的题材改善；只有核心反弹、后排继续崩溃则失败。';
const S01_ONE_LINE = 'S01 主线核心分歧修复 — a daily registration: four preconditions from frozen runs, minute confirmation unmet: no source';
const S01_NEXT = "a strategy run citing the day's cn-market run: leader and mode artifacts, the expectation card graded by the next session's run";

const S02_TITLE = 'S02 旧线退潮后的新方向确认';
const S02_FIRST = '**假设**：旧线负反馈中，有公开独立催化的新方向形成持续、跨个股、可交易响应，可能出现切换机会。';

// S01's notes' days and words, newest first: two citing two runs each (the second names one twice), then the first, citing
// none
const s01Journal = () => [
  { date: '2026-10-27', text: `First registration ${RUN_OLD}, citing the cn-market run ${MARKET_OLD}: four preconditions from frozen runs, minute confirmation unmet: no source; mode WAIT.` },
  { date: '2026-10-26', text: `Read the cn-market run ${MARKET_26} against ${MARKET_23} before the first registration; ${MARKET_26} has the fuller boards.` },
  { date: '2026-10-19', text: 'created from _template; thesis copied from evolving-alpha codex/lunhui-agent-design @ 2ae4df0 strategy-spec.md §3 (S01) / §4 (S02).' },
];

/** S01's card as the memory serves it (StrategyCardWire): a conclusion and a next step, two numbers, no decision under
 *  it; `over` on top. */
export const cardWire = (over = {}) => ({
  name: S01, title: S01_TITLE, status: 'researching', oneLine: S01_ONE_LINE, next: S01_NEXT,
  numbers: [{ k: 'registered_stocks', v: 4 }, { k: 'seal_ratio', v: 0.7051 }],
  thesisFirstLine: S01_FIRST, last: '2026-10-28T01:40:12.000Z', journalLast: '2026-10-28', notes: 3, versions: 3,
  decisions: { count: 0, measured: 0 },
  ...over,
});

const LONG_NOTE = `Registered ${RUN_NEW} against the cn-market run ${MARKET_NEW}. The four preconditions held in the frozen runs: the theme `
  + 'gate, the candidate before the divergence, the theme not falsified and no widening negative tail. Minute confirmation is still '
  + "unmet: no source, so the registration decides nothing. The expectation card is frozen for the next session's run to grade.";
const refs = (runs = []) => ({ runs, decisions: [], views: [] });

/** S01's record as the memory serves it (StrategyWire, connected): set by gravit with three changes of status kept, the
 *  thesis in its third version (a Rules section in its text) with the two before it, newest first, the newer replaced for a
 *  reason; three notes, newest first, each with its id, the newest longer than 240 characters citing two runs, no older
 *  note left out; two decisions under it (helpers/memory-page.js); two files; its two tasks, newest first; `over` on the record. */
export const recordWire = (over = {}) => {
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
        { id: 'e-20261028-4c1d9e07', t: '2026-10-28T01:40:12.000Z', on: '2026-10-28', by: 'gravit', text: LONG_NOTE, refs: refs([RUN_NEW, MARKET_NEW]) },
        { id: 'e-20261027-b82f6a10', t: '2026-10-27T02:05:31.000Z', on: '2026-10-27', by: 'gravit', text: s01Journal()[0].text, refs: refs([RUN_OLD, MARKET_OLD]) },
        { id: 'e-20261019-0d5e3a92', t: '2026-10-19T08:00:00.000Z', on: '2026-10-19', by: 'gravit', text: s01Journal()[2].text, refs: refs() },
      ],
      notesMore: false,
      decisions: memoryDecisionRows().slice(0, 2),
      files: [{ path: 'THESIS.md', size: 4776 }, { path: 'status.yaml', size: 343 }],
      tasks: [{ id: 't2', title: 'Register S01 for 2026-10-28', state: 'running' }, { id: 't1', title: 'Register S01 for 2026-10-27', state: 'done' }],
      folder: `strategies/${S01}/`,
      ...over,
    },
  };
};

/** S02's card: an idea led by the first line under its thesis' Thesis, one thesis version, no conclusion, next step,
 *  number, note or decision; `over` on top. */
export const s02CardWire = (over = {}) => cardWire({
  name: S02, title: S02_TITLE, status: 'idea', oneLine: null, next: null, numbers: [], thesisFirstLine: S02_FIRST,
  last: null, journalLast: null, notes: 0, versions: 1,
  ...over,
});

// a note of S01's first registrations, written by no one named, on its day at midnight UTC, citing `runs`
const dayNote = (id, i, runs) => ({ id, t: `${s01Journal()[i].date}T00:00:00.000Z`, on: s01Journal()[i].date, by: '', text: s01Journal()[i].text, refs: refs(runs) });

/** S01's record at its first thesis version (StrategyWire, connected): its card as of 2026-10-27; no status set by anyone
 *  and no change kept; the thesis with its Status line and two rules, no earlier version; three short notes by no one
 *  named, newest first, the two newer citing two runs each; no decision; three files; its two tasks. */
export const firstVersionWire = () => recordWire({
  card: cardWire({ last: '2026-10-27T00:00:00.000Z', journalLast: '2026-10-27', versions: 1 }),
  setBy: null, statusChanges: 0,
  thesis: {
    version: 1,
    text: [`# ${S01_TITLE}`, '', '**Status:** researching · **Owner:** agent + operator', '', '## Thesis', S01_FIRST, '', ...S01_RULES].join('\n'),
    wrongIf: S01_WRONG_IF, earlier: [],
  },
  notes: [dayNote('e-20261027-6a3f0b51', 0, [RUN_OLD, MARKET_OLD]), dayNote('e-20261026-91c7d2e4', 1, [MARKET_26, MARKET_23]), dayNote('e-20261019-3b8e5f06', 2, [])],
  decisions: [],
  files: [{ path: 'journal.md', size: 611 }, { path: 'status.yaml', size: 343 }, { path: 'THESIS.md', size: 4776 }],
});
