// face/client/js/host/desk.js — the desk status' impure half (plan 2026-11-01-desk-p3-watch Task 11): /data/desk/status into the
// store's desk slice, at once (unless read within the poll already) and every DESK_POLL_MS while Markets is on screen in a
// visible tab — any tab of it, or a market's page, as startMarkets's own show — so the level marks on the rows stay fresh — and
// while the Desk is, for its notice line; one read in flight at a time. The page writes nothing to the desk: pausing and
// resuming are a terminal's and the phone's (desk-feed plan 3 R12; POST /data/desk/pause stays, loopback-reachable, with no caller
// in the page: the phone's /pause goes through the bridge). Nothing here touches the DOM.
import { DESK_POLL_MS } from './desk-view.js';
import { said } from '../i18n/words.js';

const STATUS = '/data/desk/status';
const messageOf = err => (err instanceof Error ? err.said ?? err.message : err == null ? said('desk.requestFailed') : String(err));
// a call made now, at once — the read is asked as Markets shows, not a turn later — its throw a rejection
const attempt = fn => { try { return Promise.resolve(fn()); } catch (err) { return Promise.reject(err); } };

export function startDesk({ store, getJson, schedule, cancelTimer, now = Date.now }) {
  let closed = false;
  let shown = false;
  let timer = null;
  let flight = null;
  let readAt = null;   // when the last read was asked: a Markets shown again within the poll reads at the poll's turn, not at once

  function read() {
    if (closed) return Promise.resolve();
    if (flight) return flight;
    readAt = now();
    store.dispatch('deskLoading');
    const current = attempt(() => getJson(STATUS))
      .then(data => {
        if (closed) return;
        if (data && data.ok === true) store.dispatch('deskLoaded', { data, at: now() });
        else store.dispatch('deskFailed', { at: now(), message: typeof data?.error === 'string' ? data.error : said('desk.notStatus') });
      }, err => { if (!closed) store.dispatch('deskFailed', { at: now(), message: messageOf(err) }); })
      .finally(() => { if (flight === current) flight = null; });
    flight = current;
    return current;
  }
  function arm(ms = DESK_POLL_MS) {
    timer = schedule(() => { timer = null; if (closed || !shown) return; arm(); void read(); }, ms);
  }
  function stop() {
    if (timer !== null) { cancelTimer(timer); timer = null; }
  }

  return {
    /** Markets on screen in a visible tab, or not: the status is read at once on showing, then every DESK_POLL_MS until it hides. */
    show(on) {
      if (closed) return;
      const next = Boolean(on);
      if (next === shown) return;
      shown = next;
      if (!shown) { stop(); return; }
      // hidden and shown again within the poll (a tab hidden a moment, Markets left and re-entered): the read waits for the
      // poll's turn, so the status is read at once on entering and every DESK_POLL_MS after, never twice in one
      const since = readAt === null ? Infinity : now() - readAt;
      if (since < DESK_POLL_MS) { arm(DESK_POLL_MS - since); return; }
      arm();
      void read();
    },
    /** The status read now, one read in flight at a time: after an act on the page that changes what it says (the Following
     *  list's Stop, host/desk-follows.js). */
    read() {
      return read();
    },
    dispose() {
      closed = true;
      shown = false;
      stop();
    },
  };
}
