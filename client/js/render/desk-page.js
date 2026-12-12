// face/client/js/render/desk-page.js — the Desk page (#/desk, spec 2026-11-23 §6.1, desk-feed plan 3 Task 5): no head bar - a
// hidden h1 and, in the 76 px top row, the switch: Feed with its badge (the dotted cards and the arrivals waiting), Routines
// with its count, Following with its follows' count (followed-news plan 3 Task 10: render/desk-following.js) and Memory last
// (strategies-in-memory plan 1 Task 6), with none; under it the notice line (host/desk-page-view.js deskNoticeOf: the desk off,
// paused, muted, its watch stopped, no prices, its status unavailable), then the tab's panel: the Feed (render/desk-feed.js),
// Following, Routines (desk-page
// plan 2 Task 7: the cap's line, each routine's row with its switch, opened to its instruction, when it runs, its run history,
// Test, Edit with gravit and Delete; then the standing orders as read-only rows, made in a terminal; the foot saying where
// routines are created and that each run's report lands in the Feed) or Memory (render/memory-page.js renderMemoryPanel). The
// tab is the route's id (R1). A strategy's record (#/desk/memory/strategy/<name>) is a page of its own, with no switch
// (render/strategy-record.js). Every text from the ledgers is drawn escaped, as
// written; the words are host/desk-page-view.js's and the table's.
import { esc } from '../html.js';
import { t, th, tn, rawHtml, sayOf } from '../i18n/words.js';
import { routinesViewOf, deskNoticeOf, routineCountOf } from '../host/desk-page-view.js';
import { feedBadgeOf } from '../host/desk-feed-view.js';
import { scheduledOf } from '../host/rail-view.js';
import { followCountOf } from '../host/follow-view.js';
import { renderFeed } from './desk-feed.js';
import { renderFollowing } from './desk-following.js';
import { renderMemoryPanel } from './memory-page.js';
import { renderStrategyRecord } from './strategy-record.js';
import { DESK_TABS, isMemoryRoute } from '../router.js';

const chip = (tone, text, dot = false) => `<span class="chip ${tone}">${dot ? '<span class="status-dot"></span>' : ''}${esc(text)}</span>`;
const dim = text => `<p class="dk-dim">${esc(text)}</p>`;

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

// one position of the switch: a tab whose content is the one panel; Feed's badge, Routines' count, after its name
const tab = (id, selected, label, extra) => `<button type="button" role="tab" class="dk-tab" id="dk-tab-${id}" aria-selected="${selected}" aria-controls="dk-panel" ` +
  `data-action="deskTab" data-value="${id}">${label}${extra}</button>`;

function notice(n) {
  if (!n) return '';
  return `<p class="dk-notice" role="status">${n.lead ? `<strong>${esc(n.lead)}</strong> ` : ''}<span>${esc(n.text)}</span>${n.hint ? ` <span class="dk-dim">${esc(n.hint)}</span>` : ''}</p>`;
}

/** The Desk screen at `now` (ms): the hidden h1 and the switch in the top row, the notice line, then the position's panel - the
 *  Feed (`#/desk`), Routines (`#/desk/routines`), Following (`#/desk/following`, followed-news plan 3 Task 10) or Memory
 *  (`#/desk/memory[/<tab>]`); a strategy's record (`#/desk/memory/strategy/<name>`) is drawn whole by
 *  render/strategy-record.js instead. The Feed's badge counts its dotted cards and the arrivals waiting, also from the other
 *  positions; Routines counts its routines and Following its follows while there are any; Memory carries no count. The status
 *  not read yet draws no notice, its failure Desk status unavailable with its sentence (kept until a read answers); the panel
 *  stands either way. */
export function renderDeskScreen(state, now) {
  const route = state.route ?? {};
  if (isMemoryRoute(route) && typeof route.strategy === 'string' && route.strategy !== '') return renderStrategyRecord(state, now);
  const on = route.screen === 'desk' && DESK_TABS.includes(route.id) ? route.id : 'feed';
  const badge = feedBadgeOf(state.deskPage.feed, { onFeed: on === 'feed', seen: state.feedSeen ?? null });
  const count = n => (n > 0 ? `<span class="dk-count">${n}</span>` : '');
  const tabs = `<div class="dk-tabs" role="tablist" aria-label="${th('desk.page.title')}">` +
    tab('feed', on === 'feed', th('desk.feed.title'), badge > 0 ? `<span class="dk-badge"><span aria-hidden="true">${badge}</span><span class="sr-only">${esc(tn('desk.feed.newCount', badge))}</span></span>` : '') +
    tab('routines', on === 'routines', th('desk.routines.title'), count(routineCountOf(state.deskPage.routines.data))) +
    tab('following', on === 'following', th('desk.following.title'), count(followCountOf(state.deskPage.follows.data))) +
    tab('memory', on === 'memory', th('memory.page.title'), '') + '</div>';
  const head = `<header class="head dk-head"><h1 class="sr-only">${th('desk.page.title')}</h1>${tabs}</header>`;
  const d = state.desk;
  const body = on === 'routines' ? routines(state, now) : on === 'following' ? renderFollowing(state, now)
    : on === 'memory' ? renderMemoryPanel(state, now) : renderFeed(state, now);
  const panel = `<section class="dk-panel" id="dk-panel" role="tabpanel" aria-labelledby="dk-tab-${on}">${body}</section>`;
  return `<main class="main dk">${head}<div class="dk-body">${notice(deskNoticeOf(d.data, d.message, new Date(now).toISOString()))}${panel}</div></main>`;
}
