// The Desk screen drawn (desk-feed plan 3 Task 5, spec 2026-11-23 §6.1, §6.7) over states built with the real reducers: no head
// bar - a hidden h1 and the switch, Feed with its badge and Routines with its count, the tab the route's id - the notice line
// for each state of the desk and its status read, the Feed's panel by default and the Routines panel on #/desk/routines (the
// cap line, each routine's row with its switch, opened, Delete asked, the standing orders, the foot); and the words under ZH.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { renderDeskScreen } from '../../client/js/render/desk-page.js';
import { withTable } from '../../client/js/i18n/words.js';
import { ZH } from '../../client/js/i18n/zh.js';
import { deskPageStatus, deskRoutines, deskFollows, deskFollow, followingNews, FOLLOWING } from './helpers/desk-page.js';
import { deskFeed, feedAlert, feedRow } from './helpers/desk-feed.js';
import { DESK_NOW } from './helpers/desk-status.js';
import { cardWire, recordWire } from './helpers/strategies.js';

// the Desk on its tab (`id` null the Feed, `routines`), the status and the Feed read
const onDesk = ({ status = deskPageStatus(), feed = deskFeed(), id = null } = {}) => {
  let s = R.nav(emptyState(), { screen: 'desk', id });
  if (status) s = R.deskLoaded(s, { data: status, at: DESK_NOW });
  if (feed) s = R.deskFeedLoaded(s, { data: feed, at: DESK_NOW });
  return s;
};
const draw = s => renderDeskScreen(s, DESK_NOW);
const count = (html, needle) => html.split(needle).length - 1;
const withWatch = patch => { const s = deskPageStatus(); return { ...s, watch: { ...s.watch, ...patch } }; };
const withUs = patch => { const s = deskPageStatus(); return { ...s, watch: { ...s.watch, markets: { ...s.watch.markets, us: { ...s.watch.markets.us, ...patch } } } }; };
const noticeOf = html => html.match(/<p class="dk-notice" role="status">(.*?)<\/p>/)?.[1] ?? null;

test('the frame: a hidden h1, the tablist, the Feed\'s panel by default; no head bar, no Pause, no dk-cols', () => {
  const html = draw(onDesk());
  assert.match(html, /^<main class="main dk"><header class="head dk-head"><h1 class="sr-only">Desk<\/h1><div class="dk-tabs" role="tablist" aria-label="Desk">/);
  assert.match(html, /<button type="button" role="tab" class="dk-tab" id="dk-tab-feed" aria-selected="true" aria-controls="dk-panel" data-action="deskTab" data-value="feed">Feed<\/button>/);
  assert.match(html, /<button type="button" role="tab" class="dk-tab" id="dk-tab-routines" aria-selected="false" aria-controls="dk-panel" data-action="deskTab" data-value="routines">Routines<\/button>/);
  assert.match(html, /<\/header><div class="dk-body"><section class="dk-panel" id="dk-panel" role="tabpanel" aria-labelledby="dk-tab-feed">/);
  assert.match(html, /class="fd-card" data-id="p-3"/, "the Feed's cards in the panel");
  assert.match(html, /data-action="feedFilter"/);
  assert.doesNotMatch(html, /head-title|deskPause|dk-cols|dk-col|dk-banner|Monitoring|Pause/);
  assert.equal(noticeOf(html), null, 'monitoring with prices: no notice');
  assert.doesNotMatch(html, /dk-badge|dk-count/, 'a first visit carries no badge; no routines read, no count');
});

test("#/desk/routines: Routines selected, its panel without a column head, its foot saying each run's report lands in the Feed", () => {
  const html = draw(R.deskRoutinesLoaded(onDesk({ id: 'routines' }), { data: deskRoutines(), at: DESK_NOW }));
  assert.match(html, /id="dk-tab-feed" aria-selected="false"/);
  assert.match(html, /id="dk-tab-routines" aria-selected="true"/);
  assert.match(html, /role="tabpanel" aria-labelledby="dk-tab-routines"><div class="dk-routines">/);
  assert.match(html, /Idea screening/);
  assert.doesNotMatch(html, /<h2|dk-col-head|Run on a schedule or a trigger/, 'no column head: the tab names it');
  assert.doesNotMatch(html, /fd-card/, "the Feed's cards are not drawn");
  assert.match(html, /Confirm the card and the routine appears here\. Each run's report lands in the Feed\.<\/p><\/div><\/section>/);
});

test('#/desk/following: Following selected with its count, its panel; Feed and Routines unchanged', () => {
  const follows = deskFollows({ follows: [FOLLOWING.OPENAI, FOLLOWING.TENCENT].map(deskFollow) });
  const on = R.deskFollowsLoaded(onDesk({ id: 'following', status: deskPageStatus({ news: followingNews() }) }), { data: follows, at: DESK_NOW });
  const html = draw(on);
  assert.match(html, /<button type="button" role="tab" class="dk-tab" id="dk-tab-feed" aria-selected="false" aria-controls="dk-panel" data-action="deskTab" data-value="feed">Feed<\/button>/);
  assert.match(html, /<button type="button" role="tab" class="dk-tab" id="dk-tab-routines" aria-selected="false" aria-controls="dk-panel" data-action="deskTab" data-value="routines">Routines<\/button>/);
  assert.match(html, /<button type="button" role="tab" class="dk-tab" id="dk-tab-following" aria-selected="true" aria-controls="dk-panel" data-action="deskTab" data-value="following">Following<span class="dk-count">2<\/span><\/button><button type="button" role="tab" class="dk-tab" id="dk-tab-memory" aria-selected="false"/, 'the third position, with the follows\' count, Memory after it');
  assert.match(html, /role="tabpanel" aria-labelledby="dk-tab-following"><div class="dk-following">/);
  assert.match(html, /data-action="dkFollowStop" data-id="f_7c1e04b9"/);
  assert.doesNotMatch(html, /fd-card|dk-routines/, "neither the Feed's cards nor the routines");
  // the count on every tab, none with no follow or an unreadable store; the Feed and Routines panels as before
  const feed = draw(R.deskFollowsLoaded(onDesk(), { data: follows, at: DESK_NOW }));
  assert.match(feed, /data-value="following">Following<span class="dk-count">2<\/span><\/button>/);
  assert.match(feed, /aria-labelledby="dk-tab-feed"><div class="fd-filters"/);
  assert.match(draw(R.deskRoutinesLoaded(onDesk({ id: 'routines' }), { data: deskRoutines(), at: DESK_NOW })), /aria-labelledby="dk-tab-routines"><div class="dk-routines">/);
  assert.match(draw(onDesk()), /data-value="following">Following<\/button>/, 'no read: no count');
  assert.match(draw(R.deskFollowsLoaded(onDesk(), { data: deskFollows({ load: { ok: false, error: 'x' } }), at: DESK_NOW })), /data-value="following">Following<\/button>/);
  // under ZH: 动态 · 例行任务 · 关注
  const zh = withTable(ZH, () => draw(on));
  assert.match(zh, /data-value="feed">动态<\/button>.*data-value="routines">例行任务<\/button>.*data-value="following">关注<span class="dk-count">2<\/span><\/button>/);
});

test("the Feed tab's badge counts unseen cards and arrivals, also from Routines; Routines its count", () => {
  // a visit with a mark at 14:45: p-3 (15:01:30) and p-2 (14:50) carry a dot
  const visited = R.deskFeedVisit({ ...onDesk(), feedSeen: '2026-11-02T14:45:00.000Z' });
  const badge = n => `<span class="dk-badge"><span aria-hidden="true">${n}</span><span class="sr-only">${n} new</span></span>`;
  assert.ok(draw(visited).includes(`data-value="feed">Feed${badge(2)}</button>`));
  // a poll brings one arrival while the Feed is scrolled: it waits behind the pill and counts
  const arrival = feedAlert({ id: 'p-9', t: '2026-11-02T15:20:00.000Z', updatedAt: '2026-11-02T15:20:00.000Z', alerts: [feedRow({ id: 'a-9', t: '2026-11-02T15:20:00.000Z', symbol: 'QQQ', movePct: 1.53 })] });
  const waiting = R.deskFeedLoaded(visited, { data: deskFeed([arrival, ...deskFeed().items]), at: DESK_NOW + 1 });
  assert.ok(draw(waiting).includes(badge(3)));
  // from Routines the dots read against the saved mark: the same count, beside the routines' own
  const routines = R.deskRoutinesLoaded(R.nav(waiting, { screen: 'desk', id: 'routines' }), { data: deskRoutines(), at: DESK_NOW });
  const html = draw(routines);
  assert.ok(html.includes(`data-value="feed">Feed${badge(3)}</button>`));
  assert.ok(html.includes('data-value="routines">Routines<span class="dk-count">2</span></button>'));
  assert.doesNotMatch(draw(R.deskRoutinesLoaded(onDesk({ id: 'routines' }), { data: deskRoutines({ routines: [] }), at: DESK_NOW })), /dk-count/, 'no routines: no count');
});

test('the notice for each state', () => {
  const notice = status => noticeOf(draw(onDesk({ status })));
  assert.equal(notice(deskPageStatus({ desk: { enabled: false } })), '<span>Desk is off (FACE_DESK=0)</span>');
  assert.equal(notice(deskPageStatus({ off: { setAt: '2026-11-02T14:00:00.000Z', by: 'telegram' } })),
    '<strong>Desk paused</strong> <span>By telegram since 09:00 ET</span> <span class="dk-dim">Resume from a terminal: npm run desk -- resume</span>');
  assert.equal(notice(deskPageStatus({ off: { setAt: '2026-11-02T14:00:00.000Z', by: 'page', until: '2026-11-02T16:00:00.000Z' } })),
    '<strong>Desk paused</strong> <span>By page since 09:00 ET, until 11:00 ET</span> <span class="dk-dim">Resume from a terminal: npm run desk -- resume</span>');
  assert.equal(notice(withWatch({ muted: { setAt: '2026-11-02T14:00:00.000Z', by: 'telegram', until: '2026-11-02T16:00:00.000Z' } })), '<span>Muted until 11:00 ET</span>');
  assert.equal(notice(withWatch({ muted: { setAt: '2026-11-02T14:00:00.000Z', by: 'terminal' } })), '<span>Muted</span>');
  const { watch: _w, ...noWatch } = deskPageStatus();
  assert.equal(notice(noWatch), '<span>The watch is not running</span>');
  assert.match(notice(withWatch({ state: 'held-elsewhere' })), /^<span>.*another face holds the watch.*<\/span>$/);
  assert.equal(notice(withUs({ lastGoodPollAt: '2026-11-02T14:45:00.000Z', lastError: 'busy' })), '<span>The watch has had no US prices for over ten minutes: busy</span>');
  assert.equal(notice(withUs({ lastGoodPollAt: '2026-11-02T14:45:00.000Z' })), '<span>The watch has had no US prices for over ten minutes</span>');
  assert.equal(noticeOf(draw(onDesk({ status: null }))), null, 'the status unread: none');
  const failed = draw(R.deskFailed(onDesk({ status: null }), { at: DESK_NOW, message: 'HTTP 502' }));
  assert.equal(noticeOf(failed), '<strong>Desk status unavailable</strong> <span>HTTP 502</span>');
  const paused = onDesk({ status: deskPageStatus({ off: { setAt: '2026-11-02T14:00:00.000Z', by: 'telegram' } }) });
  assert.equal(noticeOf(draw(R.deskFailed(paused, { at: DESK_NOW, message: 'HTTP 502' }))), '<strong>Desk status unavailable</strong> <span>HTTP 502</span>', 'a failed read over a status kept: never a stale line');
  assert.equal(noticeOf(draw(R.deskLoading(R.deskFailed(paused, { at: DESK_NOW, message: 'HTTP 502' })))), '<strong>Desk status unavailable</strong> <span>HTTP 502</span>', 'said through a read on its way');
  assert.equal(notice(deskPageStatus()), null, 'none while monitoring');
  assert.equal(notice(withWatch({ filings: { ...deskPageStatus().watch.filings, lastError: 'SEC answered 503' } })), null, 'none when only filings.lastError is set');
  assert.match(draw(onDesk({ status: deskPageStatus({ desk: { enabled: false } }) })), /class="fd-card"/, 'the Feed stands under the notice');
});

test('before the desk status is read: the frame and the Feed\'s Loading…', () => {
  const html = draw(R.nav(emptyState(), { screen: 'desk', id: null }));
  assert.match(html, /^<main class="main dk"><header class="head dk-head"><h1 class="sr-only">Desk<\/h1>/);
  assert.match(html, /role="tablist"/);
  assert.match(html, /role="tabpanel" aria-labelledby="dk-tab-feed"><p class="fd-line dim">Loading…<\/p><\/section>/);
  assert.doesNotMatch(html, /dk-notice|dk-cols/);
});

test('ZH: 值守台, 动态 and 例行任务; the notice in Chinese', () => {
  const html = withTable(ZH, () => draw(onDesk({ status: deskPageStatus({ off: { setAt: '2026-11-02T14:00:00.000Z', by: 'telegram' } }) })));
  assert.match(html, /<h1 class="sr-only">值守台<\/h1><div class="dk-tabs" role="tablist" aria-label="值守台">/);
  assert.match(html, /data-value="feed">动态<\/button>/);
  assert.match(html, /data-value="routines">例行任务<\/button>/);
  assert.match(noticeOf(html), /^<strong>值守台已暂停<\/strong> <span>由 telegram 自 .+ 起暂停<\/span> <span class="dk-dim">从终端恢复值守台：npm run desk -- resume<\/span>$/);
  const noPrices = withTable(ZH, () => draw(onDesk({ status: withUs({ lastGoodPollAt: '2026-11-02T14:45:00.000Z', lastError: 'busy' }) })));
  assert.equal(noticeOf(noPrices), '<span>盯盘已超过十分钟拿不到美股报价：busy</span>');
});

test('the standing orders: read-only rows with their next firing or their state and the Terminal chip', () => {
  const desk = { scheduled: [{ order: 'pre-close', next: '2026-11-02T20:30:00.000Z', enabled: true, expired: false }, { order: 'report-q3', enabled: true, expired: true }], lines: [] };
  const html = draw(R.tasksLoaded(onDesk({ id: 'routines' }), { conversation: 's1', tasks: [], desk, at: DESK_NOW }));
  assert.match(html, /pre-close/);
  assert.match(html, /Next 15:30 ET/);
  assert.match(html, /report-q3/);
  assert.match(html, /Expired/);
  assert.equal(count(html, '>Terminal<'), 2);
  assert.doesNotMatch(html, /No routines yet\./);
});

// the Routines tab (plan 2 Task 7's column, R12 without its head), on #/desk/routines
const withRoutines = (data = deskRoutines(), s = onDesk({ id: 'routines' })) => R.deskRoutinesLoaded(s, { data, at: DESK_NOW });

test("a routine's row: its name, its when line, its switch; a paused one reads Paused; the cap line under the head", () => {
  const html = draw(withRoutines());
  assert.match(html, /<strong>Idea screening<\/strong><span class="dk-dim">Trading days, every 30 min, 08:30–16:00 ET · 16 runs a day<\/span>/);
  assert.match(html, /<strong>Close recap<\/strong><span class="dk-dim">Paused<\/span>/);
  assert.match(html, /role="switch" class="dk-switch" aria-checked="true" aria-label="Pause Idea screening" data-action="dkSwitch" data-id="idea-screening" data-value="false"/);
  assert.match(html, /role="switch" class="dk-switch" aria-checked="false" aria-label="Resume Close recap" data-action="dkSwitch" data-id="close-recap" data-value="true"/);
  assert.match(html, /data-action="dkRoutine" data-id="idea-screening" aria-expanded="false"/);
  assert.match(html, /2,500,000 of 10,000,000 tokens today/);
  assert.doesNotMatch(html, /Daily cap spent/);
  assert.doesNotMatch(html, /No routines yet\.|Run history/, 'rows, all closed');
});

test('opened: Instruction, When to run and Run history with its five status words, Test beside a test run, notes escaped', () => {
  const html = draw(R.deskRoutineOpen(withRoutines(), { id: 'idea-screening' }));
  assert.match(html, /aria-expanded="true"/);
  for (const word of ['Instruction', 'When to run', 'Run history', 'Running', 'Succeeded', 'Failed', 'Missed', 'Skipped', 'timed out after 10 min', 'asleep',
    'the daily cap was spent', 'the face stopped mid-run', 'the face was not running', 'Edit with gravit', 'Delete']) assert.ok(html.includes(word), word);
  assert.match(html, /Read quotes and headlines and screen for trade ideas\. &lt;b&gt;Place no orders\.&lt;\/b&gt;/, 'the instruction escaped');
  assert.match(html, /1 idea: long AMD &lt;img src=x onerror=alert\(1\)&gt;/, 'the headline escaped');
  assert.match(html, /model answered &lt;nothing&gt;/, "an error's detail escaped");
  assert.doesNotMatch(html, /<img|<b>|<nothing>/);
  assert.equal(count(html, '<span class="chip grey">Test</span>'), 2, 'Test beside each test run');
  assert.match(html, /<span class="dk-run-t">09:58<\/span><span class="chip grey">Test<\/span><span class="chip grey">Running<\/span>/);
  assert.match(html, /href="#\/history\/desk-r1"/, "a run's session");
  assert.match(html, /data-action="dkTest" data-id="idea-screening" disabled>Running…</, 'the face runs a test of it: Running…');
  assert.match(html, /data-action="dkEdit" data-text="Edit your routine: Idea screening"/);
  assert.match(html, /data-action="dkDelete" data-id="idea-screening"/);
  assert.doesNotMatch(html, /Deleting a routine/);
  const idle = draw(R.deskRoutineOpen(withRoutines(deskRoutines({ running: undefined })), { id: 'idea-screening' }));
  assert.match(idle, /data-action="dkTest" data-id="idea-screening">Test</, 'no test under way: Test');
  const empty = draw(R.deskRoutineOpen(withRoutines(), { id: 'close-recap' }));
  assert.match(empty, /No runs yet/);
});

test("Delete asks once more; a refused act is one line under its row", () => {
  const asked = R.deskRoutineAsk(R.deskRoutineOpen(withRoutines(), { id: 'idea-screening' }), { id: 'idea-screening' });
  const html = draw(asked);
  assert.match(html, /role="alert"><strong>Deleting a routine can't be undone<\/strong>/);
  assert.match(html, /data-action="dkDeleteYes" data-id="idea-screening">Delete routine</);
  assert.match(html, /data-action="dkDeleteNo">Cancel</);
  const said = draw(R.deskRoutineSaid(withRoutines(), { id: 'close-recap', message: 'The <desk>' }));
  assert.match(said, /<p class="dk-said" role="status">The &lt;desk&gt;<\/p>/);
});

test('a spent cap says when runs resume; a store that cannot be read is one line and no rows; a failed read says why', () => {
  const spent = draw(withRoutines(deskRoutines({ cap: { dailyTokens: 10_000_000, used: 10_200_000, spent: true } })));
  assert.match(spent, /10,200,000 of 10,000,000 tokens today/);
  assert.match(spent, /Daily cap spent; runs resume at 00:00 ET/);
  const broken = draw(withRoutines(deskRoutines({ load: { ok: false, error: 'Unexpected <end>' } })));
  assert.match(broken, /The routines cannot be read: Unexpected &lt;end&gt;/);
  assert.doesNotMatch(broken, /dk-rt"|No routines yet\./);
  const failed = draw(R.deskRoutinesFailed(withRoutines(), { at: DESK_NOW, message: 'HTTP 502' }));
  assert.match(failed, /HTTP 502/);
  assert.match(failed, /Idea screening/, 'the routines it had are kept');
});

test('the standing orders follow the routines; No routines yet. only with neither', () => {
  const desk = { scheduled: [{ order: 'pre-close', next: '2026-11-02T20:30:00.000Z', enabled: true, expired: false }], lines: [] };
  const html = draw(R.tasksLoaded(withRoutines(), { conversation: 's1', tasks: [], desk, at: DESK_NOW }));
  assert.ok(html.indexOf('Close recap') < html.indexOf('pre-close'), 'the routines first');
  assert.doesNotMatch(html, /No routines yet\./);
  assert.match(draw(withRoutines(deskRoutines({ routines: [] }))), /No routines yet\./);
});

test('No routines yet. waits for the first routines read: not while it is pending, nor when it failed', () => {
  const pending = draw(onDesk({ id: 'routines' }));
  assert.match(pending, /Routines/);
  assert.doesNotMatch(pending, /No routines yet\./, 'not read yet');
  const failed = draw(R.deskRoutinesFailed(onDesk({ id: 'routines' }), { at: DESK_NOW, message: 'HTTP 502' }));
  assert.match(failed, /HTTP 502/);
  assert.doesNotMatch(failed, /No routines yet\./, 'a failed first read says why, not that there are none');
});

test('under ZH: a routine row and its parts in 例行任务 words', () => {
  const html = withTable(ZH, () => draw(R.deskRoutineAsk(R.deskRoutineOpen(withRoutines(), { id: 'idea-screening' }), { id: 'idea-screening' })));
  for (const word of ['例行任务', '运行记录', '指令', '运行时间', '已暂停', '删除例行任务', '10 分钟后超时', '让 gravit 修改']) assert.ok(html.includes(word), word);
  assert.match(html, /data-text="编辑我的例行任务：Idea screening"/);
});

// the Memory position (strategies-in-memory plan 1 Task 6): the switch's last tab, after Following (followed-news plan 3
// Task 10), with no count; a memory route draws the panel
test('the switch holds four tabs, Memory last with no count; a Memory route selects it and draws the panel', () => {
  const tabs = html => [...html.matchAll(/id="dk-tab-(\w+)" aria-selected="(\w+)"/g)].map(m => `${m[1]}:${m[2]}`);
  assert.deepEqual(tabs(draw(onDesk())), ['feed:true', 'routines:false', 'following:false', 'memory:false']);
  assert.match(draw(onDesk()), /<button type="button" role="tab" class="dk-tab" id="dk-tab-memory" aria-selected="false" aria-controls="dk-panel" data-action="deskTab" data-value="memory">Memory<\/button><\/div>/);
  const listed = R.strategiesLoaded(R.nav(onDesk(), { screen: 'desk', id: 'memory', tab: 'strategies' }), { data: { connected: true, strategies: [cardWire()] }, at: DESK_NOW });
  const html = draw(listed);
  assert.deepEqual(tabs(html), ['feed:false', 'routines:false', 'following:false', 'memory:true']);
  assert.match(html, /data-value="memory">Memory<\/button>/, 'no count beside Memory, whatever the strategies hold');
  assert.match(html, /role="tabpanel" aria-labelledby="dk-tab-memory"><div class="mp">/);
  assert.match(html, /class="sg-card/, "the Strategies tab's cards");
  assert.doesNotMatch(html, /fd-card|dk-routines/, 'neither the Feed nor Routines');
  const lessons = draw(R.nav(onDesk(), { screen: 'desk', id: 'memory', tab: 'lessons' }));
  assert.match(lessons, /id="dk-tab-memory" aria-selected="true"/);
  assert.match(lessons, /<a class="mp-tab" aria-current="page" href="#\/desk\/memory\/lessons">Lessons<\/a>/);
  // the Feed's badge counts from Memory too, as from Routines
  const visited = R.deskFeedVisit({ ...onDesk(), feedSeen: '2026-11-02T14:45:00.000Z' });
  assert.match(draw(R.nav(visited, { screen: 'desk', id: 'memory', tab: 'strategies' })), /data-value="feed">Feed<span class="dk-badge">/);
});

test("a record route draws the strategy's record whole: class main dk sr, no switch, no notice", () => {
  const route = { screen: 'desk', id: 'memory', tab: 'strategies', strategy: 'lunhui-s01-repair' };
  const read = R.strategyLoaded(R.nav(onDesk({ status: deskPageStatus({ desk: { enabled: false } }) }), route), { name: 'lunhui-s01-repair', data: recordWire(), at: DESK_NOW });
  const html = draw(read);
  assert.match(html, /^<main class="main dk sr">/);
  assert.doesNotMatch(html, /dk-tabs|role="tablist"|dk-notice|dk-panel/);
  assert.match(html, /href="#\/desk\/memory"/, 'its way back to the Memory');
});
