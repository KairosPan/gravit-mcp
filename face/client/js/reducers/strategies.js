// face/client/js/reducers/strategies.js — the Desk's Memory strategies (host/desk-strategies.js reads them through a source,
// host/strategy-sources.js): the list of cards and the record open, each as last answered - loading, ready or error, when,
// and the words of its last failure. A failed read keeps the data it had and the time that data was read, so a page can
// say how old it is (with nothing kept, `at` is when the read failed); a read under way keeps the failure's words until it
// answers. A record read or answered for another name drops the last record and the notes opened; `missing` marks a record
// the source refused as no strategy. And the notes the record holds open, by id.
import { flipped, isId } from './memory-page.js';

const NO_RECORD = Object.freeze({ status: 'idle', data: null, at: null, message: null, missing: false });

const list = (s, patch) => ({ ...s, strategies: { ...s.strategies, list: { ...s.strategies.list, ...patch } } });
// the record's fields changed for `name`: on the same name over what it holds, on another over nothing, the notes opened
// dropped with it
function record(s, name, patch) {
  const same = s.strategies.record.name === name;
  const next = { ...(same ? s.strategies.record : NO_RECORD), name, ...patch };
  return { ...s, strategies: { ...s.strategies, record: next, open: same ? s.strategies.open : {} } };
}
const isName = name => typeof name === 'string' && name !== '';
// the time a failed read is stamped with: the kept data's, else the failure's own
const failedAt = (read, at) => (read.data != null ? read.at : at);

export const reducers = {
  strategiesLoading: s => list(s, { status: 'loading' }),
  strategiesLoaded: (s, { data = null, at = null } = {}) => list(s, { status: 'ready', data, at, message: null }),
  strategiesFailed: (s, { at = null, message = null } = {}) => list(s, { status: 'error', at: failedAt(s.strategies.list, at), message }),
  strategyLoading: (s, { name } = {}) => (isName(name) ? record(s, name, { status: 'loading' }) : s),
  strategyLoaded: (s, { name, data = null, at = null } = {}) => (isName(name) ? record(s, name, { status: 'ready', data, at, message: null, missing: false }) : s),
  strategyFailed: (s, { name, at = null, message = null, missing = false } = {}) => {
    if (!isName(name)) return s;
    const kept = s.strategies.record.name === name ? s.strategies.record : NO_RECORD;
    return record(s, name, { status: 'error', at: failedAt(kept, at), message, missing: missing === true });
  },
  strategyNoteToggle: (s, { id } = {}) => (isId(id) ? { ...s, strategies: { ...s.strategies, open: flipped(s.strategies.open, id) } } : s),
};
