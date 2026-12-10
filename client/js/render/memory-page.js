// face/client/js/render/memory-page.js — the Desk's Memory panel (#/desk/memory[/<tab>], strategies-in-memory plan 1 Task 5;
// memory screen plan Task 2 before it): the intro line; when the Account answered that this page does not sign for it, one
// line saying so, a link to Account › Portfolio; the five underline tabs as links - Strategies with the count of the
// strategies a connected list holds, Lessons, Decisions, Waiting with the count of the proposals waiting, Health - and the
// open tab's body. Strategies draws its cards (render/desk-strategies.js) from the strategies slice; each other tab its
// read: Loading… before it answers; a memory not connected, its words as the face gave them and, when the face gave one, the
// command that makes the home under At the terminal, in face/, and no tab body; a failed read, one line with its words and,
// under it, the memory's own why when the face gave one, above what it kept, or Unavailable with nothing kept; else the
// tab's body (render/memory-lessons.js, memory-decisions.js, memory-waiting.js, memory-health.js), with the keys of the
// owner's acts while this page signs for the Account. No main and no h1: the Desk's hidden h1 names the page. Every text
// from the memory is made visible (visible.js) and then escaped.
import { esc } from '../html.js';
import { t, sayOf } from '../i18n/words.js';
import { visible } from '../visible.js';
import { MEMORY_TABS } from '../router.js';
import { lessonsHtml, terminalHtml } from './memory-lessons.js';
import { decisionsHtml } from './memory-decisions.js';
import { waitingHtml } from './memory-waiting.js';
import { healthHtml } from './memory-health.js';
import { strategiesHtml } from './desk-strategies.js';

const dim = text => `<p class="mp-dim">${esc(text)}</p>`;

const tabWord = tab => {
  switch (tab) {
    case 'strategies': return t('memory.page.strategies');
    case 'decisions': return t('memory.page.decisions');
    case 'waiting': return t('memory.page.waiting');
    case 'health': return t('memory.page.health');
    default: return t('memory.page.lessons');
  }
};

// the proposals the waiting read holds, none until it has answered connected
function waitingCount(page) {
  const w = page.waiting?.data;
  return w?.connected === true && Array.isArray(w.proposals) ? w.proposals.length : 0;
}
// the strategies a connected list holds, none until it has answered connected
function strategiesCount(list) {
  const d = list?.data;
  return d?.connected === true && Array.isArray(d.strategies) ? d.strategies.length : 0;
}

// a tab's address: Strategies the panel's own, each other its tab under it
const tabHref = id => (id === MEMORY_TABS[0] ? '#/desk/memory' : `#/desk/memory/${id}`);

function tabs(state, open) {
  const counts = { strategies: strategiesCount(state.strategies?.list), waiting: waitingCount(state.memoryPage) };
  const links = MEMORY_TABS.map(id => {
    const n = counts[id] ?? 0;
    return `<a class="mp-tab"${id === open ? ' aria-current="page"' : ''} href="${tabHref(id)}">${esc(tabWord(id))}${n ? `<span class="mp-tab-n">${n}</span>` : ''}</a>`;
  });
  return `<nav class="mp-tabs" aria-label="${esc(t('memory.page.title'))}">${links.join('')}</nav>`;
}

const notConnected = data => `<p class="mp-say">${esc(visible(data.say))}</p>${terminalHtml([data.command])}`;

// a tab's body, each in an mp-body, each drawn by its own renderer
const BODIES = { lessons: lessonsHtml, decisions: decisionsHtml, waiting: waitingHtml, health: healthHtml };
const tabBody = (tab, data, page, now, signs) => (Object.hasOwn(BODIES, tab) ? BODIES[tab] : lessonsHtml)(data, page, now, signs);

function body(read, tab, page, now, signs) {
  const failed = read.status === 'error' || read.message != null;
  const why = typeof read.why === 'string' && read.why !== '' ? dim(visible(read.why)) : '';
  const line = read.message != null ? `${dim(visible(sayOf(read.message)))}${why}` : why;
  if (read.data == null) return failed ? `${line}${dim(t('memory.page.unavailable'))}` : dim(t('common.loading'));
  if (read.data.connected === false) return `${line}${notConnected(read.data)}`;
  return `${line}${tabBody(tab, read.data, page, now, signs)}`;
}

// a page the Account answered does not sign for: one line under the intro, a link to Account › Portfolio, where it pairs
const notSigning = role => (role === 'signs' || role === 'unknown' || role === undefined ? ''
  : `<p class="mp-signs"><a class="mp-signs-link" href="#/account/portfolio">${esc(t('memory.act.notSigning'))}</a></p>`);

/** The Memory panel for the route's tab (an unknown one is Strategies): the intro, the not-signing line, the tabs and the
 *  open tab's body. Strategies, which has no memory read, draws the strategies slice's list before any read is asked for. */
export function renderMemoryPanel(state, now) {
  const page = state.memoryPage;
  const tab = MEMORY_TABS.includes(state.route.tab) ? state.route.tab : MEMORY_TABS[0];
  const role = state.owner?.role;
  const open = tab === 'strategies' ? strategiesHtml(state.strategies?.list, now) : body(page[tab], tab, page, now, role === 'signs');
  return `<div class="mp"><p class="mp-intro">${esc(t('memory.page.intro'))}</p>${notSigning(role)}${tabs(state, tab)}<div class="mp-page">${open}</div></div>`;
}

// the old screen's entry, for app.js until the Desk draws the panel (Task 8 removes it)
export const renderMemoryScreen = (state, now) => `<main class="main mp">${renderMemoryPanel(state, now)}</main>`;
