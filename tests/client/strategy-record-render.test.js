// A strategy's record on the Desk's Memory (strategies-in-memory plan 1 Task 4, render/strategy-record.js) over states built
// with the real reducers from the helper wires: the head back to Memory; Where it stands, Decisions under it, Thesis and
// Journal on the left; Numbers, Research runs (drawn as the strategy page drew them), Worked on, Working folder and the
// positions line on the right; the record's states by the slice's record against the route's name; text made visible and
// escaped; no positions table, no backtests, no Stop or Continue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderStrategyRecord } from '../../client/js/render/strategy-record.js';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { withTable } from '../../client/js/i18n/words.js';
import { fmtDate } from '../../client/js/time.js';
import { ZH } from '../../client/js/i18n/zh.js';
import { cardWire, recordWire, firstVersionWire } from './helpers/strategies.js';
import { memoryDecisionRows } from './helpers/memory-page.js';

const NOW = Date.parse('2026-10-29T15:00:00.000Z');
const S01 = 'lunhui-s01-repair';
const on = (name = S01) => R.nav(emptyState(), { screen: 'desk', id: 'memory', tab: 'strategies', strategy: name });
const recordState = (wire, name = wire.strategy?.card?.name ?? S01) => R.strategyLoaded(on(name), { name, data: wire, at: NOW });
// the record's section under its h2 `label`, to the next section
const section = (html, label) => {
  const at = html.indexOf(`<h2 class="sr-h2">${label}</h2>`);
  assert.ok(at >= 0, `a section ${label}`);
  const end = html.indexOf('<section class="sr-sec"', at);
  return html.slice(at, end < 0 ? undefined : end);
};
// the id of the record's first long note
const longId = s => {
  const html = renderStrategyRecord(s, NOW);
  return /class="sr-text sr-clamp"[\s\S]*?data-id="([^"]+)"/.exec(html)[1];
};

test('the head: back to Memory, the title, the name, the status chip; no positions table, no backtests, no Stop or Continue', () => {
  const html = renderStrategyRecord(recordState(recordWire()), NOW);
  assert.match(html, /^<main class="main dk sr">/);
  assert.match(html, /<a id="page-back" class="back-link page-back" href="#\/desk\/memory">‹ Memory<\/a>/);
  assert.match(html, /<h1 class="sr-title">S01 主线核心分歧修复<\/h1><span class="sr-name mono">lunhui-s01-repair<\/span><span class="chip live">researching<\/span>/);
  assert.doesNotMatch(html, /<table|Backtest|data-action="taskStop"|data-action="taskResume"/);
  assert.match(html, /Positions are the Account's: <a href="#\/account\/portfolio">Account › Portfolio<\/a>/);
  assert.match(renderStrategyRecord(recordState(recordWire({ card: cardWire({ title: null }) })), NOW), /<h1 class="sr-title">lunhui-s01-repair<\/h1>/, 'no title: the name');
  assert.ok(html.indexOf('<div class="sr-left">') < html.indexOf('<div class="sr-right">'), 'two columns');
  for (const label of ['Where it stands', 'Decisions under it', 'Thesis', 'Journal']) assert.ok(html.indexOf(`>${label}</h2>`) < html.indexOf('<div class="sr-right">'), `${label} on the left`);
  for (const label of ['Numbers', 'Research runs', 'Worked on', 'Working folder']) assert.ok(html.indexOf(`>${label}</h2>`) > html.indexOf('<div class="sr-right">'), `${label} on the right`);
});

test('Where it stands names who set the status and how many changes are kept', () => {
  const html = renderStrategyRecord(recordState(recordWire()), NOW);
  assert.match(html, />Status researching, set by gravit\. 3 changes of status kept\.</);
  const stands = section(html, 'Where it stands');
  assert.match(stands, />Conclusion<\/span><p class="sg-text">S01 主线核心分歧修复 — a daily registration/);
  assert.match(stands, />Next<\/span><p class="sg-text">a strategy run citing/);
  assert.match(renderStrategyRecord(recordState(recordWire({ setBy: null, statusChanges: 0 })), NOW), /<p class="mp-dim">Status researching\.<\/p>/);
  assert.match(renderStrategyRecord(recordState(recordWire({ setBy: null, statusChanges: 1 })), NOW), />Status researching\. 1 change of status kept\.</);
});

test('a first version: version 1, no earlier version, no decisions with the explanation, notes with run chips', () => {
  const wire = firstVersionWire();
  const html = renderStrategyRecord(recordState(wire), NOW);
  assert.match(section(html, 'Thesis'), /<span class="sr-aside">version 1<\/span>/);
  assert.match(section(html, 'Thesis'), /<div class="sr-label">Earlier versions<\/div><p class="mp-dim">None yet<\/p>/);
  assert.doesNotMatch(html, /id="sr-earlier"/, 'no fold');
  const decisions = section(html, 'Decisions under it');
  assert.match(decisions, /<p class="mp-dim">No decisions under it yet<\/p>/);
  assert.match(decisions, /When gravit records a call under it, the memory measures what followed after 1, 5, 20 and 60 sessions/);
  assert.doesNotMatch(decisions, /mp-decision/);
  const journal = section(html, 'Journal');
  for (const run of wire.strategy.notes.flatMap(n => n.refs.runs)) assert.match(journal, new RegExp(`<span class="chip grey mono">${run}</span>`), run);
  assert.equal(journal.split('<article class="sr-note"').length - 1, 3);
  assert.doesNotMatch(journal, /sr-by/, 'a folder note has no writer');
  assert.match(section(html, 'Thesis'), /<details id="sr-rules" class="sr-fold"><summary>Rules<\/summary>/);
  assert.match(section(html, 'Thesis'), /<div class="sr-label">Falsification<\/div>/);
});

test('Research runs draws the fixture run as the strategy page drew it: the latest run\'s line and its chips', () => {
  const html = renderStrategyRecord(recordState(recordWire()), NOW);
  const runs = html.slice(html.indexOf('>Research runs<'));
  assert.match(runs, /^>Research runs<\/h2><span class="sr-aside">3 runs<\/span>/);
  assert.match(runs, /<span class="chip grey">leader<\/span><span class="chip grey">mode: WAIT<\/span><span class="chip grey">counterevidence: 5 items<\/span>/);
  assert.match(runs, /as of [^<]* · session 2026-10-28/, "the latest run's line");
  assert.match(runs, /<details class="acct-shown"><summary>mode<\/summary>/);
  assert.match(runs, /class="chan-row-meta">[^<]*unsealed/, 'the unsealed run says so');
  const none = renderStrategyRecord(recordState(recordWire({ analysis: { runs: [], runsOmitted: 0, latestRun: null } })), NOW);
  assert.match(none, />no runs yet</);
  assert.match(none, />Research runs<\/h2><\/div>/, 'no count with no run, the section drawn all the same');
});

test('a long note is clamped with More; the toggle reads Less', () => {
  const s = recordState(recordWire());
  assert.match(renderStrategyRecord(s, NOW), /class="sr-text sr-clamp"[\s\S]*?data-action="strategyNote" data-id="e-20261028-4c1d9e07" aria-expanded="false">More</, "keyed by the note's id");
  assert.equal(longId(s), 'e-20261028-4c1d9e07');
  const opened = renderStrategyRecord(R.strategyNoteToggle(s, { id: longId(s) }), NOW);
  assert.match(opened, /aria-expanded="true">Less</);
  assert.doesNotMatch(opened, /sr-clamp/, 'open, no clamp');
  const journal = section(renderStrategyRecord(s, NOW), 'Journal');
  assert.equal(journal.split('data-action="strategyNote"').length - 1, 1, 'a short note has no toggle');
  assert.match(journal, /<span class="sr-by">gravit<\/span>/);
  assert.match(journal, /<span class="mp-when">Oct 28<\/span>/);
});

test('a note opened stays open when a reread puts a newer note before it', () => {
  const s = recordState(recordWire());
  const opened = R.strategyNoteToggle(s, { id: longId(s) });
  const older = recordWire().strategy.notes;
  const newer = { id: 'e-20261029-5e0a7c13', t: '2026-10-29T01:40:12.000Z', on: '2026-10-29', by: 'gravit', text: 'y'.repeat(300), refs: { runs: [], decisions: [], views: [] } };
  const reread = R.strategyLoaded(opened, { name: S01, data: recordWire({ notes: [newer, ...older] }), at: NOW + 1 });
  const journal = section(renderStrategyRecord(reread, NOW), 'Journal');
  assert.match(journal, /data-id="e-20261029-5e0a7c13" aria-expanded="false">More</, 'the new note closed');
  assert.match(journal, /data-id="e-20261028-4c1d9e07" aria-expanded="true">Less</, 'the note opened still open');
});

test("decisions under it are the Decisions tab's cards; Void… only while the page signs", () => {
  const s = recordState(recordWire());
  const html = section(renderStrategyRecord(s, NOW), 'Decisions under it');
  assert.match(html, /<p class="mp-dim">its record, measured from daily closes<\/p>/);
  assert.equal(html.split('<article class="mp-decision').length - 1, 2);
  assert.match(html, /<span class="mp-id">d-20261114-0a1b2c3d<\/span>/);
  assert.doesNotMatch(html, /data-action="memoryActOpen"/, 'not signing: the void command');
  assert.match(html, /mp-command/);
  const signs = section(renderStrategyRecord(R.ownerStanding(s, { role: 'signs', kid: 'a5048199a8081854' }), NOW), 'Decisions under it');
  assert.match(signs, /data-action="memoryActOpen" data-act="void" data-subject="d-20261114-0a1b2c3d"/);
});

test('decisions under it are grouped by symbol as the Decisions tab groups them: each symbol\'s head once, in first-met order', () => {
  // NVDA, AMD, NVDA (void), then a backfilled one with no symbol: NVDA's two cards under its one head, the last under No symbol
  const html = section(renderStrategyRecord(recordState(recordWire({ decisions: memoryDecisionRows() })), NOW), 'Decisions under it');
  const heads = [...html.matchAll(/<h3 class="mp-group-head">([^<]*)<\/h3>/g)].map(m => m[1]);
  assert.deepEqual(heads, ['NVDA', 'AMD', 'No symbol']);
  const [nvda, amd, none] = html.split('<section class="mp-group">').slice(1);
  assert.equal(nvda.split('<article class="mp-decision').length - 1, 2);
  assert.match(nvda, /d-20261114-0a1b2c3d[\s\S]*d-20261112-2c3d4e5f/);
  assert.equal(amd.split('<article class="mp-decision').length - 1, 1);
  assert.match(amd, /d-20261113-1b2c3d4e/);
  assert.equal(none.split('<article class="mp-decision').length - 1, 1);
  assert.doesNotMatch(html, /<h2 class="mp-group-head">/, 'under the section\'s h2, a symbol\'s head is an h3');
});

test('a note or thesis holding markup draws as text', () => {
  const html = renderStrategyRecord(recordState(recordWire({ notes: [{ t: '2026-10-27T00:00:00.000Z', on: '2026-10-27', by: '', text: '<img src=x onerror=1> & more', refs: { runs: [], decisions: [], views: [] } }] })), NOW);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=1&gt; &amp; more/);
  const thesis = renderStrategyRecord(recordState(recordWire({ thesis: { version: 1, text: '<script>t</script>', wrongIf: '<b>w</b>', earlier: [] } })), NOW);
  assert.doesNotMatch(thesis, /<script>|<b>w/);
  assert.match(thesis, /&lt;script&gt;t&lt;\/script&gt;/);
  const lines = renderStrategyRecord(recordState(recordWire({ notes: [{ t: '2026-10-27T00:00:00.000Z', on: '2026-10-27', by: '', text: 'one\ntwo', refs: { runs: [], decisions: [], views: [] } }] })), NOW);
  assert.match(lines, />one\ntwo</, 'a note keeps its lines');
});

test('the thesis: version, body, rules fold, falsification, earlier versions with the reason that replaced each; version 0 alone', () => {
  const html = section(renderStrategyRecord(recordState(recordWire()), NOW), 'Thesis');
  assert.match(html, /<span class="sr-aside">version 3<\/span>/);
  assert.match(html, /<details id="sr-rules" class="sr-fold"><summary>Rules<\/summary>[\s\S]*Daily registration/);
  assert.match(html, /<div class="sr-label">Falsification<\/div><div class="sr-md">\*\*不是见涨就算修复\*\*/);
  assert.match(html, /<details id="sr-earlier" class="sr-fold"><summary>Earlier versions<\/summary>/);
  // an earlier version's day is its instant's local day
  const day = iso => fmtDate(Date.parse(iso));
  assert.ok(html.includes(`<div class="sr-version-head">version 2 · ${day('2026-10-24T03:00:00.000Z')} · gravit</div><p class="sr-replaced">Replaced: The minute confirmation has no source`));
  assert.ok(html.includes(`<div class="sr-version-head">version 1 · ${day('2026-10-19T08:00:00.000Z')} · gravit</div><div class="sr-md">`), 'no reason, no Replaced line');
  assert.match(html, /涨了就算修复，不看登记。/);
  const none = section(renderStrategyRecord(recordState(recordWire({ thesis: { version: 0, text: null, wrongIf: null, earlier: [] } })), NOW), 'Thesis');
  assert.match(none, /<p class="mp-dim">No thesis yet<\/p>/);
  assert.doesNotMatch(none, /sr-aside|Falsification|Earlier versions|sr-fold/);
  const noWrong = section(renderStrategyRecord(recordState(recordWire({ thesis: { version: 1, text: 'x', wrongIf: null, earlier: [] } })), NOW), 'Thesis');
  assert.match(noWrong, /<p class="mp-dim">No falsification written yet<\/p>/);
});

test('the right column: numbers, the tasks as links only, the folder with its files', () => {
  const html = renderStrategyRecord(recordState(recordWire()), NOW);
  assert.match(section(html, 'Numbers'), /<span class="kv-k">registered_stocks<\/span><span class="kv-v">4<\/span>/);
  assert.match(section(renderStrategyRecord(recordState(recordWire({ card: cardWire({ numbers: [] }) })), NOW), 'Numbers'), /No numbers yet/);
  const worked = section(html, 'Worked on');
  assert.match(worked, /<a href="#\/task\/t2">Register S01 for 2026-10-28<\/a>[\s\S]*<a href="#\/task\/t1">Register S01 for 2026-10-27<\/a>/);
  assert.doesNotMatch(worked, /<button/);
  assert.match(section(renderStrategyRecord(recordState(recordWire({ tasks: [] })), NOW), 'Worked on'), /No tasks for this strategy/);
  const folder = section(html, 'Working folder');
  assert.match(folder, /<div class="sr-folder mono">strategies\/lunhui-s01-repair\/<\/div>/);
  assert.match(folder, /THESIS\.md<\/span><span class="chan-row-meta">4\.7 KB<\/span>/);
  assert.match(folder, /Its files and Lunhui&#39;s runs stay here\./);
});

test('the record states: loading, not found, unavailable with Retry, not connected, stale', () => {
  const loading = renderStrategyRecord(R.strategyLoading(on(), { name: S01 }), NOW);
  assert.match(loading, /<h1 class="sr-title">lunhui-s01-repair<\/h1>/);
  assert.match(loading, /<p class="mp-dim">Loading…<\/p>/);
  assert.match(renderStrategyRecord(on(), NOW), />Loading…</, 'nothing yet');
  const missing = renderStrategyRecord(R.strategyFailed(on(), { name: S01, at: NOW, message: 'no such strategy', missing: true }), NOW);
  assert.match(missing, /<p class="mp-dim">Strategy not found<\/p>/);
  assert.doesNotMatch(missing, /strategiesRetry/);
  const down = renderStrategyRecord(R.strategyFailed(on(), { name: S01, at: NOW, message: 'boom' }), NOW);
  assert.match(down, /<p class="mp-dim">Strategy unavailable<\/p><button type="button" class="btn-sm" data-action="strategiesRetry">Retry<\/button>/);
  const off = renderStrategyRecord(recordState({ connected: false, why: 'no-home', say: 'No memory here', command: 'npx --no gravit-memory init' }), NOW);
  assert.match(off, /<p class="mp-say">No memory here<\/p>/);
  assert.match(off, /<code class="mp-command">npx --no gravit-memory init<\/code>/);
  assert.doesNotMatch(off, /sr-left/);
  const stale = renderStrategyRecord(R.strategyFailed(recordState(recordWire()), { name: S01, at: NOW + 60_000, message: 'x' }), NOW);
  assert.match(stale, /<div class="chan-stale dim">As of [^<]* · stale <button type="button" class="btn-sm" data-action="strategiesRetry">Retry<\/button><\/div>/);
  assert.ok(stale.indexOf('chan-stale') < stale.indexOf('sr-left'), 'over the page');
});

test('a record is drawn only for the name the route shows: another name ready or loading draws the loading view', () => {
  const other = 'lunhui-s02-rotation';
  const ready = R.strategyLoaded(on(other), { name: S01, data: recordWire(), at: NOW });
  const html = renderStrategyRecord(ready, NOW);
  assert.match(html, /<h1 class="sr-title">lunhui-s02-rotation<\/h1>/);
  assert.match(html, />Loading…</);
  assert.doesNotMatch(html, /sr-left|S01 主线核心分歧修复/);
  const loading = renderStrategyRecord(R.strategyLoading(on(other), { name: S01 }), NOW);
  assert.match(loading, /<h1 class="sr-title">lunhui-s02-rotation<\/h1>/);
  assert.match(loading, />Loading…</);
  const missing = renderStrategyRecord(R.strategyFailed(on(other), { name: S01, at: NOW, missing: true }), NOW);
  assert.doesNotMatch(missing, /Strategy not found/, "another name's refusal is not this one's");
});

test('the record under ZH', () => {
  const html = withTable(ZH, () => renderStrategyRecord(recordState(recordWire()), NOW));
  for (const word of ['现状', '名下的决策', '第 3 版', '工作文件夹', '做过的任务', '早先的版本', '‹ 记忆', '状态：研究中，由 gravit 设定。保留了 3 次状态变更。', '它的战绩，按每日收盘衡量', '3 次运行'])
    assert.ok(html.includes(word), word);
  const folder = withTable(ZH, () => renderStrategyRecord(recordState(firstVersionWire()), NOW));
  for (const word of ['第 1 版', '暂无', '名下还没有决策']) assert.ok(folder.includes(word), word);
});
