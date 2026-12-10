// face/client/js/render/desk-strategies.js — the Desk's Memory Strategies tab (strategies-in-memory plan 1 Task 4, the canvas
// DeskMemory.dc.html): its intro, then a card per strategy in the order the wire gives them, newest work first, two to a row -
// the name in mono linking to the record, the status chip and the newest date; the title; Conclusion (else the thesis's
// first line under Thesis); Next; the numbers as small mono chips; the Record line; the foot (the newest journal day and the
// research runs) and Open record ›. Loading… before the first answer; a failed read with nothing kept, Unavailable with its
// words and Retry; one with cards kept, the stale line and Retry above them; a memory not connected, its words and its
// command; no strategy, a line saying so. Every string from the wire is made visible (visible.js), line by line, and then
// escaped; a class comes from the face's own tables alone.
import { esc } from '../html.js';
import { t, th, tn } from '../i18n/words.js';
import { visible } from '../visible.js';
import { fmtClock } from '../time.js';
import { cardViewOf } from '../host/strategies-view.js';
import { chip } from './thread.js';
import { dim, dayOf, terminalHtml } from './memory-lessons.js';

/** A text from the wire made visible line by line, so its line breaks stay breaks, and then escaped. */
export const shownLines = v => esc(String(v ?? '').split('\n').map(visible).join('\n'));

// each status's word
const STATUS_WORD = {
  idea: () => t('strategy.status.idea'),
  researching: () => t('strategy.status.researching'),
  validated: () => t('strategy.status.validated'),
  paper: () => t('strategy.status.paper'),
  retired: () => t('strategy.status.retired'),
};
/** A status's word, '—' for none the face knows. */
export const statusWord = status => (Object.hasOwn(STATUS_WORD, status) ? STATUS_WORD[status]() : '—');
/** A card view's status chip in its tone; nothing for a status the face does not know. */
export const statusChip = view => (view.status ? chip(statusWord(view.status), view.tone) : '');

/** A labelled line of the card's: the label, then the text, made visible and escaped. */
export const labelled = (label, text) => `<div class="sg-part"><span class="sg-label">${esc(label)}</span><p class="sg-text">${shownLines(text)}</p></div>`;
/** The led part (Conclusion, else Thesis over the thesis's first line), then Next, each when set. */
export function ledHtml(view) {
  const led = view.lead === 'conclusion' ? labelled(t('strategy.card.conclusion'), view.text)
    : view.lead === 'thesis' ? labelled(t('channel.thesis'), view.text) : '';
  return led + (view.next !== null ? labelled(t('strategy.card.next'), view.next) : '');
}

/** Retry, which reads the list or the record shown again. */
export const retryHtml = () => `<button type="button" class="btn-sm" data-action="strategiesRetry">${esc(t('channel.retry'))}</button>`;
/** A read that failed over what it kept: the stale line, as of when that was read, and Retry. */
export const staleHtml = (at, now) => `<div class="chan-stale dim">${th('channel.stale', { at: fmtClock(at ?? now) })} ${retryHtml()}</div>`; // words-order: a line, then its key
/** A memory not connected: its words, and the command that makes its home when the face gave one. */
export const notConnectedHtml = data => `<p class="mp-say">${shownLines(data.say)}</p>${terminalHtml([data.command])}`;

function cardHtml(card, now) {
  const v = cardViewOf(card);
  const top = `<div class="sg-top"><a class="sg-name" href="${esc(v.href)}">${shownLines(v.name)}</a>${statusChip(v)}` +
    (v.lastMs !== null ? `<span class="sg-when">${esc(dayOf(v.lastMs, now))}</span>` : '') + '</div>';
  const title = v.title !== null ? `<h3 class="sg-title">${shownLines(v.title)}</h3>` : '';
  const numbers = v.numbers.length ? `<div class="sg-nums">${v.numbers.map(n => `<span class="sg-num mono">${shownLines(n.k)} ${esc(n.v)}</span>`).join('')}</div>` : '';
  const record = `<div class="sg-record"><span class="sg-label">${esc(t('strategy.card.record'))}</span><span class="sg-record-v">${esc(v.decisions.count
    ? tn('strategy.card.decisions', v.decisions.count, { measured: v.decisions.measured }) : t('strategy.card.noDecisions'))}</span></div>`;
  const journal = v.journalMs !== null ? t('strategy.card.journal', { date: dayOf(v.journalMs, now) }) : null;
  const runs = v.runs ? tn('strategy.card.runs', v.runs) : t('strategy.card.noRuns');
  const foot = [journal, runs].filter(Boolean).join(' · '); // words-order: two facts under the visual separator
  return `<article class="sg-card">${top}${title}${ledHtml(v)}${numbers}${record}` +
    `<div class="sg-foot"><span class="sg-foot-line">${esc(foot)}</span><a class="sg-open" href="${esc(v.href)}">${esc(t('strategy.card.open'))}</a></div></article>`;
}

function listBody(list, now) {
  const failed = list.status === 'error';
  if (list.data == null) {
    if (!failed) return dim(t('common.loading'));
    return dim(t('memory.page.unavailable')) + (typeof list.message === 'string' && list.message !== '' ? dim(visible(list.message)) : '') + retryHtml();
  }
  if (list.data.connected === false) return notConnectedHtml(list.data);
  const cards = Array.isArray(list.data.strategies) ? list.data.strategies : [];
  const stale = failed ? staleHtml(list.at, now) : '';
  if (!cards.length) return stale + dim(t('strategy.list.none'));
  return stale + dim(t('strategy.list.intro')) + `<div class="sg-grid">${cards.map(c => cardHtml(c, now)).join('')}</div>`;
}

/** The Strategies tab's body for the slice's list (`state.strategies.list`); `now`, the clock's time, against which a day
 *  carries its year when it is another. */
export function strategiesHtml(list, now) {
  return `<div class="mp-body sg-list">${listBody(list ?? {}, now)}</div>`;
}
