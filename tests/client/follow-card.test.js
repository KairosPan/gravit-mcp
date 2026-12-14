// The follow card (followed-news plan 3 Task 9, spec 2026-12-04 §5.3b and the approved mockups): an ok follow_propose result
// lifted into a message of its own, f<callId>, drawn from the proposal the result holds (not the call's arguments); its chip
// from the proposal the follows read holds by id and sha256 - a waiting removal the list's Stop superseded reads Replaced
// (Review Focus 2) -; the keys only while pending; a refused answer's line under them; a settled card its head and kind line
// alone; the turn's closing words after it not drawn; and the card under ZH.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapFrame } from '../../client/js/wire/mapper.js';
import { rememberCall, toMessages, followLift, routineClosings, FOLLOW_TOOL } from '../../client/js/host/kinds.js';
import { followCardOf } from '../../client/js/host/follow-view.js';
import { renderMessage, renderThread } from '../../client/js/render/thread.js';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { withTable } from '../../client/js/i18n/words.js';
import { ZH } from '../../client/js/i18n/zh.js';
import { deskFollows, followProposal } from './helpers/desk-page.js';

const P = 'fp_0a1b2c3d';
const SHA = 'c'.repeat(64);
const NAMES = ['OpenAI', '奥特曼', 'Sam Altman', 'ChatGPT'];
const RESULT = { ok: true, proposal: P, sha256: SHA, name: 'OpenAI', kind: 'company', listing: 'unlisted', names: NAMES };
// the call as the model sent it: the card is drawn from the result, which holds the proposal as stored
const ARGS = { name: 'OpenAI', kind: 'company', listing: 'unlisted', names: ['OpenAI', 'Sam Altman'] };
const HK = { ok: true, proposal: 'fp_1b2c3d4e', sha256: 'd'.repeat(64), name: '腾讯控股', kind: 'company', listing: 'HK', symbol: '00700', names: ['腾讯控股', '腾讯', 'TENCENT'] };
const STOP = { ...RESULT, proposal: 'fp_2c3d4e5f', sha256: 'e'.repeat(64), replaces: 'f_7c1e04b9', remove: true };

const callFrame = (callId, name, args) => ({ type: 'session/event', sessionId: 's1', event: { type: 'tool/call', seq: 40, time: 1, data: { turn: 4, step: 1, callId, name, arguments: JSON.stringify(args) } } });
const resultFrame = (callId, text, isError = false) => ({ type: 'session/event', sessionId: 's1', event: { type: 'tool/result', seq: 41, time: 2, surfaceOp: 'append', data: { turn: 4, step: 1, message: { id: 'm-41', role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content: [{ type: 'text', text }], isError } } } });
const lifted = (callId, args, result, isError = false, name = FOLLOW_TOOL) => {
  const calls = new Map();
  rememberCall(calls, callFrame(callId, name, args));
  return toMessages(mapFrame(resultFrame(callId, typeof result === 'string' ? result : JSON.stringify(result), isError)), calls, 1000);
};
const card = (result = RESULT, over = {}) => ({ id: 'fc1', seq: 41, at: 1000, from: 'gravit', ...followLift(FOLLOW_TOOL, ARGS, JSON.stringify(result), false, 'c1'), ...over });
const proposalOf = (result, over = {}) => {
  const { ok: _ok, proposal, ...fields } = result;
  return followProposal({ id: proposal, ...fields, ...over });
};
const read = (...proposals) => deskFollows({ proposals });
const stateWith = data => R.deskFollowsLoaded(emptyState(), { data, at: 1000 });
const conv = (messages = []) => ({ id: 's1', title: 'T', kind: 'gravit', members: ['gravit'], memberSessions: [], channel: null, preset: 'gravit', running: false, live: true, updatedAt: 5, created: null, messages, loaded: true, preview: null, usage: null, thinking: null, lastSeen: 0 });
const drawn = (result, p, state = stateWith(read(p))) => renderMessage(card(result), conv(), state);

test('an ok follow_propose result lifts the card f<callId> from the result', () => {
  const out = lifted('c1', ARGS, RESULT);
  assert.deepEqual(out.map(m => m.kind), ['tool', 'follow']);
  const [, m] = out;
  assert.equal(m.id, 'fc1'); assert.equal(m.from, 'gravit'); assert.equal(m.text, 'OpenAI');
  assert.deepEqual(m.data, { callId: 'c1', proposal: P, sha256: SHA, name: 'OpenAI', kind: 'company', listing: 'unlisted', names: NAMES }, "the result's names, not the call's");
  const [, hk] = lifted('c2', { ...ARGS, listing: 'HK', symbol: '700' }, { ...HK, note: 'The parent of WeChat' });
  assert.deepEqual(hk.data, { callId: 'c2', proposal: 'fp_1b2c3d4e', sha256: 'd'.repeat(64), name: '腾讯控股', kind: 'company', listing: 'HK', symbol: '00700', names: ['腾讯控股', '腾讯', 'TENCENT'], note: 'The parent of WeChat' }, "the Market's symbol, as stored");
  const [, stop] = lifted('c3', { replaces: 'f_7c1e04b9', remove: true }, STOP);
  assert.deepEqual([stop.id, stop.data.replaces, stop.data.remove, stop.data.name], ['fc3', 'f_7c1e04b9', true, 'OpenAI'], 'a removal: the follow it stops, by its own version');
  const [, person] = lifted('c4', {}, { ...RESULT, kind: 'person', listing: null, note: 'OpenAI 的 CEO，关联 MSFT' });
  assert.equal(person.data.listing, null, 'a person has no listing');
});

test('a refusal, a result not ok, no proposal, or a foreign tool lifts nothing', () => {
  assert.deepEqual(lifted('c5', ARGS, 'Error: follow_propose runs only in a turn the operator opened', true).map(m => m.kind), ['tool']);
  assert.deepEqual(lifted('c6', ARGS, { ok: false }).map(m => m.kind), ['tool']);
  assert.deepEqual(lifted('c7', ARGS, 'not json').map(m => m.kind), ['tool']);
  assert.deepEqual(lifted('c8', ARGS, { ...RESULT, proposal: undefined }).map(m => m.kind), ['tool']);
  assert.deepEqual(lifted('c9', ARGS, { ...RESULT, proposal: '' }).map(m => m.kind), ['tool']);
  assert.deepEqual(lifted('c10', ARGS, RESULT, false, 'mcp__x__follow_propose').map(m => m.kind), ['tool'], "a foreign server's tool of that name");
  assert.equal(followLift('follow_list', ARGS, JSON.stringify(RESULT), false, 'c11'), null);
  assert.equal(followLift(FOLLOW_TOOL, ARGS, JSON.stringify(RESULT), true, 'c11'), null);
  assert.equal(followLift('mcp__x__follow_propose', ARGS, JSON.stringify(RESULT), false, 'c11'), null);
});

test('the card in each chip, from the proposal the read holds by id and sha256', () => {
  const of = (result, over) => followCardOf(card(result), read(proposalOf(result, over)));
  const pending = of(RESULT);
  assert.deepEqual([pending.chip, pending.keys, pending.desk, pending.line], ['new', true, false, undefined]);
  assert.deepEqual([pending.title, pending.name, pending.kindLine, pending.names, pending.proposal], ['follow', 'OpenAI', 'company · unlisted', NAMES, P]);
  const change = { ...RESULT, replaces: 'f_7c1e04b9', names: [...NAMES, 'Sora'] };
  assert.deepEqual([of(change).chip, of(change).keys], ['change', true]);
  assert.deepEqual([of(STOP).chip, of(STOP).keys, of(STOP).title], ['stop', true, 'stop']);
  const followed = of(RESULT, { state: 'confirmed', settledAt: '2026-11-02T15:00:00.000Z', follow: 'f_7c1e04b9' });
  assert.deepEqual([followed.chip, followed.keys, followed.desk], ['followed', false, true]);
  assert.deepEqual([of(change, { state: 'confirmed' }).chip, of(change, { state: 'confirmed' }).desk], ['changed', false]);
  assert.deepEqual([of(STOP, { state: 'confirmed' }).chip, of(STOP, { state: 'confirmed' }).desk], ['stopped', false], "a confirmed stop's follow is the stop's own record");
  assert.deepEqual([of(RESULT, { state: 'dismissed' }).chip, of(STOP, { state: 'dismissed' }).chip], ['dismissed', 'kept']);
  assert.equal(of(change, { state: 'superseded' }).chip, 'replaced');
  // Review Focus 2: a removal waiting while the Following list's Stop removed the follow is superseded: Replaced, no keys
  const superseded = of(STOP, { state: 'superseded', settledAt: '2026-11-02T15:00:00.000Z' });
  assert.deepEqual([superseded.chip, superseded.keys, superseded.title], ['replaced', false, 'stop']);
  assert.deepEqual([of(RESULT, { state: 'expired' }).chip, of(RESULT, { state: 'expired' }).keys], ['expired', false]);
  for (const data of [read(proposalOf(RESULT, { sha256: 'f'.repeat(64) })), read(proposalOf(RESULT, { id: 'fp_ffffffff' })), read()]) {
    const c = followCardOf(card(), data);
    assert.deepEqual([c.chip, c.keys, c.desk], ['closed', false, false], 'another version, or a proposal the read lacks');
  }
  // fix round 1: a store that cannot be read says nothing of the proposal - as before a read, not Closed
  const unreadable = followCardOf(card(), deskFollows({ load: { ok: false, error: 'follows.json is not JSON' }, proposals: [] }));
  assert.deepEqual([unreadable.chip, unreadable.keys, unreadable.settled], [null, false, false]);
});

test("the final review's M5: a card under a store that cannot be read, or after a failed first read, says why in one line, with no keys", () => {
  const unreadable = deskFollows({ load: { ok: false, error: 'follows.json is not JSON: Unexpected end of JSON input' }, proposals: [] });
  const c = followCardOf(card(), unreadable);
  assert.deepEqual([c.chip, c.keys, c.why], [null, false, 'The follows cannot be read: follows.json is not JSON: Unexpected end of JSON input']);
  const html = renderMessage(card(), conv(), stateWith(unreadable));
  assert.match(html, /<span class="fl-value">a headline at once, a brief within minutes<\/span><\/div><div class="dim">The follows cannot be read: follows\.json is not JSON: Unexpected end of JSON input<\/div><\/div>/);
  assert.doesNotMatch(html, /data-action="follow(Yes|No)"|class="chip/);
  // a failed first read: its words, as the Following list draws them; none before a read answers
  const failedFirst = R.deskFollowsFailed(emptyState(), { at: 1000, message: 'HTTP 502' });
  assert.match(renderMessage(card(), conv(), failedFirst), /a brief within minutes<\/span><\/div><div class="dim">HTTP 502<\/div><\/div>/);
  assert.equal(followCardOf(card(), null, { failed: 'HTTP 502' }).why, 'HTTP 502');
  assert.equal(followCardOf(card(), null).why, undefined, 'before the first read: nothing to say');
  assert.doesNotMatch(renderMessage(card(), conv(), emptyState()), /class="dim">(HTTP|request|The follows)/);
  // a failed read after a good one keeps that read: the card is drawn from it, with no line
  const kept = R.deskFollowsFailed(stateWith(read(proposalOf(RESULT))), { at: 2000, message: 'HTTP 502' });
  assert.doesNotMatch(renderMessage(card(), conv(), kept), /HTTP 502/);
  // hostile words come out as text
  const evil = followCardOf(card(), deskFollows({ load: { ok: false, error: '<b>x</b>' }, proposals: [] })).why;
  assert.match(renderMessage(card(), conv(), stateWith(deskFollows({ load: { ok: false, error: '<b>x</b>' }, proposals: [] }))), /cannot be read: &lt;b&gt;x&lt;\/b&gt;</);
  assert.equal(evil, 'The follows cannot be read: <b>x</b>');
  withTable(ZH, () => {
    assert.equal(followCardOf(card(), unreadable).why, '关注列表读不了：follows.json is not JSON: Unexpected end of JSON input');
  });
});

test('fix round 1: a card that arrived after the read on screen waits for a read taken after it - never Closed by an older one', () => {
  const waiting = followCardOf(card(), read(), { waiting: true });
  assert.deepEqual([waiting.chip, waiting.keys, waiting.settled, waiting.names], [null, false, false, NAMES], 'the card whole, no chip, no keys');
  const held = followCardOf(card(), read(proposalOf(RESULT)), { waiting: true });
  assert.deepEqual([held.chip, held.keys], ['new', true], 'a read that already holds it says New at once');
  assert.equal(followCardOf(card(), read(proposalOf(RESULT, { state: 'confirmed' })), { waiting: true }).chip, 'followed');
  assert.equal(followCardOf(card(), read(), { waiting: false }).chip, 'closed', 'a read taken after it that lacks it: Closed');
  const html = renderMessage(card(), conv(), R.deskFollowCardsArrived(stateWith(read()), { proposals: [P] }));
  assert.match(html, /OpenAI · 奥特曼 · Sam Altman · ChatGPT/);
  assert.doesNotMatch(html, /class="chip|Closed|data-action="follow(Yes|No)"/);
  const settled = R.deskFollowsLoaded(R.deskFollowCardsArrived(stateWith(read()), { proposals: [P] }), { data: read(proposalOf(RESULT)), at: 2000, settled: [P] });
  assert.match(renderMessage(card(), conv(), settled), /<span class="chip grey">New<\/span>[\s\S]*data-action="followYes" data-proposal="fp_0a1b2c3d"/);
});

test('fix round 1: a hostile proposal id comes out escaped in the keys', () => {
  const evil = 'fp_"><img src=x onerror=alert(1)>';
  const result = { ...RESULT, proposal: evil };
  const html = drawn(result, proposalOf(result));
  assert.match(html, /data-action="followNo" data-proposal="fp_&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;">Dismiss<\/button>/);
  assert.match(html, /data-action="followYes" data-proposal="fp_&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;">Follow<\/button>/);
  assert.doesNotMatch(html, /<img/);
});

test('before the first read, no chip and no keys', () => {
  for (const data of [null, undefined]) {
    const c = followCardOf(card(), data);
    assert.deepEqual([c.chip, c.keys, c.desk, c.line], [null, false, false, undefined]);
  }
  for (const state of [emptyState(), R.deskFollowsFailed(emptyState(), { at: 1000, message: 'HTTP 502' })]) {
    const html = renderMessage(card(), conv(), state);
    assert.match(html, /Follow · OpenAI/);
    assert.match(html, /OpenAI · 奥特曼 · Sam Altman · ChatGPT/, 'the card from the call, its names drawn');
    assert.doesNotMatch(html, /class="chip/, 'no chip, not Closed');
    assert.doesNotMatch(html, /data-action="follow(Yes|No)"/);
  }
});

test('drawn: Follow · OpenAI, company · unlisted, the names joined by ·, the news line, Dismiss and Follow', () => {
  const html = drawn(RESULT, proposalOf(RESULT));
  assert.match(html, /^<div class="msg left">/);
  assert.match(html, /<div class="card orange"><div class="card-head"><div class="card-title">Follow · OpenAI<\/div><span class="chip grey">New<\/span><\/div><div class="dim">company · unlisted<\/div>/);
  assert.match(html, /<div class="fl-grid"><span class="fl-label">Matched by<\/span><span class="fl-value">OpenAI · 奥特曼 · Sam Altman · ChatGPT<\/span><span class="fl-label">News<\/span><span class="fl-value">a headline at once, a brief within minutes<\/span><\/div>/);
  assert.match(html, /<div class="keys right fl-keys"><button type="button" class="btn-sm" data-action="followNo" data-proposal="fp_0a1b2c3d">Dismiss<\/button><button type="button" class="btn-primary small" data-action="followYes" data-proposal="fp_0a1b2c3d">Follow<\/button><\/div><\/div>/);
  assert.doesNotMatch(html, /Note/, 'no note line without a note');
  // everything from the wire is set as text
  const hostile = { ...RESULT, name: 'Open<b>AI</b>', names: ['<img src=x onerror=alert(1)>', 'Sam "Altman"'], note: 'a <script>note</script> & more' };
  const bad = drawn(hostile, proposalOf(hostile));
  assert.match(bad, /Follow · Open&lt;b&gt;AI&lt;\/b&gt;/);
  assert.match(bad, /&lt;img src=x onerror=alert\(1\)&gt; · Sam &quot;Altman&quot;/);
  assert.match(bad, /<span class="fl-label">Note<\/span><span class="fl-value">a &lt;script&gt;note&lt;\/script&gt; &amp; more<\/span><span class="fl-label">News<\/span>/, 'the note under the names, before the news line');
  assert.doesNotMatch(bad, /<b>|<img|<script/);
});

test('a removal reads Stop following · OpenAI with Keep and Stop', () => {
  const html = drawn(STOP, proposalOf(STOP));
  assert.match(html, /<div class="card-title">Stop following · OpenAI<\/div><span class="chip grey">Stop<\/span>/);
  assert.match(html, /<div class="dim">company · unlisted<\/div><div class="fl-grid"><span class="fl-label">Matched by<\/span><span class="fl-value">OpenAI · 奥特曼 · Sam Altman · ChatGPT<\/span><\/div>/);
  assert.doesNotMatch(html, /a headline at once/, 'no news line: nothing more will be sent');
  assert.match(html, /<button type="button" class="btn-sm" data-action="followNo" data-proposal="fp_2c3d4e5f">Keep<\/button><button type="button" class="btn-danger" data-action="followYes" data-proposal="fp_2c3d4e5f">Stop<\/button>/);
});

test('a Hong Kong follow reads company · HK 00700', () => {
  assert.equal(followCardOf(card(HK), read(proposalOf(HK))).kindLine, 'company · HK 00700');
  assert.match(drawn(HK, proposalOf(HK)), /<div class="card-title">Follow · 腾讯控股<\/div><span class="chip grey">New<\/span><\/div><div class="dim">company · HK 00700<\/div>/);
  const kindLine = over => followCardOf(card({ ...RESULT, ...over }), null).kindLine;
  assert.equal(kindLine({ kind: 'share', listing: 'US', symbol: 'NVDA' }), 'share · US NVDA');
  assert.equal(kindLine({ kind: 'index', listing: 'index', symbol: 'jp:n225' }), 'index · jp:n225', "an index's own id, not doubled");
  assert.equal(kindLine({ kind: 'person', listing: null }), 'person', 'a person: the kind alone');
});

test('a refused confirm keeps the keys and says limit or failed', () => {
  const limit = followCardOf(card(), read(proposalOf(RESULT)), { refused: 'limit' });
  assert.deepEqual([limit.chip, limit.keys, limit.line], ['new', true, 'limit']);
  assert.equal(followCardOf(card(), read(proposalOf(RESULT)), { refused: 'failed' }).line, 'failed');
  assert.equal(followCardOf(card(), read(proposalOf(RESULT, { state: 'confirmed' })), { refused: 'limit' }).line, undefined, 'settled: the line goes');
  assert.equal(followCardOf(card(), read(proposalOf(RESULT)), { busy: true }).keys, false, 'no keys while an answer is in flight');
  const html = renderMessage(card(), conv(), R.deskFollowProposalSaid(stateWith(read(proposalOf(RESULT))), { proposal: P, said: 'limit' }));
  assert.match(html, /data-proposal="fp_0a1b2c3d">Follow<\/button><\/div><div class="rt-said">40 names followed already: stop one on Desk first<\/div><\/div>/);
  const failed = renderMessage(card(), conv(), R.deskFollowProposalSaid(stateWith(read(proposalOf(RESULT))), { proposal: P, said: 'failed' }));
  assert.match(failed, /<div class="rt-said">request failed<\/div>/);
  // the final review's I1: the route's own words, drawn as text in the refusal's place
  const words = `Proposal ${P} is superseded, not pending.`;
  const said = followCardOf(card(), read(proposalOf(RESULT)), { refused: { words } });
  assert.deepEqual([said.line, said.said, said.keys], ['said', words, true]);
  assert.match(renderMessage(card(), conv(), R.deskFollowProposalSaid(stateWith(read(proposalOf(RESULT))), { proposal: P, said: { words } })),
    /data-proposal="fp_0a1b2c3d">Follow<\/button><\/div><div class="rt-said">Proposal fp_0a1b2c3d is superseded, not pending\.<\/div><\/div>/);
  const hostile = renderMessage(card(), conv(), R.deskFollowProposalSaid(stateWith(read(proposalOf(RESULT))), { proposal: P, said: { words: '<img src=x onerror=alert(1)>' } }));
  assert.match(hostile, /<div class="rt-said">&lt;img src=x onerror=alert\(1\)&gt;<\/div>/);
  assert.doesNotMatch(hostile, /<img/);
  assert.equal(followCardOf(card(), read(proposalOf(RESULT)), { refused: { words: '' } }).line, 'failed', 'no words: request failed');
  // the card settled by the read after the refusal: the line goes with the keys (Replaced, as the store superseded it)
  const replaced = followCardOf(card(), read(proposalOf(RESULT, { state: 'superseded', settledAt: '2026-11-02T15:00:00.000Z' })), { refused: { words } });
  assert.deepEqual([replaced.chip, replaced.keys, replaced.line], ['replaced', false, undefined]);
  const busy = renderMessage(card(), conv(), R.deskFollowProposalBusy(stateWith(read(proposalOf(RESULT))), { proposal: P, busy: true }));
  assert.doesNotMatch(busy, /data-action="follow(Yes|No)"/);
  assert.match(busy, /a headline at once/, 'pending, its answer in flight: the card whole, without its keys');
});

test('settled: the head and the kind line alone; a followed one has View on Desk', () => {
  const followed = drawn(RESULT, proposalOf(RESULT, { state: 'confirmed', follow: 'f_7c1e04b9' }));
  assert.match(followed, /<div class="card orange"><div class="card-head"><div class="card-title">Follow · OpenAI<\/div><span class="chip up">Following<\/span><\/div><div class="dim">company · unlisted<\/div><div class="fl-done"><a href="#\/desk\/following">View on Desk<\/a><\/div><\/div>/);
  const change = { ...RESULT, replaces: 'f_7c1e04b9' };
  for (const [result, over, chip] of [[change, { state: 'confirmed' }, '<span class="chip up">Changed</span>'], [STOP, { state: 'confirmed' }, '<span class="chip grey">Stopped</span>'],
    [STOP, { state: 'dismissed' }, '<span class="chip grey">Kept</span>'], [RESULT, { state: 'dismissed' }, '<span class="chip grey">Dismissed</span>'],
    [STOP, { state: 'superseded' }, '<span class="chip grey">Replaced</span>'], [RESULT, { state: 'expired' }, '<span class="chip grey">Expired</span>'],
    [RESULT, { sha256: 'f'.repeat(64) }, '<span class="chip grey">Closed</span>']]) {
    const html = drawn(result, proposalOf(result, over));
    assert.ok(html.includes(`${chip}</div><div class="dim">company · unlisted</div></div>`), chip);
    assert.doesNotMatch(html, /fl-grid|fl-keys|fl-done/, `${chip}: no names, no keys, no View on Desk`);
  }
});

// the reply is the card alone (decision 12)
const you = (id, seq, text = 'Follow OpenAI for me') => ({ id, seq, at: 1000, from: 'you', kind: 'text', text, data: {} });
const words = (id, seq, text) => ({ id, seq, at: 1000, from: 'gravit-router', kind: 'text', text, data: { markdown: true } });
const row = (id, seq, isError = false, name = FOLLOW_TOOL) => ({ id: `t${id}`, seq, at: 1000, from: 'gravit', kind: 'tool', text: '', data: { callId: id, name, result: '', isError } });
test('the closing words after an ok card are not drawn when the turn only proposed', () => {
  const ok = [you('e1', 1), words('e2', 2, 'Proposing it as a follow.'), row('c1', 3), card(RESULT, { seq: 3 }), words('e4', 4, 'The card is waiting above.')];
  assert.deepEqual([...routineClosings(ok)], ['e4']);
  const html = renderThread(conv(ok), stateWith(read(proposalOf(RESULT))), 1000);
  assert.match(html, /Proposing it as a follow\./, 'the words before the call stay');
  assert.match(html, /Follow · OpenAI/);
  assert.doesNotMatch(html, /The card is waiting above/);
  const refused = [you('e1', 1), row('c1', 2, true), words('e3', 3, 'The follow was refused; which listing?')];
  assert.deepEqual([...routineClosings(refused)], []);
  const next = [...ok, you('e5', 5, 'And Tencent?'), words('e6', 6, 'Which listing?')];
  assert.deepEqual([...routineClosings(next)], ['e4'], "the next turn's words are drawn");
  // a refused proposal, then the one the card is: proposals alone, the closing words still the card's
  const retried = [you('e1', 1), row('c0', 2, true), row('c1', 3), card(RESULT, { seq: 3 }), words('e4', 4, 'The card is waiting above.')];
  assert.deepEqual([...routineClosings(retried)], ['e4']);
});

// the final review's I2, as the controller ruled it: a turn that read, searched or looked something up before its follow card
// ends on gravit's answer, drawn under the card as any reply is; a turn of proposals alone ends on the card
test('the closing words after a follow card are drawn when the turn made another tool call before it', () => {
  const findings = 'OpenAI: revenue flat in November, about 20% under plan (WSJ). Proposed as a follow.';
  const looked = [you('e1', 1, 'Look into OpenAI lately, and follow it if it matters'), row('c0', 2, false, 'news_stories'), row('c1', 3), card(RESULT, { seq: 3 }), words('e4', 4, findings)];
  assert.deepEqual([...routineClosings(looked)], []);
  const html = renderThread(conv(looked), stateWith(read(proposalOf(RESULT))), 1000);
  assert.match(html, /Follow · OpenAI/);
  assert.match(html, /about 20% under plan/, "gravit's answer is drawn under the card");
  // a quote read first, then the proposal: the same
  const quoted = [you('e1', 1, 'Follow OpenAI, and what is NVDA at?'), row('c0', 2, false, 'desk_quotes'), words('e2', 2, 'NVDA is at 132.61.'), row('c1', 3), card(RESULT, { seq: 3 }), words('e4', 4, 'And the card is above.')];
  assert.deepEqual([...routineClosings(quoted)], []);
  // a tool row with no name (its call never seen) is a call that is no proposal
  const unknown = [you('e1', 1), { ...row('c0', 2), data: { callId: 'c0', result: '', isError: false } }, row('c1', 3), card(RESULT, { seq: 3 }), words('e4', 4, 'Done.')];
  assert.deepEqual([...routineClosings(unknown)], []);
  // the last turn's lookups are not this turn's: the operator's message starts a turn afresh
  const later = [...looked, you('e5', 5, 'Follow Anthropic too'), row('c2', 6), card(RESULT, { id: 'fc2', seq: 6 }), words('e7', 7, 'The card is waiting above.')];
  assert.deepEqual([...routineClosings(later)], ['e7']);
});

test('ZH: 关注 · OpenAI, 公司 · 未上市, 不关注 and 关注', () => {
  withTable(ZH, () => {
    const html = drawn(RESULT, proposalOf(RESULT));
    assert.match(html, /<div class="card-title">关注 · OpenAI<\/div><span class="chip grey">新关注<\/span><\/div><div class="dim">公司 · 未上市<\/div>/);
    assert.match(html, /<span class="fl-label">匹配<\/span><span class="fl-value">OpenAI · 奥特曼 · Sam Altman · ChatGPT<\/span><span class="fl-label">新闻<\/span><span class="fl-value">先推标题，几分钟内给简报<\/span>/);
    assert.match(html, /data-action="followNo" data-proposal="fp_0a1b2c3d">不关注<\/button><button type="button" class="btn-primary small" data-action="followYes" data-proposal="fp_0a1b2c3d">关注<\/button>/);
    assert.doesNotMatch(html, /Follow|Dismiss|Matched by|unlisted|company/);
    const stop = drawn(STOP, proposalOf(STOP));
    assert.match(stop, /取消关注 · OpenAI<\/div><span class="chip grey">取消<\/span>/);
    assert.match(stop, />保留<\/button><button type="button" class="btn-danger" data-action="followYes" data-proposal="fp_2c3d4e5f">取消关注<\/button>/);
    assert.match(drawn(HK, proposalOf(HK)), /<div class="dim">公司 · HK 00700<\/div>/);
    const followed = drawn(RESULT, proposalOf(RESULT, { state: 'confirmed' }));
    assert.match(followed, /<span class="chip up">已关注<\/span>/);
    assert.match(followed, /<a href="#\/desk\/following">在值守台查看<\/a>/);
    assert.match(renderMessage(card(), conv(), R.deskFollowProposalSaid(stateWith(read(proposalOf(RESULT))), { proposal: P, said: 'limit' })), /已关注 40 个名字：先在值守台取消一个/);
  });
});
