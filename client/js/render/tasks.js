// face/client/js/render/tasks.js — the tasks under way (one-entry plan 2), drawn in the right column (render/column.js) beside
// Messages, a task's page and History (strategies-in-memory plan 2): a head per group that has a line — waiting on you,
// running, done today — and one line per task, a disclosure whose summary is only its state's dot, its title, its short
// status and a caret. Expanded: its strategy, its steps (newest last), its open gate (answered on the line) or its result,
// its tokens, and the keys its state allows — Stop, Continue — beside the link to its full process. A line is open while
// the page holds its id open (app.js), so a whole-page render never folds one the operator opened. On a narrow window
// the column folds above the screen under one summary counting the lines waiting on you (app.css). On a task's page that
// task's own line draws no gate: the page holds it, so a field's id is never drawn twice.
// A task from the phone names its origin (one-entry plan 3). The desk's lines and its standing orders are the Desk
// screen's (desk-page plan 1 Task 6), never the rail's; no screen draws a standing order as a line since the strategy page
// left (strategies-in-memory plan 1 Task 8).
import { esc, attrs, cls } from '../html.js';
import { th } from '../i18n/words.js';
import { icon } from '../icons.js';
import { maskExcerpt } from '../mask.js';
import { railOf } from '../host/rail-view.js';
import { gateHtml, NETWORKS } from './thread.js';
import { recordHref } from '../host/strategies-view.js';

const GROUPS = [['you', () => th('tasks.group.you')], ['running', () => th('tasks.group.running')], ['done', () => th('tasks.group.done')]];
const STOPS = new Set(['running', 'waiting', 'stalled']);
const CONTINUES = new Set(['stalled', 'failed', 'blocked']);
const fmtN = n => Math.round(Number(n) || 0).toLocaleString('en-US');

function usageOf(u) {
  if (!u || typeof u !== 'object') return '';
  const tokens = th('tasks.usage', { in: fmtN((u.uncachedInputTokens ?? 0) + (u.cacheReadTokens ?? 0)), out: fmtN(u.outputTokens ?? 0) });
  return `<div class="task-usage">${tokens}</div>`;
}

/** The keys a task's state allows: Stop while it runs, waits or stalls; Continue once it stalled, failed or was blocked —
 * both disabled while one is in flight. The line and the task's page draw the same. */
export function stateKeys(task, busy) {
  const key = (action, label) => `<button${attrs({ type: 'button', class: 'btn-sm', 'data-action': action, 'data-task': task.id, disabled: busy })}>${label}</button>`;
  return `${STOPS.has(task.state) ? key('taskStop', th('details.stop')) : ''}${CONTINUES.has(task.state) ? key('taskResume', th('tasks.continue')) : ''}`;
}

function keys(task, busy) {
  return `<div class="task-keys">${stateKeys(task, busy)}<a class="btn-sm" href="#/task/${esc(encodeURIComponent(task.id))}">${th('tasks.full')}</a></div>`;
}

// where a task came from, named only for the phone (a browser task is the page's own)
function originOf(task) {
  if (task.origin !== 'phone') return '';
  const word = Object.hasOwn(NETWORKS, task.network) ? th('thread.phone.on', { network: NETWORKS[task.network] }) : th('thread.phone');
  return `<div class="task-origin">${word}</div>`;
}

const strategyRow = name => (typeof name === 'string' && name !== ''
  ? `<div class="task-strategy"><span class="task-strategy-label">${th('tasks.strategy')}</span><a class="task-strategy-link" href="${esc(recordHref(name))}">${esc(name)}</a></div>` : '');

// a line's disclosure: its summary only the dot, a bot task's bot (one-entry plan 4), the title, the status and the caret;
// the body as given
function lineHtml(id, dot, title, status, body, open, bot = '') {
  const who = typeof bot === 'string' && bot !== '' ? `<span class="task-bot">${esc(bot)}</span>` : '';
  return `<details${attrs({ class: 'task-line', 'data-task': id, open: open?.has(id) === true })}>` +
    `<summary${attrs({ id: `tline-${id}`, 'data-action': 'toggleTask', 'data-task': id })}><span class="${cls('task-dot', dot)}"></span>${who}` +
    `<span class="task-title">${esc(maskExcerpt(title ?? ''))}</span><span class="task-status">${esc(status)}</span><span class="task-caret">${icon('chevDown', 14, 2.2)}</span></summary>` +
    `<div class="task-body">${body}</div></details>`;
}

/** A line's dot: waiting while a gate waits on the operator; a waiting task answered here reads running until the next read. */
export const dotOf = ({ task, gate }, group) => (gate ? 'waiting' : task.state === 'waiting' && group === 'running' ? 'running' : task.state);

/** One task's line, as the column draws it. */
export function taskLineHtml({ task, gate, status }, group, state, open) {
  // on its own page the line leaves the gate to the page's thread (the same card, the same field ids)
  const here = state.route?.screen === 'task' && state.route.id === task.id;
  const record = gate && !here ? state.conversations.find(c => c.id === task.id) : null;
  const dot = dotOf({ task, gate }, group);
  const strategy = strategyRow(task.strategy);
  const steps = Array.isArray(task.steps) && task.steps.length ? `<ol class="task-steps">${task.steps.map(s => `<li>${esc(maskExcerpt(String(s)))}</li>`).join('')}</ol>` : '';
  const end = record ? `<div class="task-gate">${gateHtml(record, gate, state, { rail: true })}</div>`
    // a gate the read says waits but this page has not seen (after a reload, until the worker is opened): its full process
    : task.waitingFor && group !== 'running' && !here ? `<div class="task-gate-there">${th('tasks.gateThere')}</div>`
    : task.result?.text ? `<div class="task-result">${esc(maskExcerpt(task.result.text))}</div>` : '';
  return lineHtml(task.id, dot, task.title, status, `${originOf(task)}${strategy}${steps}${end}${usageOf(task.usage)}${keys(task, state.tasks.busy.includes(task.id))}`, open, task.bot);
}

/** A line waiting on the operator, as the gravit box draws it (box spec §6.6): always open, no disclosure — the rail's dot,
 * the title and the status, then the worker's gate, answered there with the thread's own keys, or, while the page has not
 * seen that gate, the rail's words and a link to the task's page. */
export function waitingLineHtml({ task, gate, status }, state) {
  const record = gate ? (state.conversations ?? []).find(c => c.id === task.id) : null;
  const head = `<div class="gbox-line-head"><span class="${cls('task-dot', dotOf({ task, gate }, 'you'))}"></span>` +
    `<span class="task-title">${esc(maskExcerpt(task.title ?? ''))}</span><span class="task-status">${esc(status)}</span></div>`;
  // a gate the read says waits but this page has not seen (after a reload): the rail's words and the way to the task's page
  const end = record ? `<div class="task-gate">${gateHtml(record, gate, state, { rail: true })}</div>`
    : `<div class="task-gate-there"><a href="#/task/${esc(encodeURIComponent(task.id))}">${th('tasks.gateOpen')} ›</a></div>`;
  return `<div${attrs({ class: 'gbox-line', 'data-task': task.id })}>${head}${end}</div>`;
}

/** The task part (spec §5.7): the narrow window's fold counting the lines waiting on you, the title, then the groups that
 * have a line, or "Nothing under way". The right column (render/column.js) draws it whatever the tasks' read says. `open` is
 * the ids the page holds open. */
export function tasksPartHtml(state, now, { open = null } = {}) {
  const rail = railOf(state, now);
  const groups = GROUPS.filter(([g]) => rail[g].length);
  const body = groups.length
    ? groups.map(([g, head]) => `<section class="task-group"><h3 class="task-group-head">${head()}</h3>${rail[g].map(l => taskLineHtml(l, g, state, open)).join('')}</section>`).join('')
    : `<div class="tasks-none">${th('tasks.none')}</div>`;
  return `<details class="tasks-fold" id="tasks-fold"><summary class="tasks-fold-key">${th('tasks.fold', { n: rail.you.length })}</summary></details>` +
    `<h2 class="tasks-title">${th('tasks.rail')}</h2><div class="tasks-body">${body}</div>`;
}
