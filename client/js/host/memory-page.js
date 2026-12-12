// face/client/js/host/memory-page.js — the Memory panel's reads (memory screen plan Task 2; strategies-in-memory plan 1
// Task 5): the open tab's read and the waiting read, whose proposals the Waiting tab counts, into the store's memoryPage
// slice, at once and every MEMORY_POLL_MS while the panel is on screen in a visible tab; on Waiting the tab's read is the
// count's, read once a tick, and on Strategies the count's is the only one (its list is host/desk-strategies.js's). A tab's name is
// its read's name. One read of a path in flight at a time; a failed read keeps the data it had, with the route's words and its
// why when it gave one. The decisions read carries the symbol and the decision before which it reads that the slice holds,
// each only when set, and is read again when either changes. Nothing here touches the DOM, and nothing is read before the
// screen shows.
import { said } from '../i18n/words.js';
import { MEMORY_TABS } from '../router.js';

export const MEMORY_POLL_MS = 20_000;
export const PATH_OF_READ = Object.freeze({ lessons: '/data/memory/lessons', decisions: '/data/memory/decisions', waiting: '/data/memory/review', health: '/data/memory/status' });

// a refusal's words: the route's own (`{ ok: false, error }` riding on the throw), else the throw's
const messageOf = err => {
  const words = err?.body?.error;
  if (typeof words === 'string' && words !== '') return words;
  return err instanceof Error ? err.said ?? err.message : said('memory.page.notRead');
};
// the memory's own sentence a refusal carries (`{ ok: false, error, why }`), or null
const whyOf = body => (typeof body?.why === 'string' && body.why !== '' ? body.why : null);
// a call made now, at once, its throw a rejection
const attempt = fn => { try { return Promise.resolve(fn()); } catch (err) { return Promise.reject(err); } };
// the reads a tab polls: its own and the waiting read; one read on Waiting, and on Strategies, which reads no memory of its
// own (host/desk-strategies.js reads its list), the waiting read alone, for the count
const readsOf = tab => (tab === 'waiting' || tab === 'strategies' ? ['waiting'] : [tab, 'waiting']);

export function startMemoryPage({ store, getJson, schedule, cancelTimer, now = Date.now }) {
  let closed = false;
  let shown = false;
  let tab = null;
  let timer = null;
  const flights = new Map();   // a read's name -> its answer in flight
  const again = new Set();     // the reads asked again while in flight, read once more when they answer
  let decisionsAsked = null;   // the path the last decisions read asked

  const slot = key => { const v = store.get().memoryPage?.[key]; return typeof v === 'string' ? v : ''; };
  // the decisions' path: the symbol and the decision before which they are read, each only when set
  function decisionsPath() {
    const query = [['symbol', slot('symbol')], ['before', slot('before')]].filter(([, v]) => v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`);
    return query.length ? `${PATH_OF_READ.decisions}?${query.join('&')}` : PATH_OF_READ.decisions;
  }
  const pathOf = name => (name === 'decisions' ? decisionsPath() : PATH_OF_READ[name]);

  function read(name) {
    if (closed || !Object.hasOwn(PATH_OF_READ, name)) return Promise.resolve();
    const out = flights.get(name);
    if (out) return out;
    const path = pathOf(name);
    if (name === 'decisions') decisionsAsked = path;
    store.dispatch('memoryPageLoading', { read: name });
    const current = attempt(() => getJson(path))
      .then(data => {
        if (closed) return;
        if (data && data.ok === true) store.dispatch('memoryPageLoaded', { read: name, data, at: now() });
        else store.dispatch('memoryPageFailed', { read: name, at: now(), message: typeof data?.error === 'string' && data.error !== '' ? data.error : said('memory.page.notRead'), why: whyOf(data) });
      }, err => { if (!closed) store.dispatch('memoryPageFailed', { read: name, at: now(), message: messageOf(err), why: whyOf(err?.body) }); })
      .finally(() => {
        if (flights.get(name) === current) flights.delete(name);
        if (again.delete(name) && shown && !closed) void read(name);
      });
    flights.set(name, current);
    return current;
  }
  function arm() {
    timer = schedule(() => {
      timer = null;
      if (closed || !shown) return;
      arm();
      for (const name of readsOf(tab)) void read(name);
    }, MEMORY_POLL_MS);
  }
  function stop() {
    if (timer !== null) { cancelTimer(timer); timer = null; }
  }
  function reread(name) {
    if (closed || !shown || !Object.hasOwn(PATH_OF_READ, name)) return Promise.resolve();
    const out = flights.get(name);
    if (out) { again.add(name); return out; }
    return read(name);
  }

  return {
    /** The screen on screen in a visible tab on `next`, or not: the tab's reads at once on showing it, then every
     *  MEMORY_POLL_MS until it hides or another tab shows; the decisions read again when their symbol or window changed. */
    show(on, next) {
      if (closed) return;
      if (!on) {
        shown = false;
        stop();
        return;
      }
      const want = MEMORY_TABS.includes(next) ? next : MEMORY_TABS[0];
      if (shown && want === tab) {
        if (tab === 'decisions' && decisionsPath() !== decisionsAsked) void reread('decisions');
        return;
      }
      shown = true;
      tab = want;
      stop();
      arm();
      for (const name of readsOf(tab)) void read(name);
    },
    /** One read asked now, while the screen shows: once more after the one in flight answers. */
    reread,
    dispose() {
      closed = true;
      shown = false;
      stop();
    },
  };
}
