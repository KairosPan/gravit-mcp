// The Desk's Memory strategies host (strategies-in-memory plan 1 Task 2): entering reads the list (and the record a route
// names), a render-like repeat reads nothing, leaving forgets what was shown; only the latest-started list read and record
// read land, and a record answer for a name no longer shown is dropped; a 404 or a 400 is a missing record, another
// failure keeps its words; reread reads the record shown, else the list; nothing lands after dispose.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../client/js/store.js';
import { reducers } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { startStrategies } from '../../client/js/host/desk-strategies.js';
import { cardWire, recordWire } from './helpers/strategies.js';

const tick = () => new Promise(r => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
const S01 = 'lunhui-s01-repair';
const LIST = () => ({ connected: true, strategies: [cardWire(), cardWire({ name: 'b-2' })] });
const recordOf = name => recordWire({ card: cardWire({ name }) });

// a store over the reducers and a source answering at once, counting its calls; `answers` may hold an Error (or a thrown
// object) for `list` or a record name, rejected in its place
function rig(answers = {}) {
  const store = createStore({ initial: emptyState(), reducers });
  const calls = [];
  const answer = (key, made) => {
    const a = answers[key];
    if (a === undefined) return Promise.resolve(made());
    return a instanceof Error || a?.status !== undefined ? Promise.reject(a) : Promise.resolve(a);
  };
  const source = {
    list: () => { calls.push('list'); return answer('list', LIST); },
    record: name => { calls.push(`record:${name}`); return answer(name, () => recordOf(name)); },
  };
  const host = startStrategies({ store, source, now: () => 42 });
  return { store, calls, host, answers, s: () => store.get().strategies };
}

// a store over the reducers and a source whose reads wait to be answered by name, by hand
function rigDeferred() {
  const store = createStore({ initial: emptyState(), reducers });
  const lists = [];
  const records = {};
  const source = {
    list: () => new Promise((res, rej) => { lists.push({ res, rej }); }),
    record: name => new Promise((res, rej) => { records[name] = { res, rej }; }),
  };
  const host = startStrategies({ store, source, now: () => 42 });
  const resolveRecord = name => records[name].res(recordOf(name));
  const rejectRecord = (name, err) => records[name].rej(err);
  return { store, host, lists, records, resolveRecord, rejectRecord, s: () => store.get().strategies };
}

test('entering reads the list once; a record route reads its record too; a render-like repeat reads nothing', async () => {
  const { store, calls, host } = rig();
  host.show(true, null); host.show(true, null);
  await settle();
  assert.deepEqual(calls, ['list']);
  assert.equal(store.get().strategies.list.status, 'ready');
  assert.equal(store.get().strategies.list.at, 42);
  assert.deepEqual(store.get().strategies.list.data.strategies.map(c => c.name), [S01, 'b-2']);
  host.show(true, S01); host.show(true, S01);
  await settle();
  assert.deepEqual(calls, ['list', `record:${S01}`]);
  assert.equal(store.get().strategies.record.status, 'ready');
  assert.equal(store.get().strategies.record.name, S01);
  assert.equal(store.get().strategies.record.at, 42);
  host.show(false); host.show(true, S01);
  await settle();
  assert.deepEqual(calls.slice(2), ['list', `record:${S01}`], 'a new entry reads again');
});

test('entering on a record route reads the list and the record; back to the list reads nothing; the same record again reads it', async () => {
  const { calls, host, s } = rig();
  host.show(true, S01);
  await settle();
  assert.deepEqual(calls, ['list', `record:${S01}`]);
  host.show(true, null);
  await settle();
  assert.deepEqual(calls, ['list', `record:${S01}`], 'the list is not read again while the Memory shows');
  host.show(true, S01);
  await settle();
  assert.deepEqual(calls, ['list', `record:${S01}`, `record:${S01}`], 'a record left and opened again is read again');
  assert.equal(s().record.status, 'ready');
});

test('records asked in quick succession: only the latest lands', async () => {
  const { store, host, resolveRecord } = rigDeferred();
  host.show(true, 'a-1'); host.show(true, 'b-2');
  resolveRecord('b-2'); await settle();
  resolveRecord('a-1'); await settle();
  assert.equal(store.get().strategies.record.name, 'b-2');
  assert.equal(store.get().strategies.record.data.strategy.card.name, 'b-2');
});

test('a late failure for an earlier record does not replace the current one', async () => {
  const { host, resolveRecord, rejectRecord, s } = rigDeferred();
  host.show(true, 'a-1'); host.show(true, 'b-2');
  resolveRecord('b-2'); await settle();
  rejectRecord('a-1', Object.assign(new Error('no such strategy'), { status: 404 })); await settle();
  assert.equal(s().record.name, 'b-2');
  assert.equal(s().record.status, 'ready');
  assert.equal(s().record.missing, false);
});

test('a record answer whose name is no longer shown is dropped: after leaving, after going back to the list', async () => {
  const { host, records, resolveRecord, s } = rigDeferred();
  host.show(true, 'a-1');
  host.show(false);
  resolveRecord('a-1'); await settle();
  assert.equal(s().record.status, 'loading', 'the answer after leaving lands nothing');
  assert.equal(s().record.data, null);

  host.show(true, 'a-1');
  host.show(true, null);
  resolveRecord('a-1'); await settle();
  assert.equal(s().record.status, 'loading', 'the answer after going back to the list lands nothing');
  assert.equal(s().record.data, null);

  host.show(true, 'a-1');
  records['a-1'].res(recordOf('a-1')); await settle();
  assert.equal(s().record.status, 'ready', 'the record shown again lands');
  assert.equal(s().record.data.strategy.card.name, 'a-1');
});

test('only the latest-started list read lands', async () => {
  const { host, lists, s } = rigDeferred();
  host.show(true, null);
  void host.reread();
  assert.equal(lists.length, 2);
  lists[1].res({ connected: true, strategies: [cardWire({ name: 'b-2' })] }); await settle();
  lists[0].res(LIST()); await settle();
  assert.deepEqual(s().list.data.strategies.map(c => c.name), ['b-2']);
  lists[0].rej(new Error('late')); await settle();
  assert.equal(s().list.status, 'ready');
  assert.equal(s().list.message, null);
});

test('a 404 is missing; another failure keeps its words; reread reads the shown record', async () => {
  const { calls, host, answers, s } = rig({ [S01]: { status: 404, body: { error: 'no such strategy' } } });
  host.show(true, S01);
  await settle();
  assert.equal(s().record.status, 'error');
  assert.equal(s().record.missing, true);
  assert.equal(s().record.message, 'no such strategy', "a refusal's words are its body's error");
  assert.equal(s().record.at, 42);

  answers.list = new Error('listing failed');
  host.show(true, null);
  await host.reread();
  assert.equal(calls.at(-1), 'list', 'with no record shown reread reads the list');
  assert.equal(s().list.status, 'error');
  assert.equal(s().list.message, 'listing failed', "a failure without a body keeps its message");
  assert.deepEqual(s().list.data.strategies.map(c => c.name), [S01, 'b-2'], 'the data of an earlier answer is kept');

  answers[S01] = Object.assign(new Error('read failed'), { status: 500 });
  host.show(true, S01);
  await settle();
  assert.equal(s().record.status, 'error');
  assert.equal(s().record.missing, false, 'a failure other than 404 or 400 is not missing');
  assert.equal(s().record.message, 'read failed');

  delete answers[S01];
  const before = calls.length;
  await host.reread();
  assert.deepEqual(calls.slice(before), [`record:${S01}`], 'with a record shown reread reads it');
  assert.equal(s().record.status, 'ready');
  assert.equal(s().record.missing, false);
});

test('a 400 (an ill-shaped name) is missing too: not found, not a failure to retry', async () => {
  const { host, s } = rig({ 'Bad Name': Object.assign(new Error('not a strategy name'), { status: 400 }) });
  host.show(true, 'Bad Name');
  await settle();
  assert.equal(s().record.name, 'Bad Name');
  assert.equal(s().record.status, 'error');
  assert.equal(s().record.missing, true);
});

test('dispose: nothing read afterwards lands, and show and reread read nothing', async () => {
  const { host, lists, records, s } = rigDeferred();
  host.show(true, 'a-1');
  host.dispose();
  lists[0].res(LIST());
  records['a-1'].res(recordOf('a-1'));
  await settle();
  assert.equal(s().list.data, null);
  assert.equal(s().record.data, null);
  host.show(false); host.show(true, 'b-2');
  await host.reread();
  assert.equal(lists.length, 1);
  assert.deepEqual(Object.keys(records), ['a-1']);
});
