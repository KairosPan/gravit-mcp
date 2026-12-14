// The Desk Feed's held items (desk-feed plan 3 Task 1): what the page can hold, how an answer merges, Earlier, the unseen mark.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FEED_LIMIT, pictureSrc, feedItemsOf, mergeFeed, appendEarlier, takeArrived, latestUpdate, isUnseen, picturesOf,
} from '../../client/js/host/desk-feed-items.js';
import { PIC_A, PIC_B, feedRow, feedAlert, feedReport, deskFeed, FEED_ITEMS, feedNews, newsStory, newsBrief, NEWS_ITEMS } from './helpers/desk-feed.js';

const IDS = ['p-3', 'p-2', 'a-7', 'p-1', 'p-0', 'report:idea-screening:2026-10-30'];
const ids = list => list.map(it => it.id);
const item = id => FEED_ITEMS().find(it => it.id === id);
const empty = () => ({ items: [], arrived: [] });

test('FEED_LIMIT and pictureSrc', () => {
  assert.equal(FEED_LIMIT, 40);
  assert.equal(pictureSrc(PIC_A), '/data/desk/media/' + PIC_A);
  assert.equal(pictureSrc(undefined), null);
});

test('feedItemsOf keeps well-formed items in the server\'s order', () => {
  assert.deepEqual(ids(feedItemsOf(deskFeed())), IDS);
  const bad = [feedAlert({ id: '' }), feedAlert({ id: 'x1', t: 'soon' }), feedAlert({ id: 'x2', alerts: [] }),
    { kind: 'note', id: 'x3', t: '2026-11-02T14:00:00.000Z', updatedAt: '2026-11-02T14:00:00.000Z' },
    feedAlert({ id: 'x4', updatedAt: 'later' }), feedReport({ id: 'x5', routine: null }), null];
  assert.deepEqual(ids(feedItemsOf(deskFeed([...bad, ...FEED_ITEMS()]))), IDS);
  assert.deepEqual(feedItemsOf(null), []);
  const tie = [feedAlert({ id: 'b' }), feedAlert({ id: 'a' })];
  assert.deepEqual(ids(feedItemsOf(deskFeed(tie))), ['a', 'b']);
});

test('the first answer shows every item and holds none back', () => {
  const m = mergeFeed(empty(), deskFeed());
  assert.deepEqual(ids(m.items), IDS);
  assert.deepEqual(m.arrived, []);
});

test('an item later than the newest shown waits unless take', () => {
  const held = { items: FEED_ITEMS().slice(1), arrived: [] };
  const m = mergeFeed(held, deskFeed());
  assert.deepEqual(ids(m.items), IDS.slice(1));
  assert.deepEqual(ids(m.arrived), ['p-3']);
  const t = mergeFeed(held, deskFeed(), { take: true });
  assert.deepEqual(ids(t.items), IDS);
  assert.deepEqual(t.arrived, []);
});

test('an item shown takes its newer version in place', () => {
  const held = mergeFeed(empty(), deskFeed());
  const newer = FEED_ITEMS();
  newer[1] = { ...newer[1], pending: false, updatedAt: '2026-11-02T15:05:00.000Z', reason: { ...newer[0].reason, headline: 'AMD fell' } };
  const m = mergeFeed(held, deskFeed(newer));
  assert.deepEqual(ids(m.items), IDS);
  assert.equal(m.items[1].pending, false);
  assert.equal(m.items[1].reason.headline, 'AMD fell');
  assert.deepEqual(m.arrived, []);
});

test('Review Focus 2: a card the answer no longer names inside its window goes', () => {
  const p9 = feedAlert({ id: 'p-9', t: '2026-11-02T14:45:00.000Z', updatedAt: '2026-11-02T14:45:00.000Z', pending: true,
    alerts: [feedRow({ id: 'a-9', symbol: 'CRWV', t: '2026-11-02T14:45:00.000Z', delivery: 'pending', network: null })] });
  const held = { items: [...FEED_ITEMS().slice(0, 3), p9, ...FEED_ITEMS().slice(3)].sort((a, b) => Date.parse(b.t) - Date.parse(a.t)), arrived: [] };
  assert.ok(ids(held.items).includes('p-9'));
  const answer = FEED_ITEMS();
  answer[2] = { ...answer[2], updatedAt: '2026-11-02T14:45:00.000Z', folded: { count: 1, lastT: '2026-11-02T14:45:00.000Z' } };
  const m = mergeFeed(held, deskFeed(answer));
  assert.ok(!ids(m.items).includes('p-9'));
  assert.deepEqual(m.items.find(it => it.id === 'a-7').folded, { count: 1, lastT: '2026-11-02T14:45:00.000Z' });
  assert.deepEqual(m.arrived, []);
});

test('an item older than the window stays; with hasMore false the window is everything', () => {
  const held = mergeFeed(empty(), deskFeed());
  const page = deskFeed(FEED_ITEMS().slice(0, 4), { hasMore: true });
  assert.deepEqual(ids(mergeFeed(held, page).items), IDS);
  const none = mergeFeed(held, deskFeed([], { hasMore: false }));
  assert.deepEqual(none.items, []);
  assert.deepEqual(none.arrived, []);
});

test('arrived items take their newer versions and leave with the window', () => {
  const held = { items: FEED_ITEMS().slice(2), arrived: [item('p-3'), item('p-2')] };
  const answer = FEED_ITEMS();
  answer[1] = { ...answer[1], pending: false, updatedAt: '2026-11-02T15:06:00.000Z' };
  const m = mergeFeed(held, deskFeed(answer));
  assert.deepEqual(ids(m.arrived), ['p-3', 'p-2']);
  assert.equal(m.arrived[1].pending, false);
  const gone = mergeFeed(held, deskFeed(FEED_ITEMS().filter(it => it.id !== 'p-2')));
  assert.deepEqual(ids(gone.arrived), ['p-3']);
});

test('appendEarlier adds older items once', () => {
  const top = FEED_ITEMS().slice(0, 3);
  const a = appendEarlier(top, deskFeed(FEED_ITEMS().slice(2, 5)));
  assert.deepEqual(ids(a), IDS.slice(0, 5));
  assert.deepEqual(ids(appendEarlier(a, deskFeed(FEED_ITEMS().slice(2, 5)))), IDS.slice(0, 5));
});

test('takeArrived, latestUpdate', () => {
  const t = takeArrived({ items: FEED_ITEMS().slice(1), arrived: [item('p-3')] });
  assert.deepEqual(ids(t.items), IDS);
  assert.deepEqual(t.arrived, []);
  assert.equal(latestUpdate(FEED_ITEMS()), '2026-11-02T15:01:30.000Z');
  assert.equal(latestUpdate([]), null);
});

test('isUnseen', () => {
  const mark = '2026-11-02T15:00:00.000Z';
  assert.equal(isUnseen(item('p-3'), mark), true);
  assert.equal(isUnseen(item('p-2'), mark), false);
  assert.equal(isUnseen(item('p-3'), null), false);
  assert.equal(isUnseen(item('p-3'), mark, { 'p-3': '2026-11-02T15:01:30.000Z' }), false);
  assert.equal(isUnseen(item('p-3'), mark, { 'p-3': '2026-11-02T15:01:00.000Z' }), true);
});

test('picturesOf', () => {
  assert.deepEqual(picturesOf(item('p-3')), [
    { src: '/data/desk/media/' + PIC_A, caption: 'CNBC TV18 · Nvidia slides with chip peers' },
    { src: '/data/desk/media/' + PIC_B, caption: 'The Motley Fool · Why Nvidia fell today' },
  ]);
  for (const picture of ['../x', 'https://a.example/b.jpg', PIC_A.slice(1), PIC_A.toUpperCase()]) {
    const it = feedAlert({ reason: { ...item('p-3').reason, sources: [{ outlet: 'X', title: 't', picture }] } });
    assert.deepEqual(picturesOf(it), [], picture);
  }
  assert.deepEqual(picturesOf(feedReport({ sources: [{ outlet: 'Reuters', picture: PIC_A }] })), [{ src: '/data/desk/media/' + PIC_A, caption: 'Reuters' }]);
  assert.deepEqual(picturesOf(item('a-7')), []);
});

// A20: a news card draws its story's sources, so the lightbox reads those, never the brief's
test("picturesOf a news card: its story's sources, never its brief's", () => {
  const it = feedNews({
    news: newsStory({ sources: [{ outlet: 'Benzinga', title: 'T', url: 'https://www.benzinga.com/a', picture: PIC_B }, { outlet: '财联社', title: 'U' }] }),
    reason: newsBrief({ sources: [{ outlet: 'X', url: 'https://x.example/', picture: PIC_A }] }),
  });
  assert.deepEqual(picturesOf(it), [{ src: '/data/desk/media/' + PIC_B, caption: 'Benzinga · T' }]);
  assert.deepEqual(picturesOf(feedNews({ news: newsStory({ sources: 'x' }), reason: newsBrief({ sources: [{ outlet: 'X', picture: PIC_A }] }) })), []);
  assert.deepEqual(ids(feedItemsOf(deskFeed(NEWS_ITEMS()))), NEWS_ITEMS().map(it => it.id), 'a news card is an item the page holds');
});

// Final review I1: more than one page of arrivals leaves a hole between the held run and the fresh page
const at = n => new Date(Date.UTC(2026, 10, 20, 0, 0, n)).toISOString();
const numbered = n => feedAlert({ id: 'n' + n, t: at(n), updatedAt: at(n), alerts: [feedRow({ id: 'r' + n, t: at(n) })] });
const run = (top, count) => Array.from({ length: count }, (_, i) => numbered(top - i));

test('I1: a fresh page whose floor is above everything shown is a gap: the shown stay, the page waits whole', () => {
  const held = mergeFeed(empty(), deskFeed(run(40, 40)));
  const m = mergeFeed(held, deskFeed(run(140, 40), { hasMore: true }));
  assert.equal(m.gap, true);
  assert.deepEqual(ids(m.items), ids(run(40, 40)), 'the shown 40 stay');
  assert.deepEqual(ids(m.arrived), ids(run(140, 40)), 'the fresh 40 wait');
  // taking replaces the held run with the fresh page: no hole between them
  const t = mergeFeed(held, deskFeed(run(140, 40), { hasMore: true }), { take: true });
  assert.deepEqual(ids(t.items), ids(run(140, 40)));
  assert.deepEqual(t.arrived, []);
  assert.equal(t.reset, true);
  const p = takeArrived(m);
  assert.deepEqual(ids(p.items), ids(run(140, 40)));
  assert.deepEqual(p.arrived, []);
  assert.equal(p.reset, true);
  assert.equal(p.gap, false);
  // a page that reaches down to the newest shown instant is no gap
  const touching = mergeFeed(held, deskFeed(run(79, 40), { hasMore: true }));
  assert.notEqual(touching.gap, true);
  assert.equal(touching.arrived.length, 39);
  // a later poll while the gap waits replaces the waiting page, never merges below its floor
  const again = mergeFeed(m, deskFeed(run(150, 40), { hasMore: true }));
  assert.equal(again.gap, true);
  assert.deepEqual(ids(again.arrived), ids(run(150, 40)));
  assert.deepEqual(ids(again.items), ids(run(40, 40)));
});
