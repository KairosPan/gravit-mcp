// The Desk's Memory strategies slice (strategies-in-memory plan 1 Task 1): the list and the record as last answered, a failed
// read keeping its data and the time it was read, a record read or answered for another name dropping the last record and
// the notes opened, the notes opened by id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { cardWire, recordWire } from './helpers/strategies.js';

const LIST = { connected: true, strategies: [cardWire(), cardWire({ name: 'b-2' })] };
const recordOf = name => recordWire({ card: cardWire({ name }) });

test('the slice starts idle, with nothing read and no note open', () => {
  assert.deepEqual(emptyState().strategies, {
    list: { status: 'idle', data: null, at: null, message: null },
    record: { name: null, status: 'idle', data: null, at: null, message: null, missing: false },
    open: {},
  });
});

test("the list: loaded lands; a failed list keeps the list's data and the time it was read; a read under way keeps the failure's words", () => {
  let s = R.strategiesLoading(emptyState());
  assert.deepEqual(s.strategies.list, { status: 'loading', data: null, at: null, message: null });
  s = R.strategiesLoaded(s, { data: LIST, at: 5 });
  assert.deepEqual(s.strategies.list, { status: 'ready', data: LIST, at: 5, message: null });
  s = R.strategiesFailed(s, { at: 6, message: 'listing failed' });
  assert.deepEqual(s.strategies.list, { status: 'error', data: LIST, at: 5, message: 'listing failed' });
  s = R.strategiesLoading(s);
  assert.deepEqual(s.strategies.list, { status: 'loading', data: LIST, at: 5, message: 'listing failed' });
  s = R.strategiesLoaded(s, { data: { connected: true, strategies: [] }, at: 8 });
  assert.deepEqual(s.strategies.list, { status: 'ready', data: { connected: true, strategies: [] }, at: 8, message: null });
  assert.deepEqual(R.strategiesFailed(emptyState(), { at: 7, message: 'down' }).strategies.list, { status: 'error', data: null, at: 7, message: 'down' }, 'with nothing kept, the time it failed');
  assert.equal(R.strategiesLoaded(s, { data: LIST, at: 9 }).strategies.record, s.strategies.record, 'the list leaves the record as it was');
});

test("a record: a failed read of the same name keeps its data with status error; strategyLoading({ name: 'b' }) after a loaded a drops a's data and clears open", () => {
  const a = recordOf('a-1');
  let s = R.strategyLoading(emptyState(), { name: 'a-1' });
  assert.deepEqual(s.strategies.record, { name: 'a-1', status: 'loading', data: null, at: null, message: null, missing: false });
  s = R.strategyLoaded(s, { name: 'a-1', data: a, at: 5 });
  assert.deepEqual(s.strategies.record, { name: 'a-1', status: 'ready', data: a, at: 5, message: null, missing: false });
  s = R.strategyNoteToggle(s, { id: 'n0' });
  s = R.strategyFailed(s, { name: 'a-1', at: 6, message: 'HTTP 500' });
  assert.deepEqual(s.strategies.record, { name: 'a-1', status: 'error', data: a, at: 5, message: 'HTTP 500', missing: false });
  assert.deepEqual(s.strategies.open, { n0: true }, 'the same record keeps the notes opened');
  s = R.strategyLoading(s, { name: 'a-1' });
  assert.deepEqual(s.strategies.record, { name: 'a-1', status: 'loading', data: a, at: 5, message: 'HTTP 500', missing: false }, 'a read again keeps the record and its words until it answers');
  s = R.strategyLoading(s, { name: 'b-2' });
  assert.deepEqual(s.strategies.record, { name: 'b-2', status: 'loading', data: null, at: null, message: null, missing: false });
  assert.deepEqual(s.strategies.open, {});
  assert.deepEqual(s.strategies.list, emptyState().strategies.list, 'a record leaves the list as it was');
});

test('strategyFailed({ missing: true }) sets missing; a failure with nothing kept is stamped when it failed', () => {
  let s = R.strategyLoading(emptyState(), { name: 'ghost' });
  s = R.strategyFailed(s, { name: 'ghost', at: 7, message: 'no such strategy', missing: true });
  assert.deepEqual(s.strategies.record, { name: 'ghost', status: 'error', data: null, at: 7, message: 'no such strategy', missing: true });
  s = R.strategyLoaded(s, { name: 'ghost', data: recordOf('ghost'), at: 8 });
  assert.equal(s.strategies.record.missing, false, 'an answer is no longer missing');
  const other = R.strategyFailed(s, { name: 'b-2', at: 9, message: 'HTTP 502' });
  assert.deepEqual(other.strategies.record, { name: 'b-2', status: 'error', data: null, at: 9, message: 'HTTP 502', missing: false }, "another name's failure keeps nothing of the last");
});

test('a record lands with no read asked before it, and an answer for another name drops the notes opened', () => {
  let s = R.strategyLoaded(emptyState(), { name: 'lunhui-s01-repair', data: recordWire(), at: 1 });
  assert.deepEqual(s.strategies.record, { name: 'lunhui-s01-repair', status: 'ready', data: recordWire(), at: 1, message: null, missing: false });
  s = R.strategyNoteToggle(s, { id: 'n0' });
  s = R.strategyLoaded(s, { name: 'b-2', data: recordOf('b-2'), at: 2 });
  assert.deepEqual([s.strategies.record.name, s.strategies.open], ['b-2', {}]);
  for (const bad of [{}, { name: '' }, { name: 7 }]) {
    assert.equal(R.strategyLoading(s, bad), s);
    assert.equal(R.strategyLoaded(s, { ...bad, data: recordWire(), at: 3 }), s);
    assert.equal(R.strategyFailed(s, { ...bad, at: 3, message: 'x' }), s);
  }
});

test('strategyNoteToggle twice leaves the note closed; an id such as constructor reads unset before; an id that is not plain changes nothing', () => {
  let s = R.strategyNoteToggle(emptyState(), { id: 'n1' });
  assert.equal(s.strategies.open.n1, true);
  s = R.strategyNoteToggle(s, { id: 'n1' });
  assert.equal(s.strategies.open.n1, false);
  s = R.strategyNoteToggle(s, { id: 'constructor' });
  assert.equal(Object.hasOwn(s.strategies.open, 'constructor') && s.strategies.open.constructor === true, true, 'the first press opens a note named constructor');
  assert.equal(R.strategyNoteToggle(s, {}), s);
  assert.equal(R.strategyNoteToggle(s, { id: '' }), s);
  assert.equal(R.strategyNoteToggle(s, { id: 'n 1' }), s);
  assert.equal(R.strategyNoteToggle(s), s);
});
