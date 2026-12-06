// The follows read and the follow card's answers (followed-news plan 3 Task 9): /data/desk/follows into the store's deskPage
// slice, at once and every DESK_FOLLOWS_POLL_MS while the Desk or Messages shows, against recording timers, a recording
// getJson and postJson; a card's Follow and Dismiss posting { proposal }, each read again after it answers, one answer in
// flight per card, a refusal kept by the proposal's id; and the slice's reducers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../client/js/store.js';
import { reducers } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { startDeskFollows, cardsArrived, DESK_FOLLOWS_POLL_MS } from '../../client/js/host/desk-follows.js';
import { sayOf } from '../../client/js/i18n/words.js';
import { deskFollows, followProposal, deskFollow, FOLLOWING } from './helpers/desk-page.js';

const P = 'fp_0a1b2c3d';
const tick = () => new Promise(r => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const refusal = (status, error) => Object.assign(new Error(error), { status, code: error });

// a conversation holding `messages`, put in the store as the live layer would land it
const PUT = { put: (s, messages) => ({ ...s, conversations: [{ id: 's1', messages }] }), drop: s => ({ ...s, conversations: [] }) };
const followCard = (proposal, seq = 41) => ({ id: `f${proposal}`, seq, at: 1000, from: 'gravit', kind: 'follow', text: 'OpenAI', data: { callId: 'c1', proposal, sha256: 'c'.repeat(64) } });
const words = seq => ({ id: `w${seq}`, seq, at: 1000, from: 'gravit', kind: 'text', text: 'Proposing it as a follow.', data: {} });

function rig({ answer = deskFollows({ proposals: [followProposal()] }), readStatus } = {}) {
  const store = createStore({ initial: emptyState(), reducers: { ...reducers, ...PUT } });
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
  const df = startDeskFollows({ store, getJson, postJson, schedule, cancelTimer, now: () => clock.t, readStatus });
  return { store, df, reads, posted, answers, timers, clock, fire, s: () => store.get().deskPage, put: messages => store.dispatch('put', messages) };
}

test('the slice starts empty', () => {
  const p = emptyState().deskPage;
  assert.deepEqual(p.follows, { status: 'idle', data: null, at: null, message: null });
  assert.deepEqual([p.fpBusy, p.fpSaid, p.fpWait], [{}, {}, {}]);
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
  // a refusal: limit for the follows' limit, failed for any other; the follows read again at once all the same (fix round 1),
  // so a proposal settled elsewhere settles on the card; the next answer clears it
  r.answers.post = refusal(409, 'limit');
  r.answers.follows = deskFollows({ proposals: [followProposal()] });
  await r.df.confirm(P);
  await settle();
  assert.deepEqual(r.s().fpSaid, { [P]: 'limit' });
  assert.equal(r.reads.length, 3, 'refused: read again at once');
  assert.equal(r.s().follows.data.proposals[0].state, 'pending');
  r.answers.post = refusal(502, 'HTTP 502');
  r.answers.follows = deskFollows({ proposals: [followProposal({ state: 'confirmed', follow: 'f_7c1e04b9' })] });
  await r.df.dismiss(P);
  assert.deepEqual(r.s().fpSaid, { [P]: 'failed' });
  assert.equal(r.reads.length, 4);
  assert.equal(r.s().follows.data.proposals[0].state, 'confirmed', 'confirmed in another tab: the read after the refusal says so');
  assert.deepEqual(r.s().fpBusy, {}, 'the keys back once that read settled');
  r.answers.post = Object.assign(new Error('refused'), { body: { error: 'limit' } });
  await r.df.confirm(P);
  assert.deepEqual(r.s().fpSaid, { [P]: 'limit' }, "the route's code on the body getJson keeps");
  // the final review's I1: any other refusal keeps the route's own words, for the card to show as text; request failed only
  // when the route gave none - a status with no words of the route's, its fixed 500, a request that never reached it
  const superseded = `Proposal ${P} is superseded, not pending.`;
  for (const [err, said] of [
    [refusal(400, superseded), { words: superseded }],
    [Object.assign(new Error('refused'), { status: 503, body: { error: 'follows.json is not JSON: Unexpected end of JSON input' } }), { words: 'follows.json is not JSON: Unexpected end of JSON input' }],
    [refusal(500, 'request failed'), 'failed'],
    [refusal(502, 'HTTP 502'), 'failed'],
    [new TypeError('Failed to fetch'), 'failed'],
  ]) {
    r.answers.post = err;
    await r.df.dismiss(P);
    assert.deepEqual(r.s().fpSaid, { [P]: said }, String(err.message));
  }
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

test('a follow card that arrives reads the follows again at once, one read for the cards of one turn; it waits for a read asked after it', async () => {
  const r = rig({ answer: deskFollows() });
  // two cards land in one change, with no read in flight: one read, asked after both
  r.put([words(40), followCard('fp_aaaaaaaa'), followCard('fp_bbbbbbbb', 42)]);
  assert.deepEqual(r.reads, ['/data/desk/follows'], 'one read for both cards, at once, not at the poll');
  assert.deepEqual(r.s().fpWait, { fp_aaaaaaaa: true, fp_bbbbbbbb: true });
  await settle();
  assert.deepEqual(r.s().fpWait, {}, 'the read asked after them settles both, whatever it holds');
  // the same cards again (the conversation drawn anew, or a page of it read again): seen already, nothing read
  r.put([words(40), followCard('fp_aaaaaaaa'), followCard('fp_bbbbbbbb', 42), words(43)]);
  r.put([followCard('fp_aaaaaaaa')]);
  assert.equal(r.reads.length, 1);
  // a card arriving while a read asked before it is in flight: that read does not settle it, one read owed after it does,
  // shared by every card arriving meanwhile
  const releases = [];
  r.answers.follows = () => new Promise(res => { releases.push(() => res(deskFollows())); });
  r.put([followCard('fp_cccccccc')]);
  assert.equal(r.reads.length, 2);
  r.put([followCard('fp_cccccccc'), followCard('fp_dddddddd', 42)]);
  r.put([followCard('fp_cccccccc'), followCard('fp_dddddddd', 42), followCard('fp_eeeeeeee', 43)]);
  assert.equal(r.reads.length, 2, 'the read in flight is not asked twice');
  releases[0]();
  await settle();
  assert.deepEqual(r.s().fpWait, { fp_dddddddd: true, fp_eeeeeeee: true }, 'the read asked before them settles only the card it followed');
  assert.equal(r.reads.length, 3, 'one read owed for the two that came meanwhile');
  releases[1]();
  await settle();
  assert.deepEqual(r.s().fpWait, {});
  // a failed read settles nothing; disposed, a card reads nothing
  r.answers.follows = new Error('HTTP 502');
  r.put([followCard('fp_ffffffff')]);
  await settle();
  assert.deepEqual(r.s().fpWait, { fp_ffffffff: true }, 'a failed read leaves the card waiting');
  r.df.dispose();
  r.put([followCard('fp_99999999')]);
  assert.equal(r.reads.length, 4, 'disposed: nothing read');
});

// the walk keeps a conversation's messages only while the store holds the conversation: one the store no longer names is
// forgotten (the list held every conversation's last messages for the page's life); a card seen once is never new again
test('the walk forgets a conversation the store no longer holds; a card seen once is never new again', () => {
  const walked = new Map();
  const known = new Set();
  const one = [followCard('fp_aaaaaaaa')];
  const two = [words(40)];
  assert.deepEqual(cardsArrived([{ id: 's1', messages: one }, { id: 's2', messages: two }], walked, known), ['fp_aaaaaaaa']);
  assert.deepEqual([...walked.keys()], ['s1', 's2']);
  assert.deepEqual(cardsArrived([{ id: 's2', messages: two }], walked, known), []);
  assert.deepEqual([...walked.keys()], ['s2'], 's1 forgotten');
  assert.deepEqual(cardsArrived([{ id: 's2', messages: 'not yet read' }, null], walked, known), []);
  assert.deepEqual([...walked.keys()], ['s2'], 'a conversation still held keeps its walk, its messages unread or not');
  assert.deepEqual(cardsArrived(undefined, walked, known), []);
  assert.equal(walked.size, 0, 'none held: none kept');
  assert.deepEqual(cardsArrived([{ id: 's1', messages: one }], walked, known), [], 's1 again: walked again, its card not new');
  assert.deepEqual(cardsArrived([{ id: 's1', messages: [...one, followCard('fp_bbbbbbbb', 42)] }], walked, known), ['fp_bbbbbbbb']);
});

test('through the host: a conversation dropped and its card seen again reads nothing more', async () => {
  const r = rig({ answer: deskFollows() });
  r.put([followCard('fp_aaaaaaaa')]);
  await settle();
  assert.equal(r.reads.length, 1);
  r.store.dispatch('drop');
  r.put([followCard('fp_aaaaaaaa')]);
  await settle();
  assert.equal(r.reads.length, 1);
});

// the Following list's Stop (Task 10): POST { id } to remove, then the follows and the desk status read again; one Stop of a
// follow in flight at a time; a refusal kept by the follow's id, as the route words it
test('Stop posts { id } to remove and reads the follows and the status again; a refusal is kept by the id; a second Stop in flight does nothing', async () => {
  const statusReads = [];
  const r = rig({ answer: deskFollows({ follows: [deskFollow(FOLLOWING.OPENAI)] }), readStatus: () => { statusReads.push(1); return Promise.resolve(); } });
  r.store.dispatch('deskFollowAsk', { id: 'f_7c1e04b9' });
  let release;
  r.answers.post = () => new Promise(res => { release = () => res({ ok: true, follow: { id: 'f_7c1e04b9' } }); });
  const first = r.df.remove('f_7c1e04b9');
  assert.equal(r.s().fAsk, '', 'the question closes');
  assert.deepEqual(r.s().fBusy, { f_7c1e04b9: true });
  void r.df.remove('f_7c1e04b9');
  assert.deepEqual(r.posted, [['/data/desk/follows/remove', { id: 'f_7c1e04b9' }]], 'a second Stop in flight posts nothing');
  r.answers.follows = deskFollows();
  release();
  await first;
  await settle();
  assert.deepEqual(r.reads, ['/data/desk/follows'], 'the follows read again');
  assert.equal(statusReads.length, 1, 'and the status');
  assert.deepEqual(r.s().follows.data.follows, []);
  assert.deepEqual(r.s().fBusy, {});
  // refused (stopped elsewhere): the route's words under the row, nothing read; the next Stop clears them
  r.answers.post = Object.assign(new Error('No follow f_2b3c4d5e.'), { status: 404, code: 'No follow f_2b3c4d5e.' });
  await r.df.remove('f_2b3c4d5e');
  assert.deepEqual(r.s().fSaid, { f_2b3c4d5e: 'No follow f_2b3c4d5e.' });
  assert.equal(r.reads.length, 1);
  assert.equal(statusReads.length, 1);
  r.answers.post = { ok: true };
  await r.df.remove('f_2b3c4d5e');
  await settle();
  assert.deepEqual(r.s().fSaid, {});
  assert.equal(r.posted.length, 3, 'settled: a Stop posts again');
  await r.df.remove('');
  assert.equal(r.posted.length, 3, 'no id, no post');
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
  s = reducers.deskFollowProposalSaid(s, { proposal: P, said: { words: 'No proposal fp_0a1b2c3d.' } });
  assert.deepEqual(s.deskPage.fpSaid, { [P]: { words: 'No proposal fp_0a1b2c3d.' } }, "the route's words, kept");
  for (const said of ['what', { words: '' }, { words: 7 }, null]) {
    assert.deepEqual(reducers.deskFollowProposalSaid(s, { proposal: P, said }).deskPage.fpSaid, {}, `only limit, failed or the route's words are kept: ${JSON.stringify(said)}`);
  }
  s = reducers.deskFollowProposalSaid(s, { proposal: P, said: 'what' });
  assert.equal(reducers.deskFollowProposalSaid(s, { proposal: '', said: 'limit' }), s, 'no proposal: nothing changes');
  s = reducers.deskFollowCardsArrived(s, { proposals: [P, 'fp_1b2c3d4e', ''] });
  assert.deepEqual(s.deskPage.fpWait, { [P]: true, fp_1b2c3d4e: true });
  assert.equal(reducers.deskFollowCardsArrived(s, { proposals: [] }), s);
  s = reducers.deskFollowsLoaded(s, { data: deskFollows(), at: 7, settled: [P] });
  assert.deepEqual([s.deskPage.fpWait, s.deskPage.follows.at], [{ fp_1b2c3d4e: true }, 7], 'a read asked after a card settles it');
  assert.deepEqual(reducers.deskFollowsLoaded(s, { data: deskFollows(), at: 8 }).deskPage.fpWait, { fp_1b2c3d4e: true }, 'any other read settles nothing');
});

test("the list's reducers: Stop asked and closed, a Stop in flight and a refusal by id, the sources opened; a read drops an id it no longer holds", () => {
  const p = emptyState().deskPage;
  assert.deepEqual([p.fAsk, p.fBusy, p.fSaid, p.fSources], ['', {}, {}, false]);
  let s = reducers.deskFollowAsk(emptyState(), { id: 'f_7c1e04b9' });
  assert.equal(s.deskPage.fAsk, 'f_7c1e04b9');
  assert.equal(reducers.deskFollowAsk(s, { id: '' }), s);
  assert.equal(reducers.deskFollowAskOff(s).deskPage.fAsk, '');
  s = reducers.deskFollowBusy(s, { id: 'f_7c1e04b9', busy: true });
  s = reducers.deskFollowSaid(s, { id: 'f_2b3c4d5e', message: 'No follow f_2b3c4d5e.' });
  assert.deepEqual([s.deskPage.fBusy, s.deskPage.fSaid], [{ f_7c1e04b9: true }, { f_2b3c4d5e: 'No follow f_2b3c4d5e.' }]);
  assert.deepEqual(reducers.deskFollowBusy(s, { id: 'f_7c1e04b9', busy: false }).deskPage.fBusy, {});
  assert.deepEqual(reducers.deskFollowSaid(s, { id: 'f_2b3c4d5e', message: null }).deskPage.fSaid, {});
  assert.equal(reducers.deskFollowSources(s).deskPage.fSources, true);
  assert.equal(reducers.deskFollowSources(reducers.deskFollowSources(s)).deskPage.fSources, false);
  // a read holding f_7c1e04b9 alone drops f_2b3c4d5e's line; one whose store cannot be read says nothing of which are gone
  const unreadable = reducers.deskFollowsLoaded(s, { data: deskFollows({ load: { ok: false, error: 'x' } }), at: 9 });
  assert.deepEqual([unreadable.deskPage.fAsk, unreadable.deskPage.fBusy, unreadable.deskPage.fSaid], [s.deskPage.fAsk, s.deskPage.fBusy, s.deskPage.fSaid]);
  const held = reducers.deskFollowsLoaded(s, { data: deskFollows({ follows: [deskFollow(FOLLOWING.OPENAI)] }), at: 9 });
  assert.deepEqual([held.deskPage.fAsk, held.deskPage.fBusy, held.deskPage.fSaid], ['f_7c1e04b9', { f_7c1e04b9: true }, {}]);
  const none = reducers.deskFollowsLoaded(s, { data: deskFollows(), at: 9 });
  assert.deepEqual([none.deskPage.fAsk, none.deskPage.fBusy, none.deskPage.fSaid], ['', {}, {}]);
});
