// The follows read and the follow card's answers (followed-news plan 3 Task 9): /data/desk/follows into the store's deskPage
// slice, at once and every DESK_FOLLOWS_POLL_MS while the Desk or Messages shows, against recording timers, a recording
// getJson and postJson; a card's Follow and Dismiss posting { proposal }, each read again after it answers, one answer in
// flight per card, a refusal kept by the proposal's id; and the slice's reducers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../client/js/store.js';
import { reducers } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { startDeskFollows, DESK_FOLLOWS_POLL_MS } from '../../client/js/host/desk-follows.js';
import { sayOf } from '../../client/js/i18n/words.js';
import { deskFollows, followProposal } from './helpers/desk-page.js';

const P = 'fp_0a1b2c3d';
const tick = () => new Promise(r => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const refusal = (status, error) => Object.assign(new Error(error), { status, code: error });

function rig({ answer = deskFollows({ proposals: [followProposal()] }) } = {}) {
  const store = createStore({ initial: emptyState(), reducers });
  const reads = [];
  const posted = [];
  const answers = { follows: answer, post: { ok: true } };
  const getJson = path => {
    reads.push(path);
    const a = answers.follows;
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(typeof a === 'function' ? a() : a);
  };
  const postJson = (path, body) => {
    posted.push([path, body]);
    const a = typeof answers.post === 'function' ? answers.post(path, body) : answers.post;
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
  };
  let id = 0;
  const timers = new Map();
  const schedule = (fn, ms) => { timers.set(++id, { fn, ms }); return id; };
  const cancelTimer = t => { timers.delete(t); };
  const clock = { t: 1000 };
  const fire = () => { clock.t += DESK_FOLLOWS_POLL_MS; const due = [...timers.values()]; timers.clear(); for (const t of due) t.fn(); };
  const df = startDeskFollows({ store, getJson, postJson, schedule, cancelTimer, now: () => clock.t });
  return { store, df, reads, posted, answers, timers, clock, fire, s: () => store.get().deskPage };
}

test('the slice starts empty', () => {
  const p = emptyState().deskPage;
  assert.deepEqual(p.follows, { status: 'idle', data: null, at: null, message: null });
  assert.deepEqual([p.fpBusy, p.fpSaid], [{}, {}]);
  assert.equal(DESK_FOLLOWS_POLL_MS, 15_000);
});

test('the follows are read at once and every 15 s while the Desk or Messages shows; a failed read keeps them and says why', async () => {
  const r = rig();
  r.df.show(true);
  assert.deepEqual(r.reads, ['/data/desk/follows']);
  r.df.show(true);
  assert.equal(r.reads.length, 1, 'shown again: no second read');
  await settle();
  assert.equal(r.s().follows.status, 'ready');
  assert.equal(r.s().follows.at, 1000);
  assert.deepEqual(r.s().follows.data.proposals.map(p => p.id), [P]);
  assert.deepEqual([...r.timers.values()].map(x => x.ms), [DESK_FOLLOWS_POLL_MS]);
  r.answers.follows = new Error('HTTP 502');
  r.fire();
  assert.equal(r.reads.length, 2, 'the poll reads');
  await settle();
  assert.equal(r.s().follows.status, 'error');
  assert.equal(r.s().follows.message, 'HTTP 502');
  assert.deepEqual(r.s().follows.data.proposals.map(p => p.id), [P], 'the follows it had are kept');
  r.df.show(false);
  assert.equal(r.timers.size, 0, 'hidden: the poll stops');
  r.df.show(true);
  assert.equal(r.reads.length, 2, 'shown again within the poll: read at the poll\'s turn, not at once');
  assert.equal(r.timers.size, 1);
  r.df.show(false);
  r.answers.follows = { ok: false, error: 'boom' };
  r.clock.t += 60_000;
  r.df.show(true);
  await settle();
  assert.equal(r.s().follows.message, 'boom');
  r.answers.follows = { nothing: true };
  r.clock.t += 60_000;
  r.df.show(false); r.df.show(true);
  await settle();
  assert.equal(sayOf(r.s().follows.message), 'request failed');
  // one read in flight at a time
  let release;
  r.answers.follows = () => new Promise(res => { release = () => res(deskFollows()); });
  r.clock.t += 60_000;
  r.df.show(false); r.df.show(true);
  const asked = r.reads.length;
  r.fire();
  assert.equal(r.reads.length, asked, 'a poll while a read is in flight asks nothing more');
  release();
  await settle();
  assert.deepEqual(r.s().follows.data.proposals, []);
  r.df.dispose();
  assert.equal(r.timers.size, 0, 'disposed: no poll');
});

test('Follow posts { proposal } to confirm, Dismiss to dismiss, each read again after', async () => {
  const r = rig();
  r.answers.follows = deskFollows({ proposals: [followProposal({ state: 'confirmed', follow: 'f_7c1e04b9' })] });
  await r.df.confirm(P);
  await settle();
  assert.deepEqual(r.posted, [['/data/desk/follows/confirm', { proposal: P }]]);
  assert.deepEqual(r.reads, ['/data/desk/follows'], 'read again after it answers');
  assert.equal(r.s().follows.data.proposals[0].state, 'confirmed');
  r.answers.follows = deskFollows({ proposals: [followProposal({ state: 'dismissed' })] });
  await r.df.dismiss(P);
  await settle();
  assert.deepEqual(r.posted.at(-1), ['/data/desk/follows/dismiss', { proposal: P }]);
  assert.equal(r.reads.length, 2);
  await r.df.confirm('');
  await r.df.dismiss(undefined);
  assert.equal(r.posted.length, 2, 'no proposal, no post');
  // a refusal: limit for the follows' limit, failed for any other; nothing read again; the next answer clears it
  r.answers.post = refusal(409, 'limit');
  await r.df.confirm(P);
  await settle();
  assert.deepEqual(r.s().fpSaid, { [P]: 'limit' });
  assert.equal(r.reads.length, 2, 'refused: nothing to read again');
  r.answers.post = refusal(502, 'HTTP 502');
  await r.df.dismiss(P);
  assert.deepEqual(r.s().fpSaid, { [P]: 'failed' });
  r.answers.post = Object.assign(new Error('refused'), { body: { error: 'limit' } });
  await r.df.confirm(P);
  assert.deepEqual(r.s().fpSaid, { [P]: 'limit' }, "the route's code on the body getJson keeps");
  r.answers.post = { ok: true };
  await r.df.confirm(P);
  assert.deepEqual(r.s().fpSaid, {});
});

test('two answers on one card before the first settles post once', async () => {
  const r = rig();
  const releases = [];
  r.answers.post = () => new Promise(res => { releases.push(() => res({ ok: true })); });
  let readRelease;
  r.answers.follows = () => new Promise(res => { readRelease = () => res(deskFollows({ proposals: [followProposal({ state: 'confirmed' })] })); });
  const first = r.df.confirm(P);
  void r.df.confirm(P);
  void r.df.dismiss(P);
  assert.deepEqual(r.posted, [['/data/desk/follows/confirm', { proposal: P }]], 'one post for one proposal');
  assert.deepEqual(r.s().fpBusy, { [P]: true }, 'its keys hidden meanwhile');
  const other = r.df.confirm('fp_1b2c3d4e');
  assert.equal(r.posted.length, 2, "another card's answer is its own");
  releases[0]();
  await settle();
  assert.deepEqual(r.reads, ['/data/desk/follows'], 'the post answered: the follows read again');
  assert.deepEqual(r.s().fpBusy, { [P]: true, fp_1b2c3d4e: true }, 'the keys stay hidden while that read is in flight');
  readRelease();
  await first;
  await settle();
  assert.deepEqual(r.s().fpBusy, { fp_1b2c3d4e: true }, 'the keys back once the read after it settles');
  r.answers.follows = deskFollows();
  releases[1]();
  await other;
  await settle();
  r.answers.post = { ok: true };
  await r.df.dismiss(P);
  assert.equal(r.posted.length, 3, 'settled: a new answer posts');
});

test('the reducers: a read kept, a failure keeping it, busy and said by proposal', () => {
  let s = reducers.deskFollowsLoaded(emptyState(), { data: deskFollows(), at: 5 });
  assert.deepEqual(s.deskPage.follows, { status: 'ready', data: deskFollows(), at: 5, message: null });
  s = reducers.deskFollowsFailed(s, { at: 6, message: 'HTTP 502' });
  assert.deepEqual(s.deskPage.follows, { status: 'error', data: deskFollows(), at: 6, message: 'HTTP 502' });
  s = reducers.deskFollowProposalBusy(s, { proposal: P, busy: true });
  assert.deepEqual(s.deskPage.fpBusy, { [P]: true });
  s = reducers.deskFollowProposalBusy(s, { proposal: P, busy: false });
  assert.deepEqual(s.deskPage.fpBusy, {});
  s = reducers.deskFollowProposalSaid(s, { proposal: P, said: 'limit' });
  assert.deepEqual(s.deskPage.fpSaid, { [P]: 'limit' });
  s = reducers.deskFollowProposalSaid(s, { proposal: P, said: 'what' });
  assert.deepEqual(s.deskPage.fpSaid, {}, 'only limit or failed is kept');
  assert.equal(reducers.deskFollowProposalSaid(s, { proposal: '', said: 'limit' }), s, 'no proposal: nothing changes');
});
