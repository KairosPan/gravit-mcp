// face/client/js/host/desk-follows.js — the follows read and the follow card's two answers (followed-news plan 3 Task 9, spec
// 2026-12-04 §5.3b): GET /data/desk/follows (src/follow-routes.ts) into the store's deskPage slice, at once (unless read within
// the poll already) and every DESK_FOLLOWS_POLL_MS while the Desk or Messages, where the cards are, is on screen in a visible
// tab, one read in flight at a time, a failed read keeping what it had; and a card's answer on its proposal - Follow (or Stop)
// confirms it, Dismiss (or Keep) dismisses it - one at a time per proposal, its keys hidden from the click until the read
// after the answer settles, a refusal kept by the proposal's id (`limit` when the face follows forty names already, `failed`
// for any other) for the card to word. Nothing here touches the DOM.
import { said } from '../i18n/words.js';

export const DESK_FOLLOWS_POLL_MS = 15_000;

const FOLLOWS = '/data/desk/follows';
const CONFIRM = '/data/desk/follows/confirm';
const DISMISS = '/data/desk/follows/dismiss';
const messageOf = err => (err instanceof Error ? err.said ?? err.message : err == null ? said('desk.requestFailed') : String(err));
// a call made now, at once, its throw a rejection
const attempt = fn => { try { return Promise.resolve(fn()); } catch (err) { return Promise.reject(err); } };

export function startDeskFollows({ store, getJson, postJson, schedule, cancelTimer, now = Date.now }) {
  let closed = false;
  let shown = false;
  let timer = null;
  let flight = null;
  let readAt = null;   // when the last read was asked: a screen shown again within the poll reads at the poll's turn, not at once

  function read() {
    if (closed) return Promise.resolve();
    if (flight) return flight;
    readAt = now();
    const current = attempt(() => getJson(FOLLOWS))
      .then(data => {
        if (closed) return;
        if (data && data.ok === true) store.dispatch('deskFollowsLoaded', { data, at: now() });
        else store.dispatch('deskFollowsFailed', { at: now(), message: typeof data?.error === 'string' ? data.error : said('desk.requestFailed') });
      }, err => { if (!closed) store.dispatch('deskFollowsFailed', { at: now(), message: messageOf(err) }); })
      .finally(() => { if (flight === current) flight = null; });
    flight = current;
    return current;
  }
  // a read asked after an answer: one already in flight was asked before it, so a fresh one follows it
  const reread = () => (flight ? flight.then(read) : read());
  function arm(ms = DESK_FOLLOWS_POLL_MS) {
    timer = schedule(() => { timer = null; if (closed || !shown) return; arm(); void read(); }, ms);
  }
  function stop() {
    if (timer !== null) { cancelTimer(timer); timer = null; }
  }

  // a card's answer on `proposal`, one at a time (a second click, or Dismiss after Follow, while one is in flight does nothing):
  // its keys hidden and its line cleared, the post, then the follows read again, the keys back only once that read settles
  const answering = new Set();
  function respond(proposal, path) {
    if (closed || typeof proposal !== 'string' || proposal === '' || answering.has(proposal)) return Promise.resolve();
    answering.add(proposal);
    store.dispatch('deskFollowProposalBusy', { proposal, busy: true });
    store.dispatch('deskFollowProposalSaid', { proposal, said: null });
    return attempt(() => postJson(path, { proposal })).then(() => (closed ? undefined : reread()), err => {
      if (closed) return undefined;
      // the route's code, on the body getJson keeps or as the code postJson throws with: a confirm's limit says `limit` alone
      const code = err?.body?.error ?? err?.code;
      store.dispatch('deskFollowProposalSaid', { proposal, said: code === 'limit' ? 'limit' : 'failed' });
      return undefined;
    }).finally(() => {
      answering.delete(proposal);
      if (!closed) store.dispatch('deskFollowProposalBusy', { proposal, busy: false });
    });
  }

  return {
    /** The Desk or Messages on screen in a visible tab, or not: the follows are read at once on showing, then every
     *  DESK_FOLLOWS_POLL_MS. */
    show(on) {
      if (closed) return;
      const next = Boolean(on);
      if (next === shown) return;
      shown = next;
      if (!shown) { stop(); return; }
      const since = readAt === null ? Infinity : now() - readAt;
      if (since < DESK_FOLLOWS_POLL_MS) { arm(DESK_FOLLOWS_POLL_MS - since); return; }
      arm();
      void read();
    },
    /** A follow card's Follow (or a removal's Stop): POST { proposal } to confirm, then the follows read again, the card
     *  settling on that read. */
    confirm(proposal) {
      return respond(proposal, CONFIRM);
    },
    /** A follow card's Dismiss (or a removal's Keep): POST { proposal } to dismiss, then the follows read again. */
    dismiss(proposal) {
      return respond(proposal, DISMISS);
    },
    dispose() {
      closed = true;
      shown = false;
      stop();
    },
  };
}
