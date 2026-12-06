// face/client/js/render/desk-feed.js — the Desk's Feed panel (desk-feed plan 3 Task 4, spec 2026-11-23 §6.2–§6.6): the filters,
// the pill over the arrivals, each day's cards (an alert's: head, rows, headline, basis, read-through chip, source rows, keys,
// More opened; a news card's (followed-news plan 4 Task 11): head, row, the story's line, the late line, the brief's first line,
// the update rows, source rows, keys, More opened; a report's: name, headline, sources, its body through the markdown renderer
// and the earlier runs), Earlier and the empty, loading and failed lines. The words are host/desk-feed-view.js's and the
// table's. Every text from the wire is drawn escaped, as written, in either language; a link is an <a> only where the view
// gives an href, a picture an <img> only from /data/desk/media/<id>. The panel's inner HTML: the Desk screen puts it in its column.
import { esc, attrs } from '../html.js';
import { t, th } from '../i18n/words.js';
import { icon } from '../icons.js';
import { boxShown } from '../host/sessions.js';
import { feedViewOf } from '../host/desk-feed-view.js';
import { markdownHtml } from './markdown.js';

const line = (cls, text) => `<p class="fd-line ${cls}">${esc(text)}</p>`;

function filters(chips) {
  return `<div class="fd-filters" role="group" aria-label="${esc(t('desk.feed.filter'))}">${chips.map(c =>
    `<button type="button" class="pill${c.on ? ' pressed' : ''}" data-action="feedFilter" data-value="${esc(c.id)}" aria-pressed="${c.on}">${esc(c.label)} <span class="dk-n">${c.count}</span></button>`).join('')}</div>`;
}

const pill = text => `<div class="fd-pill-row"><button type="button" class="fd-pill" data-action="feedTake">${esc(text)}</button></div>`;

const wentWord = w => `<span class="fd-went ${esc(w.tone)}">${esc(w.text)}</span>`;

function alertRow(r) {
  const sym = r.href ? `<a class="fd-sym" href="${esc(r.href)}">${esc(r.symbol)}</a>` : `<span class="fd-sym">${esc(r.symbol)}</span>`;
  const move = r.move ? `<span class="fd-move ${r.move.dir}">${esc(r.move.text)}</span>` : r.mark ? `<span class="fd-mark">${esc(r.mark)}</span>` : '';
  const price = r.price ? `<span class="fd-price">${esc(r.price)}</span>` : '';
  const session = r.session ? `<span class="fd-session">${esc(r.session)}</span>` : '';
  const went = r.went ? wentWord(r.went) : '';
  const cause = r.cause ? `<span class="fd-cause">${esc(r.cause)}</span>` : '';
  return `<div class="fd-row">${sym}${move}${price}${session}${went}${cause}</div>`;
}

function sourceRow(s, id) {
  const shot = s.picture
    ? `<button type="button" class="fd-shot" data-action="feedPicture" data-id="${esc(id)}" data-index="${s.picture.index}" aria-label="${esc(s.picture.label)}">` +
      `<img src="${esc(s.picture.src)}" alt="${esc(s.picture.alt)}" loading="lazy"></button>` : '';
  const title = s.title ? `<span class="fd-src-title">${esc(s.title)}</span>` : '';
  if (!s.href) return `<div class="fd-source">${shot}<span class="fd-src-text"><span class="fd-src-meta">${esc(s.meta)}</span>${title}</span></div>`;
  const host = s.host ? `<span class="fd-src-host">${esc(s.host)}${icon('outward', 12, 2.2)}</span>` : '';
  return `<div class="fd-source">${shot}<a class="fd-src" href="${esc(s.href)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(s.label)}">` +
    `<span class="fd-src-meta">${esc(s.meta)}</span>${title}${host}</a></div>`;
}

function sourcesPart(card) {
  const { rows, more } = card.sources;
  if (rows.length === 0) return '';
  const key = more ? `<button type="button" class="fd-src-more" data-action="feedSources" data-id="${esc(card.id)}" aria-expanded="${more.expanded}">${esc(more.label)}</button>` : '';
  return `<div class="fd-sources"><span class="fd-label">${esc(t('desk.feed.sources'))}</span>${rows.map(r => sourceRow(r, card.id)).join('')}${key}</div>`;
}

// a card's keys: Ask gravit where the box stands, More (none for a news card whose More holds nothing), the extras
function keys(card, extra) {
  const ask = card.ask ? `<button type="button" class="fd-ask" data-action="feedAsk" data-id="${esc(card.id)}">${esc(t('gbox.ask'))}</button>` : '';
  const more = card.more === null ? ''
    : `<button type="button" class="fd-key" data-action="feedMore" data-id="${esc(card.id)}" aria-expanded="${card.open}">${esc(card.open ? t('desk.feed.less') : t('desk.feed.more'))}</button>`;
  return `<div class="fd-keys">${ask}${more}${extra}</div>`;
}

const readBlock = rt => `<div class="fd-rt"><span class="fd-label">${esc(t('desk.feed.readThrough'))}</span>` +
  `${rt.verdict ? `<p class="fd-rt-line">${esc(rt.verdict)}</p>` : ''}${rt.logic ? `<p class="fd-rt-line">${esc(rt.logic)}</p>` : ''}</div>`;

function alertMore(c) {
  const text = c.more.text ? `<div class="fd-text">${esc(c.more.text)}</div>` : '';
  const rt = c.readThrough ? readBlock(c.readThrough) : '';
  const session = c.more.session ? `<a class="fd-link" href="${esc(c.more.session)}">${th('desk.news.session')}</a>` : '';
  const foot = [...c.more.rules.map(r => `<span>${esc(r)}</span>`), c.more.pages ? `<span>${esc(c.more.pages)}</span>` : ''].join('');
  const cut = c.more.cut ? `<p class="fd-cut">${esc(c.more.cut)}</p>` : '';
  return `<div class="fd-more">${text}${rt}${foot || session ? `<div class="fd-foot">${foot}${session}</div>` : ''}${cut}</div>`;
}

function alertCard(c) {
  const dot = c.unseen ? '<span class="fd-dot" aria-hidden="true"></span><span class="sr-only">' + esc(t('desk.feed.unseen')) + '</span>' : '';
  const head = `<div class="fd-head">${dot}<span class="fd-kind">${esc(c.kindWord)}</span><span class="fd-time">${esc(c.time)}</span>${c.went.map(wentWord).join('')}</div>`;
  const lead = c.checking ? `<p class="fd-checking">${esc(t('desk.feed.checking'))}</p>`
    : c.outcome ? `<p class="fd-outcome">${esc(c.outcome)}</p>`
    : c.headline ? `<p class="fd-headline">${esc(c.headline)}</p>` : '';
  const basis = c.basis ? `<p class="fd-basis">${esc(c.basis)}</p>` : '';
  // the read-through chip stands under an answer; every other outcome keeps it in More (R6)
  const chip = c.readThrough && c.headline !== null ? `<span class="chip grey fd-rt-chip">${esc(c.readThrough.chip)}</span>` : '';
  const folded = c.folded ? `<p class="fd-fold">${esc(c.folded)}</p>` : '';
  const charts = c.charts.map(ch => `<a class="fd-key" href="${esc(ch.href)}">${esc(ch.label)}</a>`).join('');
  const moreBody = c.open ? alertMore(c) : '';
  return `<article class="fd-card" data-id="${esc(c.id)}">${head}${c.rows.map(alertRow).join('')}${lead}${basis}${chip}${folded}${sourcesPart(c)}${keys(c, charts)}${moreBody}</article>`;
}

// a news card's More: the brief after its first line, its own sources part where it wrote it (before the face's invitation) -
// its head as written, then a source a line, the line a link where it has one -, pages read and its session, the cut's words
function newsMore(c) {
  const m = c.more;
  const sources = m.sources ? [m.sources.head ? esc(m.sources.head) : '', ...m.sources.lines.map(s => (s.href
    ? `<a class="fd-link" href="${esc(s.href)}" target="_blank" rel="noopener noreferrer">${esc(s.text)}</a>` : esc(s.text)))] : [];
  const lines = [m.text ? esc(m.text) : '', ...sources, m.invite ? esc(m.invite) : ''].filter(Boolean);
  const text = lines.length ? `<div class="fd-text">${lines.join('\n')}</div>` : '';
  const session = m.session ? `<a class="fd-link" href="${esc(m.session)}">${th('desk.news.session')}</a>` : '';
  const pages = m.pages ? `<span>${esc(m.pages)}</span>` : '';
  const cut = m.cut ? `<p class="fd-cut">${esc(m.cut)}</p>` : '';
  return `<div class="fd-more">${text}${pages || session ? `<div class="fd-foot">${pages}${session}</div>` : ''}${cut}</div>`;
}

const updateRow = u => `<div class="fd-update"><span class="fd-kind">${esc(t('desk.feed.update'))}</span><span class="fd-time">${esc(u.time)}</span>` +
  `<span class="fd-update-line">${esc(u.line)}</span>${wentWord(u.went)}</div>`;

function newsCard(c) {
  const dot = c.unseen ? '<span class="fd-dot" aria-hidden="true"></span><span class="sr-only">' + esc(t('desk.feed.unseen')) + '</span>' : '';
  const head = `<div class="fd-head">${dot}<span class="fd-kind">${esc(c.kindWord)}</span><span class="fd-time">${esc(c.time)}</span>${c.went.map(wentWord).join('')}</div>`;
  const sym = c.href ? `<a class="fd-sym" href="${esc(c.href)}">${esc(c.symbol)}</a>` : `<span class="fd-sym">${esc(c.symbol)}</span>`;
  const mark = c.unjudged ? `<span class="chip grey fd-unjudged">${esc(t('desk.feed.unjudged'))}</span>` : c.head ? `<span class="fd-news-head">${esc(c.head)}</span>` : '';
  const price = c.price ? `<span class="fd-price">${esc(c.price)}</span>` : '';
  const line = c.line ? `<p class="fd-news-line">${esc(c.line)}</p>` : '';
  const late = c.late ? `<p class="fd-late">${esc(c.late)}</p>` : '';
  const lead = c.briefing ? `<p class="fd-checking">${esc(t('desk.feed.briefing'))}</p>`
    : c.outcome ? `<p class="fd-outcome">${esc(c.outcome)}</p>`
    : c.headline ? `<p class="fd-headline">${esc(c.headline)}</p>` : '';
  const charts = c.charts.map(ch => `<a class="fd-key" href="${esc(ch.href)}">${esc(ch.label)}</a>`).join('');
  return `<article class="fd-card fd-news" data-id="${esc(c.id)}">${head}<div class="fd-row">${sym}${mark}${price}</div>${line}${late}${lead}` +
    `${c.updates.map(updateRow).join('')}${sourcesPart(c)}${keys(c, charts)}${c.open && c.more ? newsMore(c) : ''}</article>`;
}

function reportCard(c) {
  const dot = c.unseen ? '<span class="fd-dot" aria-hidden="true"></span><span class="sr-only">' + esc(t('desk.feed.unseen')) + '</span>' : '';
  const head = `<div class="fd-head">${dot}<span class="fd-kind">${esc(c.kindWord)}</span><span class="fd-time">${esc(c.time)}</span>` +
    `<span class="fd-name">${esc(c.name)}</span><span class="fd-runs">${esc(c.runs)}</span></div>`;
  const body = c.open
    ? `<div class="fd-more"><div class="fd-body">${markdownHtml(c.body)}</div>` +
      (c.earlier.length ? `<div class="fd-earlier-runs"><span class="fd-label">${esc(t('desk.feed.earlierRuns'))}</span>${c.earlier.map(e =>
        `<div class="fd-run"><span class="fd-time">${esc(e.time)}</span><span class="fd-run-h">${esc(e.headline)}</span></div>`).join('')}</div>` : '') + '</div>' : '';
  return `<article class="fd-card" data-id="${esc(c.id)}">${head}<p class="fd-headline">${esc(c.headline)}</p>${sourcesPart(c)}${keys(c, '')}${body}</article>`;
}

/** The Feed panel's inner HTML from state.deskPage.feed, state.feedSeen, the route and whether the gravit box stands. */
export function renderFeed(state, now) { // eslint-disable-line no-unused-vars
  const route = state.route ?? {};
  const onFeed = route.screen === 'desk' && route.id == null;
  const view = feedViewOf(state.deskPage.feed, { onFeed, seen: state.feedSeen ?? null, ask: boxShown(state) });
  if (view.status === 'loading') return line('dim', t('common.loading'));
  if (view.status === 'failed') return `${line('warn', t('desk.feed.unavailable'))}${view.failure ? line('dim', view.failure) : ''}`;
  const failure = view.failure ? line('warn', view.failure) : '';
  const days = view.days.map(d => `<section class="fd-dayblock"><h2 class="fd-day">${esc(d.head)}</h2>${d.cards.map(c => (c.kind === 'report' ? reportCard(c) : c.kind === 'news' ? newsCard(c) : alertCard(c))).join('')}</section>`).join('');
  const empty = view.empty ? line('dim', t('desk.feed.empty')) : '';
  let earlier = '';
  if (view.earlier) {
    const e = view.earlier;
    earlier = `<div class="fd-earlier-row"><button type="button" class="btn-sm fd-earlier" data-action="feedEarlier"${attrs({ disabled: e.busy })}>${esc(e.busy ? t('common.loading') : t('desk.news.earlier'))}</button>${e.failure ? line('warn', e.failure) : ''}</div>`;
  }
  return `${view.pill ? pill(view.pill) : ''}${filters(view.chips)}${failure}${days}${empty}${earlier}`;
}
