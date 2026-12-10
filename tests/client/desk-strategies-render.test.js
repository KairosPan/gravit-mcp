// The Desk's Memory Strategies tab (strategies-in-memory plan 1 Task 4, render/desk-strategies.js) over list slices built with
// the real reducers from the helper wires: a card per strategy - its name linking to the record, the status chip, the newest
// date, the title, Conclusion (else the thesis's first line under Thesis), Next, the numbers, the Record line, the foot and
// Open record › - and the list's states; every string a wire carries is made visible and escaped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strategiesHtml } from '../../client/js/render/desk-strategies.js';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { withTable } from '../../client/js/i18n/words.js';
import { fmtDate } from '../../client/js/time.js';
import { ZH } from '../../client/js/i18n/zh.js';
import { cardWire } from './helpers/strategies.js';

const NOW = Date.parse('2026-10-29T15:00:00.000Z');
const ready = data => R.strategiesLoaded(emptyState(), { data, at: NOW });
const listOf = cards => ready({ connected: true, strategies: cards }).strategies.list;
const cards = html => html.split('<article class="sg-card"').length - 1;

test('a card: name link, status chip, date, title, Conclusion, Next, numbers, Record, foot, Open record ›', () => {
  const html = strategiesHtml(listOf([cardWire()]), NOW);
  assert.match(html, /^<div class="mp-body sg-list">/);
  assert.match(html, /<a class="sg-name" href="#\/desk\/memory\/strategy\/lunhui-s01-repair">lunhui-s01-repair<\/a><span class="chip live">researching<\/span>/);
  assert.ok(html.includes(`<span class="sg-when">${fmtDate(Date.parse(cardWire().last))}</span>`), 'the newest date, an instant as its local day');
  const folderDay = strategiesHtml(listOf([cardWire({ last: '2026-10-28T00:00:00.000Z' })]), NOW);
  assert.match(folderDay, /<span class="sg-when">Oct 28<\/span>/, "a folder's newest journal day read as that day in any zone");
  assert.match(html, /<h3 class="sg-title">S01 主线核心分歧修复<\/h3>/);
  assert.match(html, />Conclusion<\/span><p class="sg-text">S01 主线核心分歧修复 — a daily registration/);
  assert.match(html, />Next<\/span><p class="sg-text">a strategy run citing the day&#39;s cn-market run/);
  assert.match(html, /<span class="sg-num mono">registered_stocks 4<\/span><span class="sg-num mono">seal_ratio 0.7051<\/span>/);
  assert.match(html, />Record<\/span><span class="sg-record-v">No decisions under it yet</);
  assert.match(html, /<span class="sg-foot-line">Journal Oct 28 · 3 research runs<\/span>/);
  assert.match(html, /<a class="sg-open" href="#\/desk\/memory\/strategy\/lunhui-s01-repair">Open record ›<\/a>/);
  const lead = strategiesHtml(listOf([cardWire({ oneLine: null })]), NOW);
  assert.match(lead, />Thesis<\/span><p class="sg-text">假设：主线分歧后/, 'the first line as plain text');
  assert.doesNotMatch(lead, /\*\*/);
  assert.match(strategiesHtml(listOf([cardWire({ oneLine: null, thesisFirstLine: '## The **gap** fades' })]), NOW), />Thesis<\/span><p class="sg-text">The gap fades<\/p>/, 'a heading line');
  assert.match(strategiesHtml(listOf([cardWire({ decisions: { count: 2, measured: 1 } })]), NOW), />2 decisions · 1 measured</);
  assert.match(strategiesHtml(listOf([cardWire({ decisions: { count: 1, measured: 0 } })]), NOW), />1 decision · 0 measured</);
});

test('a card with only what a bare folder has: no title, no lead, no next, no numbers, no journal, no run', () => {
  const html = strategiesHtml(listOf([cardWire({ title: null, oneLine: null, thesisFirstLine: null, next: null, numbers: [], last: null, journalLast: null, runs: { count: 0, newest: null } })]), NOW);
  assert.doesNotMatch(html, /sg-title|sg-when|sg-nums|>Next<|>Conclusion<|>Thesis<|Journal/);
  assert.match(html, /<span class="sg-foot-line">no research run yet<\/span>/);
  assert.match(strategiesHtml(listOf([cardWire({ runs: { count: 1, newest: 'r' } })]), NOW), />Journal Oct 28 · 1 research run</);
});

test('the cards stand in the order given, in a grid', () => {
  const html = strategiesHtml(listOf([cardWire(), cardWire({ name: 'lunhui-s02-rotation', status: 'idea' })]), NOW);
  assert.equal(cards(html), 2);
  assert.match(html, /<p class="mp-dim">One record per strategy, newest work first\. Nothing here is a conversation\.<\/p><div class="sg-grid">/);
  assert.ok(html.indexOf('lunhui-s01-repair') < html.indexOf('lunhui-s02-rotation'));
  assert.match(html, /<span class="chip grey">idea<\/span>/);
});

test('the list states: loading, unavailable with Retry, stale, not connected with its command, none', () => {
  const empty = emptyState().strategies.list;
  assert.equal(strategiesHtml(empty, NOW), '<div class="mp-body sg-list"><p class="mp-dim">Loading…</p></div>');
  assert.match(strategiesHtml(R.strategiesLoading(emptyState()).strategies.list, NOW), />Loading…</);
  const failed = R.strategiesFailed(R.strategiesLoading(emptyState()), { at: NOW, message: 'listing failed' }).strategies.list;
  const down = strategiesHtml(failed, NOW);
  assert.match(down, /<p class="mp-dim">Unavailable<\/p><p class="mp-dim">listing failed<\/p><button type="button" class="btn-sm" data-action="strategiesRetry">Retry<\/button>/);
  const stale = R.strategiesFailed(ready({ connected: true, strategies: [cardWire()] }), { at: NOW + 60_000, message: 'x' }).strategies.list;
  const old = strategiesHtml(stale, NOW);
  assert.match(old, /<div class="chan-stale dim">As of [^<]* · stale <button type="button" class="btn-sm" data-action="strategiesRetry">Retry<\/button><\/div>/);
  assert.ok(old.indexOf('chan-stale') < old.indexOf('sg-grid'), 'above the grid');
  assert.equal(cards(old), 1, 'the kept cards drawn');
  const off = strategiesHtml(ready({ connected: false, why: 'no-home', say: 'No memory here', command: 'npx --no gravit-memory init' }).strategies.list, NOW);
  assert.match(off, /<p class="mp-say">No memory here<\/p>/);
  assert.match(off, /<code class="mp-command">npx --no gravit-memory init<\/code>/);
  assert.doesNotMatch(off, /sg-grid/);
  assert.match(strategiesHtml(listOf([]), NOW), /<p class="mp-dim">No strategy yet<\/p>/);
  assert.doesNotMatch(strategiesHtml(listOf([]), NOW), /sg-grid/);
});

test('a card escapes what gravit wrote', () => {
  const html = strategiesHtml(listOf([cardWire({ title: '<script>x</script>', oneLine: 'a & b', next: '<b>n</b>', numbers: [{ k: '<i>', v: 1 }] })]), NOW);
  assert.doesNotMatch(html, /<script>|<b>n|<i>/);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(html, />a &amp; b</);
  // the right-to-left override, U+202E, is made visible as its escape (backslash, u, then 202e)
  const hidden = strategiesHtml(listOf([cardWire({ title: `a${String.fromCodePoint(0x202e)}b` })]), NOW);
  assert.ok(hidden.includes(`a${'\\'}u202eb`), 'a hidden character made visible');
});

test('the words under ZH', () => {
  const html = withTable(ZH, () => strategiesHtml(listOf([cardWire({ decisions: { count: 2, measured: 1 } })]), NOW));
  assert.match(html, />打开记录 ›<\/a>/);
  assert.match(html, />战绩<\/span>/);
  assert.match(html, />结论<\/span>/);
  assert.match(html, />下一步<\/span>/);
  assert.match(html, />研究中<\/span>/);
  assert.match(html, />2 个决策 · 1 个已衡量</);
  assert.match(html, /3 次研究运行/);
  assert.match(withTable(ZH, () => strategiesHtml(listOf([cardWire()]), NOW)), />名下还没有决策</);
  assert.match(withTable(ZH, () => strategiesHtml(listOf([]), NOW)), />还没有策略</);
});
