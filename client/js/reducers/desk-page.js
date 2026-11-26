// face/client/js/reducers/desk-page.js — the Desk page (host/desk-news.js): /data/desk/news as it last answered, when, and the
// sentence of the last failure — a failed read keeps the news it had, as the desk's status does — and the page's own choices:
// the symbol filter, the rows opened by id, the watch rules unfolded. And the Routines column (host/desk-routines.js, plan 2
// Task 7): /data/desk/routines as it last answered under `routines`, a failed read keeping the routines it had; the routine
// row opened (`rOpen`), the one asked to delete (`rAsk`), the acts under way by id (`rBusy`: `test`) and a refused act's line
// by id (`rSaid`); and a routine card's refused answer by its proposal's id (`pSaid`: `limit` or `failed`, plan 3 Task 3)
// and its answer in flight (`pBusy`), its keys hidden meanwhile. And the Feed (host/desk-feed.js, desk-feed plan 3 Task 2):
// `deskPage.feed` holds the items shown, the arrivals waiting behind the pill, Earlier's state, the filter, the cards opened
// and their sources unfolded by id, this visit's seen mark and the dots cleared by id; the mark itself is `state.feedSeen`
import { mergeFeed, appendEarlier, takeArrived, latestUpdate, picturesOf } from '../host/desk-feed-items.js';

const deskPage = (s, patch) => ({ ...s, deskPage: { ...s.deskPage, ...patch } });
const feedOf = (s, patch) => deskPage(s, { feed: { ...s.deskPage.feed, ...patch } });
const later = (a, b) => (a == null ? b ?? null : b == null ? a : Date.parse(b) > Date.parse(a) ? b : a);
// an item held (shown or waiting) by id, for its updatedAt
const heldItem = (f, id) => f.items.find(it => it.id === id) ?? f.arrived.find(it => it.id === id);
const clearedAt = (f, id) => { const it = heldItem(f, id); return it ? { ...f.cleared, [id]: it.updatedAt } : f.cleared; };
const isId = id => typeof id === 'string' && id !== '';
// a map by id with `id` set to `value`, or without it for null
const keyed = (map, id, value) => {
  const { [id]: _gone, ...rest } = map;
  return value == null ? rest : { ...rest, [id]: value };
};

// a Feed lightbox follows its card: the card as the poll holds it, the picture by its place among the card's now; a card or a
// picture that is gone closes it
function mendLightbox(s) {
  const held = s.lightbox?.feed;
  if (!held) return s;
  const f = s.deskPage.feed;
  const fresh = f.items.find(it => it.id === held.item.id) ?? f.arrived.find(it => it.id === held.item.id);
  const was = picturesOf(held.item)[held.index]?.src;
  const index = fresh ? picturesOf(fresh).findIndex(p => p.src === was) : -1;
  if (index < 0) return { ...s, lightbox: null };
  return { ...s, lightbox: { feed: { item: fresh, index } } };
}

export const reducers = {
  deskFeedLoading: s => feedOf(s, { status: 'loading' }),
  deskFeedLoaded: (s, { data, at, take = false } = {}) => {
    const f = s.deskPage.feed;
    const merged = mergeFeed(f, data, { take });
    const next = feedOf(s, { ...merged, status: 'ready', at, message: null, more: f.paged ? f.more : data?.hasMore === true });
    return mendLightbox(next);
  },
  deskFeedFailed: (s, { at, message = null } = {}) => feedOf(s, { status: 'error', at, message }),
  deskFeedEarlierLoading: s => feedOf(s, { earlier: { status: 'loading', message: null } }),
  deskFeedEarlierLoaded: (s, { data } = {}) => feedOf(s, {
    earlier: { status: 'idle', message: null }, items: appendEarlier(s.deskPage.feed.items, data), more: data?.hasMore === true, paged: true,
  }),
  deskFeedEarlierFailed: (s, { message = null } = {}) => feedOf(s, { earlier: { status: 'error', message } }),
  deskFeedTake: (s, { all = false } = {}) => feedOf(s, { ...takeArrived(s.deskPage.feed), ...(all === true ? { filter: 'all' } : {}) }),
  deskFeedFilter: (s, { value } = {}) => feedOf(s, { filter: typeof value === 'string' && value !== '' ? value : 'all' }),
  deskFeedMore: (s, { id } = {}) => {
    if (!isId(id)) return s;
    const f = s.deskPage.feed;
    const opening = !f.open[id];
    return feedOf(s, { open: { ...f.open, [id]: opening }, ...(opening ? { cleared: clearedAt(f, id) } : {}) });
  },
  deskFeedSources: (s, { id } = {}) => (isId(id) ? feedOf(s, { sources: { ...s.deskPage.feed.sources, [id]: !s.deskPage.feed.sources[id] } }) : s),
  deskFeedSeen: (s, { id } = {}) => (isId(id) ? feedOf(s, { cleared: clearedAt(s.deskPage.feed, id) }) : s),
  // the Feed shown (a visit): this visit's mark is the saved one, its cleared dots are forgotten, what waited is shown
  deskFeedVisit: s => feedOf(s, { mark: s.feedSeen, cleared: {}, ...takeArrived(s.deskPage.feed) }),
  // the Feed left: the saved mark moves to the latest updatedAt among the items shown, never back
  deskFeedLeave: s => {
    const mark = later(s.feedSeen, latestUpdate(s.deskPage.feed.items));
    return { ...feedOf(s, { mark }), feedSeen: mark };
  },
  deskNewsLoading: s => deskPage(s, { status: 'loading' }),
  deskNewsLoaded: (s, { data, at } = {}) => deskPage(s, { status: 'ready', data, at, message: null }),
  deskNewsFailed: (s, { at, message = null } = {}) => deskPage(s, { status: 'error', at, message }),
  deskFilter: (s, { value } = {}) => deskPage(s, { filter: typeof value === 'string' && value !== '' ? value : 'all' }),
  deskToggle: (s, { id } = {}) => (typeof id === 'string' && id !== '' ? deskPage(s, { open: { ...s.deskPage.open, [id]: !s.deskPage.open[id] } }) : s),
  deskRules: s => deskPage(s, { rules: !s.deskPage.rules }),
  // a read that holds the routines drops the row open, the delete question, the acts under way and the lines of an id it no
  // longer holds; one whose store cannot be read says nothing of which are gone, and drops nothing
  deskRoutinesLoaded: (s, { data, at } = {}) => {
    const routines = { status: 'ready', data, at, message: null };
    if (!Array.isArray(data?.routines) || data?.load?.ok === false) return deskPage(s, { routines });
    const ids = new Set(data.routines.map(r => r?.id));
    const p = s.deskPage;
    const only = map => Object.fromEntries(Object.entries(map).filter(([id]) => ids.has(id)));
    return deskPage(s, {
      routines,
      rOpen: ids.has(p.rOpen) ? p.rOpen : '',
      rAsk: ids.has(p.rAsk) ? p.rAsk : '',
      rBusy: only(p.rBusy),
      rSaid: only(p.rSaid),
    });
  },
  deskRoutinesFailed: (s, { at, message = null } = {}) => deskPage(s, { routines: { ...s.deskPage.routines, status: 'error', at, message } }),
  deskRoutineBusy: (s, { id, what = null } = {}) => (isId(id) ? deskPage(s, { rBusy: keyed(s.deskPage.rBusy, id, what === 'test' ? 'test' : null) }) : s),
  deskRoutineSaid: (s, { id, message = null } = {}) => (isId(id) ? deskPage(s, { rSaid: keyed(s.deskPage.rSaid, id, message) }) : s),
  // a row opened, or closed when it is the one open; its delete question goes either way
  deskRoutineOpen: (s, { id } = {}) => (isId(id) ? deskPage(s, { rOpen: s.deskPage.rOpen === id ? '' : id, rAsk: '' }) : s),
  deskRoutineAsk: (s, { id } = {}) => (isId(id) ? deskPage(s, { rAsk: id }) : s),
  deskRoutineAskOff: s => deskPage(s, { rAsk: '' }),
  deskProposalBusy: (s, { proposal, busy = false } = {}) => (isId(proposal) ? deskPage(s, { pBusy: keyed(s.deskPage.pBusy ?? {}, proposal, busy === true ? true : null) }) : s),
  deskProposalSaid: (s, { proposal, said = null } = {}) => (isId(proposal)
    ? deskPage(s, { pSaid: keyed(s.deskPage.pSaid ?? {}, proposal, said === 'limit' || said === 'failed' ? said : null) }) : s),
};
