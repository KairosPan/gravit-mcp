// The Desk's Memory panel drawn (strategies-in-memory plan 1 Task 5; memory screen plan Task 2 before it) over states built
// with the real reducers: the intro line, five underline tabs as links with the open one current and the counts of
// Strategies and Waiting, the Strategies tab's cards, Loading before a read, a memory not connected (its words as given, made
// visible and escaped, and the command), a failed read over the data it kept, and one with nothing kept; and the words under
// ZH.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { renderMemoryPanel } from '../../client/js/render/memory-page.js';
import { strategiesHtml } from '../../client/js/render/desk-strategies.js';
import { withTable } from '../../client/js/i18n/words.js';
import { ZH } from '../../client/js/i18n/zh.js';
import { memoryLessons, memoryNotConnected, memoryWaiting, memoryProposals } from './helpers/memory-page.js';
import { cardWire } from './helpers/strategies.js';

const NOW = Date.parse('2026-11-16T15:00:00.000Z');
const on = (tab = 'lessons') => R.nav(emptyState(), { screen: 'desk', id: 'memory', tab });
const loaded = (s, read, data) => R.memoryPageLoaded(s, { read, data, at: NOW });
const listed = (s, data) => R.strategiesLoaded(s, { data, at: NOW });
const draw = s => renderMemoryPanel(s, NOW);
const count = (html, needle) => html.split(needle).length - 1;

test('the intro line, then five underline tabs as links, the open one current', () => {
  const html = draw(on('decisions'));
  assert.match(html, /^<div class="mp"><p class="mp-intro">What gravit keeps: its strategies, your lessons, and the decisions with what followed them\.<\/p>/);
  assert.match(html, /<nav class="mp-tabs" aria-label="Memory">/);
  const links = [...html.matchAll(/<a class="mp-tab"[^>]*href="([^"]+)">([^<]+)/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(links, [['#/desk/memory', 'Strategies'], ['#/desk/memory/lessons', 'Lessons'], ['#/desk/memory/decisions', 'Decisions'], ['#/desk/memory/waiting', 'Waiting'], ['#/desk/memory/health', 'Health']]);
  assert.match(html, /<a class="mp-tab" aria-current="page" href="#\/desk\/memory\/decisions">/);
  assert.equal(count(html, 'aria-current'), 1, 'one tab current');
  assert.doesNotMatch(html, /<main|<h1|<header/);
  assert.match(html, /<\/div>$/, 'the panel closes its own div');
  assert.match(draw(on('nowhere')), /<a class="mp-tab" aria-current="page" href="#\/desk\/memory">Strategies/, 'an unknown tab is Strategies');
});

test('Waiting and Strategies carry their counts; none, or not connected, none', () => {
  assert.match(draw(loaded(on(), 'waiting', memoryWaiting({ proposals: memoryProposals() }))), />Waiting<span class="mp-tab-n">2<\/span><\/a>/);
  assert.match(draw(listed(on('strategies'), { connected: true, strategies: [cardWire(), cardWire({ name: 'b-2' })] })), />Strategies<span class="mp-tab-n">2<\/span><\/a>/);
  assert.match(draw(loaded(on(), 'waiting', memoryWaiting())), />Waiting<\/a>/);
  assert.match(draw(loaded(on(), 'waiting', memoryNotConnected())), />Waiting<\/a>/);
  assert.match(draw(listed(on('strategies'), { connected: true, strategies: [] })), />Strategies<\/a>/);
  assert.match(draw(listed(on('strategies'), { connected: false, say: 'no memory here', command: '' })), />Strategies<\/a>/);
  assert.match(draw(on('strategies')), />Strategies<\/a>/, 'before the list answers');
  assert.doesNotMatch(draw(on()), /mp-tab-n/);
});

test('the Strategies tab draws the cards', () => {
  const st = listed(on('strategies'), { connected: true, strategies: [cardWire(), cardWire({ name: 'b-2' })] });
  const html = draw(st);
  assert.ok(html.includes(`<div class="mp-page">${strategiesHtml(st.strategies.list, NOW)}</div>`), "strategiesHtml's markup inside mp-page");
  assert.equal(count(html, '<article class="sg-card">'), 2);
  assert.doesNotMatch(html, /mp-body mp-lessons|Loading/);
  assert.match(draw(on('strategies')), /<div class="mp-page"><div class="mp-body sg-list"><p class="mp-dim">Loading…<\/p><\/div><\/div>/, 'its own Loading… before the list answers');
  const notRead = draw(loaded(on('strategies'), 'lessons', memoryLessons()));
  assert.doesNotMatch(notRead, /mp-lessons/, 'a memory read held for another tab is not drawn on Strategies');
});

test("before a read: Loading…; read: the open tab's body, a body with nothing in its read drawn whole", () => {
  assert.match(draw(on()), /<p class="mp-dim">Loading…<\/p>/);
  const html = draw(loaded(on(), 'lessons', memoryLessons()));
  assert.match(html, /<div class="mp-body mp-lessons"><p class="mp-dim">No lesson yet<\/p><\/div>/);
  assert.doesNotMatch(html, /Loading/);
  assert.match(draw(loaded(on('health'), 'health', { ok: true, connected: true })), /<div class="mp-page"><div class="mp-body mp-health">/);
  assert.match(draw(loaded(on('decisions'), 'decisions', { ok: true, connected: true })), /<div class="mp-page"><div class="mp-body mp-decisions">/);
  assert.match(draw(loaded(on('waiting'), 'waiting', { ok: true, connected: true })), /<div class="mp-page"><div class="mp-body mp-waiting">/);
});

test("not connected: its words as given, made visible and escaped, the command in a code, and no tab body", () => {
  const say = 'no <b>memory</b> here\u202e: run init';
  const html = draw(loaded(on(), 'lessons', memoryNotConnected({ say, command: 'npx --no gravit-memory init --home "/a b"' })));
  assert.match(html, /<p class="mp-say">no &lt;b&gt;memory&lt;\/b&gt; here\\u202e: run init<\/p>/);
  assert.match(html, /<div class="mp-commands"><div class="mp-dim">At the terminal, in face\/<\/div><code class="mp-command">npx --no gravit-memory init --home &quot;\/a b&quot;<\/code><\/div>/);
  assert.doesNotMatch(html, /mp-body/);
  assert.doesNotMatch(html, /\u202e/, 'the mark drawn as its escape');
});

test('not connected with no command - a disabled row, no install, no home named: its words alone, no terminal', () => {
  const say = 'the memory is not connected: gravit-memory is not installed; run npm ci in face/';
  const { command, ...body } = memoryNotConnected({ why: 'no install', say });
  const html = draw(loaded(on(), 'lessons', body));
  assert.match(html, /<div class="mp-page"><p class="mp-say">the memory is not connected: gravit-memory is not installed; run npm ci in face\/<\/p><\/div>/);
  assert.doesNotMatch(html, /mp-command|At the terminal/);
  assert.doesNotMatch(draw(loaded(on(), 'lessons', { ...body, command: '' })), /mp-command/, 'an empty command is none');
});

test("a failed read with the memory's why: the fixed line, the why under it in the dim class, made visible and escaped; the next answer clears both", () => {
  const why = 'this memory is version "2" <b>x</b>\u202e: use a gravit-memory that reads it';
  const failed = R.memoryPageFailed(loaded(on(), 'lessons', memoryLessons()), { read: 'lessons', at: NOW, message: 'the memory could not be read', why });
  const html = draw(failed);
  assert.match(html, /<div class="mp-page"><p class="mp-dim">the memory could not be read<\/p><p class="mp-dim">this memory is version &quot;2&quot; &lt;b&gt;x&lt;\/b&gt;\\u202e: use a gravit-memory that reads it<\/p><div class="mp-body mp-lessons">/);
  assert.doesNotMatch(html, /\u202e|<b>/);
  const none = draw(R.memoryPageFailed(on(), { read: 'lessons', at: NOW, message: 'the memory could not be read', why }));
  assert.match(none, /<p class="mp-dim">the memory could not be read<\/p><p class="mp-dim">this memory is version[^<]*<\/p><p class="mp-dim">Unavailable<\/p>/);
  const cleared = R.memoryPageLoaded(failed, { read: 'lessons', data: memoryLessons(), at: NOW });
  assert.equal(cleared.memoryPage.lessons.why, null);
  assert.doesNotMatch(draw(cleared), /version/);
  assert.equal(R.memoryPageFailed(on(), { read: 'lessons', at: NOW, message: 'x', why: 7 }).memoryPage.lessons.why, null, 'a why that is not words is none');
});

test('a failed read with data kept: one dim line with its words above the body as it was; with nothing kept: Unavailable', () => {
  const kept = R.memoryPageFailed(loaded(on(), 'lessons', memoryLessons()), { read: 'lessons', at: NOW, message: 'the memory did not answer in time' });
  const html = draw(kept);
  assert.match(html, /<div class="mp-page"><p class="mp-dim">the memory did not answer in time<\/p><div class="mp-body mp-lessons"><p class="mp-dim">No lesson yet<\/p><\/div><\/div>/);
  assert.equal(count(html, 'did not answer'), 1);
  const none = draw(R.memoryPageFailed(on(), { read: 'lessons', at: NOW, message: 'the memory could not be read' }));
  assert.match(none, /<p class="mp-dim">the memory could not be read<\/p><p class="mp-dim">Unavailable<\/p>/);
  assert.doesNotMatch(none, /mp-body/);
  assert.match(draw(R.memoryPageFailed(on(), { read: 'lessons', at: NOW })), /<div class="mp-page"><p class="mp-dim">Unavailable<\/p><\/div>/, 'no words: Unavailable alone');
});

test("a failure's words from the memory are made visible and escaped, kept data or none", () => {
  const message = 'the <i>memory</i>\u202e did not answer';
  for (const st of [R.memoryPageFailed(loaded(on(), 'lessons', memoryLessons()), { read: 'lessons', at: NOW, message }), R.memoryPageFailed(on(), { read: 'lessons', at: NOW, message })]) {
    const html = draw(st);
    assert.match(html, /<p class="mp-dim">the &lt;i&gt;memory&lt;\/i&gt;\\u202e did not answer<\/p>/);
    assert.doesNotMatch(html, /\u202e/, 'the raw mark is nowhere');
  }
});

test('the frame under ZH', () => {
  const html = withTable(ZH, () => draw(loaded(on('waiting'), 'waiting', memoryWaiting({ proposals: memoryProposals() }))));
  for (const word of ['记忆', '策略', '教训', '决策', '待处理<span class="mp-tab-n">2</span>', '健康']) assert.ok(html.includes(word), word);
  assert.ok(html.includes('<p class="mp-intro">gravit 记住的东西：它的策略、你的教训，以及每个决策和之后的走势。</p>'), 'the intro');
  assert.ok(withTable(ZH, () => draw(on())).includes('加载中…'));
});
