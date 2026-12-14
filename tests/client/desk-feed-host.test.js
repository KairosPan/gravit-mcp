// The Desk Feed's slice, its poll, Earlier and the seen mark (desk-feed plan 3 Task 2): /data/desk/feed into deskPage.feed
// against recording timers and a recording getJson, and the Feed's reducers, which change only their own fields.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../client/js/store.js';
import { reducers } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { sayOf } from '../../client/js/i18n/words.js';
import { startDeskFeed, DESK_FEED_POLL_MS } from '../../client/js/host/desk-feed.js';
import { deskFeed, feedAlert, feedRow, FEED_ITEMS } from './helpers/desk-feed.js';
import { picturesOf } from '../../client/js/host/desk-feed-items.js';

const tick = () => new Promise(r => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

function rig({ answer = deskFeed(), top = false } = {}) {
  const store = createStore({ initial: emptyState(), reducers });
  const reads = [];
  const answers = { feed: answer };
  const getJson = path => {
    reads.push(path);
    const a = answers.feed;
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(typeof a === 'function' ? a(path) : a);
  };
  let id = 0;
  const timers = new Map();
  const schedule = (fn, ms) => { timers.set(++id, { fn, ms }); return id; };
  const cancelTimer = t => { timers.delete(t); };
  const clock = { t: 1000 };
  const fire = () => { clock.t += DESK_FEED_POLL_MS; const due = [...timers.values()]; timers.clear(); for (const t of due) t.fn(); };
  const flags = { top };
  const df = startDeskFeed({ store, getJson, schedule, cancelTimer, now: () => clock.t, atTop: () => flags.top });
  return { store, df, reads, answers, timers, fire, clock, flags, f: () => store.get().deskPage.feed };
}

test('the slice starts idle and empty, the seen mark none, the poll 15 s', () => {
  const s = emptyState();
  assert.deepEqual(s.deskPage.feed, { status: 'idle', items: [], arrived: [], gap: false, more: false, paged: false, at: null, message: null,
    earlier: { status: 'idle', message: null }, filter: 'all', open: {}, sources: {}, mark: null, cleared: {} });
  assert.equal(s.feedSeen, null);
  assert.equal(DESK_FEED_POLL_MS, 15_000);
});

test('the feed is read at once and every 15 s while the Desk shows, and not while it hides', async () => {
  const r = rig();
  assert.deepEqual(r.reads, []);
  r.df.show(true);
  assert.deepEqual(r.reads, ['/data/desk/feed']);
  assert.equal(r.f().status, 'loading');
  await settle();
  assert.equal(r.f().status, 'ready');
  assert.equal(r.f().items.length, FEED_ITEMS().length);
  assert.equal(r.f().at, 1000);
  assert.deepEqual([...r.timers.values()].map(x => x.ms), [DESK_FEED_POLL_MS]);
  r.df.show(true);
  assert.equal(r.reads.length, 1);
  r.fire(); await settle();
  assert.equal(r.reads.length, 2);
  assert.equal(r.timers.size, 1);
  r.df.show(false);
  assert.equal(r.timers.size, 0);
  r.clock.t += 5_000;
  r.df.show(true);
  assert.equal(r.reads.length, 2, 'not read twice inside the poll');
  assert.deepEqual([...r.timers.values()].map(x => x.ms), [DESK_FEED_POLL_MS - 5_000]);
  r.df.show(false);
  r.clock.t += 60_000;
  r.df.show(true);
  assert.equal(r.reads.length, 3);
  r.df.dispose();
  assert.equal(r.timers.size, 0);
  r.df.show(false); r.df.show(true);
  assert.equal(r.reads.length, 3, 'nothing after dispose');
});

test('one read in flight; a failed read keeps the items and says why; a body with no items array is a failure', async () => {
  let release;
  const r = rig({ answer: () => new Promise(res => { release = () => res(deskFeed()); }) });
  r.df.show(true);
  r.fire();
  assert.equal(r.reads.length, 1, 'one in flight');
  release(); await settle();
  assert.equal(r.f().status, 'ready');
  const held = r.f().items;
  r.answers.feed = new Error('/data/desk/feed: HTTP 503');
  r.fire(); await settle();
  assert.equal(r.f().status, 'error');
  assert.equal(r.f().message, '/data/desk/feed: HTTP 503');
  assert.deepEqual(r.f().items, held, 'the items stay');
  r.answers.feed = { ok: false, error: 'forbidden' };
  r.fire(); await settle();
  assert.equal(r.f().message, 'forbidden');
  r.answers.feed = { ok: true };
  r.fire(); await settle();
  assert.equal(r.f().status, 'error');
  assert.equal(sayOf(r.f().message), 'not the desk feed');
  assert.deepEqual(r.f().items, held);
  r.answers.feed = deskFeed();
  r.fire(); await settle();
  assert.equal(r.f().status, 'ready');
  assert.equal(r.f().message, null);
});

test('take is atTop() as the answer lands', async () => {
  const newer = feedAlert({ id: 'p-9', t: '2026-11-02T15:30:00.000Z', updatedAt: '2026-11-02T15:30:00.000Z', alerts: [feedRow({ id: 'a-9', t: '2026-11-02T15:30:00.000Z' })] });
  for (const top of [true, false]) {
    const r = rig({ top });
    r.df.show(true); await settle();
    r.answers.feed = deskFeed([newer, ...FEED_ITEMS()]);
    r.fire(); await settle();
    if (top) { assert.equal(r.f().arrived.length, 0); assert.equal(r.f().items[0].id, 'p-9'); }
    else { assert.deepEqual(r.f().arrived.map(it => it.id), ['p-9']); assert.equal(r.f().items.length, FEED_ITEMS().length); }
  }
  const r = rig({ top: false });
  r.df.show(true);
  r.flags.top = true;   // asked when the answer lands, not when the read starts
  r.answers.feed = deskFeed([newer, ...FEED_ITEMS()]);
  await settle();
  assert.equal(r.f().arrived.length, 0);
});

const lone = (id, t) => feedAlert({ id, t, updatedAt: t, alerts: [feedRow({ id: `${id}-r`, t })] });

test('Review Focus 3: Earlier asks before the oldest held t, once at a time, and repeats nothing', async () => {
  const tied = '2026-11-02T14:11:20.750Z';
  const held = [lone('x-1', '2026-11-02T14:30:00.000Z'), lone('t-a', tied), lone('t-b', tied), lone('t-c', tied)];
  const r = rig({ answer: deskFeed(held, { hasMore: true }) });
  r.df.show(true); await settle();
  assert.equal(r.f().more, true);
  assert.equal(r.f().items.length, 4);
  let release;
  r.answers.feed = () => new Promise(res => { release = () => res(deskFeed([lone('t-c', tied), lone('o-1', '2026-11-02T13:00:00.000Z'), lone('o-2', '2026-11-02T12:00:00.000Z')], { hasMore: true })); });
  const first = r.df.earlier();
  assert.equal(r.reads.at(-1), '/data/desk/feed?before=2026-11-02T14%3A11%3A20.750Z&limit=40');
  assert.equal(r.f().earlier.status, 'loading');
  const n = r.reads.length;
  await r.df.earlier();
  assert.equal(r.reads.length, n, 'a second Earlier before the answer asks nothing');
  release(); await first;
  assert.deepEqual(r.f().items.map(it => it.id), ['x-1', 't-a', 't-b', 't-c', 'o-1', 'o-2'], 'each once');
  assert.equal(r.f().earlier.status, 'idle');
  assert.equal(r.f().more, true);
  assert.equal(r.f().paged, true);
  // a later poll with more behind it no longer decides `more`; one with nothing behind it holds the whole feed (final review I1)
  r.answers.feed = deskFeed([...held, lone('o-1', '2026-11-02T13:00:00.000Z')], { hasMore: true });
  r.fire(); await settle();
  assert.equal(r.f().more, true, 'paged: a poll with more behind it leaves more alone');
  r.answers.feed = deskFeed(held, { hasMore: false });
  r.fire(); await settle();
  assert.equal(r.f().more, false, 'a poll with nothing behind it: the whole feed is held');
  assert.equal(r.f().paged, false);
  r.answers.feed = deskFeed([...held, lone('o-1', '2026-11-02T13:00:00.000Z'), lone('o-2', '2026-11-02T12:00:00.000Z')], { hasMore: true });
  r.fire(); await settle();
  // the end
  r.answers.feed = deskFeed([lone('o-3', '2026-11-02T11:00:00.000Z')], { hasMore: false });
  await r.df.earlier();
  assert.equal(r.f().more, false);
  assert.equal(r.f().items.length, 7);
  // a refusal
  r.answers.feed = { ok: false, error: 'bad before' };
  await r.df.earlier();
  assert.equal(r.f().earlier.status, 'error');
  assert.equal(r.f().earlier.message, 'bad before');
  assert.equal(r.f().items.length, 7);
  r.answers.feed = new Error('boom');
  await r.df.earlier();
  assert.equal(r.f().earlier.message, 'boom');
});

test('Earlier with no items asks nothing', async () => {
  const r = rig();
  await r.df.earlier();
  assert.deepEqual(r.reads, []);
});

test('More, More sources, the filter and Seen change only their own fields; More and Seen clear a dot at the item updatedAt', () => {
  const loaded = reducers.deskFeedLoaded(emptyState(), { data: deskFeed(), at: 5, take: false });
  const before = loaded.deskPage.feed;
  const up = before.items.find(it => it.id === 'p-3').updatedAt;
  const m = reducers.deskFeedMore(loaded, { id: 'p-3' });
  assert.deepEqual(m.deskPage.feed, { ...before, open: { 'p-3': true }, cleared: { 'p-3': up } });
  const m2 = reducers.deskFeedMore(m, { id: 'p-3' });
  assert.equal(m2.deskPage.feed.open['p-3'], false, 'a second More folds it');
  assert.deepEqual(m2.deskPage.feed.cleared, { 'p-3': up });
  const so = reducers.deskFeedSources(loaded, { id: 'p-3' });
  assert.deepEqual(so.deskPage.feed, { ...before, sources: { 'p-3': true } });
  assert.equal(reducers.deskFeedSources(so, { id: 'p-3' }).deskPage.feed.sources['p-3'], false);
  const fl = reducers.deskFeedFilter(loaded, { value: 'NVDA' });
  assert.deepEqual(fl.deskPage.feed, { ...before, filter: 'NVDA' });
  assert.equal(reducers.deskFeedFilter(fl, { value: '' }).deskPage.feed.filter, 'all');
  const se = reducers.deskFeedSeen(loaded, { id: 'p-1' });
  assert.deepEqual(se.deskPage.feed.cleared, { 'p-1': before.items.find(it => it.id === 'p-1').updatedAt });
  assert.deepEqual(se.deskPage.feed, { ...before, cleared: se.deskPage.feed.cleared });
  assert.equal(reducers.deskFeedSeen(loaded, { id: 'nope' }).deskPage.feed.cleared['nope'], undefined);
  for (const s of [m, so, fl, se]) { assert.equal(s.desk, loaded.desk); assert.equal(s.deskPage.routines, loaded.deskPage.routines); assert.equal(s.feedSeen, null); }
});

test('the pill takes arrivals in; All also sets the filter to All', () => {
  let s = reducers.deskFeedLoaded(emptyState(), { data: deskFeed(), at: 1 });
  s = reducers.deskFeedFilter(s, { value: 'AMD' });
  const newer = lone('p-9', '2026-11-02T15:30:00.000Z');
  s = reducers.deskFeedLoaded(s, { data: deskFeed([newer, ...FEED_ITEMS()]), at: 2 });
  assert.equal(s.deskPage.feed.arrived.length, 1);
  const kept = reducers.deskFeedTake(s, { all: false });
  assert.equal(kept.deskPage.feed.filter, 'AMD');
  assert.equal(kept.deskPage.feed.arrived.length, 0);
  assert.equal(kept.deskPage.feed.items[0].id, 'p-9');
  assert.equal(reducers.deskFeedTake(s, { all: true }).deskPage.feed.filter, 'all');
});

test('a visit reads the mark and shows what waited; leaving moves the mark to the latest updatedAt shown, never back', () => {
  let s = reducers.deskFeedLoaded(emptyState(), { data: deskFeed(), at: 1 });
  const latest = '2026-11-02T15:01:30.000Z';
  s = reducers.deskFeedLeave(s);
  assert.equal(s.feedSeen, latest);
  assert.equal(s.deskPage.feed.mark, latest);
  // arrivals behind the pill keep their dot to come: leaving does not count them
  const newer = feedAlert({ id: 'p-9', t: '2026-11-02T15:30:00.000Z', updatedAt: '2026-11-02T15:30:00.000Z', alerts: [feedRow({ id: 'a-9' })] });
  s = reducers.deskFeedLoaded(s, { data: deskFeed([newer, ...FEED_ITEMS()]), at: 2 });
  assert.equal(s.deskPage.feed.arrived.length, 1);
  s = reducers.deskFeedLeave(s);
  assert.equal(s.feedSeen, latest, 'the waiting arrival is not shown, so not seen');
  s = reducers.deskFeedMore(s, { id: 'p-3' });
  assert.ok(Object.keys(s.deskPage.feed.cleared).length > 0);
  s = reducers.deskFeedVisit(s);
  assert.equal(s.deskPage.feed.mark, latest);
  assert.deepEqual(s.deskPage.feed.cleared, {});
  assert.equal(s.deskPage.feed.arrived.length, 0);
  assert.equal(s.deskPage.feed.items[0].id, 'p-9');
  // never back
  const old = { ...s, deskPage: { ...s.deskPage, feed: { ...s.deskPage.feed, items: s.deskPage.feed.items.filter(it => it.id === 'p-0') } } };
  assert.equal(reducers.deskFeedLeave(old).feedSeen, latest, 'older items shown never move it back');
  assert.equal(reducers.deskFeedLeave(s).feedSeen, '2026-11-02T15:30:00.000Z', 'the shown arrival moves it forward');
  assert.equal(reducers.deskFeedLeave({ ...emptyState(), feedSeen: latest }).feedSeen, latest, 'nothing shown keeps the mark');
  assert.equal(reducers.deskFeedLeave(emptyState()).feedSeen, null);
});

test('openFeedPicture and stepFeedPicture wrap; a poll that drops the card, or its picture, closes the lightbox', () => {
  const p3 = FEED_ITEMS().find(it => it.id === 'p-3');
  assert.equal(p3.id, 'p-3');
  let s = reducers.deskFeedLoaded(emptyState(), { data: deskFeed(), at: 5, take: true });
  assert.equal(picturesOf(p3).length, 2);
  assert.equal(reducers.openFeedPicture(s, { item: {}, index: 0 }), s, 'an empty item opens nothing');
  assert.equal(reducers.openFeedPicture(s, { item: p3, index: -1 }), s);
  assert.equal(reducers.openFeedPicture(s, { item: p3, index: 0.5 }), s);
  s = reducers.openFeedPicture(s, { item: p3, index: 0 });
  assert.deepEqual(s.lightbox, { feed: { item: p3, index: 0 } });
  assert.equal(reducers.stepFeedPicture(s, { by: 1 }).lightbox.feed.index, 1);
  assert.equal(reducers.stepFeedPicture(s, { by: -1 }).lightbox.feed.index, 1, 'Previous from the first wraps');
  assert.equal(reducers.stepFeedPicture(reducers.stepFeedPicture(s, { by: 1 }), { by: 1 }).lightbox.feed.index, 0, 'Next from the last wraps');
  assert.equal(reducers.stepFeedPicture(emptyState(), { by: 1 }).lightbox, null, 'no feed lightbox, no step');
  // a poll that still holds the card and picture keeps it open on the fresh card
  const same = reducers.deskFeedLoaded(s, { data: deskFeed(FEED_ITEMS()), at: 6 });
  assert.equal(same.lightbox.feed.index, 0);
  // a card that is gone closes it
  const gone = reducers.deskFeedLoaded(s, { data: deskFeed(FEED_ITEMS().filter(it => it.id !== 'p-3')), at: 6 });
  assert.equal(gone.lightbox, null);
  // a picture that is gone closes it; one that moved up is followed
  const [a, b] = picturesOf(p3);
  const dropFirst = FEED_ITEMS().map(it => (it.id === 'p-3' ? { ...it, reason: { ...it.reason, sources: it.reason.sources.map(x => (x.picture && b.src.endsWith(x.picture) ? x : { ...x, picture: undefined })) } } : it));
  const onSecond = reducers.stepFeedPicture(s, { by: 1 });
  const followed = reducers.deskFeedLoaded(onSecond, { data: deskFeed(dropFirst), at: 6 });
  assert.equal(followed.lightbox.feed.index, 0, 'the second picture, now the first, is followed');
  assert.equal(picturesOf(followed.lightbox.feed.item)[0].src, b.src);
  const closed = reducers.deskFeedLoaded(s, { data: deskFeed(dropFirst), at: 6 });
  assert.equal(closed.lightbox, null, 'the first picture is gone');
  assert.notEqual(a.src, b.src);
});

// Final review I1: 40 held, 100 arrive while the Desk is away; the poll answers the newest 40 with more behind
const atN = n => new Date(Date.UTC(2026, 10, 20, 0, 0, n)).toISOString();
const runOf = (top, count) => Array.from({ length: count }, (_, i) => lone('n' + (top - i), atN(top - i)));
const idsOf = list => list.map(it => it.id);

test('I1: a gap waits behind the pill; every take replaces the held run and Earlier continues from the fresh floor', async () => {
  for (const how of ['pill', 'visit', 'top']) {
    const r = rig({ answer: deskFeed(runOf(40, 40), { hasMore: false }) });
    r.df.show(true); await settle();
    assert.equal(r.f().items.length, 40);
    assert.equal(r.f().more, false);
    r.answers.feed = deskFeed(runOf(140, 40), { hasMore: true });
    if (how === 'top') r.flags.top = true;
    r.fire(); await settle();
    if (how !== 'top') {
      assert.deepEqual(idsOf(r.f().items), idsOf(runOf(40, 40)), 'not taken: the shown 40 stay');
      assert.equal(r.f().arrived.length, 40, 'and the fresh 40 wait');
      r.store.dispatch(how === 'pill' ? 'deskFeedTake' : 'deskFeedVisit', {});
    }
    assert.deepEqual(idsOf(r.f().items), idsOf(runOf(140, 40)), `${how}: the fresh page only`);
    assert.deepEqual(r.f().arrived, []);
    assert.equal(r.f().more, true);
    assert.equal(r.f().paged, false);
    await r.df.earlier();
    assert.equal(r.reads.at(-1), `/data/desk/feed?before=${encodeURIComponent(atN(101))}&limit=40`, `${how}: Earlier asks before the fresh floor`);
  }
});

test('I1: a poll that answers hasMore false sets more false even after Earlier paged', async () => {
  const r = rig({ answer: deskFeed(runOf(40, 40), { hasMore: true }) });
  r.df.show(true); await settle();
  r.answers.feed = deskFeed([lone('o-1', '2026-11-19T00:00:00.000Z')], { hasMore: true });
  await r.df.earlier();
  assert.equal(r.f().paged, true);
  assert.equal(r.f().more, true);
  r.answers.feed = deskFeed([...runOf(40, 40), lone('o-1', '2026-11-19T00:00:00.000Z')], { hasMore: false });
  r.fire(); await settle();
  assert.equal(r.f().more, false, 'the whole feed is held: nothing is behind Earlier');
  assert.equal(r.f().paged, false);
  assert.equal(r.f().items.length, 41);
});
