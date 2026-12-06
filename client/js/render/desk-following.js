// face/client/js/render/desk-following.js — the Desk's Following list (followed-news plan 3 Task 10, spec 2026-12-04 §5.14, the
// approved mockups): the sources head - the bus's sources counted by state, pressed open to each source's state and reason; a
// word before the bus's first read, its reason in the warn tone while it is down -; the lines above the rows (the follows read
// failed, the store that cannot be read, the Account's holdings, the Market's names, the news ledger); Nothing is followed
// yet. once a read says so; every name the news step judges as a row - the follows first with Stop (asked once more, a refusal
// one line under it), then the rule's, the holdings' and the levels' with where they come from - and the market-wide row; the
// foot saying names are followed from Messages. No add box. The words are host/follow-view.js's and the table's; every text
// from the store, the status or the Market is drawn escaped, as it came.
import { esc, attrs } from '../html.js';
import { t, th, tn, rawHtml, sayOf } from '../i18n/words.js';
import { icon } from '../icons.js';
import { followingViewOf } from '../host/follow-view.js';

const chip = (tone, text) => `<span class="chip ${tone}">${esc(text)}</span>`;
const warnLine = text => `<p class="fw-warn">${esc(text)}</p>`;

// the head: a pill, a key while there are sources to open (pressed while open), its chevron turning
function head(h) {
  const tone = h.state === 'down' ? ' warn' : '';
  const words = `<span class="fw-k">${th('desk.following.sources')}</span><span class="dk-n">${esc(h.line)}</span>`;
  if (!h.rows.length) return `<span class="pill fw-head${tone}">${words}</span>`;
  return `<button type="button" class="pill fw-head${tone}${h.open ? ' pressed' : ''}" data-action="dkSources" aria-expanded="${h.open}">${words}${icon('chevDown', 14, 2.2)}</button>`;
}

// opened: each source's name, its state's chip and its reason, in the bus's order
const sourcesBox = rows => `<div class="fw-sources">${rows.map(r =>
  `<span class="fw-src">${esc(r.name)}</span>${chip(r.tone, r.word)}<span class="fw-why">${esc(r.reason)}</span>`).join('')}</div>`;

// a story sent: its New York time and its line; a dash for none
const lastLine = last => `<div class="fw-last"><span class="fw-time">${esc(last?.time || '—')}</span>${last ? `<span>${esc(last.line)}</span>` : ''}</div>`;

// a name's row: its label and listing word, what it is matched by (the warning beside it), its last story; Stop for a follow, or
// where it comes from; Stop asked once more, or a refusal, under it
function row(r) {
  const kind = r.kind ? `<span class="fd-kind">${esc(r.kind)}</span>` : '';
  const warn = r.warn ? `<span class="chip warn">${icon('warn', 12, 2.2)}${th('desk.following.noChinese')}</span>` : ''; // words-order: an icon before its word
  const names = r.names.length || warn ? `<div class="fw-t"><span class="fw-names">${esc(r.names.join(' · '))}</span>${warn}</div>` : '';
  const stop = () => attrs({
    type: 'button', class: 'btn-sm', 'data-action': 'dkFollowStop', 'data-id': r.id, 'aria-label': t('desk.following.stopLabel', { name: r.label }), disabled: r.busy,
  });
  const side = r.stop ? `<button${stop()}>${th('desk.following.stop')}</button>` : r.from ? chip('grey', r.from) : '';
  const ask = r.asking && !r.busy ? `<div class="dk-ask" role="alert"><strong>${th('desk.following.stopAsk', { name: r.label })}</strong><span class="confirm">` +
    `<button type="button" class="btn-danger" data-action="dkFollowStopYes" data-id="${esc(r.id)}">${th('desk.following.stop')}</button>` +
    `<button type="button" class="btn-sm" data-action="dkFollowStopNo">${th('desk.following.keep')}</button></span></div>` : '';
  const refusal = r.said ? `<p class="dk-said" role="status">${esc(sayOf(r.said))}</p>` : '';
  return `<article class="dk-rt"><div class="dk-rt-top"><div class="fw-b"><div class="fw-t"><strong class="fw-name">${esc(r.label)}</strong>${kind}</div>` +
    `${names}${lastLine(r.last)}</div>${side}</div>${ask}${refusal}</article>`;
}

// market-wide: on or off in the listing word's place, its last story
const marketRow = m => `<article class="dk-rt"><div class="dk-rt-top"><div class="fw-b"><div class="fw-t"><strong class="fw-name">${th('desk.following.market')}</strong>` +
  `${m.on ? chip('up', t('desk.following.on')) : chip('grey', t('desk.following.off'))}</div>${lastLine(m.last)}</div></div></article>`;

/** The Following panel's inner HTML from state.deskPage (the follows read and the list's choices) and state.desk (the desk's
 *  status, its `news`), at `now` (ms). */
export function renderFollowing(state, now) {
  const p = state.deskPage;
  const view = followingViewOf(p.follows.data, state.desk?.data?.news, p, new Date(now).toISOString());
  const failed = p.follows.message ? `<p class="dk-dim">${esc(sayOf(p.follows.message))}</p>` : '';
  const messages = rawHtml(`<a href="#/messages">${th('nav.messages')}</a>`);
  const foot = `<p class="dk-dim">${th('desk.following.foot', { messages })}</p>`;
  if (!view) return `<div class="dk-following">${failed}${foot}</div>`;
  const h = view.sources;
  const e = view.error;
  const store = !e ? '' : warnLine(e.held > 0 ? tn('desk.following.unreadableHeld', e.held, { error: e.error }) : t('desk.following.unreadable', { error: e.error }));
  const lines = store + (view.holdings ? warnLine(t('desk.following.holdings', { reason: view.holdings })) : '') +
    (view.names ? warnLine(t('desk.following.names', { reason: view.names })) : '') + (view.ledger ? warnLine(t('desk.following.ledger', { error: view.ledger })) : '');
  const rows = [...view.rows.map(row), ...(view.market ? [marketRow(view.market)] : [])];
  return `<div class="dk-following">${h ? head(h) : ''}${h?.open ? sourcesBox(h.rows) : ''}${failed}${lines}` +
    `${view.none ? `<p class="fw-none">${th('desk.following.none')}</p>` : ''}${rows.length ? `<div class="dk-groups">${rows.join('')}</div>` : ''}${foot}</div>`;
}
