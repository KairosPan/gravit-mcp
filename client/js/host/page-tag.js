// The gravit box's page tag (plan 2, Task 1; spec 2026-11-16-gravit-box-design.md 6.7): the first line of a message sent from a
// box screen, naming the page the operator is on. It is English in every language — the router's contract reads it — and an
// id goes in only when the store knows it, never a display name; parseTag reads it back for the thread to draw in words.
import { boxShown } from './sessions.js';
import { isAccountKey } from './market-view.js';
import { itemById } from './discover-view.js';
import { MODULE_NAMES } from './modules-view.js';
import { isMemoryRoute } from '../router.js';
import { t } from '../i18n/words.js';

export const TAG_MAX = 120;
export const TAG_ID = /^[A-Za-z0-9:._\/-]{1,64}$/;

// Strategy is retired (no tag of it is written again) but kept so the tags of messages sent before still read back in words
const PAGES = ['Desk', 'Markets', 'Trade', 'Discover', 'Account', 'Strategy']; // en-kept: the tag's page names, read by the router's contract
const SCREEN_PAGE = { desk: PAGES[0], markets: PAGES[1], trade: PAGES[2], discover: PAGES[3], plugin: PAGES[3], module: PAGES[3], account: PAGES[4] };
const MEMORY_ID = 'memory'; // the Desk's Memory position in a tag
const RECORD_ID = 'strategy:'; // a record's id in a tag, before the strategy's name
const SIDES = ['buy', 'sell'];

const idOk = v => typeof v === 'string' && TAG_ID.test(v);
// a strategy's name the store knows: the record held answered connected for it, or the connected list has its card
function strategyKnown(state, name) {
  const rec = state.strategies?.record;
  if (rec?.name === name && rec.data?.connected === true) return true;
  const list = state.strategies?.list?.data;
  return list?.connected === true && Array.isArray(list.strategies) && list.strategies.some(c => c?.name === name);
}
const tagText = (page, id, at) => `[on screen · ${[page, id, at == null ? null : `at ${at}`].filter(x => x != null).join(' · ')}]`; // en-kept: the tag the router's contract reads

/** The tag for the screen the operator is on, or null where no box stands. */
export function pageTagOf(state) {
  if (!boxShown(state)) return null;
  const r = state.route;
  const page = SCREEN_PAGE[r.screen];
  if (!page) return null;
  let id = null;
  let at = null;
  if (isMemoryRoute(r)) {
    // a record's name the store knows tags the record; any other (not read yet, unknown, not a plain id) the Memory it is in
    const known = typeof r.strategy === 'string' && r.strategy !== '' && idOk(RECORD_ID + r.strategy) && strategyKnown(state, r.strategy);
    id = known ? RECORD_ID + r.strategy : MEMORY_ID;
  } else if (r.screen === 'markets') {
    if (isAccountKey(r.id) && idOk(r.id)) {
      id = r.id;
      if (r.id.startsWith('stock:') && idOk(r.event?.at)) at = r.event.at;
    }
  } else if (r.screen === 'trade') {
    const k = state.trade?.ticket;
    if (k && SIDES.includes(k.side) && isAccountKey(k.id) && idOk(k.id)) id = `${k.side} ${k.id}`;
  } else if (r.screen === 'plugin') {
    if (idOk(r.id) && itemById(state.discover, r.id)) id = r.id;
  } else if (r.screen === 'module') {
    if (idOk(r.id) && MODULE_NAMES.has(r.id)) id = r.id;
  } else if (r.screen === 'account') {
    if (idOk(r.tab)) id = r.tab;
  }
  const text = tagText(page, id, at);
  return text.length > TAG_MAX ? tagText(page, null, null) : text;
}

const TAG_LINE = /^\[on screen · (Desk|Markets|Trade|Discover|Account|Strategy)(?: · ([^\]·\n]+?))?(?: · at ([^\]·\n]+))?\]$/;

/** The tag a message opens with, and the text after its line; null for any other text. */
export function parseTag(text) {
  if (typeof text !== 'string') return null;
  const m = /^([^\r\n]*)\r?\n([\s\S]*)$/.exec(text);
  if (!m) return null;
  const g = TAG_LINE.exec(m[1]);
  if (!g) return null;
  return { tag: { page: g[1], id: g[2] ?? null, at: g[3] ?? null }, rest: m[2] };
}

/** The quote line a message carries after its tag (R10), and the words after it; null for text without one. */
export function parseQuote(text) {
  if (typeof text !== 'string') return null;
  const m = /^> ([^\r\n]*)\r?\n([\s\S]*)$/.exec(text);
  return m ? { quote: m[1], rest: m[2] } : null;
}

const shown = key => key.replace(/^[^:]*:/, '');
const screenWord = page => {
  const words = [t('nav.desk'), t('nav.markets'), t('nav.trade'), t('nav.discover'), t('nav.account'), t('gbox.page.strategy')]; // in PAGES' order
  return words[PAGES.indexOf(page)];
};
const sideWord = side => (side === 'sell' ? t('trade.sell') : t('trade.buy'));

/** The tag in the operator's language: the screen's word, then the id as shown, then the event date. */
export function tagWords(tag) {
  const parts = [screenWord(tag.page)];
  if (tag.id != null) {
    if (tag.page === PAGES[1]) parts.push(shown(tag.id));
    else if (tag.page === PAGES[2]) {
      const [side, ...key] = tag.id.split(' ');
      parts.push(key.length ? [sideWord(side), shown(key.join(' '))].join(' ') : tag.id); // words-order: a side word and a market code
    } else if (tag.page === PAGES[0] && tag.id === MEMORY_ID) parts.push(t('memory.page.title'));
    else if (tag.page === PAGES[0] && tag.id.startsWith(RECORD_ID)) parts.push(t('gbox.page.strategy'), tag.id.slice(RECORD_ID.length));
    else parts.push(tag.id);
  }
  if (tag.at != null) parts.push(tag.at);
  return parts.join(' · '); // words-order: a list of the page's parts
}
