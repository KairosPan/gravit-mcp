// The reducers on host-shaped states (spec 2026-10-19 §5): routes, the draft, the defaults that skip archived
// conversations, and the empty state's slices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { parseHash } from '../../client/js/router.js';
import { settle } from '../../client/js/app.js';
import { spoken } from './helpers/spoken.js';
import { QUOTE_MAX } from '../../client/js/host/desk-feed-view.js';

const NOW = new Date(2026, 9, 9, 14, 7).getTime();
const hostConv = (id, over = {}) => ({ id, title: id, kind: 'gravit', members: ['gravit'], memberSessions: [], channel: null, preset: 'gravit', running: false, live: false, archived: false, updatedAt: 1, created: null, messages: [], loaded: false, preview: null, usage: null, thinking: null, lastSeen: 0, ...over });

// a store over the reducers, as app.js's settle drives it
const storeOf = state => { let s = state; return { get: () => s, dispatch(type, p) { s = R[type](s, p); return s; } }; };
const ws = (workspaceId, name, isRoot = false) => ({ workspaceId, name, title: name, isRoot, sessionIds: [] });
const taskRow = id => ({ id, title: id, origin: 'web', state: 'running', group: 'running', steps: [], startedAt: 1, lastEventAt: 1, lastSeq: 1 });
// the host's list (the conversation, a worker, an old session) with the channels, and the tasks as /data/tasks gave them
const listed = () => R.hostList(emptyState(), { conversations: [hostConv('conv'), hostConv('t1'), hostConv('old')], channels: [ws('w0', 'workbench', true), ws('w1', 'cn-market')] });
const ready = s => R.tasksLoaded(s, { conversation: 'conv', tasks: [taskRow('t1')], at: 1 });

test('settle: an old #/messages/<id> link lands on the conversation, its task or history', () => {
  const store = storeOf(ready(listed()));
  assert.equal(settle(store, '#/messages/conv'), '#/messages', "the conversation's id is Messages");
  assert.deepEqual(store.get().route, { screen: 'messages', id: null });
  assert.equal(settle(store, '#/messages/t1'), '#/task/t1', "a task's id is its task page");
  assert.deepEqual(store.get().route, { screen: 'task', id: 't1' });
  assert.equal(settle(store, '#/messages/old'), '#/history/old', 'any other id is history');
  assert.equal(settle(store, '#/messages/unknown'), '#/history/unknown', 'an id the list does not carry is history too');
  assert.equal(settle(store, '#/messages'), null);
});

test('settle: #/messages/new is Messages', () => {
  const store = storeOf(ready(listed()));
  assert.equal(settle(store, '#/messages/new'), '#/messages');
  assert.deepEqual(store.get().route, { screen: 'messages', id: null });
});

test('settle: an old #/messages/<id> link waits while tasks load, then settles once they land', () => {
  const store = storeOf(listed());
  assert.equal(store.get().tasks.status, 'loading');
  assert.equal(settle(store, '#/messages/t1'), null, 'waits: no redirect');
  assert.deepEqual(store.get().route, { screen: 'messages', id: 't1' });
  store.dispatch('tasksLoaded', { conversation: 'conv', tasks: [taskRow('t1')], at: 1 });
  assert.equal(settle(store, '#/messages/t1'), '#/task/t1');
  // off (FACE_ROUTER=0): there is no conversation, so every id is history
  const off = storeOf(R.tasksOff(listed(), { at: 1 }));
  assert.equal(settle(off, '#/messages/conv'), '#/history/conv');
  // failed before any read named the conversation: still waiting, as while loading — a later read lands it
  const failed = storeOf(R.tasksFailed(listed(), { at: 1 }));
  assert.equal(settle(failed, '#/messages/conv'), null, 'a failed first read waits');
  assert.deepEqual(failed.get().route, { screen: 'messages', id: 'conv' });
  failed.dispatch('tasksLoaded', { conversation: 'conv', tasks: [taskRow('t1')], at: 2 });
  assert.equal(settle(failed, '#/messages/conv'), '#/messages', 'the next read lands it on the conversation');
  // a failed re-read after one that named the conversation keeps it: the link lands
  const later = storeOf(R.tasksFailed(ready(listed()), { at: 2 }));
  assert.equal(later.get().tasks.conversation, 'conv');
  assert.equal(settle(later, '#/messages/t1'), '#/task/t1');
});

test('history/<id> and task/<id> land again when a later tasks read names the id', () => {
  const store = storeOf(ready(listed()));
  assert.equal(settle(store, '#/history/conv'), '#/messages', "history of the conversation's id is Messages");
  assert.equal(settle(store, '#/history/t1'), '#/task/t1', "history of a task's id is its task page");
  assert.equal(settle(store, '#/task/conv'), '#/messages', "a task page for the conversation's id is Messages");
  assert.equal(settle(store, '#/history/old'), null, 'any other id stays history');
  // while the tasks load (or a first read failed) nothing re-lands
  const loading = storeOf(listed());
  assert.equal(settle(loading, '#/history/t1'), null);
  const failed = storeOf(R.tasksFailed(listed(), { at: 1 }));
  assert.equal(settle(failed, '#/history/conv'), null);
  assert.equal(settle(failed, '#/task/conv'), null);
});

test("settle: #/channel/<workspaceId> lands on its strategy's record on the Desk's Memory, the root or an unknown id on Messages", () => {
  const store = storeOf(ready(listed()));
  assert.equal(settle(store, '#/channel/w1'), '#/desk/memory/strategy/cn-market');
  assert.deepEqual(store.get().route, { screen: 'desk', id: 'memory', tab: 'strategies', strategy: 'cn-market' });
  assert.equal(settle(store, '#/channel/w0'), '#/messages', 'the root is the conversation');
  assert.equal(settle(store, '#/channel/w9'), '#/messages', 'an unknown workspace too');
  // before the channels land, the link waits for them
  const early = storeOf(emptyState());
  assert.equal(settle(early, '#/channel/w1'), null);
  assert.equal(early.get().route.screen, 'messages');
});

test('settle: #/task/<id> for a known session that is not a task is history; a task stays', () => {
  const store = storeOf(ready(listed()));
  assert.equal(settle(store, '#/task/t1'), null);
  assert.equal(settle(store, '#/task/old'), '#/history/old');
  assert.equal(settle(store, '#/task/nowhere'), null, 'an id nothing knows stays where it was asked');
  const loading = storeOf(listed());
  assert.equal(settle(loading, '#/task/old'), null, 'waits while tasks load');
});

test("settle: history and the Desk's Memory route as they are; an old #/memory or #/strategy link moves to the Desk", () => {
  const store = storeOf(ready(listed()));
  assert.equal(settle(store, '#/history'), null);
  assert.deepEqual(store.get().route, { screen: 'history', id: null });
  assert.equal(settle(store, '#/history/old'), null);
  assert.equal(settle(store, '#/desk/memory'), null);
  assert.equal(settle(store, '#/desk/memory/strategy/cn-market'), null);
  assert.equal(settle(store, '#/memory/decisions'), '#/desk/memory/decisions');
  assert.equal(settle(store, '#/memory'), '#/desk/memory');
  assert.equal(settle(store, '#/strategy/cn-market'), '#/desk/memory/strategy/cn-market');
  assert.equal(settle(store, '#/strategy'), '#/desk/memory');
  assert.equal(settle(store, '#/desk/memory/strategies'), '#/desk/memory');
});

test('nav opens the conversation read: its dot clears and drawers close', () => {
  const s = ready({ ...emptyState(), conversations: [hostConv('conv', { updatedAt: 9 }), hostConv('b')] });
  let t = R.nav(s, { screen: 'messages', id: null });
  assert.equal(t.conversations.find(c => c.id === 'conv').lastSeen, 9);
  t = R.nav(R.toggleDetails(t), { screen: 'history', id: 'b' });
  assert.equal(t.detailsOpen, false); assert.deepEqual(t.route, { screen: 'history', id: 'b' });
  assert.equal(R.nav(t, { screen: 'discover', id: null }).route.screen, 'discover');
});

test('nav folds #/mail to Messages', () => {
  const s = { ...emptyState(), conversations: [hostConv('a')] };
  assert.deepEqual(parseHash('#/mail/x'), { screen: 'messages', id: null });
  assert.deepEqual(R.nav(s, parseHash('#/mail')).route, { screen: 'messages', id: null });
});

// the Account's quotes: the poll's answer and the stream's frames write the same pair, and the fresher price stays
test("a quotes poll answer older than the pair's kept quote leaves it; one with no stamp replaces one with none", () => {
  const pair = s => s.markets.accountQuotes['ex|ETH/USDT'];
  const poll = market => ({ quotes: [{ venue: 'ex', symbol: 'ETH/USDT', market }] });
  let s = R.streamQuote(emptyState(), { data: { venue: 'ex', symbol: 'ETH/USDT', last: 2455.6, priceAt: '2026-10-22T07:59:58.500Z', from: 'okx · live', live: true } });
  s = R.accountQuotesLoaded(s, poll({ price: 2450, quoteAt: '2026-10-22T07:59:55.000Z', quoteFrom: 'OKX · 3 s' }));
  assert.equal(pair(s).price, 2455.6, "the stream's fresher frame wins");
  assert.equal(pair(s).quoteFrom, 'okx · live');
  s = R.accountQuotesLoaded(s, poll({ price: 2457, quoteAt: '2026-10-22T07:59:59.000Z', quoteFrom: 'OKX' }));
  assert.equal(pair(s).price, 2457, 'a newer answer replaces it');
  s = R.accountQuotesLoaded(s, poll({ price: 2458, quoteAt: '2026-10-22T07:59:59.000Z' }));
  assert.equal(pair(s).price, 2458, 'as does one of the same moment');
  // without stamps the poll cannot be older: its answer replaces the pair's
  const nvda = s => s.markets.accountQuotes['broker|NVDA'];
  let t = R.accountQuotesLoaded(emptyState(), { quotes: [{ venue: 'broker', symbol: 'NVDA', market: { price: 182.4 } }] });
  t = R.accountQuotesLoaded(t, { quotes: [{ venue: 'broker', symbol: 'NVDA', market: { price: 183 } }] });
  assert.equal(nvda(t).price, 183);
  assert.equal(nvda(t).quoteAt, null);
});

// the Account's snapshot (a reconnect past its ring, another run): market events are never resumed, so a price the stream kept
// may be dead — the pairs the stream priced go, the quotes poll's stay, stamped or not
test("streamSnapshot drops the pairs the stream priced and keeps the quotes poll's", () => {
  const poll = (venue, symbol, market) => ({ quotes: [{ venue, symbol, market }] });
  const tick = (venue, symbol, last, at) => ({ data: { venue, symbol, last, priceAt: at, from: 'okx · live', live: true } });
  let s = R.accountQuotesLoaded(emptyState(), poll('broker', 'NVDA', { price: 182.4, quoteAt: '2026-10-22T07:59:58.000Z', quoteFrom: 'Stand-in Broker · real time' }));
  s = R.accountQuotesLoaded(s, poll('ex', 'BTC/USDT', { price: 63000 }));
  s = R.streamQuote(s, tick('ex', 'BTC/USDT', 63210, '2026-10-22T07:59:59.000Z'));
  s = R.streamQuote(s, tick('ex', 'ETH/USDT', 2455.6, '2026-10-22T07:59:58.500Z'));
  // a stream price the poll has replaced since is the poll's
  s = R.streamQuote(s, tick('ex', 'SOL/USDT', 141.4, '2026-10-22T07:59:57.000Z'));
  s = R.accountQuotesLoaded(s, poll('ex', 'SOL/USDT', { price: 141.5 }));
  const after = R.streamSnapshot(s);
  assert.deepEqual(Object.keys(after.markets.accountQuotes).sort(), ['broker|NVDA', 'ex|SOL/USDT']);
  assert.equal(after.markets.accountQuotes['broker|NVDA'].price, 182.4, "the poll's stamped price stays");
  assert.equal(after.markets.accountQuotes['ex|SOL/USDT'].price, 141.5);
  assert.equal(R.streamSnapshot(after), after, 'nothing the stream priced: the state as it was');
});

// a read beside the Account's page keeps the Account's sentence when it refuses, as the page read does: You hold, On the
// statement and the Statement drawer draw it
test("holdingsFailed keeps the Account's sentence over the holdings kept; the next answer clears it", () => {
  const rows = { ok: true, rows: [{ key: 'BTC', asset: 'BTC' }] };
  let s = R.holdingsLoaded(emptyState(), { data: rows, at: 1 });
  s = R.holdingsFailed(s, { at: 2, message: 'Venues are still settling.' });
  assert.deepEqual(s.account.holdings, { status: 'error', data: rows, at: 2, message: 'Venues are still settling.' });
  s = R.holdingsLoaded(s, { data: rows, at: 3 });
  assert.equal(s.account.holdings.message, null, 'an answer clears it');
  assert.equal(R.holdingsFailed(s, { at: 4 }).account.holdings.message, null, 'a failure without words carries none');
});

test("statementFailed keeps the Account's sentence over the lines kept; the next answer clears it", () => {
  const lines = { ok: true, lines: [{ key: 'order:o1', description: 'Buy 1 AAPL' }] };
  let s = R.statementLoaded(emptyState(), { data: lines, at: 1 });
  s = R.statementFailed(s, { at: 2, message: 'The statement is being rebuilt.' });
  assert.deepEqual(s.account.statement, { status: 'error', data: lines, at: 2, message: 'The statement is being rebuilt.' });
  s = R.statementLoaded(s, { data: lines, at: 3 });
  assert.equal(s.account.statement.message, null, 'an answer clears it');
  assert.equal(R.statementFailed(s, { at: 4 }).account.statement.message, null, 'a failure without words carries none');
});

// the owner device's slice (host/owner.js): its standing, the Account's words when it refused, a pairing in the air
test('the owner slice takes a known role, the refusal as words, busy as a boolean', () => {
  const s = emptyState();
  assert.deepEqual(s.owner, { role: 'unknown', kid: '', refusal: null, busy: false });
  let t = R.ownerStanding(s, { role: 'signs', kid: '0123456789abcdef' });
  assert.deepEqual(t.owner, { role: 'signs', kid: '0123456789abcdef', refusal: null, busy: false });
  assert.equal(R.ownerStanding(t, { role: 'signs', kid: '0123456789abcdef' }), t, 'the same standing: the state as it was');
  assert.equal(R.ownerStanding(t, { role: 'owner', kid: 'x' }), t, 'a role the device does not know changes nothing');
  assert.equal(R.ownerStanding(t, { role: 'signed-out' }).owner.kid, '', 'no kid is the empty one');
  t = R.ownerRefusal(t, 'that is not the pairing code this server printed in its terminal (4 tries left)');
  assert.equal(t.owner.refusal, 'that is not the pairing code this server printed in its terminal (4 tries left)');
  assert.equal(R.ownerRefusal(t, null).owner.refusal, null);
  assert.equal(R.ownerRefusal(t, { message: 'x' }).owner.refusal, null, 'only words are kept');
  assert.equal(R.ownerBusy(t, true).owner.busy, true);
  assert.equal(R.ownerBusy(R.ownerBusy(t, true), 'yes').owner.busy, false);
  assert.equal(R.ownerBusy(t, false), t);
});

// the owner sheet's slice (host/sheet.js): prepare, What you sign, sign
test('the sheet slice: open, a field, incomplete, a quiet and a loud ask, prepared, refused, signing, done, close', () => {
  const s = emptyState();
  assert.equal(s.sheet, null);
  for (const type of ['sheetField', 'sheetIncomplete', 'sheetAsking', 'sheetPrepared', 'sheetRefused', 'sheetSigning', 'sheetDone', 'sheetTick', 'sheetClose']) {
    assert.equal(R[type](s, {}), s, `${type} without a sheet changes nothing`);
  }
  const fields = [{ name: 'usd', label: 'Paper dollars to add', type: 'number', placeholder: '1000', value: '' }];
  let t = R.sheetOpen(s, { kind: 'topUp', seed: { venue: 'paper-a' }, fields });
  assert.deepEqual(t.sheet, {
    kind: 'topUp', seed: { venue: 'paper-a' }, fields, status: 'incomplete', words: '', prepared: null, preparedAt: null,
    asked: null, deadline: null, message: null, again: false, said: null,
  });
  t = R.sheetIncomplete(t, 'Type an amount');
  assert.equal(t.sheet.words, 'Type an amount');
  t = R.sheetField(t, { name: 'usd', value: '500' });
  assert.equal(t.sheet.fields[0].value, '500');
  assert.equal(fields[0].value, '', 'the fields given are not changed');
  assert.equal(t.sheet.status, 'incomplete', 'a field leaves the status as it was');
  assert.equal(R.sheetField(t, { name: 'nope', value: 'x' }), t, 'a field the sheet does not have changes nothing');
  const plain = R.sheetOpen(s, { kind: 'order', seed: {}, fields: { qty: '' } });
  assert.deepEqual(R.sheetField(plain, { name: 'qty', value: '2' }).sheet.fields, { qty: '2' }, 'a plain form takes the name');

  t = R.sheetAsking(t, { quiet: true });
  assert.equal(t.sheet.status, 'asking', 'a quiet ask with nothing shown is an ask');
  const prepared = { ok: true, action: { type: 'topUpPaper', nonce: 1 }, shown: [] };
  t = R.sheetPrepared(t, { prepared, at: 10, asked: '{"usd":"500"}', deadline: 600_010 });
  assert.equal(t.sheet.status, 'ready');
  assert.equal(t.sheet.prepared, prepared);
  assert.equal(t.sheet.preparedAt, 10);
  assert.equal(t.sheet.asked, '{"usd":"500"}');
  assert.equal(t.sheet.deadline, 600_010);
  assert.equal(t.sheet.words, '');
  assert.equal(R.sheetAsking(t, { quiet: true }), t, 'a quiet ask keeps the shown preparation, ready');
  const loud = R.sheetAsking(t, {});
  assert.equal(loud.sheet.status, 'asking');
  assert.equal(loud.sheet.prepared, null);
  assert.equal(loud.sheet.deadline, null);
  const tick = R.sheetTick(t);
  assert.notEqual(tick, t, 'a tick is a new state, so the countdown draws');
  assert.deepEqual(tick.sheet, t.sheet);

  const refused = R.sheetRefused(t, { message: 'the price moved', again: true, standing: false });
  assert.equal(refused.sheet.status, 'refused');
  assert.equal(refused.sheet.message, 'the price moved');
  assert.equal(refused.sheet.again, true);
  assert.equal(refused.sheet.prepared, null, 'nothing left to sign');
  assert.equal(refused.sheet.deadline, null);
  assert.equal(spoken(R.sheetRefused(t, { message: 7, again: 'yes' }).sheet.message), 'Refused', 'only words; again only when true');
  assert.equal(R.sheetRefused(t, { message: 7, again: 'yes' }).sheet.again, false);
  assert.equal(R.sheetPrepared(refused, { prepared, at: 20, asked: 'x', deadline: null }).sheet.message, null, 'a preparation clears it');

  t = R.sheetSigning(t);
  assert.equal(t.sheet.status, 'signing');
  t = R.sheetDone(t, { said: 'paper-a topped up by $500' });
  assert.equal(t.sheet.status, 'done');
  assert.equal(t.sheet.said, 'paper-a topped up by $500');
  assert.equal(t.sheet.deadline, null, 'no countdown over a done sheet');
  assert.equal(R.sheetClose(t).sheet, null);
});

test('the trade slice: the kind, the query, the picks by kind, the search, the ticket, what was said', () => {
  const s = emptyState();
  assert.deepEqual(s.trade, { kind: 'crypto', q: '', picks: {}, results: { status: 'idle', data: null, at: null }, ticket: null, said: null });
  let t = R.tradeKind(s, 'predictions');
  assert.equal(t.trade.kind, 'predictions');
  assert.equal(R.tradeKind(t, 'predictions'), t, 'the same kind: the state as it was');
  assert.equal(R.tradeKind(t, 'perps'), t, 'a kind Trade does not pick changes nothing');
  assert.equal(R.tradeKind(t, 'all'), t);
  t = R.tradeQuery(t, 'fed');
  assert.equal(t.trade.q, 'fed');
  assert.equal(R.tradeQuery(t, 42).trade.q, '', 'a query that is not text is blank');

  // the picks, by kind: a failed read keeps its items, with the Account's sentence
  const body = { ok: true, items: [{ key: 'coin:BTC' }] };
  t = R.picksLoading(t, { kind: 'crypto' });
  assert.deepEqual(t.trade.picks.crypto, { status: 'loading', data: null, at: null });
  t = R.picksLoaded(t, { kind: 'crypto', data: body, at: 5 });
  assert.deepEqual(t.trade.picks.crypto, { status: 'ready', data: body, at: 5, message: null });
  t = R.picksFailed(t, { kind: 'crypto', at: 6, message: 'The account is busy' });
  assert.deepEqual(t.trade.picks.crypto, { status: 'error', data: body, at: 6, message: 'The account is busy' });
  assert.equal(R.picksLoaded(t, { kind: 'perps', data: body, at: 7 }), t, 'a kind Trade does not pick is not kept');
  assert.equal(R.picksLoading(t, {}), t);

  // the trade search's read, apart from the Markets search's
  t = R.tradeResultsLoading(t);
  assert.equal(t.trade.results.status, 'loading');
  t = R.tradeResultsLoaded(t, { data: body, at: 8 });
  assert.deepEqual(t.trade.results, { status: 'ready', data: body, at: 8, message: null });
  t = R.tradeResultsFailed(t, { at: 9 });
  assert.deepEqual(t.trade.results, { status: 'error', data: body, at: 9, message: null });
  assert.deepEqual(t.markets.results, s.markets.results, 'the Markets search is untouched');
  assert.equal(R.resultsLoaded(s, { data: body, at: 1 }).trade.results.status, 'idle', 'and the Markets search leaves Trade\'s');

  // the ticket: a buy of the first outcome where the venue is not given; a word said is cleared by a new ticket
  t = R.tradeSaid(t, 'Bought 0.04 ETH @ 3,120.50 · Stand-in Exchange');
  assert.equal(t.trade.said, 'Bought 0.04 ETH @ 3,120.50 · Stand-in Exchange');
  t = R.ticketOpen(t, { id: 'coin:ETH' });
  assert.deepEqual(t.trade.ticket, { id: 'coin:ETH', side: 'buy', venue: null, outcome: 0 });
  assert.equal(t.trade.said, null);
  t = R.ticketOpen(t, { id: 'event:predict:SI-FEDCUT-DEC', side: 'sell', venue: 'predict', outcome: 1 });
  assert.deepEqual(t.trade.ticket, { id: 'event:predict:SI-FEDCUT-DEC', side: 'sell', venue: 'predict', outcome: 1 });
  assert.deepEqual(R.ticketOpen(t, { id: 'coin:ETH', side: 'short', venue: 7, outcome: -1 }).trade.ticket, { id: 'coin:ETH', side: 'buy', venue: null, outcome: 0 });
  assert.equal(R.ticketOpen(t, { id: '' }), t, 'no market, no ticket');
  assert.equal(R.ticketClose(t).trade.ticket, null);
  assert.equal(R.tradeSaid(t, null).trade.said, null);
  assert.equal(R.tradeSaid(t, 3).trade.said, null);
});

test('the empty state carries no demo slice', () => {
  const s = emptyState();
  for (const gone of ['plugins', 'memory', 'mail', 'banner', 'call', 'compose']) assert.equal(gone in s, false, gone);
  for (const gone of ['addMemory', 'editMemory', 'forgetMemory', 'forgetAll', 'setMemorySwitch', 'append']) assert.equal(R[gone], undefined, gone);
});

// the China tab (spec 2026-10-31): the ranking's read, the tab, an A share's history
test('the rank read: loading keeps the answer, loaded records its sort, a failure keeps the rows', () => {
  const data = { ok: true, sort: 'movers', total: 5577, items: [{ id: 'cn:300030' }] };
  assert.deepEqual(emptyState().markets.rank, { status: 'idle', data: null, at: null, sort: 'volume', message: null });
  let s = R.rankLoaded(emptyState(), { sort: 'movers', data, at: 1 });
  s = R.rankLoading(s, { sort: 'volume' });
  assert.equal(s.markets.rank.data, data);
  assert.equal(s.markets.rank.status, 'loading');
  s = R.rankFailed(s, { sort: 'volume', at: 2, message: null });
  assert.deepEqual([s.markets.rank.status, s.markets.rank.data, s.markets.rank.sort], ['error', data, 'volume']);
  assert.equal(R.rankLoaded(s, { sort: 'price', data: {}, at: 3 }), s, 'an unknown sort changes nothing');
});

test('Stocks › China A is a region of Stocks, a tab starting from Most traded', () => {
  let s = R.setMarketsSort(emptyState(), 'movers');
  s = R.setMarketsRegion(R.setMarketsTab(s, 'stocks'), 'cn');
  assert.deepEqual([s.markets.tab, s.markets.region, s.markets.sort], ['stocks', 'cn', 'volume']);
  assert.equal(R.setMarketsTab(s, 'china'), s, 'no China tab');
});

test('an A share page keeps its range and its history like an Account market', () => {
  let s = R.setRange(emptyState(), { id: 'cn:600519', range: '5D' });
  assert.equal(s.markets.candles['cn:600519'].range, '5D');
  s = R.candlesLoaded(s, { id: 'cn:600519', range: '5D', data: { ok: true, range: '5D', sessions: [] }, at: 1 });
  assert.equal(s.markets.candles['cn:600519'].status, 'ready');
  assert.equal(R.setRange(emptyState(), { id: 'cn:12345', range: '5D' }).markets.candles['cn:12345'], undefined);
});

test('the lightbox opens on an attachment and closes', () => {
  const s = { ...emptyState(), conversations: [hostConv('a'), hostConv('b')] };
  assert.equal(s.lightbox, null, 'none open at boot');
  const open = R.openLightbox(s, { attachmentId: 'att-1', name: 'chart.png' });
  assert.deepEqual(open.lightbox, { attachmentId: 'att-1', name: 'chart.png' });
  assert.deepEqual(R.openLightbox(s, { attachmentId: 'att-1' }).lightbox, { attachmentId: 'att-1', name: '' }, 'a nameless image');
  for (const bad of [{}, { attachmentId: '' }, { attachmentId: 7 }, undefined]) assert.equal(R.openLightbox(s, bad), s, JSON.stringify(bad));
  assert.equal(R.closeLightbox(open).lightbox, null);
  assert.equal(R.closeLightbox(s), s, 'closing none is no change');
  // leaving the conversation closes it: another conversation, another screen
  assert.equal(R.nav(open, { screen: 'messages', id: 'b' }).lightbox, null);
  assert.equal(R.nav(open, { screen: 'discover', id: null }).lightbox, null);
});

test('openDetails opens Details and leaves it open', () => {
  const s = R.nav({ ...emptyState(), conversations: [hostConv('a')] }, { screen: 'messages', id: 'a' });
  const opened = R.openDetails(R.openSettings(s));
  assert.equal(opened.detailsOpen, true);
  assert.equal(opened.settingsOpen, false, 'one overlay at a time');
  assert.equal(R.openDetails(opened), opened, 'open already: unchanged, never closed');
});

test('boxQuote takes one > line within the limit; boxUnquote clears; the Desk keeps it on either tab, any other page drops it', () => {
  const s0 = emptyState();
  assert.equal(s0.boxQuote, null);
  const s1 = R.boxQuote(s0, { line: '> NVDA · 09:58 ET' });
  assert.equal(s1.boxQuote, '> NVDA · 09:58 ET');
  assert.equal(R.boxQuote(s0, { line: '> a\nb' }).boxQuote, null, 'a line break');
  assert.equal(R.boxQuote(s0, { line: '> a\rb' }).boxQuote, null, 'a carriage return');
  assert.equal(R.boxQuote(s0, { line: `> ${'x'.repeat(QUOTE_MAX)}` }).boxQuote, null, 'over the limit');
  assert.equal(R.boxQuote(s0, { line: `> ${'x'.repeat(QUOTE_MAX - 2)}` }).boxQuote?.length, QUOTE_MAX, 'at the limit');
  assert.equal(R.boxQuote(s0, { line: 'NVDA' }).boxQuote, null, 'no > prefix');
  assert.equal(R.boxUnquote(s1).boxQuote, null);
  const onDesk = R.nav(s1, { screen: 'desk', id: null });
  assert.equal(R.nav(onDesk, { screen: 'desk', id: 'routines' }).boxQuote, '> NVDA · 09:58 ET');
  assert.equal(R.nav(onDesk, { screen: 'markets', id: null }).boxQuote, null);
  // entering the Memory position (any tab, or a record) drops it, as leaving the Desk does; Routines back to the Feed keeps it
  const onRoutines = R.nav(onDesk, { screen: 'desk', id: 'routines' });
  assert.equal(R.nav(onRoutines, { screen: 'desk', id: null }).boxQuote, '> NVDA · 09:58 ET');
  assert.equal(R.nav(onDesk, { screen: 'desk', id: 'memory', tab: 'strategies' }).boxQuote, null);
  assert.equal(R.nav(onRoutines, { screen: 'desk', id: 'memory', tab: 'lessons' }).boxQuote, null);
  assert.equal(R.nav(onDesk, { screen: 'desk', id: 'memory', tab: 'strategies', strategy: 'cn-market' }).boxQuote, null);
});
