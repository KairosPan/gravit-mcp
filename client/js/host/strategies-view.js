// face/client/js/host/strategies-view.js — the Desk's Memory strategies' view model (strategies-in-memory plan 1 Task 3): a
// card and a record shaped from the wire of interfaces §B for the renderers. Pure: no DOM, no store, and never the source a
// wire came from. Its words are runsView's alone, but for bytesWord's `channel.bytes.*` (render/strategy-record.js imports
// it from here). Every string is the wire's, passed through as data for the view to escape; anything off its type reads
// as the empty value of its field.
import { t } from '../i18n/words.js';
import { runsView } from './runs-view.js';
import { valueWord } from './value-word.js';

// a status's chip class in app.css
export const STATUS_TONE = Object.freeze({ idea: 'grey', researching: 'live', validated: 'ok', paper: 'warn', retired: 'down' });
// a note longer than this many characters draws clamped to three lines with More
export const NOTE_CLAMP = 240;
// the record's research runs when the wire carries none (a folder with no analysis/)
export const EMPTY_ANALYSIS = Object.freeze({ runs: [], runsOmitted: 0, latestRun: null });

export const recordHref = name => '#/desk/memory/strategy/' + encodeURIComponent(name);

const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : null);
// a string a label draws over: one empty or blank reads as none, so no label draws over nothing
const filledStr = v => (typeof v === 'string' && v.trim() !== '' ? v : null);
const count = v => (Number.isInteger(v) && v > 0 ? v : 0);
const list = v => (Array.isArray(v) ? v : []);
const strings = v => list(v).filter(s => typeof s === 'string');
const instant = v => {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

// local midnight of a real YYYY-MM-DD, so fmtDate prints that day in any zone; null for anything else
export function dayMsOf(ymd) {
  const m = typeof ymd === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd) : null;
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const at = new Date(y, mo, d);
  return at.getFullYear() === y && at.getMonth() === mo && at.getDate() === d ? at.getTime() : null;
}

// a thesis's `## Rules` section (heading included, up to the next `## ` line or the end) apart from the rest, trimmed
export function splitRules(text) {
  if (typeof text !== 'string') return { body: null, rules: null };
  const lines = text.split('\n');
  const start = lines.findIndex(l => /^## Rules\s*$/.test(l));
  if (start < 0) return { body: text.trim(), rules: null };
  const after = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  const end = after < 0 ? lines.length : after;
  const rules = lines.slice(start, end).join('\n').trim();
  const before = lines.slice(0, start).join('\n').trim();
  const rest = lines.slice(end).join('\n').trim();
  return { body: [before, rest].filter(Boolean).join('\n\n'), rules };
}

// a number as a word: an integer as itself, else rounded to four places (value-word.js valueWord); '' for no number
export const numberWord = v => (typeof v === 'number' && Number.isFinite(v) ? valueWord(v) : '');

export function bytesWord(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return t('channel.bytes.b', { n });
  if (n < 1024 * 1024) return t('channel.bytes.kb', { n: (n / 1024).toFixed(1) });
  return t('channel.bytes.mb', { n: (n / 1024 / 1024).toFixed(1) });
}

// a thesis's line as plain text: a leading heading, quote or list marker dropped, and the code and emphasis marks paired
// around words (`x`, **x**, __x__, *x*, _x_), never an underscore or a star inside a word; null for a line left empty
export function plainLine(text) {
  if (typeof text !== 'string') return null;
  const s = text.trim()
    .replace(/^(?:>\s*)+/, '').replace(/^#{1,6}\s+/, '').replace(/^(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(?<![\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '$1')
    .replace(/(?<!\w)_(?=\S)([^_]*?\S)_(?!\w)/g, '$1')
    .replace(/\*\*/g, '').trim();
  return s === '' ? null : s;
}

// the card's newest line: a folder's (its newest journal day at 00:00Z) as that local day, so New York never reads it a
// day early; any other as its instant
function lastMsOf(last, journalLast) {
  if (typeof last === 'string' && typeof journalLast === 'string' && last === `${journalLast}T00:00:00.000Z`) return dayMsOf(journalLast);
  return instant(last);
}

/** A StrategyCardWire as the card draws it. */
export function cardViewOf(card) {
  const c = plain(card) ? card : {};
  const name = str(c.name) ?? '';
  const status = Object.hasOwn(STATUS_TONE, c.status) ? c.status : null;
  const oneLine = filledStr(c.oneLine);
  const first = plainLine(c.thesisFirstLine);
  const lead = oneLine !== null ? 'conclusion' : first !== null ? 'thesis' : null;
  const decisions = plain(c.decisions) ? c.decisions : {};
  return {
    name, href: recordHref(name), status, tone: status ? STATUS_TONE[status] : null,
    lastMs: lastMsOf(c.last, c.journalLast), title: str(c.title), lead, text: oneLine ?? first, next: filledStr(c.next),
    numbers: list(c.numbers).filter(n => plain(n) && typeof n.k === 'string' && typeof n.v === 'number' && Number.isFinite(n.v))
      .map(n => ({ k: n.k, v: numberWord(n.v) })),
    decisions: { count: count(decisions.count), measured: count(decisions.measured) },
    journalMs: dayMsOf(c.journalLast), runs: count(plain(c.runs) ? c.runs.count : null),
  };
}

const versionOf = (text, wrongIf) => ({ ...splitRules(text), wrongIf: filledStr(wrongIf) });

// a note keyed by its id, so a note opened stays open when a reread puts a newer one before it; one without an id of its
// own (none the memory serves) keyed by its place
function noteOf(n, i) {
  const refs = plain(n.refs) ? n.refs : {};
  const text = str(n.text) ?? '';
  const on = dayMsOf(n.on);
  return {
    id: filledStr(n.id) ?? `n${i}`, ms: on ?? instant(n.t), by: str(n.by) ?? '', text, long: text.length > NOTE_CLAMP,
    runs: strings(refs.runs), decisions: strings(refs.decisions), views: strings(refs.views),
  };
}

/** A StrategyRecordWire (the `strategy` of a connected StrategyWire) as the record draws it. */
export function recordViewOf(record) {
  const r = plain(record) ? record : {};
  const tw = plain(r.thesis) ? r.thesis : {};
  const { body, rules, wrongIf } = versionOf(tw.text, tw.wrongIf);
  return {
    card: cardViewOf(r.card), setBy: str(r.setBy), statusChanges: count(r.statusChanges),
    thesis: {
      version: count(tw.version), body, rules, wrongIf,
      earlier: list(tw.earlier).filter(plain).map(e => ({
        version: count(e.version), ms: instant(e.t), by: str(e.by) ?? '', reason: str(e.reason), ...versionOf(e.text, e.wrongIf),
      })),
    },
    notes: list(r.notes).filter(plain).map(noteOf),
    // older notes the record leaves out; nothing draws it yet (no paging, no new words: plan 4 F7)
    notesMore: r.notesMore === true,
    decisions: list(r.decisions).filter(plain),
    analysis: runsView(plain(r.analysis) ? r.analysis : EMPTY_ANALYSIS),
    files: list(r.files).filter(f => plain(f) && typeof f.path === 'string').map(f => ({ path: f.path, size: typeof f.size === 'number' && Number.isFinite(f.size) ? f.size : 0 })),
    tasks: list(r.tasks).filter(k => plain(k) && typeof k.id === 'string')
      .map(k => ({ id: k.id, href: `#/task/${encodeURIComponent(k.id)}`, title: str(k.title) ?? '', state: str(k.state) ?? '' })),
    folder: str(r.folder) ?? '',
  };
}
