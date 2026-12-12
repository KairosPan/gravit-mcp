// face/client/js/render/column.js — the right column beside Messages, a task's page and History (strategies-in-memory spec
// §5.7), top to bottom: the search box (#cq, its shortcut, title matches then the content phases); the tasks under way and
// done today (render/tasks.js), or, while a query stands, its results in their place; a History row pinned at the bottom
// with its count. No gravit row and no strategies group: a strategy's record is the Desk's. app.js draws it after <main>.
import { esc, attrs, cls } from '../html.js';
import { t, th, thn } from '../i18n/words.js';
import { icon } from '../icons.js';
import { shortcut, chordLabel } from '../keys.js';
import { rowTime } from '../time.js';
import { historyOf } from '../host/rail-view.js';
import { maskExcerpt } from '../mask.js';
import { titleMatches, mergeResults, highlightRuns, searchPhase, moreThanTwenty } from '../host/search-view.js';
import { tasksPartHtml } from './tasks.js';

// the screens the column stands beside
export const COLUMN_SCREENS = new Set(['messages', 'task', 'history']);

// the search box at the column's head (spec 2026-11-03 §5.1, P1): its words are the store's; the hint names the platform's
// key from the keys' table
export function searchBox(query, mac) {
  return `<div class="conv-search">${icon('search', 16, 2)}<input${attrs({ id: 'cq', type: 'search', autocomplete: 'off', placeholder: t('search.box'), 'aria-label': t('search.box'), 'data-action': 'convQuery', value: query })}>` +
    `<kbd class="conv-search-key">${esc(chordLabel(shortcut('searchConversations'), mac))}</kbd></div>`;
}

const SEARCH_LINE = {
  searching: () => th('search.searching'), empty: () => th('search.empty'), failed: () => th('search.failed'), more: () => th('search.more'),
};
const stateLine = key => `<div class="conv-results-state">${SEARCH_LINE[key]()}</div>`;

// where a hit opens: the conversation on Messages, a task on its page, any other session in history
function hitHref(id, state) {
  if (id === state.tasks?.conversation) return '#/messages';
  const isTask = (state.tasks?.items ?? []).some(task => task.id === id);
  return `#/${isTask ? 'task' : 'history'}/${encodeURIComponent(id)}`;
}

// a result: its title and time, then its channel in bold and the snippet with the match marked; an archived one dim with its
// chip. The snippet is masked first (an excerpt, whoever spoke: spec §5.9), which keeps its length, so the match's offsets stand
function hit(it, state, now) {
  const runs = highlightRuns(typeof it.snippet === 'string' ? maskExcerpt(it.snippet) : it.snippet, it.match).map(r => (r.mark ? `<mark>${esc(r.text)}</mark>` : esc(r.text))).join('');
  return `<a${attrs({ class: cls('conv-hit', it.archived && 'archived'), href: hitHref(it.id, state) })}>` +
    `<span class="row-top"><span class="row-title">${esc(maskExcerpt(it.title))}</span>${it.archived ? `<span class="chip grey">${th('list.archived')}</span>` : ''}<span class="row-time">${it.at ? rowTime(it.at, now) : ''}</span></span>` +
    `<span class="conv-hit-line"><b class="conv-hit-channel">${esc(it.channelLabel)}</b>${runs ? ` ${runs}` : ''}</span></a>`;
}

// the results in place of the tasks: the title matches at once, the content ones as they land, at most twenty
export function results(state, now) {
  const { query, contentPhase, content, hasMore } = state.search;
  const titles = titleMatches(state.conversations, state.channels, query);
  const merged = mergeResults({ titles, content, conversations: state.conversations, channels: state.channels });
  const phase = searchPhase({ query, contentPhase, merged });
  let inner;
  if (phase === 'searching') inner = stateLine('searching') + '<div class="sk"></div>'.repeat(3);
  else if (phase === 'empty' || phase === 'failed') inner = stateLine(phase);
  else {
    inner = `<div class="conv-results-count">${thn('search.count', merged.length)}</div>` +
      merged.map(it => hit(it, state, now)).join('') +
      (moreThanTwenty(merged, hasMore) ? stateLine('more') : '') + (contentPhase === 'failed' ? stateLine('failed') : '');
  }
  return `<div class="conv-results">${inner}</div>`;
}

// the History row, pinned at the bottom: every session but the conversation and its tasks (host/rail-view.js historyOf),
// current on History, its list or one session
function historyRow(state) {
  const current = state.route.screen === 'history';
  return `<a${attrs({ class: cls('side-history', current && 'current'), 'aria-current': current ? 'page' : null, href: '#/history' })}>${icon('clock', 18, 2)}` +
    `<span class="side-history-name">${th('history.title')}</span><span class="side-history-count">${historyOf(state).length}</span>${icon('chevRight', 14, 2.2)}</a>`;
}

/** The right column: '' off its screens; else the box, the task part — or, while a query stands, its results — and History.
 * `open` is the task lines the page holds open. */
export function renderColumn(state, now, { open = null, mac = true } = {}) {
  if (!COLUMN_SCREENS.has(state.route.screen)) return '';
  const query = state.search?.query ?? '';
  return `<aside class="conv-side" aria-label="${th('side.label')}">${searchBox(query, mac)}` +
    `${query.trim() !== '' ? results(state, now) : tasksPartHtml(state, now, { open })}${historyRow(state)}</aside>`;
}
