// face/client/js/host/desk-feed-items.js — the Desk Feed's held items (desk-feed plan 3 Task 1): which items of a
// GET /data/desk/feed answer the page can hold, how a later answer merges into what is held (a new item later than the
// newest shown waits behind the pill; a page beyond a gap waits whole and replaces what is shown), Earlier's older items, the unseen mark. Pure: no DOM, no words, no store.

export const FEED_LIMIT = 40;

const MEDIA = '/data/desk/media/';
const PICTURE_ID = /^[0-9a-f]{32}$/;

const ms = s => (typeof s === 'string' ? Date.parse(s) : NaN);

export function pictureSrc(id) {
  return typeof id === 'string' && PICTURE_ID.test(id) ? MEDIA + id : null;
}

const wellFormed = it => {
  if (!it || typeof it !== 'object') return false;
  if (typeof it.id !== 'string' || it.id === '') return false;
  if (!Number.isFinite(ms(it.t)) || !Number.isFinite(ms(it.updatedAt))) return false;
  if (it.kind === 'alert') return Array.isArray(it.alerts) && it.alerts.length > 0;
  if (it.kind === 'report') return !!it.routine && typeof it.routine === 'object';
  return false;
};

// t descending, ties by id ascending
const order = (a, b) => ms(b.t) - ms(a.t) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function feedItemsOf(answer) {
  const items = Array.isArray(answer?.items) ? answer.items : [];
  return items.filter(wellFormed).sort(order);
}

export function mergeFeed(feed, answer, { take = false } = {}) {
  const fresh = feedItemsOf(answer);
  const byId = new Map(fresh.map(it => [it.id, it]));
  const shown = feed?.items ?? [];
  const waiting = feed?.arrived ?? [];
  const nothingShown = shown.length === 0;
  const latestShown = shown.reduce((m, it) => Math.max(m, ms(it.t)), -Infinity);
  // a page never splits an instant, so with more behind it the window runs down to its oldest item's t
  const floor = answer?.hasMore === true && fresh.length > 0 ? ms(fresh[fresh.length - 1].t) : -Infinity;
  const refresh = list => list.flatMap(it => (ms(it.t) >= floor ? (byId.has(it.id) ? [byId.get(it.id)] : []) : [it]));

  // a gap: more lies behind the fresh page and its floor is above every item shown, so items between the two may never have
  // been read. The held run cannot be proven contiguous with the page: the page waits whole (any earlier waiting page with it),
  // and taking it replaces what is shown (`reset`: Earlier then continues from the page's own floor)
  if (!nothingShown && fresh.length > 0 && floor > latestShown) {
    if (take) return { items: fresh, arrived: [], gap: false, reset: true };
    return { items: shown, arrived: fresh, gap: true };
  }

  const items = refresh(shown);
  let arrived = refresh(waiting);
  const held = new Set([...shown, ...waiting].map(it => it.id));
  for (const it of fresh) {
    if (held.has(it.id)) continue;
    if (nothingShown || ms(it.t) <= latestShown) items.push(it);
    else arrived.push(it);
  }
  if (take || nothingShown) { items.push(...arrived); arrived = []; }
  return { items: items.sort(order), arrived: arrived.sort(order), gap: false };
}

export function appendEarlier(items, answer) {
  const have = new Set(items.map(it => it.id));
  const older = feedItemsOf(answer).filter(it => !have.has(it.id));
  return [...items, ...older].sort(order);
}

// the arrivals shown; across a gap (mergeFeed) they replace what was shown, `reset` saying so
export function takeArrived(feed) {
  if (feed.gap === true) return { items: [...feed.arrived].sort(order), arrived: [], gap: false, reset: true };
  return { items: [...feed.items, ...feed.arrived].sort(order), arrived: [], gap: false };
}

export function latestUpdate(items) {
  let best = null;
  for (const it of items) if (best === null || ms(it.updatedAt) > ms(best)) best = it.updatedAt;
  return best;
}

export function isUnseen(item, mark, cleared = {}) {
  if (mark == null || !Number.isFinite(ms(mark))) return false;
  const up = ms(item.updatedAt);
  if (!(up > ms(mark))) return false;
  const c = cleared?.[item.id];
  return c == null || !(ms(c) >= up);
}

// a card's pictures in the order its source rows count them: a news card's from its story's sources (the rows it draws), an
// alert card's from its reason's, a report's from its own
export function picturesOf(item) {
  const news = item.kind === 'alert' && item.news !== null && typeof item.news === 'object' && !Array.isArray(item.news);
  const sources = news ? item.news.sources : item.kind === 'alert' ? item.reason?.sources : item.sources;
  const out = [];
  for (const s of Array.isArray(sources) ? sources : []) {
    const src = pictureSrc(s?.picture);
    if (src) out.push({ src, caption: s.title ? `${s.outlet} · ${s.title}` : s.outlet });
  }
  return out;
}
