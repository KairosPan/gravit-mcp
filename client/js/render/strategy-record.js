// face/client/js/render/strategy-record.js — a strategy's record on the Desk's Memory (#/desk/memory/strategy/<name>,
// strategies-in-memory plan 1 Task 4, the canvas StrategyRecord.dc.html), read-only: the head (back to Memory, the title, the
// name, the status chip), then two columns. Left: Where it stands (Conclusion, Next, who set the status and how many changes
// of it are kept); Decisions under it, the Decisions tab's cards (render/memory-decisions.js decisionHtml), Void… while this
// page signs; Thesis (its version, the text, the Rules fold, the falsification, the earlier versions, each with the reason
// that replaced it); Journal (each note's day, writer and refs, clamped to three lines with More while it is long). Right:
// Numbers; Research runs as the strategy page draws them (runsLinesHtml, moved here from render/strategy.js); Worked on, the
// tasks as links only; Working folder; and one line pointing to Account › Portfolio. No positions table, no backtests, no
// Stop or Continue. A record is drawn only for the name the route shows. Every string from the wire is made visible and
// escaped; a thesis or a falsification goes through the thread's DOM-built markdown.
import { esc } from '../html.js';
import { t, th, tn, rawHtml } from '../i18n/words.js';
import { visible } from '../visible.js';
import { chip } from './thread.js';
import { kv } from './controls.js';
import { markdownHtml } from './markdown.js';
import { bytesWord, recordViewOf } from '../host/strategies-view.js';
import { dim, dayOf, isOn } from './memory-lessons.js';
import { decisionHtml } from './memory-decisions.js';
import { shownLines, statusChip, statusWord, ledHtml, retryHtml, staleHtml, notConnectedHtml } from './desk-strategies.js';

const none = word => `<div class="dsec-line dim">${esc(word)}</div>`;

/** The research runs' lines for `v`, runsView's answer (host/runs-view.js), the caller choosing the source: the latest sealed
 *  run with an artifact - its line, a chip per module, the expectation card, the previous card's review, each artifact whole
 *  in a collapsed details -, the view's empty line when it has one, then a dim line per run and the omitted count. */
export function runsLinesHtml(v) {
  const l = v.latest;
  const head = l ? `<div class="chan-row"><span class="chan-row-name mono">${esc([l.run, t('channel.run.asOf', { asOf: l.asOf ?? '—' }), l.session && t('channel.run.session', { session: l.session }), l.snapshotId && t('channel.run.snapshot', { id: l.snapshotId }), l.marketRun && t('channel.run.marketRun', { run: l.marketRun })].filter(Boolean).join(' · '))}</span></div>` + // words-order: a run's facts under the visual separator
    (l.chips.length ? `<div class="btn-row">${l.chips.map(c => chip(c.text)).join('')}</div>` : '') +
    (l.expectation ? kv(l.expectation.map(([k, w]) => [k, esc(w)])) : '') +
    (l.review ? `<div class="dsec-line">${esc(l.review)}</div>` : '') +
    l.details.map(d => `<details class="acct-shown"><summary>${esc(d.module)}</summary><div class="dsec-line mono">${esc(d.json)}</div></details>`).join('') : '';
  const runLines = v.rows.map(r => {
    const arts = r.artifacts.length ? tn('channel.count.artifactsNamed', r.artifacts.length, { names: r.artifacts.join(t('common.list.sep')) }) : tn('channel.count.artifacts', 0);
    return `<div class="chan-row dim"><span class="chan-row-name mono">${esc(r.run)}</span><span class="chan-row-meta">${esc([t('channel.run.asOf', { asOf: r.asOf ?? '—' }), arts, bytesWord(r.bytes), !r.sealed && t('channel.run.unsealed')].filter(Boolean).join(' · '))}</span></div>`; // words-order: a run's facts under the visual separator
  }).join('');
  return head + (v.empty ? none(v.empty) : '') + runLines + (v.omitted > 0 ? none(t('channel.run.omitted', { n: v.omitted })) : '');
}

// a section of the record: its h2, what stands beside it, its body
const section = (label, body, aside = '') =>
  `<section class="sr-sec"><div class="sr-sec-head"><h2 class="sr-h2">${esc(label)}</h2>${aside ? `<span class="sr-aside">${esc(aside)}</span>` : ''}</div>${body}</section>`;
// markdown from the wire, made visible line by line first
const md = text => `<div class="sr-md">${markdownHtml(String(text ?? '').split('\n').map(visible).join('\n'))}</div>`;

function stands(view) {
  const word = statusWord(view.card.status);
  const status = view.setBy !== null ? t('strategy.record.setBy', { status: word, by: visible(view.setBy) }) : t('strategy.record.status', { status: word });
  const line = view.statusChanges > 0 ? t('strategy.record.statusLine', { status, changes: tn('strategy.record.changes', view.statusChanges) }) : status; // words-order: two sentences, joined by their own key
  return section(t('strategy.record.stands'), `${ledHtml(view.card)}${dim(line)}`);
}

function decisions(view, now, signs) {
  const rows = view.decisions.filter(r => r.view && typeof r.view === 'object');
  const body = rows.length ? rows.map(r => decisionHtml(r, now, signs)).join('')
    : dim(t('strategy.card.noDecisions')) + dim(t('strategy.record.decisionsHow'));
  return section(t('strategy.record.decisions'), dim(t('strategy.record.decisionsSub')) + body);
}

// a version's text: its body, then its rules
const versionText = v => (v.body ? md(v.body) : '') + (v.rules ? md(v.rules) : '');

function earlier(list, now) {
  if (!list.length) return `<div class="sr-label">${esc(t('strategy.record.earlier'))}</div>${dim(t('strategy.record.earlierNone'))}`;
  const versions = list.map(e => {
    const head = [t('strategy.record.version', { n: e.version }), e.ms !== null && dayOf(e.ms, now), e.by !== '' && visible(e.by)].filter(Boolean).join(' · '); // words-order: a version's facts under the visual separator
    return `<div class="sr-version"><div class="sr-version-head">${esc(head)}</div>` +
      (e.reason !== null ? `<p class="sr-replaced">${esc(t('strategy.record.replaced', { reason: visible(e.reason) }))}</p>` : '') +
      versionText(e) + (e.wrongIf !== null ? `<div class="sr-label">${esc(t('strategy.record.falsification'))}</div>${md(e.wrongIf)}` : '') + '</div>';
  }).join('');
  return `<details id="sr-earlier" class="sr-fold"><summary>${esc(t('strategy.record.earlier'))}</summary>${versions}</details>`;
}

function thesis(view, now) {
  const th0 = view.thesis;
  if (th0.version === 0) return section(t('channel.thesis'), dim(t('channel.noThesis')));
  const rules = th0.rules ? `<details id="sr-rules" class="sr-fold"><summary>${esc(t('strategy.record.rules'))}</summary>${md(th0.rules)}</details>` : '';
  const wrong = th0.wrongIf !== null ? `<div class="sr-label">${esc(t('strategy.record.falsification'))}</div>${md(th0.wrongIf)}` : dim(t('strategy.record.noFalsification'));
  return section(t('channel.thesis'), (th0.body ? md(th0.body) : '') + rules + wrong + earlier(th0.earlier, now), t('strategy.record.version', { n: th0.version }));
}

const refChips = refs => refs.map(r => `<span class="chip grey mono">${shownLines(r)}</span>`).join('');

function journal(view, open, now) {
  if (!view.notes.length) return section(t('channel.journal'), dim(t('strategy.record.noNotes')));
  return section(t('channel.journal'), view.notes.map(n => {
    const opened = n.long && isOn(open, n.id);
    const head = `<div class="sr-note-head">${n.ms !== null ? `<span class="mp-when">${esc(dayOf(n.ms, now))}</span>` : ''}` +
      (n.by !== '' ? `<span class="sr-by">${shownLines(n.by)}</span>` : '') + refChips(n.runs) + refChips(n.decisions) + refChips(n.views) + '</div>';
    const toggle = n.long ? `<button type="button" class="sr-more" data-action="strategyNote" data-id="${esc(n.id)}" aria-expanded="${opened}">${esc(opened ? t('strategy.record.less') : t('strategy.record.more'))}</button>` : '';
    return `<article class="sr-note">${head}<p class="${n.long && !opened ? 'sr-text sr-clamp' : 'sr-text'}">${shownLines(n.text)}</p>${toggle}</article>`;
  }).join(''));
}

function numbers(view) {
  const rows = view.card.numbers;
  return section(t('strategy.record.numbers'), rows.length ? kv(rows.map(n => [visible(n.k), esc(n.v)])) : dim(t('strategy.record.noNumbers')));
}

function runs(view) {
  const a = view.analysis;
  const n = a.rows.length + a.omitted;
  return section(t('channel.researchRuns'), runsLinesHtml(a), n > 0 ? tn('strategy.record.runsCount', n) : '');
}

function tasks(view) {
  return section(t('strategy.record.workedOn'), view.tasks.length
    ? `<ul class="sr-tasks">${view.tasks.map(k => `<li><a href="${esc(k.href)}">${shownLines(k.title || k.id)}</a></li>`).join('')}</ul>`
    : dim(t('strategy.noTasks')));
}

function folder(view) {
  const files = view.files.map(f => `<div class="chan-row"><span class="chan-row-name mono">${shownLines(f.path)}</span><span class="chan-row-meta">${esc(bytesWord(f.size))}</span></div>`).join('');
  return section(t('strategy.record.folder'), `<div class="sr-folder mono">${shownLines(view.folder)}</div>${files}${dim(t('strategy.record.folderNote'))}`);
}

// the line pointing to where positions are kept
const positions = () => `<p class="sr-positions">${th('strategy.record.positions', {
  link: rawHtml(`<a href="#/account/portfolio">${esc(t('nav.account'))} › ${esc(t('account.tab.portfolio'))}</a>`), // words-order: a path of two places
})}</p>`;

function page(state, view, now) {
  const open = state.strategies?.open;
  const signs = state.owner?.role === 'signs';
  return `<div class="sr-grid"><div class="sr-left">${stands(view)}${decisions(view, now, signs)}${thesis(view, now)}${journal(view, open, now)}</div>` +
    `<div class="sr-right">${numbers(view)}${runs(view)}${tasks(view)}${folder(view)}${positions()}</div></div>`;
}

const back = () => `<a id="page-back" class="back-link page-back" href="#/desk/memory">${esc(t('strategy.record.back'))}</a>`;
const head = (title, name, chipHtml = '') =>
  `<header class="sr-head">${back()}<div class="sr-titles"><h1 class="sr-title">${shownLines(title)}</h1>${name !== null ? `<span class="sr-name mono">${shownLines(name)}</span>` : ''}${chipHtml}</div></header>`;
const shell = (headHtml, body) => `<main class="main dk sr"><div class="sr-page">${headHtml}${body}</div></main>`;

/** The record screen for `state.route.strategy`, from the slice's record when it is that name's, else the loading view;
 *  `now`, the clock's time, against which a day carries its year when it is another. */
export function renderStrategyRecord(state, now) {
  const name = typeof state.route?.strategy === 'string' ? state.route.strategy : '';
  const rec = state.strategies?.record ?? {};
  const bare = body => shell(head(name, null), body);
  if (rec.name !== name || name === '') return bare(dim(t('common.loading')));
  if (rec.missing === true) return bare(dim(t('strategy.notFound')));
  const data = rec.data;
  if (data == null) return bare(rec.status === 'error' ? dim(t('strategy.unavailable')) + retryHtml() : dim(t('common.loading')));
  if (data.connected === false) return bare(notConnectedHtml(data));
  const view = recordViewOf(data.strategy);
  const stale = rec.status === 'error' ? staleHtml(rec.at, now) : '';
  return shell(head(view.card.title ?? (view.card.name || name), view.card.name || name, statusChip(view.card)), stale + page(state, view, now));
}
