// The right column beside Messages, a task's page and History (strategies-in-memory plan 2 Task 1, spec §5.7): the search
// box, the tasks under way, or while a query stands its results in their place, and a History row pinned at the bottom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderColumn, COLUMN_SCREENS } from '../../client/js/render/column.js';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { withTable } from '../../client/js/i18n/words.js';
import { ZH } from '../../client/js/i18n/zh.js';
import { MIN } from '../../client/js/time.js';

const NOW = new Date(2026, 9, 19, 14, 7).getTime();
const count = (h, re) => (h.match(re) ?? []).length;
const conv = (id, over = {}) => ({ id, title: 'T ' + id, kind: 'gravit', members: ['gravit'], memberSessions: [], channel: null, preset: 'gravit', running: false, live: false, updatedAt: NOW - 5 * MIN, created: null, messages: [], loaded: false, preview: null, usage: null, thinking: null, lastSeen: 0, ...over });
const task = (id, over = {}) => ({ id, title: id, origin: 'web', state: 'running', group: 'running', steps: [], startedAt: NOW, lastEventAt: NOW, lastSeq: 1, ...over });
const CHANNELS = [
  { workspaceId: 'w0', name: 'workbench', isRoot: true },
  { workspaceId: 'w2', name: 'momentum', isRoot: false, status: 'paper' },
  { workspaceId: 'w1', name: 'cn-market', title: 'CN market', isRoot: false, status: 'researching' },
];
// `conversation` is the one /data/tasks names, `tasks` its tasks, on Messages
const listed = (convs, { conversation = convs[0]?.id ?? null, tasks = [], channels = CHANNELS, route = { screen: 'messages', id: null } } = {}) => {
  const s = R.hostList(emptyState(), { conversations: convs, channels, bots: [] });
  return R.nav(R.tasksLoaded(s, { conversation, tasks, at: NOW }), route);
};
const searched = (s, q, answer) => {
  let t = R.setSearchQuery(s, q);
  if (answer === 'failed') t = R.searchFailed(t, { query: q });
  else if (answer) t = R.searchContent(t, { query: q, ...answer });
  return t;
};

test('the column stands beside Messages, a task and History alone, its parts in order', () => {
  const s = listed([conv('c'), conv('t1'), conv('h1')], { conversation: 'c', tasks: [task('t1')] });
  for (const route of [{ screen: 'messages', id: null }, { screen: 'task', id: 't1' }, { screen: 'history', id: null }, { screen: 'history', id: 'h1' }]) {
    const h = renderColumn(R.nav(s, route), NOW);
    assert.match(h, /^<aside class="conv-side" aria-label="Search, tasks and history"><div class="conv-search">/, route.screen);
    const at = ['id="cq"', 'class="tasks-title"', 'class="task-group"', 'class="side-history'].map(x => h.indexOf(x));
    assert.ok(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1])), `box, tasks, History in order on ${route.screen}`);
    assert.match(h, /<\/a><\/aside>$/, 'History closes the column');
  }
  for (const screen of ['desk', 'markets', 'trade', 'discover', 'account', 'plugin', 'module']) assert.equal(renderColumn(R.nav(s, { screen, id: null }), NOW), '', screen);
  assert.deepEqual([...COLUMN_SCREENS], ['messages', 'task', 'history']);
});

test('no gravit row and no strategies group, whatever channels the list holds', () => {
  const h = renderColumn(listed([conv('c', { updatedAt: NOW + MIN })], { conversation: 'c' }), NOW);
  assert.doesNotMatch(h, /grp-head|#\/strategy\/|#\/desk\/memory|href="#\/messages"|class="row /);
});

test('History: pinned last with its count, current on History only', () => {
  const s = listed([conv('c'), conv('t1'), conv('h1'), conv('h2')], { conversation: 'c', tasks: [task('t1')] });
  const row = h => h.match(/<a class="side-history[^"]*"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? '';
  assert.match(row(renderColumn(s, NOW)), /^<a class="side-history" href="#\/history"><svg[\s\S]*<span class="side-history-name">History<\/span><span class="side-history-count">2<\/span><svg/);
  for (const id of [null, 'h1']) assert.match(row(renderColumn(R.nav(s, { screen: 'history', id }), NOW)), /^<a class="side-history current" aria-current="page" href="#\/history">/);
  assert.match(row(renderColumn(R.nav(s, { screen: 'task', id: 't1' }), NOW)), /^<a class="side-history" href=/);
});

test('no task under way, the tasks loading, off or failed: the title, Nothing under way, the box and History all the same', () => {
  const none = listed([conv('c')], { conversation: 'c' });
  const states = [none, R.nav(emptyState(), { screen: 'messages', id: null }), R.tasksOff(none, { at: NOW }), R.tasksFailed(none, { at: NOW })];
  for (const s of states) {
    const h = renderColumn(s, NOW);
    assert.match(h, /<h2 class="tasks-title">Tasks under way<\/h2><div class="tasks-body"><div class="tasks-none">Nothing under way<\/div><\/div><a class="side-history/);
    assert.match(h, /id="cq"/);
  }
  withTable(ZH, () => {
    const z = renderColumn(none, NOW);
    assert.match(z, /aria-label="搜索、任务与历史"/);
    assert.match(z, /tasks-none">没有在办的事</);
  });
});

test('tasks under way: the groups as the rail drew them, a line held open stays open', () => {
  const s = listed([conv('c'), conv('t1'), conv('d1')], { conversation: 'c', tasks: [task('t1'), task('d1', { state: 'done', group: 'done' })] });
  const h = renderColumn(s, NOW, { open: new Set(['t1']) });
  assert.deepEqual([...h.matchAll(/class="task-group-head">([^<]+)</g)].map(x => x[1]), ['Running', 'Done today']);
  assert.match(h, /<details class="task-line" data-task="t1" open>/);
  assert.match(h, /<summary class="tasks-fold-key">Tasks under way · 0 waiting on you<\/summary>/);
});

test('a query replaces the task part, on a task page too; History stays', () => {
  const s = searched(R.nav(listed([conv('c', { title: 'Moutai' }), conv('t1')], { conversation: 'c', tasks: [task('t1')] }), { screen: 'task', id: 't1' }), 'mou');
  const h = renderColumn(s, NOW);
  assert.match(h, /data-action="convQuery" value="mou"/);
  assert.match(h, /<\/div><div class="conv-results">[\s\S]*<\/div><a class="side-history/);
  assert.doesNotMatch(h, /tasks-fold|tasks-title|task-group|tasks-none/);
});

// the search, ported from the side panel's tests (gone with render/side.js) with its anchors moved: a result list now ends before History
test('a search hit on a task opens its task page and any other opens history', () => {
  const s = listed([conv('c', { title: 'Moutai here' }), conv('t1', { title: 'Moutai task', updatedAt: NOW - MIN }), conv('h1', { title: 'Moutai old', updatedAt: NOW - 2 * MIN })], { conversation: 'c', tasks: [task('t1')] });
  const h = renderColumn(searched(s, 'moutai'), NOW);
  const hrefs = [...h.matchAll(/<a class="conv-hit[^"]*" href="([^"]+)">/g)].map(m => m[1]);
  assert.deepEqual(hrefs.sort(), ['#/history/h1', '#/messages', '#/task/t1'], 'the conversation itself on Messages');
  assert.doesNotMatch(h, /data-action="open"|data-action="unarchive"/, 'links the browser follows; no Un-archive');
  assert.doesNotMatch(h, /class="tasks-body"/, 'no tasks while a query stands');
});

test('the box heads the column with its placeholder and key hint', () => {
  const s = listed([conv('a')]);
  const h = renderColumn(s, NOW);
  assert.match(h, /^<aside class="conv-side" aria-label="Search, tasks and history"><div class="conv-search"><svg[^>]*>[\s\S]*?<\/svg><input id="cq" type="search" autocomplete="off" placeholder="Search conversations" aria-label="Search conversations" data-action="convQuery" value=""><kbd class="conv-search-key">⌥⌘K<\/kbd><\/div><details class="tasks-fold" id="tasks-fold">/);
  assert.match(renderColumn(s, NOW, { mac: false }), /<kbd class="conv-search-key">Ctrl\+Alt\+K<\/kbd>/, 'off a Mac');
  assert.match(renderColumn(searched(s, 'T "a'), NOW), /data-action="convQuery" value="T &quot;a"/, "the box's value is the store's");
  assert.match(renderColumn(listed([]), NOW), /class="conv-search"/, 'there with no conversation');
  // a blank query is no query: the tasks as they were
  assert.equal(renderColumn(searched(s, '   '), NOW), renderColumn(s, NOW).replace('value=""', 'value="   "'));
});

test('a query shows the results and their count, newest first', () => {
  const s = listed([conv('a', { title: 'Moutai notes', channel: { workspaceId: 'w1', name: 'cn-market' } }), conv('b', { title: 'Other' }), conv('c', { title: 'moutai again', updatedAt: NOW - 1 * MIN })], { conversation: 'b' });
  const h = renderColumn(searched(s, 'moutai'), NOW);
  assert.match(h, /<div class="conv-results"><div class="conv-results-count">2 conversations<\/div>/);
  assert.deepEqual([...h.matchAll(/class="conv-hit[^"]*" href="#\/history\/(\w+)"/g)].map(m => m[1]), ['c', 'a']);
  assert.match(h, /<span class="row-top"><span class="row-title">moutai again<\/span><span class="row-time">[^<]+<\/span><\/span><span class="conv-hit-line"><b class="conv-hit-channel">No channel<\/b>/);
  assert.match(h, /<b class="conv-hit-channel">CN market<\/b>/);
  assert.match(renderColumn(searched(s, 'other'), NOW), /conv-results-count">1 conversation</);
});

test("the snippet's match is marked, and every host word is escaped", () => {
  const channels = [{ workspaceId: 'w0', name: 'root', isRoot: true }, { workspaceId: 'w1', name: '<i>c</i>', isRoot: false }];
  const s = listed([conv('a', { title: '<b>x</b>', channel: { workspaceId: 'w1', name: '<i>c</i>' } }), conv('b', { title: 'plain' })], { channels, conversation: 'z' });
  const h = renderColumn(searched(s, 'zz', { items: [{ sessionId: 'b', snippet: 'say <zz> & go', match: [4, 8] }], hasMore: false }), NOW);
  assert.match(h, /<span class="conv-hit-line"><b class="conv-hit-channel">No channel<\/b> say <mark>&lt;zz&gt;<\/mark> &amp; go<\/span>/);
  const t = renderColumn(searched(s, 'x'), NOW);
  assert.doesNotMatch(t, /<b>x<\/b>|<i>c<\/i>/);
  assert.match(t, /row-title">&lt;b&gt;x&lt;\/b&gt;</);
  assert.match(t, /conv-hit-channel">&lt;i&gt;c&lt;\/i&gt;</);
});

test('an archived hit is dim with its chip, and none carries Un-archive', () => {
  const s = listed([conv('f', { title: 'Old face', archived: 'face' }), conv('h', { title: 'Old host', archived: 'host', updatedAt: NOW - 9 * MIN }), conv('n', { title: 'Old new', updatedAt: NOW - 20 * MIN })], { conversation: 'z' });
  const h = renderColumn(searched(s, 'old'), NOW);
  assert.match(h, /<a class="conv-hit archived" href="#\/history\/f"><span class="row-top"><span class="row-title">Old face<\/span><span class="chip grey">Archived<\/span>/);
  assert.match(h, /<a class="conv-hit archived" href="#\/history\/h"/);
  assert.match(h, /<a class="conv-hit" href="#\/history\/n"/);
  assert.equal(count(h, /Archived</g), 2);
  assert.doesNotMatch(h, /data-action="unarchive"|class="btn-sm"/);
});

test("each state's line, word for word", () => {
  const s = listed([conv('a', { title: 'Alpha' }), ...Array.from({ length: 21 }, (_, i) => conv(`k${i}`, { title: `Kilo ${i}` }))], { conversation: 'z' });
  const searching = renderColumn(searched(s, 'zz'), NOW);
  assert.match(searching, /<div class="conv-results"><div class="conv-results-state">Searching every conversation…<\/div><div class="sk"><\/div><div class="sk"><\/div><div class="sk"><\/div><\/div>/);
  assert.match(renderColumn(searched(s, 'zz', { items: [], hasMore: false }), NOW), /<div class="conv-results"><div class="conv-results-state">No matching conversations<\/div><\/div>/);
  assert.match(renderColumn(searched(s, 'zz', 'failed'), NOW), /<div class="conv-results"><div class="conv-results-state">Could not search inside conversations<\/div><\/div>/);
  const kept = renderColumn(searched(s, 'alpha', 'failed'), NOW);
  assert.match(kept, /conv-results-count">1 conversation<[\s\S]*href="#\/history\/a"[\s\S]*<div class="conv-results-state">Could not search inside conversations<\/div><\/div><a class="side-history/);
  const cut = renderColumn(searched(s, 'kilo'), NOW);
  assert.equal(count(cut, /class="conv-hit[ "]/g), 20);
  assert.match(cut, /conv-results-count">20 conversations<[\s\S]*<div class="conv-results-state">Showing the first 20\. Narrow your search\.<\/div><\/div><a class="side-history/);
  assert.match(renderColumn(searched(s, 'alpha', { items: [], hasMore: true }), NOW), /Showing the first 20\. Narrow your search\.<\/div><\/div><a class="side-history/);
  assert.doesNotMatch(renderColumn(searched(s, 'alpha', { items: [], hasMore: false }), NOW), /conv-results-state/);
});

// masking on screen (plan 5 Task 2): every excerpt is masked whoever spoke, with no eye
const SK = 'sk-proj-aB3dE6fG9hJ2kL5mN8pQ1rS4';
const SK_MASKED = 'sk-proj-' + '*'.repeat(SK.length - 8);

test("a hit's title and snippet are masked, and the match still marks the same characters", () => {
  const s = listed([conv('a', { title: `deploy ${SK} <b>` }), conv('b', { title: 'plain' })], { conversation: 'z' });
  const byTitle = renderColumn(searched(s, 'deploy'), NOW);
  assert.ok(byTitle.includes(`row-title">deploy ${SK_MASKED} &lt;b&gt;<`));
  const snippet = `x ${SK} the zz end`;
  const at = snippet.indexOf('zz');
  const h = renderColumn(searched(s, 'zz', { items: [{ sessionId: 'b', snippet, match: [at, at + 2] }], hasMore: false }), NOW);
  assert.ok(h.includes(`<b class="conv-hit-channel">No channel</b> x ${SK_MASKED} the <mark>zz</mark> end</span>`));
  const over = renderColumn(searched(s, 'zz', { items: [{ sessionId: 'b', snippet, match: [2, 2 + SK.length] }], hasMore: false }), NOW);
  assert.ok(over.includes(`x <mark>${SK_MASKED}</mark> the zz end`));
  for (const x of [byTitle, h, over]) assert.doesNotMatch(x, /aB3dE6fG9h/);
});

// a page with the column draws each id once: the column's task line beside a task's own page leaves its gate to the page
// (render/tasks.js), so an answer field is never read from a second copy
test('no column page of the corpus draws an id twice', async () => {
  const { corpus, pageHtml } = await import('./helpers/screens.js');
  // and a task's page whose own worker asks a question with options (fields with ids), a second task asking beside it
  const ask = (id, convId) => ({ id, seq: 1.5, at: NOW, from: 'gravit', kind: 'question', text: '', data: { eventId: id, sessionId: convId, questions: [{ id: 'q1', question: 'Which venue?', options: [{ label: 'Paper' }, { label: 'Live' }] }] } });
  const waiting = id => task(id, { state: 'waiting', group: 'you', waitingFor: { kind: 'question', id: 'c', tool: 'ask' } });
  let asking = listed([conv('c'), conv('t1', { loaded: true }), conv('t2', { loaded: true })], { conversation: 'c', tasks: [waiting('t1'), waiting('t2')] });
  asking = R.hostGate(R.hostGate(asking, { convId: 't1', message: ask('ev-1', 't1') }), { convId: 't2', message: ask('ev-2', 't2') });
  const onTask = R.nav(asking, { screen: 'task', id: 't1' });
  const extra = pageHtml(onTask);
  assert.match(extra, /Which venue\?[\s\S]*<aside class="conv-side"/, 'the page draws its own question');
  const pages = [...corpus().filter(([, html]) => html.includes('<aside class="conv-side"')), ['task page asking', extra]];
  assert.ok(pages.length > 50, `the corpus draws the column (${pages.length})`);
  for (const [name, html] of pages) {
    const seen = new Map();
    for (const m of html.matchAll(/\sid="([^"]+)"/g)) seen.set(m[1], (seen.get(m[1]) ?? 0) + 1);
    assert.deepEqual([...seen].filter(([, n]) => n > 1).map(([id]) => id), [], name);
  }
});
