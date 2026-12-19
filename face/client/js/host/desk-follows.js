// face/client/js/host/desk-follows.js — the follows read and the follow card's two answers (followed-news plan 3 Task 9, spec
// 2026-12-04 §5.3b): GET /data/desk/follows (src/follow-routes.ts) into the store's deskPage slice, at once (unless read within
// the poll already) and every DESK_FOLLOWS_POLL_MS while the Desk or Messages, where the cards are, is on screen in a visible
// tab, one read in flight at a time, a failed read keeping what it had; and a card's answer on its proposal - Follow (or Stop)
// confirms it, Dismiss (or Keep) dismisses it - one at a time per proposal, its keys hidden from the click until the read
// after the answer settles, a refusal kept by the proposal's id (`limit` when the face follows forty names already, the
// route's own words for any other it worded, `failed` when it worded none: refusalOf) for the card to show, and the follows
// read again after it too, so a proposal settled elsewhere settles on the
// card. A follow card that arrives in a conversation (the store's, watched here) has the follows read again at once - the
// cards of one turn one read - and waits (`fpWait`) until a read taken after it answers: the read on screen may predate its
// proposal, and a card is never called Closed by it (Task 9 fix round F1). And the Following list's Stop (Task 10): POST
// { id } to remove, then the follows and the desk's status (`readStatus`, host/desk.js) read again; one Stop of a follow in
// flight at a time; a refusal kept by the follow's id as the route words it. Nothing here touches the DOM.
import { said } from '../i18n/words.js';

export const DESK_FOLLOWS_POLL_MS = 15_000;

const FOLLOWS = '/data/desk/follows';
const CONFIRM = '/data/desk/follows/confirm';
const DISMISS = '/data/desk/follows/dismiss';
const REMOVE = '/data/desk/follows/remove';
const messageOf = err => (err instanceof Error ? err.said ?? err.message : err == null ? said('desk.requestFailed') : String(err));
// a call made now, at once, its throw a rejection
const attempt = fn => { try { return Promise.resolve(fn()); } catch (err) { return Promise.reject(err); } };
// a follow card's proposal id, or null for any other message
const cardOf = m => (m?.kind === 'follow' && typeof m.data?.proposal === 'string' && m.data.proposal !== '' ? m.data.proposal : null);
// the words a status line says when the route said none (app.js postJsonVia), compared and never drawn
const BARE_STATUS = /^HTTP \d+$/;

/** A card's refused answer as the slice keeps it, from the route's code - on the body getJson keeps, or as the code postJson
 *  throws with -: `limit` (a confirm's limit says `limit` alone); `{ words }`, the route's own sentence (the final review's I1:
 *  a second card for a name already followed, a proposal settled elsewhere, a store that cannot be read); `failed` when the
 *  route gave none - a bare status, its fixed 500, a request that never reached it. */
export function refusalOf(err) {
  const code = err?.body?.error ?? err?.code;
  if (code === 'limit') return 'limit';
  return typeof code === 'string' && code !== '' && !BARE_STATUS.test(code) && err?.status !== 500 ? { words: code } : 'failed';
}

/** The follow cards of `conversations` (the store's) not `known` yet, in order, each added to `known`. `walked` maps a
 *  conversation's id to its messages as last walked: one whose messages did not move is not walked again, and one the store no
 *  longer holds is forgotten, so the map holds no conversation's messages past its life in the store. */
export function cardsArrived(conversations, walked, known) {
  const fresh = [];
  const held = new Set();
  for (const conv of Array.isArray(conversations) ? conversations : []) {
    if (conv === null || typeof conv !== 'object') continue;
    held.add(conv.id);
    const messages = conv.messages;
    if (!Array.isArray(messages) || walked.get(conv.id) === messages) continue;
    walked.set(conv.id, messages);
    for (const m of messages) {
      const proposal = cardOf(m);
      if (proposal !== null && !known.has(proposal)) { known.add(proposal); fresh.push(proposal); }
    }
  }
  for (const id of [...walked.keys()]) if (!held.has(id)) walked.delete(id);
  return fresh;
}

export function startDeskFollows({ store, getJson, postJson, schedule, cancelTimer, now = Date.now, readStatus = () => Promise.resolve() }) {
  let closed = false;
  let shown = false;
  let timer = null;
  let flight = null;
  let owed = null;     // a read to start once the one in flight settles: everything asked meanwhile waits on it
  let readAt = null;   // when the last read was asked: a screen shown again within the poll reads at the poll's turn, not at once
  let reads = 0;       // the reads asked so far
  const arrived = new Map();   // a card's proposal -> the reads asked before it arrived, until a read asked after it answers

  function read() {
    if (closed) return Promise.resolve();
    if (flight) return flight;
    readAt = now();
    const seq = ++reads;
    const current = attempt(() => getJson(FOLLOWS))
      .then(data => {
        if (closed) return;
        if (data && data.ok === true) {
          const settled = [...arrived].filter(([, before]) => seq > before).map(([proposal]) => proposal);
          for (const proposal of settled) arrived.delete(proposal);
          store.dispatch('deskFollowsLoaded', { data, at: now(), ...(settled.length ? { settled } : {}) });
        } else store.dispatch('deskFollowsFailed', { at: now(), message: typeof data?.error === 'string' ? data.error : said('desk.requestFailed') });
      }, err => { if (!closed) store.dispatch('deskFollowsFailed', { at: now(), message: messageOf(err) }); })
      .finally(() => { if (flight === current) flight = null; });
    flight = current;
    return current;
  }
  // a read asked now: at once, or - one in flight was asked before - one more once it settles, shared by every ask meanwhile
  function reread() {
    if (closed) return Promise.resolve();
    if (!flight) return read();
    owed ??= flight.then(() => { owed = null; return read(); });
    return owed;
  }
  function arm(ms = DESK_FOLLOWS_POLL_MS) {
    timer = schedule(() => { timer = null; if (closed || !shown) return; arm(); void read(); }, ms);
  }
  function stop() {
    if (timer !== null) { cancelTimer(timer); timer = null; }
  }

  // the follow cards the conversations hold: one this host has not seen arrived - it waits for a read asked after it, and the
  // cards of one change are one read (cardsArrived: a conversation whose messages did not move is not walked again, one the
  // store dropped is forgotten)
  const known = new Set();
  const walked = new Map();   // a conversation's id -> its messages as last walked, while the store holds it
  function watch() {
    if (closed) return;
    const fresh = cardsArrived(store.get().conversations, walked, known);
    if (!fresh.length) return;
    for (const proposal of fresh) arrived.set(proposal, reads);
    store.dispatch('deskFollowCardsArrived', { proposals: fresh });
    void reread();
  }
  const unwatch = store.subscribe(watch);
  watch();

  // a card's answer on `proposal`, one at a time (a second click, or Dismiss after Follow, while one is in flight does nothing):
  // its keys hidden and its line cleared, the post, then the follows read again - after a refusal too - the keys back only once
  // that read settles
  const answering = new Set();
  const removing = new Set();   // the follows whose Stop is in flight
  function respond(proposal, path) {
    if (closed || typeof proposal !== 'string' || proposal === '' || answering.has(proposal)) return Promise.resolve();
    answering.add(proposal);
    store.dispatch('deskFollowProposalBusy', { proposal, busy: true });
    store.dispatch('deskFollowProposalSaid', { proposal, said: null });
    return attempt(() => postJson(path, { proposal })).then(() => (closed ? undefined : reread()), err => {
      if (closed) return undefined;
      store.dispatch('deskFollowProposalSaid', { proposal, said: refusalOf(err) });
      return reread();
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
    /** The Following list's Stop of follow `id` (asked once more on the page first): the question closed and the row's line
     *  cleared, the post, then the follows and the desk's status read again; a refusal is the route's words under the row,
     *  nothing read. A second Stop of `id` while one is in flight does nothing. */
    remove(id) {
      if (closed || typeof id !== 'string' || id === '' || removing.has(id)) return Promise.resolve();
      removing.add(id);
      store.dispatch('deskFollowAskOff');
      store.dispatch('deskFollowSaid', { id, message: null });
      store.dispatch('deskFollowBusy', { id, busy: true });
      return attempt(() => postJson(REMOVE, { id })).then(
        () => (closed ? undefined : Promise.all([reread(), attempt(readStatus).catch(() => {})])),
        err => { if (!closed) store.dispatch('deskFollowSaid', { id, message: messageOf(err) }); },
      ).finally(() => {
        removing.delete(id);
        if (!closed) store.dispatch('deskFollowBusy', { id, busy: false });
      });
    },
    dispose() {
      closed = true;
      shown = false;
      stop();
      unwatch();
    },
  };
}
