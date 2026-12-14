// face/client/js/host/desk-feed.js — the Desk Feed's read (desk-feed plan 3 Task 2): /data/desk/feed into the store's
// deskPage.feed slice, at once (unless read within the poll already) and every DESK_FEED_POLL_MS while the Feed is on screen
// in a visible tab; one read in flight at a time; Earlier reads the page before the oldest item held. Nothing here touches the DOM.
import { said } from '../i18n/words.js';
import { FEED_LIMIT } from './desk-feed-items.js';

export const DESK_FEED_POLL_MS = 15_000;

const FEED = '/data/desk/feed';
const messageOf = err => (err instanceof Error ? err.said ?? err.message : err == null ? said('desk.requestFailed') : String(err));
// a call made now, at once, its throw a rejection
const attempt = fn => { try { return Promise.resolve(fn()); } catch (err) { return Promise.reject(err); } };

export function startDeskFeed({ store, getJson, schedule, cancelTimer, now = Date.now, atTop = () => false }) {
  let closed = false;
  let shown = false;
  let timer = null;
  let flight = null;
  let earlierFlight = null;
  let readAt = null;   // when the last read was asked: the Feed shown again within the poll reads at the poll's turn, not at once

  function read() {
    if (closed) return Promise.resolve();
    if (flight) return flight;
    readAt = now();
    store.dispatch('deskFeedLoading');
    const current = attempt(() => getJson(FEED))
      .then(data => {
        if (closed) return;
        if (data && data.ok === true && Array.isArray(data.items)) store.dispatch('deskFeedLoaded', { data, at: now(), take: atTop() === true });
        else store.dispatch('deskFeedFailed', { at: now(), message: typeof data?.error === 'string' ? data.error : said('desk.feed.notFeed') });
      }, err => { if (!closed) store.dispatch('deskFeedFailed', { at: now(), message: messageOf(err) }); })
      .finally(() => { if (flight === current) flight = null; });
    flight = current;
    return current;
  }
  function arm(ms = DESK_FEED_POLL_MS) {
    timer = schedule(() => { timer = null; if (closed || !shown) return; arm(); void read(); }, ms);
  }
  function stop() {
    if (timer !== null) { cancelTimer(timer); timer = null; }
  }

  return {
    /** The Feed on screen in a visible tab, or not: read at once on showing, then every DESK_FEED_POLL_MS until it hides. */
    show(on) {
      if (closed) return;
      const next = Boolean(on);
      if (next === shown) return;
      shown = next;
      if (!shown) { stop(); return; }
      const since = readAt === null ? Infinity : now() - readAt;
      if (since < DESK_FEED_POLL_MS) { arm(DESK_FEED_POLL_MS - since); return; }
      arm();
      void read();
    },
    /** Earlier: the page of items before the oldest held t (an instant is never split, so asking before it repeats nothing). */
    earlier() {
      if (closed || earlierFlight) return Promise.resolve();
      const items = store.get().deskPage.feed.items;
      if (items.length === 0) return Promise.resolve();
      const oldest = items.reduce((m, it) => Math.min(m, Date.parse(it.t)), Infinity);
      const before = encodeURIComponent(new Date(oldest).toISOString());
      store.dispatch('deskFeedEarlierLoading');
      const current = attempt(() => getJson(`${FEED}?before=${before}&limit=${FEED_LIMIT}`))
        .then(data => {
          if (closed) return;
          if (data && data.ok === true && Array.isArray(data.items)) store.dispatch('deskFeedEarlierLoaded', { data });
          else store.dispatch('deskFeedEarlierFailed', { message: typeof data?.error === 'string' ? data.error : said('desk.feed.notFeed') });
        }, err => { if (!closed) store.dispatch('deskFeedEarlierFailed', { message: messageOf(err) }); })
        .finally(() => { if (earlierFlight === current) earlierFlight = null; });
      earlierFlight = current;
      return current;
    },
    dispose() {
      closed = true;
      shown = false;
      stop();
    },
  };
}
