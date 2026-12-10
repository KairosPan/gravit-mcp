// face/client/js/render/side.js — the second level beside Messages (one-entry plan 2 Task 6): the search box, a gravit row
// (the one conversation), a History row (every other session, host/rail-view.js historyOf) and the strategies, each a row
// to its record on the Desk with its status word as status.yaml gives it (never current: the record is the Desk's). It stands
// beside Messages, a task and History; on a narrow window it folds behind its disclosure.
import { esc, attrs, cls } from '../html.js';
import { t, th } from '../i18n/words.js';
import { icon } from '../icons.js';
import { unreadOf } from '../host/sessions.js';
import { historyOf, strategiesOf, channelLabel } from '../host/rail-view.js';
import { recordHref } from '../host/strategies-view.js';
import { HOST_NAME } from '../wire/speaker.js';
// the search box and its results moved to the right column (strategies-in-memory plan 2 Task 1); this panel goes in Task 2
import { searchBox, results } from './column.js';

// the screens the side panel stands beside
export const SIDE_SCREENS = new Set(['messages', 'task', 'history']);

// a row: a link with its title and, after it, a note (History's count, a strategy's status word); the current one marked
function row(href, title, current, { dot = '', note = '' } = {}) {
  return `<a${attrs({ class: cls('row', current && 'current'), 'aria-current': current ? 'page' : null, href })}>${dot}` +
    `<span class="row-body"><span class="row-top"><span class="row-title">${esc(title)}</span>${note !== '' ? `<span class="row-note">${esc(note)}</span>` : ''}</span></span></a>`;
}

function rows(state) {
  const { screen } = state.route;
  const record = state.conversations.find(c => c.id === state.tasks?.conversation);
  const gravit = row('#/messages', HOST_NAME, screen === 'messages', { dot: `<span class="${cls('dot', record && unreadOf(record) && 'on')}"></span>` });
  const history = row('#/history', t('history.title'), screen === 'history', { note: String(historyOf(state).length) });
  const strategies = strategiesOf(state);
  const head = strategies.length ? `<div class="grp-head"><span class="grp-name">${th('list.strategies')}</span></div>` : '';
  const each = strategies.map(ch => row(recordHref(ch.name), channelLabel(ch), false,
    { note: typeof ch.status === 'string' ? ch.status : '' })).join('');
  return `<div class="rail-rows">${gravit}${history}${head}${each}</div>`;
}

// the side panel: its head with the narrow window's disclosure, the search box, then the rows — or, while a query stands, its
// results in their place
export function renderSide(state, now, { mac = true } = {}) {
  if (!SIDE_SCREENS.has(state.route.screen)) return '';
  const query = state.search?.query ?? '';
  const opened = !!state.listOpen;
  return `<aside class="list" data-list-open="${opened}" aria-label="${th('list.title')}"><div class="list-head"><h2 class="list-title">${th('list.title')}</h2>` +
    `<button type="button" id="list-toggle" class="list-toggle" data-action="toggleList" aria-expanded="${opened}" aria-controls="conversation-list-body" aria-label="${opened ? th('list.hide') : th('list.show')}">${icon('chevDown', 18, 2.2)}</button>` +
    `</div><div class="list-body" id="conversation-list-body">${searchBox(query, mac)}${query.trim() !== '' ? results(state, now) : rows(state)}</div></aside>`;
}
