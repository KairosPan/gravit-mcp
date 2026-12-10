// face/client/js/host/value-word.js — a value as a word, as the strategy card and record (host/strategies-view.js) and a
// run's chips (host/runs-view.js) draw it. Pure.
import { t, tn } from '../i18n/words.js';

const scalar = v => v === null || ['number', 'string', 'boolean'].includes(typeof v);
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const ARRAY_SHOWN = 3;

// a count of items, singular for one: 1 item, 2 items
export const itemsWord = n => tn('channel.count.items', n);

// one headline value as a word: a scalar as itself (a fraction to four places), a short list of scalars joined, any
// other list by its length, an object by its field count
export function valueWord(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e4) / 1e4);
  if (scalar(v)) return String(v);
  if (Array.isArray(v)) return v.length <= ARRAY_SHOWN && v.every(scalar) ? v.map(valueWord).join(t('common.list.sep')) : itemsWord(v.length);
  if (plain(v)) return tn('channel.count.fields', Object.keys(v).length);
  return '';
}
