// face/client/js/render/desk-page.js — the Desk page (#/desk, spec 2026-11-23 §6.1, desk-feed plan 3 Task 5): no head bar - a
// hidden h1 and, in the 76 px top row, the switch: Feed with its badge (the dotted cards and the arrivals waiting) and Routines
// with its count; under it the notice line (host/desk-page-view.js deskNoticeOf: the desk off, paused, muted, its watch
// stopped, no prices, its status unavailable), then the tab's panel: the Feed (render/desk-feed.js) or Routines (desk-page
// plan 2 Task 7: the cap's line, each routine's row with its switch, opened to its instruction, when it runs, its run history,
// Test, Edit with gravit and Delete; then the standing orders as read-only rows, made in a terminal; the foot saying where
// routines are created and that each run's report lands in the Feed). The tab is the route's id (R1). News's parts below are
// kept, uncalled, until the plan's Task 9 deletes them. Every text from the ledgers is drawn escaped, as written; the words
// are host/desk-page-view.js's and the table's.
import { esc } from '../html.js';
import { t, th, tn, thn, rawHtml, sayOf } from '../i18n/words.js';
import { newsViewOf, moveOf, rowWordsOf, nthWord, ruleRowOf, alertTime, reportId, routinesViewOf, deskNoticeOf, routineCountOf } from '../host/desk-page-view.js';
import { feedBadgeOf } from '../host/desk-feed-view.js';
import { scheduledOf } from '../host/rail-view.js';
import { etWhen } from '../host/desk-view.js';
import { renderFeed } from './desk-feed.js';

const chip = (tone, text, dot = false) => `<span class="chip ${tone}">${dot ? '<span class="status-dot"></span>' : ''}${esc(text)}</span>`;
const dim = text => `<p class="dk-dim">${esc(text)}</p>`;

// ---- News

function sourceName(id) {
  switch (id) {
    case 'quotes': return t('desk.source.quotes');
    case 'headlines': return t('desk.source.headlines');
    case 'filings': return t('desk.source.filings');
    default: return null;
  }
}
function sourceChip(s) {
  const source = sourceName(s.id);
  if (source === null) return '';
  if (s.state === 'ok') return chip('ok', source);
  if (s.state === 'off') return chip('grey', t('desk.source.off', { source }));
  return chip('warn', typeof s.reason === 'string' && s.reason !== '' ? t('desk.source.down', { source, reason: s.reason }) : source);
}
const sources = list => `<div class="dk-row">${list.map(sourceChip).join('')}${chip('grey', t('desk.source.flows'))}${chip('grey', t('desk.source.social'))}` +
  `<a class="dk-link" href="#/discover">${th('desk.source.connect')}</a></div>`;
const calendar = () => `<div class="dk-part"><span class="dk-sub">${th('desk.news.calendar')}</span>${dim(t('desk.news.noCalendar'))}</div>`;
const filterKeys = chips => `<div class="dk-row" role="group" aria-label="${th('desk.news.filter')}">${chips.map(c =>
  `<button type="button" class="pill${c.on ? ' pressed' : ''}" data-action="dkFilter" data-value="${esc(c.id)}" aria-pressed="${c.on}">${esc(c.label)} <span class="dk-n">${c.count}</span></button>`).join('')}</div>`;

// an alert's move in the up or down colour, else its label (a level's, a filing's)
const moveChip = a => { const m = moveOf(a); return m ? chip(m.dir, m.text) : chip('grey', a.label); };
const wordsOf = a => rowWordsOf(a).map(w => `<span class="dk-word ${w.tone}">${esc(w.text)}</span>`).join('');

function earlierRow(a) {
  const m = moveOf(a);
  const move = m ? `<span class="dk-move ${m.dir}">${esc(m.text)}</span>` : `<span class="dk-move">${esc(a.label)}</span>`;
  // a reason with no headline draws no note: the row's words keep to its right
  const headline = a.reason?.headline ? `<span class="dk-note">${esc(a.reason.headline)}</span>` : '';
  return `<div class="dk-early"><span class="dk-time">${esc(alertTime(a))}</span>${move}${headline}${wordsOf(a)}</div>`;
}

function group(g, today) {
  const a = g.latest;
  const r = a.reason && typeof a.reason === 'object' ? a.reason : null;
  const words = wordsOf(a);
  const top = `<div class="dk-top"><div class="dk-row"><span class="dk-sym">${esc(g.symbol)}</span>${moveChip(a)}` +
    `<span class="dk-dim">${esc(t('desk.et', { time: alertTime(a) }))}</span><span class="dk-dim">${esc(nthWord(a.nth, today))}</span></div>${words ? `<div class="dk-row">${words}</div>` : ''}</div>`;
  const headline = r && r.headline ? `<p class="dk-headline">${esc(r.headline)}</p>` : '';
  const toggle = r ? `<button type="button" class="btn-sm" data-action="dkToggle" data-id="${esc(a.id)}" aria-expanded="${g.open}">${g.open ? th('desk.news.hide') : th('desk.news.details')}</button>` : '';
  const meta = r ? `<div class="dk-top"><div class="dk-row dk-dim">${r.label ? `<span>${esc(r.label)}</span>` : ''}<span>${thn('desk.news.pages', Number(r.pages) || 0)}</span></div>${toggle}</div>` : '';
  const session = r && r.sessionId ? `<a class="dk-link" href="#/history/${esc(encodeURIComponent(r.sessionId))}">${th('desk.news.session')}</a>` : '';
  const detail = r && g.open ? `<div class="dk-detail"><pre class="dk-reason">${esc(r.text)}</pre>${session}</div>` : '';
  const earlier = g.earlier.length ? `<div class="dk-part"><span class="dk-sub">${today ? th('desk.news.earlierToday') : th('desk.news.earlier')}</span>${g.earlier.map(earlierRow).join('')}</div>` : '';
  return `<article class="dk-group">${top}${headline}${meta}${detail}${earlier}</article>`;
}

// a routine's reports: its latest report's headline with Details opening its body as a reason's is opened, the earlier ones
// one row each - every word the model's, escaped
function reportGroup(g, now) {
  const r = g.latest;
  const toggle = `<button type="button" class="btn-sm" data-action="dkToggle" data-id="${esc(reportId(r))}" aria-expanded="${g.open}">${g.open ? th('desk.news.hide') : th('desk.news.details')}</button>`;
  const top = `<div class="dk-top"><div class="dk-row"><strong>${esc(g.name)}</strong><span class="dk-dim">${esc(t('desk.et', { time: etWhen(r.t, now) }))}</span></div>${toggle}</div>`;
  const headline = `<p class="dk-headline">${esc(r.headline)}</p>`;
  const detail = g.open ? `<div class="dk-detail"><pre class="dk-reason">${esc(r.body)}</pre></div>` : '';
  const earlier = g.earlier.length ? `<div class="dk-part"><span class="dk-sub">${th('desk.news.earlier')}</span>${g.earlier.map(e =>
    `<div class="dk-early"><span class="dk-time">${esc(etWhen(e.t, now))}</span><span class="dk-note">${esc(e.headline)}</span></div>`).join('')}</div>` : '';
  return `<article class="dk-group">${top}${headline}${detail}${earlier}</article>`;
}
const reportsPart = (view, now) => (view.reports.length
  ? `<div class="dk-part"><span class="dk-sub">${th('desk.news.reports')}</span><div class="dk-groups">${view.reports.map(g => reportGroup(g, now)).join('')}</div></div>` : '');

function rulesFold(view) {
  const key = `<button type="button" class="dk-fold" data-action="dkRules" aria-expanded="${view.rulesOpen}"><span>${th('desk.news.rules', { n: view.rules.length })}</span>` +
    `<span class="dk-dim">${view.rulesOpen ? th('desk.news.hide') : th('desk.news.details')}</span></button>`;
  if (!view.rulesOpen) return key;
  const rows = view.rules.map(rule => ruleRowOf(rule, view.today)).map(r => `<div class="dk-rule"><span><strong>${esc(r.names)}</strong> <span class="dk-dim">${esc(r.what)}</span></span><span class="dk-dim">${esc(r.today)}</span></div>`);
  return `${key}<div class="dk-rules">${rows.join('')}<div class="dk-rule"><span>${th('desk.news.levels', { n: view.levels })}</span></div></div>`;
}

function news(state, now) {
  const p = state.deskPage;
  const view = newsViewOf(p.data, p);
  const head = `<div class="dk-col-head"><h2>${th('desk.news.title')}</h2><span class="dk-dim">${th('desk.news.caption')}</span>` +
    `${view && !view.today ? chip('grey', t('desk.news.dayOf', { date: view.date })) : ''}</div>`;
  // the last failure's sentence stays said over the news kept until a read answers; with none kept, News waits or is unavailable
  const failed = p.message ? dim(sayOf(p.message)) : '';
  if (!view) return `<section class="dk-col" aria-label="${th('desk.news.title')}">${head}${failed}${dim(p.message ? t('desk.page.unavailable') : t('common.loading'))}</section>`;
  const groups = view.groups.length ? `<div class="dk-groups">${view.groups.map(g => group(g, view.today)).join('')}</div>`
    : view.chips[0].count === 0 ? dim(t('desk.news.none')) : '';
  return `<section class="dk-col" aria-label="${th('desk.news.title')}">${head}${failed}${sources(view.sources)}${calendar()}${filterKeys(view.chips)}${groups}${reportsPart(view, now)}${rulesFold(view)}</section>`;
}

// ---- Routines

// a routine's switch: a 44 by 26 track and its knob, pressed to turn it the other way
const routineSwitch = r => `<button type="button" role="switch" class="dk-switch" aria-checked="${r.on}" aria-label="${r.on ? th('desk.routines.switchOff', { name: r.name }) : th('desk.routines.switchOn', { name: r.name })}" ` +
  `data-action="dkSwitch" data-id="${esc(r.id)}" data-value="${!r.on}"><span class="dk-knob" aria-hidden="true"></span></button>`;

// a run of the history: its time ("Test" beside a test's), its status, its note, the link to its session
function runRow(u) {
  const test = u.test ? chip('grey', t('desk.routines.test')) : '';
  const note = u.note ? `<span class="dk-note">${esc(u.note)}</span>` : '';
  const session = u.sessionId ? `<a class="dk-link" href="#/history/${esc(encodeURIComponent(u.sessionId))}">${th('desk.news.session')}</a>` : '';
  return `<div class="dk-run"><span class="dk-run-t">${esc(u.time)}</span>${test}${chip(u.tone, u.status)}${note}${session}</div>`;
}

function routineOpened(r) {
  const part = (head, body) => `<div class="dk-part"><span class="dk-sub">${head}</span>${body}</div>`;
  const runs = r.runs.length ? r.runs.map(runRow).join('') : dim(t('desk.routines.noRuns'));
  const test = `<button type="button" class="btn-sm" data-action="dkTest" data-id="${esc(r.id)}"${r.busy ? ' disabled' : ''}>${r.busy ? th('desk.routines.running') : th('desk.routines.test')}</button>`;
  const edit = `<button type="button" class="btn-sm" data-action="dkEdit" data-text="${esc(t('desk.routines.editText', { name: r.name }))}">${th('desk.routines.edit')}</button>`;
  const del = `<button type="button" class="btn-danger" data-action="dkDelete" data-id="${esc(r.id)}">${th('desk.routines.delete')}</button>`;
  const ask = r.asking ? `<div class="dk-ask" role="alert"><strong>${th('desk.routines.deleteAsk')}</strong><span class="confirm">` +
    `<button type="button" class="btn-danger" data-action="dkDeleteYes" data-id="${esc(r.id)}">${th('desk.routines.deleteYes')}</button>` +
    `<button type="button" class="btn-sm" data-action="dkDeleteNo">${th('common.cancel')}</button></span></div>` : '';
  return `<div class="dk-detail">${part(th('desk.routines.instruction'), `<p class="dk-text">${esc(r.instruction)}</p>`)}` +
    `${part(th('desk.routines.when'), `<p class="dk-text">${esc(r.schedule)}</p>`)}${part(th('desk.routines.history'), runs)}<div class="btn-row">${test}${edit}${del}</div>${ask}</div>`;
}

// a routine's row: the name and its when line (or Paused) opening it, its switch; a refused act's line under it; opened, its parts
function routineRow(r) {
  const key = `<button type="button" class="dk-rt-key" data-action="dkRoutine" data-id="${esc(r.id)}" aria-expanded="${r.open}"><strong>${esc(r.name)}</strong><span class="dk-dim">${esc(r.when)}</span></button>`;
  const refused = r.said ? `<p class="dk-said" role="status">${esc(sayOf(r.said))}</p>` : '';
  return `<article class="dk-rt"><div class="dk-rt-top">${key}${routineSwitch(r)}</div>${refused}${r.open ? routineOpened(r) : ''}</article>`;
}

// the Routines panel: the cap's line (and the spent one), a read's failure, the routines - or the store's one line when it
// cannot be read - then the standing orders' read-only rows; No routines yet. only with neither, once a read has answered;
// then the foot. No head of its own: the tab names it (R12)
function routines(state, now) {
  const p = state.deskPage;
  const view = routinesViewOf(p.routines.data, p, new Date(now).toISOString());
  const standing = scheduledOf(state, now).map(({ scheduled: o, status }) => `<article class="dk-routine"><div class="dk-routine-b"><strong>${esc(o.order)}</strong><span class="dk-dim">${esc(status)}</span></div>${chip('grey', t('desk.chip.terminal'))}</article>`);
  const rows = [...(view ? view.rows.map(routineRow) : []), ...standing];
  const cap = view ? `${dim(view.cap.line)}${view.cap.spent ? `<p class="dk-spent">${th('desk.routines.capSpent')}</p>` : ''}` : '';
  const failed = p.routines.message ? dim(sayOf(p.routines.message)) : '';
  const error = view?.error ? dim(t('desk.routines.unreadable', { error: view.error })) : '';
  const messages = rawHtml(`<a href="#/messages">${th('nav.messages')}</a>`);
  return `<div class="dk-routines">${cap}${failed}${error}${rows.length ? `<div class="dk-groups">${rows.join('')}</div>` : view?.error || p.routines.status !== 'ready' ? '' : `<p>${th('desk.routines.none')}</p>`}` +
    `<p class="dk-dim">${th('desk.routines.foot', { messages })}</p></div>`;
}

// ---- The frame

// one half of the switch: a tab whose content is the one panel; Feed's badge, Routines' count, after its name
const tab = (id, selected, label, extra) => `<button type="button" role="tab" class="dk-tab" id="dk-tab-${id}" aria-selected="${selected}" aria-controls="dk-panel" ` +
  `data-action="deskTab" data-value="${id}">${label}${extra}</button>`;

function notice(n) {
  if (!n) return '';
  return `<p class="dk-notice" role="status">${n.lead ? `<strong>${esc(n.lead)}</strong> ` : ''}<span>${esc(n.text)}</span>${n.hint ? ` <span class="dk-dim">${esc(n.hint)}</span>` : ''}</p>`;
}

/** The Desk screen at `now` (ms): the hidden h1 and the switch in the top row, the notice line, then the tab's panel - the Feed
 *  (`#/desk`) or Routines (`#/desk/routines`). The Feed's badge counts its dotted cards and the arrivals waiting, also from
 *  Routines; Routines counts its routines while there are any. The status not read yet draws no notice, its failure Desk status
 *  unavailable with its sentence (kept until a read answers); the panel stands either way. */
export function renderDeskScreen(state, now) {
  const route = state.route ?? {};
  const onRoutines = route.screen === 'desk' && route.id === 'routines';
  const badge = feedBadgeOf(state.deskPage.feed, { onFeed: !onRoutines, seen: state.feedSeen ?? null });
  const count = routineCountOf(state.deskPage.routines.data);
  const tabs = `<div class="dk-tabs" role="tablist" aria-label="${th('desk.page.title')}">` +
    tab('feed', !onRoutines, th('desk.feed.title'), badge > 0 ? `<span class="dk-badge"><span aria-hidden="true">${badge}</span><span class="sr-only">${esc(tn('desk.feed.newCount', badge))}</span></span>` : '') +
    tab('routines', onRoutines, th('desk.routines.title'), count > 0 ? `<span class="dk-count">${count}</span>` : '') + '</div>';
  const head = `<header class="head dk-head"><h1 class="sr-only">${th('desk.page.title')}</h1>${tabs}</header>`;
  const d = state.desk;
  const panel = `<section class="dk-panel" id="dk-panel" role="tabpanel" aria-labelledby="dk-tab-${onRoutines ? 'routines' : 'feed'}">` +
    `${onRoutines ? routines(state, now) : renderFeed(state, now)}</section>`;
  return `<main class="main dk">${head}<div class="dk-body">${notice(deskNoticeOf(d.data, d.message, new Date(now).toISOString()))}${panel}</div></main>`;
}
