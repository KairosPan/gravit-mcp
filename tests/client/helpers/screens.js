// The screen corpus: every state css.test.js draws, named, so a test can hold each screen to its bytes (words-golden.test.js)
// or to its classes (css.test.js). Paths below resolve from tests/client/helpers/.
import { regionOptions } from '../../../client/js/host/regions.js';
import { readFileSync } from 'node:fs';
import { renderNav } from '../../../client/js/render/rail.js';
import { renderColumn, COLUMN_SCREENS } from '../../../client/js/render/column.js';
import { renderMessagesScreen } from '../../../client/js/render/messages.js';
import { renderTaskScreen } from '../../../client/js/render/task.js';
import { renderHistoryScreen } from '../../../client/js/render/history.js';
import { renderMarketsScreen } from '../../../client/js/render/markets.js';
import { renderSettings, renderAccountScreen, renderSellMany } from '../../../client/js/render/account.js';
import { renderSheet } from '../../../client/js/render/owner.js';
import { renderShortcuts } from '../../../client/js/render/shortcuts.js';
import { renderConnectDrawer } from '../../../client/js/render/identity.js';
import { renderTradeScreen } from '../../../client/js/render/trade.js';
import { ticketOf } from '../../../client/js/host/trade-view.js';
import { fieldsOf } from '../../../client/js/host/sheet-view.js';
import { askedOf } from '../../../client/js/host/sheet.js';
import { renderDiscover, renderPlugin } from '../../../client/js/render/discover.js';
import { renderDeskScreen } from '../../../client/js/render/desk-page.js';
import { renderFeed } from '../../../client/js/render/desk-feed.js';
import { deskFeed, feedAlert, feedRow, feedReason, FEED_ITEMS, MIXED_ITEMS } from './desk-feed.js';
import { renderModule } from '../../../client/js/render/modules.js';
import { renderRunSheet } from '../../../client/js/render/run-sheet.js';
import { renderMemoryAct } from '../../../client/js/render/memory-act.js';
import { renderBox } from '../../../client/js/render/box.js';
import { newSheet } from '../../../client/js/host/run-sheet-view.js';
import { MODULES } from '../../../client/js/host/modules-view.js';
import { t, said } from '../../../client/js/i18n/words.js';
import { listings, modulesListing } from './inventory.js';
import { setMarkdown } from '../../../client/js/render/thread.js';
import { reducers as R } from '../../../client/js/reducers/index.js';
import { exploreQueryOf, rankQueryOf, chainQueryOf } from '../../../client/js/host/market-view.js';
import { optionChainOf } from '../../../client/js/wire/options.js';
import { cryptoOptionsList, usOptionsList, btcChain, NO_OPTIONS } from './options.js';
import { localQuoteOf } from '../../../client/js/wire/local.js';
import { computeQuoteOf } from '../../../client/js/wire/compute.js';
import { computeSpot, computeAll, h100Quote, deepseekQuote, h100History } from './compute.js';
import { emptyState } from '../../../client/js/data/empty.js';
import { MIN } from '../../../client/js/time.js';
import { VIEW_1027 } from './lunhui-view.js';
import { EVENT_VIEW, EVENT_VIEW_ID, EVENT_VIEW_WITH_B, EVENT_VIEW_V2, EVENT_VIEW_V2_ID, EVENT_VIEW_V2_RAW } from './event-view.js';
import { stockDrawerHtml } from '../../../client/js/render/lunhui/stock.js';
import { deskStatus, DESK_NOW } from './desk-status.js';
import { deskPageStatus, deskRoutines, deskFollows, followProposal, deskFollow, followingNews, FOLLOWING } from './desk-page.js';
import {
  memoryLessons, memoryNotConnected, memoryWaiting, memoryProposals, armedLesson, changedLesson, unarmedLesson, retiredLesson, refusedLesson, brokenLesson, memoryReseal,
  memoryDecisions, memoryDecisionRows, memoryWaitingProposals, memoryHealthFull,
} from './memory-page.js';
import { CHANNELS, TASKS, overviewOf, cardWire, recordWire } from './strategies.js';
import { cardOfFolder, recordOfFolder } from '../../../client/js/host/strategy-sources.js';
import { isMemoryRoute } from '../../../client/js/router.js';
import { picturesOf } from '../../../client/js/host/desk-feed-items.js';
import { editorHtml, dropOverlay, lightboxHtml, feedLightboxHtml } from '../../../client/js/composer/view.js';
import { DEFAULT_LIMITS } from '../../../client/js/composer/files.js';
import { slashItems, atItems } from '../../../client/js/composer/menus.js';
import { sessionUri } from '../../../client/js/composer/draft.js';
import { SHEET_KINDS, letDeviceSeedOf, removeDeviceSeedOf, paperSeedOf, signOutSeedOf } from '../../../client/js/host/sheet-view.js';
import { closeSeedOf, amendSeedOf, leverageSeedOf } from '../../../client/js/host/sheet-market.js';
import { moveSeedOf, earnSeedOf, subWalletSeedOf } from '../../../client/js/host/sheet-money.js';
import { positionsOf, openOrdersOf } from '../../../client/js/host/account-view.js';
import { receiveRowsOf } from '../../../client/js/host/money-view.js';
import { earnPage, earnBody } from './earn-fixture.js';
import { createStore } from '../../../client/js/store.js';
import { startRunSheet } from '../../../client/js/host/run-sheet.js';
import { boot } from '../../../client/js/app.js';
import { fakeWindow } from './fake-dom.js';
import { valueEditor } from './value-editor.js';

// the corpus' clock: a local time, so a state's clock prints the same only under one zone (the golden sets America/New_York)
export const NOW = new Date(2026, 9, 19, 14, 7).getTime();
export const conv = (id, over = {}) => ({ id, title: 'T ' + id, kind: 'gravit', members: ['gravit'], memberSessions: [], channel: null, preset: 'gravit', running: false, live: false, updatedAt: NOW - 5 * MIN, created: null, messages: [], loaded: false, preview: null, usage: null, thinking: null, lastSeen: 0, ...over });
const m = (id, over = {}) => ({ id, seq: 1, at: NOW, from: 'gravit', kind: 'text', text: 'hello', data: {}, ...over });
const KINDS = [
  m('e1', { from: 'you', text: 'hi' }), m('e2', { data: { markdown: true, interrupted: true } }), m('e3', { from: 'system', text: 'round 1' }),
  m('tc1', { kind: 'tool', text: 'bash', data: { callId: 'c1', title: 'ls', result: 'ok', isError: true } }),
  m('ev-1', { kind: 'card', text: 'Your call', data: { eventId: 'ev-1', sessionId: 's1', venue: 'paper-1', line: 'Account seat' } }),
  m('ev-2', { kind: 'approval', text: 'Run?', data: { eventId: 'ev-2', sessionId: 's1', toolName: 'bash', reason: 'audit', displayReason: 'Run?' } }),
  m('ev-3', { kind: 'question', text: '', data: { eventId: 'ev-3', sessionId: 's1', questions: [{ id: 'q1', question: 'Pin?', header: 'Gate', options: [{ label: 'Yes', description: 'd' }] }, { id: 'q2', question: 'More?' }] } }),
  m('ev-4', { kind: 'card', text: 'Done', answer: 'elsewhere', data: { eventId: 'ev-4', sessionId: 's1' } }),
  m('rc1', { kind: 'receipt', text: 'Order accepted', data: {} }), m('rc2', { kind: 'refusal', text: 'no', data: { code: 'E1' } }),
  m('e9', { from: 'buffett', text: '买', data: { name: '巴菲特型' } }),
  m('e10', { from: 'system', text: 'runtime snapshot', data: { source: 'runtime' } }),
  // gravit's composed answers (Lunhui run view plan 2), their views loading, loaded, failed and loaded without breadth (lunhuiStates); the first folds e2
  ...['loading', 'loaded', 'failed', 'bare'].map((run, i) => m(`p${i}`, { kind: 'composed', text: '弱势日', data: { callId: String(i), strategy: 'cn-market', run, summary: '弱势日', blocks: [{ kind: 'verdicts' }, { kind: 'breadth', title: '涨跌' }, { kind: 'indices', focus: { from: '14:00', to: '15:00' } }, { kind: 'sources' }, { kind: 'ladder' }, { kind: 'yesterday' }, { kind: 'signals' }], choices: [{ label: 'Next', stock: 'sh600001' }], modules: [] } })),
];
// the composed answers' views by state (host/lunhui.js viewKey)
// (ui: the loaded answer s1-p1 with no picks, then with a tile open and its breadth by change)
// the stock drawer open on the loaded answer's view (plan 3, task 4): a limit-up with its line, a first board without, a name the
// view does not hold, and the drawer over a view loading and failed
const stockStates = s => [['loaded', '600011'], ['loaded', '600001'], ['loaded', '002001'], ['loaded', '999999'], ['loading', '600001'], ['failed', '600001']]
  .map(([run, code]) => { const l = lunhuiStates(s); return { ...l, lunhui: { ...l.lunhui, stock: { key: `cn-market/${run}/`, code } } }; });
const lunhuiStates = (s, ui = {}) => ({ ...s, lunhui: { views: { 'cn-market/loading/': { status: 'loading' }, 'cn-market/loaded/': { status: 'loaded', view: VIEW_1027 }, 'cn-market/failed/': { status: 'failed', error: 'HTTP 404' }, 'cn-market/bare/': { status: 'loaded', view: { ...VIEW_1027, breadth: null } } }, ui } });

const asset = (id, over = {}) => ({ id, market: id.slice(0, id.indexOf(':')), symbol: id.slice(id.indexOf(':') + 1), name: id.slice(id.indexOf(':') + 1), exchange: 'NASDAQ', currency: id.startsWith('cn:') ? 'CNY' : 'USD', ...over });
const quote = (id, over = {}) => ({ id, market: id.slice(0, id.indexOf(':')), symbol: id.slice(id.indexOf(':') + 1), price: 10, prev_close: 9, change: 1, change_pct: 1.5, volume: 1000, as_of: '2026-10-19T14:30:00Z', received_at: null, volume_as_of: null, source: 'Alpaca', feed: 'iex', basis: 'previous_close', quote_status: 'live', market_status: 'closed', message: '', ...over });
// a tab's read landed for the query the screen asks (market-view.js exploreQueryOf): drawn under these filters; on the
// Watchlist (Markets' first tab) its unscoped read, `limit=200`
const exploreFor = (s, data) => R.exploreLoaded(s, { tab: s.markets.tab, data, at: NOW, query: exploreQueryOf(s.markets) });

// Markets over the stand-in's answers (tests/fixtures/account/): the empty Watchlist it opens on; Crypto on All sources with the
// Account's rows and events (one past its end), an A share and a star the Account could not find on the Watchlist, a quote in
// view; another tab before its read; the Watchlist with a placeholder; Closing soonest; searching (its hits, on its way,
// refused); the face's wire polling; a full watchlist; a market's page with its history, its venues, what is held, working and
// stated, and a conversation naming it; an event's page with its outcomes; a page reading its history; an A share's page; a key
// no read lists
function marketStates() {
  const fx = name => JSON.parse(readFileSync(new URL(`../../fixtures/account/${name}.json`, import.meta.url), 'utf8'));
  const on = R.nav(emptyState(), { screen: 'markets', id: null });
  const all = fx('explore-all');
  all.items.push(fx('explore-predictions').items[0], {
    key: 'pm:0xab', kind: 'event', name: 'Will it rain in Paris on Sunday?', price: 0.12, change24h: -0.01, volumeUsd24h: 18000, category: 'Climate',
    closeTime: '2026-10-20T00:00:00.000Z', pastEnd: true, tabs: ['all', 'predictions'], at: [],
  });
  let read = exploreFor(R.setMarketsSource(R.setMarketsTab(on, 'crypto'), 'all'), all);
  read = R.watchlistLoaded(read, { items: [asset('cn:600519', { name: 'Kweichow Moutai', exchange: 'SH' }), asset('us:ZZZZ', { name: 'Zed Corp' })], error: null });
  read = R.askedOfAccount(read, { faceId: 'us:ZZZZ', key: null });
  read = R.quotesUpdated(read, { quotes: { 'cn:600519': quote('cn:600519', { change_pct: -1 }) }, providers: [], status: 'streaming' });
  read = R.accountQuotesLoaded(read, { quotes: [{ venue: 'broker', symbol: 'NVDA', market: { price: 183.1, quoteAt: '2026-10-19T14:00:00Z', quoteFrom: 'Stand-in Broker · real time' } }] });
  const starred = R.accountWatchLoaded(read, { items: ['coin:BTC', 'kalshi:KXGONE'], error: null });
  const withAccount = s => R.statementLoaded(R.holdingsLoaded(R.accountLoaded(s, { data: fx('account'), at: NOW }), { data: fx('holdings'), at: NOW }), { data: fx('statement'), at: NOW });
  const page = (id, s = read) => R.nav(withAccount(s), { screen: 'markets', id });
  const searching = q => R.setMarketsQuery(read, q);
  return [
    on, read, R.setMarketsTab(read, 'stocks'), R.setMarketsTab(starred, 'watchlist'), R.setMarketsSort(read, 'closing'),
    R.resultsLoaded(searching('fed'), { data: fx('explore-predictions'), at: NOW }), searching('zz'),
    R.resultsFailed(searching('zz'), { at: NOW, message: 'The account is busy' }),
    R.quotesUpdated(R.setMarketsTab(read, 'stocks'), { quotes: {}, providers: [], status: 'polling' }),
    R.watchlistLoaded(read, { items: read.markets.watchlist, error: 'full' }),
    { ...R.candlesLoaded(page('coin:BTC', starred), { id: 'coin:BTC', range: '1D', data: fx('candles'), at: NOW }), conversations: [conv('s7', { title: 'Is BTC cheap?' })] },
    page('event:predict:SI-FEDCUT-DEC'),
    // a market page's four reads (plan 4a Task 4): You here with what agents do here, the order book
    R.depthLoaded(R.depthLoaded(page('coin:SOL'), { id: 'coin:SOL', part: 'here', data: fx('asset-sol'), at: NOW }), { id: 'coin:SOL', part: 'book', data: fx('book'), at: NOW }),
    R.candlesLoading(page('stock:NVDA'), { id: 'stock:NVDA', range: '5D' }),
    page('cn:600519'), page('coin:GONE'),
    // an A share's 5D history: the sessions on one grid, the previous close dashed, a hairline between sessions
    R.candlesLoaded(R.setRange(page('cn:600519'), { id: 'cn:600519', range: '5D' }), { id: 'cn:600519', range: '5D', at: NOW,
      data: { ok: true, range: '5D', sessions: ['2026-10-29', '2026-10-30'].map(date => ({ date, prec: 100, price: [100, 101, 102], amount: [1, 1, 1] })) } }),
    // the desk (plan 2026-11-01-desk-p3-watch Task 11): the Desk tab's two places, kept as the Watchlist since it left Markets
    // (desk-page plan 1 Task 5), before the desk's status and with it; a level's mark on its row and on its page
    R.setMarketsTab(read, 'watchlist'), R.deskLoaded(R.setMarketsTab(read, 'watchlist'), { data: deskStatus(), at: NOW }),
    R.deskLoaded(read, { data: deskStatus(), at: NOW }), R.deskLoaded(page('stock:NVDA'), { data: deskStatus(), at: NOW }),
  ];
}

// Account over the stand-in's answers (tests/fixtures/account/): Portfolio read (stale, after a refusal), a page the face does
// not recognise, failed with nothing loaded, loading, the Statement open, Settings, Venues with a venue's Details, Agents, Cards
function accountStates() {
  const fx = name => JSON.parse(readFileSync(new URL(`../../fixtures/account/${name}.json`, import.meta.url), 'utf8'));
  const on = R.nav(emptyState(), { screen: 'account', tab: 'portfolio' });
  let read = R.accountLoaded(on, { data: fx('account'), at: NOW });
  for (const [loaded, name] of [['holdingsLoaded', 'holdings'], ['paperLoaded', 'holdings-paper'], ['historyLoaded', 'history'], ['statementLoaded', 'statement'], ['agentsLoaded', 'agents']]) {
    read = R[loaded](read, { data: fx(name), at: NOW });
  }
  const seated = seatedOf(read);
  const at = tab => R.nav(seated, { screen: 'account', tab });
  return [
    R.accountFailed(read, { at: NOW, message: 'The Account is locked until its owner signs in.' }), R.accountLoaded(on, { data: { ok: true, available: false }, at: NOW }), R.accountFailed(on, { at: NOW }), R.accountLoading(on),
    R.openStatement(read), R.openSettings(read), R.openVenueDetails(at('venues'), 'ex'), at('agents'), at('cards'), ...ownerStates(read),
    // the owner's keys on a page that signs, one Revoke asked twice
    ...['agents', 'cards'].map(tab => R.ownerStanding(at(tab), { role: 'signs', kid: 'a5048199a8081854' })),
    R.askConfirm(R.ownerStanding(at('agents'), { role: 'signs', kid: 'a5048199a8081854' }), { action: 'revoke', name: 'Claude Code', address: '0x3a087530887bd175ccc38828ee3776e5b6ea1ac6' }),
    // the Venues' keys on a page that signs: one Disconnect asked twice, a paper venue's Details with Top up and Start over
    R.askConfirm(R.openVenueDetails(R.ownerStanding(at('venues'), { role: 'signs', kid: 'a5048199a8081854' }), 'paper-momentum'), { action: 'disconnect', venue: 'ex', name: 'Stand-in Exchange' }),
    // Sell many's drawer (plan 4b Task 3): the picks, then the legs with their answers
    ...sellManyStates(R.ownerStanding(read, { role: 'signs', kid: 'a5048199a8081854' })),
    // Identity (plan B1b Task 1): connected with Details open, a stranger and a draft, on a page that signs; nothing connected on one
    // that does not; the account not answering
    ...identityStates(at('identity')),
  ];
}

const seatedOf = read => R.seatLoaded(read, { data: { ok: true, url: 'http://127.0.0.1:4820', reachable: true, asOf: '2026-10-19T14:00:00Z', mode: 'guard', writes: { on: true, capUsd: 100 }, seat: { name: 'gravit', status: 'admitted', address: '0xab12', limits: [] }, venues: [], cards: [] }, at: NOW });

// Account › Identity's read on a page that signs: Telegram connected and failing to poll, a stranger, quiet hours
function identitySigning(base) {
  const read = {
    ok: true, networks: [{ network: 'telegram', speaksAs: '@gravit_desk_bot', talksOnlyWith: '@pan', since: '2026-11-03T15:20:00.000Z', fingerprint: 'ab12cd34', state: 'connected', polling: false, pollFailing: { since: '2026-11-04T14:00:00.000Z', reason: 'ENOTFOUND' } }],
    routing: { chat: ['telegram'], alerts: [], brief: [], cards: [], fills: [] }, quiet: { from: '23:00', to: '07:00', zone: 'America/New_York' },
    strangers: [{ network: 'telegram', sender: '0123456789ab', masked: '…789', count: 3, last: '2026-11-04T13:02:00.000Z' }],
  };
  return R.ownerStanding(R.identityLoaded(base, read), { role: 'signs', kid: 'a5048199a8081854' });
}

function identityStates(base) {
  const signing = identitySigning(base);
  return [
    R.identityTick(R.identityDetails(signing), { row: 'brief', network: 'telegram', on: true }),
    R.identityLoaded(base, { ok: true, networks: [], routing: {}, quiet: null, strangers: [] }),
    R.identityFailed(base, 'The account did not answer.'),
    // Connect Telegram (Task 2): sheets 1 to 3 in the drawer (2 with its QR and a conflict, 3 refused with Start again), and (where
    // sheet 4, the owner sheet, stood until sign-only-money) the Identity tab after This is me connected
    ...connectStates(signing),
  ];
}

function connectStates(signing) {
  const pending = { id: '0123456789abcdef0123456789abcdef', network: 'telegram', bot: { id: '777', username: 'gravit_desk_bot', name: 'gravit' }, link: 'https://t.me/gravit_desk_bot', qr: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: '2026-11-04T15:10:00.000Z', state: 'conflict' };
  const heard = { ...pending, state: 'heard', sender: { id: '555000123', name: 'Pan', handle: '@pan', masked: '…123', text: '/start' } };
  const open = R.identityConnectOpen(signing);
  return [
    R.identityConnectSet(open, { busy: true, error: t('identity.connect.empty') }),
    R.identityConnectSet(open, { step: 2, pending }),
    R.identityConnectSet(open, { step: 3, pending: heard, error: 'This connection is gone: it expired or was closed. Start again.' }),
    R.identityConnectClose(R.identityConnectSet(open, { step: 3, pending: heard })),
  ];
}

function sellManyStates(base) {
  const it = asset => ({ asset, venue: 'ex', venueName: 'Stand-in Exchange', action: 'sell', symbol: `${asset}/USDT`, held: 2, sellQty: 2, usd: 20, ready: true });
  const prepared = { action: { type: 'liveOrder' }, shown: [{ name: 'Sell', value: 'SOL/USDT' }], quote: { order: { words: 'sell 2 SOL', notionalUsd: 20 } } };
  const picking = { status: 'picking', venue: '', items: [it('SOL'), it('ETH')], hidden: 1, missing: [], picked: [0], qtys: {}, legs: [], full: false };
  return [R.sellManySet(base, picking), R.sellManySet(base, { ...picking, status: 'reviewing', legs: [{ item: it('SOL'), state: 'ready', prepared }, { item: it('ETH'), state: 'refused', why: 'no' }] })];
}

// the owner device (render/owner.js): the pair box, Sign in, Devices with a device waiting; the sheets — a Let in incomplete, a
// limit's pick, a card ready with its countdown, the same form changed under its preparation, a refusal with Prepare again
function ownerStates(read) {
  const prepared = JSON.parse(readFileSync(new URL('../../fixtures/account/prepared-card.json', import.meta.url), 'utf8'));
  const page = { ...read.account.data, signers: { ...read.account.data.signers, pendingDevices: [{ kid: '0123456789abcdef', at: '2026-10-19T14:00:00Z' }] } };
  const signs = R.ownerStanding(R.accountLoaded(read, { data: page, at: NOW }), { role: 'signs', kid: 'a5048199a8081854' });
  const sheet = (kind, seed, s = signs) => R.sheetOpen(s, { kind, seed, fields: fieldsOf(kind, seed) });
  const card = sheet('approveCard', { card: 'card-0001', hash: '0xdf', decision: 'approve' });
  const ready = R.sheetPrepared(card, { prepared, at: NOW, asked: askedOf(card.sheet), deadline: NOW + 125_000 });
  const letIn = R.sheetPrepared(sheet('letIn', { address: '0x00000000000000000000000000000000000000ab', name: 'Claude Code' }), { prepared, at: NOW, asked: 'another draft', deadline: null });
  // a connect sheet with its check under the fields: the option elsewhere, so the check is the Account page
  const connect = sheet('connect', { options: [{ connector: 'live:robinhood', label: 'Robinhood', needs: 'sign-in', kind: 'robinhood', elsewhere: true }], connector: 'live:robinhood' });
  return [
    R.ownerStanding(read, { role: 'needs-code', kid: '' }), R.ownerStanding(read, { role: 'signed-out', kid: 'a5048199a8081854' }), R.openSettings(signs),
    sheet('letIn', {}), sheet('limit', { address: '0xb0b', name: 'Scout', venues: [{ id: 'paper-1', name: 'Paper', paper: true }] }), ready, letIn,
    R.sheetRefused(card, { message: 'prepare it again', again: true }), connect,
  ];
}

// Trade over the stand-in's answers: the picker with what was said and no ticket; a ticket nothing typed; ready with its quote,
// What you sign and the minutes, then changed under it; a prediction's ticket; a limit with extended hours; a refusal with
// Prepare again; a page that does not sign; a search on its way and the Account not read yet
function tradeStates() {
  const fx = name => JSON.parse(readFileSync(new URL(`../../fixtures/account/${name}.json`, import.meta.url), 'utf8'));
  const all = fx('explore-all');
  all.items.find(i => i.key === 'stock:NVDA').at[0].session.extendedHours = true;
  const ready = d => ({ status: 'ready', data: d, at: NOW });
  const s0 = emptyState();
  const base = {
    ...s0, route: { screen: 'trade', id: null },
    markets: { ...s0.markets, explore: { all: ready(all) }, watch: ['coin:BTC'] },
    account: { ...s0.account, status: 'ready', data: fx('account'), holdings: ready(fx('holdings')) },
    owner: { ...s0.owner, role: 'signs', kid: 'a5048199a8081854' },
    trade: { ...s0.trade, picks: { crypto: ready({ ...all, items: all.items.filter(i => i.tabs.includes('crypto')) }), predictions: ready(fx('explore-predictions')) } },
  };
  const ticket = (open, fields = {}, s = base) => {
    const on = { ...s, trade: { ...s.trade, kind: open.kind ?? s.trade.kind, ticket: { id: open.id, side: open.side ?? 'buy', venue: open.venue ?? null, outcome: open.outcome ?? 0 } } };
    const tk = ticketOf(on, NOW);
    return R.sheetOpen(on, { kind: 'order', seed: { id: open.id, ticket: tk }, fields: { venue: tk.venue, side: tk.side, outcome: String(tk.outcome), amount: '', unit: 'usd', orderType: 'market', limit: '', extendedHours: false, ...fields } });
  };
  const eth = ticket({ id: 'coin:ETH' }, { amount: '25' });
  const prepared = R.sheetPrepared(eth, { prepared: fx('prepared-order'), at: NOW, asked: askedOf(eth.sheet), deadline: NOW + 125_000 });
  return [
    { ...base, trade: { ...base.trade, said: 'Bought 0.04 ETH @ 3,120.50 · Stand-in Exchange' } }, ticket({ id: 'coin:ETH' }), prepared,
    R.sheetField(prepared, { name: 'amount', value: '30' }), ticket({ id: 'event:predict:SI-FEDCUT-DEC', kind: 'predictions', side: 'sell', venue: 'predict' }),
    ticket({ id: 'stock:NVDA', kind: 'stocks', venue: 'broker' }, { orderType: 'limit', extendedHours: true }), R.sheetRefused(eth, { message: 'The price moved', again: true }),
    ticket({ id: 'coin:ETH' }, {}, { ...base, owner: { ...base.owner, role: 'pending' } }),
    { ...base, trade: { ...base.trade, q: 'zz', results: { status: 'loading', data: null, at: null } }, account: { ...s0.account, status: 'loading' } },
  ];
}

// Messages with `id` the conversation /data/tasks names (plan 2 of one entry)
export const onConv = (s, id) => R.nav(R.tasksLoaded(s, { conversation: id, tasks: [], at: NOW }), { screen: 'messages', id: null });

// a strategy on the Desk's Memory (strategies-in-memory plan 1 Task 8, in the place the strategy page's 13 states held): S01's
// folder record; a record loading, unavailable, stale after a failed re-read and not found; the list not connected, of two
// cards (S01's with a conclusion, numbers and runs, S02's led by its thesis with no run) and of none; the memory's record
// (decisions, two earlier versions, who set it, its changes), again while the page signs; the list loading and unavailable;
// a retired record with no thesis, notes, runs, files or tasks
const S01 = 'lunhui-s01-repair';
const S02 = 'lunhui-s02-rotation';
const rowOf = name => CHANNELS.channels.find(c => c.name === name);
const memoryOn = (st, tab = 'strategies') => R.nav(st, { screen: 'desk', id: 'memory', tab });
const recordOn = (st, name = S01) => R.nav(st, { screen: 'desk', id: 'memory', tab: 'strategies', strategy: name });
/** S01's record as today's folders give it (host/strategy-sources.js recordOfFolder over the helper's answers). */
export const folderRecord = () => ({ connected: true, strategy: recordOfFolder(rowOf(S01), overviewOf(S01), TASKS.tasks) });
function strategyStates() {
  const on = recordOn(emptyState());
  const loaded = R.strategyLoaded(on, { name: S01, data: folderRecord(), at: NOW });
  const list = data => R.strategiesLoaded(memoryOn(emptyState()), { data, at: NOW });
  const memory = R.strategyLoaded(on, { name: S01, data: recordWire(), at: NOW });
  const retired = recordWire({
    card: cardWire({ status: 'retired', oneLine: null, next: null, numbers: [], thesisFirstLine: null, notes: 0, versions: 0, runs: { count: 0, newest: null } }),
    thesis: { version: 0, text: null, wrongIf: null, earlier: [] }, notes: [], analysis: { runs: [], runsOmitted: 0, latestRun: null }, files: [], tasks: [],
  });
  return [
    loaded, R.strategyLoading(on, { name: S01 }), R.strategyFailed(on, { name: S01, at: NOW, message: 'the face did not answer' }),
    R.strategyFailed(loaded, { name: S01, at: NOW + MIN, message: 'the face did not answer' }),
    R.strategyFailed(recordOn(emptyState(), 'no-such-one'), { name: 'no-such-one', at: NOW, message: 'no such strategy', missing: true }),
    list({ connected: false, why: 'no-home', say: 'No memory here', command: 'npx --no gravit-memory init' }),
    list({ connected: true, strategies: [cardWire(), cardOfFolder(rowOf(S02), overviewOf(S02))] }),
    list({ connected: true, strategies: [] }),
    memory, R.ownerStanding(memory, { role: 'signs', kid: 'k1' }),
    R.strategiesLoading(memoryOn(emptyState())), R.strategiesFailed(memoryOn(emptyState()), { at: NOW, message: 'the face did not answer' }),
    R.strategyLoaded(on, { name: S01, data: retired, at: NOW }),
  ];
}

// Discover: the shelves, a failed shelf, a query, a shelf's grid, every kind of page, its own line
// the task gravit started for a Run of Theme, as GET /data/tasks shows it
const runTask = { id: 't-run', title: 'Theme · 10-19', origin: 'web', state: 'running', group: 'running', steps: [], startedAt: NOW, lastEventAt: NOW, lastSeq: 1 };

export function discoverStates() {
  let all = emptyState();
  for (const [shelf, v] of Object.entries(listings())) all = R.shelfLoaded(all, { shelf, data: v.data, at: 1 });
  all = R.shelfLoaded(all, { shelf: 'modules', data: modulesListing(), at: 1 });
  const at = route => R.nav(all, route);
  const page = id => at({ screen: 'plugin', id });
  const unmounted = R.shelfLoaded(at({ screen: 'discover', id: null }), { shelf: 'modules', data: { ...modulesListing(), mounted: false }, at: 2 });
  return [
    unmounted, at({ screen: 'discover', id: 'research' }),
    // a card whose Run was sent to gravit (one-entry plan 2): before its task shows, Sent linking to Messages; once gravit
    // started the task of the Run's title, Running linking to the task
    R.moduleRunStarted(at({ screen: 'discover', id: 'research' }), { module: 'theme', title: 'Theme · 10-19', startedAt: NOW }),
    R.tasksLoaded(R.moduleRunStarted(at({ screen: 'discover', id: 'research' }), { module: 'theme', title: 'Theme · 10-19', startedAt: NOW }), { conversation: 'c-gravit', tasks: [runTask], at: NOW }),
    R.tasksLoaded(R.moduleRunStarted(at({ screen: 'module', id: 'theme' }), { module: 'theme', title: 'Theme · 10-19', startedAt: NOW }), { conversation: 'c-gravit', tasks: [runTask], at: NOW }),
    at({ screen: 'discover', id: null }), R.shelfFailed(at({ screen: 'discover', id: null }), { shelf: 'bots', at: 1 }), R.nav(emptyState(), { screen: 'discover', id: null }),
    R.setDiscoverQuery(at({ screen: 'discover', id: null }), 'rules'), at({ screen: 'discover', id: 'agents' }),
    page('mcp:alpaca-kit'), page('bot:buffett'), page('agent:codex'), page('agent:claude'), page('agent:gravit'), page('bot:nobody'),
    R.gravitLoaded(page('agent:gravit'), { host: { cwd: '/r', home: '/h', attachedSessions: 1, version: 'v' }, model: false, keys: { DEEPSEEK_API_KEY: { configured: true } } }),
    R.skillLoaded(page('skill:rules'), { name: 'rules', detail: { content: '# R', group: 'mechanics' } }),
    R.discoverStatus(at({ screen: 'discover', id: null }), { line: 'connect: binary did not answer on this machine', bad: true }),
    R.modelsLoaded(R.startEdit(page('bot:buffett'), { kind: 'bot', id: 'buffett' }), { choices: [{ value: 'deepseek/deepseek-chat', label: 'DeepSeek · Chat' }] }),
    R.modelsLoaded(at({ screen: 'discover', id: 'create' }), { choices: [] }),
    R.shelfLoaded(page('bot:buffett'), { shelf: 'bots', data: { ok: true, bots: [{ ...listings().bots.data.bots[1], broken: 'cannot mount' }] }, at: 2 }),
    ...moduleStates(all),
  ];
}

// the abilities (spec 2026-11-13 §4.4), pinned by name after the other named states (discoverStates sits amid the indexed states,
// so a state put there would move every name after it): the event analog's page with gravit's conversation known and with
// none, the read-through's page with its ability off, and the Abilities grid with it off beside the event analog
function abilityStates() {
  const base = listings => {
    let s = emptyState();
    for (const [shelf, v] of Object.entries(listings)) s = R.shelfLoaded(s, { shelf, data: v.data, at: 1 });
    return R.shelfLoaded(s, { shelf: 'modules', data: modulesListing(), at: 1 });
  };
  const conversing = s => R.tasksLoaded(s, { conversation: 'c-gravit', tasks: [], at: NOW });
  const off = listings();
  off.abilities.data.abilities[1] = { ...off.abilities.data.abilities[1], state: 'off', rows: off.abilities.data.abilities[1].rows.map(r => ({ ...r, enabled: false, phase: null })) };
  return [
    ['discover-ability-page', conversing(R.nav(base(listings()), { screen: 'plugin', id: 'ability:event-analogs' }))],
    ['discover-ability-page-no-conversation', R.nav(base(listings()), { screen: 'plugin', id: 'ability:event-analogs' })],
    ['discover-ability-page-off', conversing(R.nav(base(off), { screen: 'plugin', id: 'ability:read-through' }))],
    ['discover-abilities-grid', conversing(R.nav(base(off), { screen: 'discover', id: 'abilities' }))],
  ];
}

// a Lunhui module's page: its latest artifact read, loading, failed; one with no run; before the listing; an unknown name
function moduleStates(all) {
  const at = id => R.nav(all, { screen: 'module', id });
  const ready = R.moduleArtifactLoaded(at('sentiment'), { module: 'sentiment', run: '20261028T020953Z-f3b89ce6', json: { module: 'sentiment' } });
  return [
    ready, R.moduleArtifactLoading(at('theme'), { module: 'theme' }), R.moduleArtifactFailed(at('counterevidence'), { module: 'counterevidence' }),
    R.shelfLoaded(at('mode'), { shelf: 'modules', data: { ok: true, mounted: true, channels: [] }, at: 2 }),
    R.nav(emptyState(), { screen: 'module', id: 'leader' }), at('nope'),
    ...runSheetStates(all),
  ];
}

// a module card's Run sheet: a market card with its source line, a Leader with a bad code and what was said, a strategy's
// review with its cite read-only, a Mode that cannot run
function runSheetStates(all) {
  const listing = modulesListing();
  const open = (module, over = {}) => R.runSheetOpen(R.nav(all, { screen: 'discover', id: null }), { ...newSheet(listing, module), ...over });
  return [
    open('theme'), open('leader', { stocks: 'sz300750', said: "Couldn't send — the conversation may exist untitled in the channel" }),
    open('counterevidence'), open('mode'),
  ];
}

// the right column's search (plan 2 of the dsh UI port): searching, nothing found, failed, results with a marked snippet, an
// archived hit and the more-than-twenty line
export function searchStates(s) {
  const q = (q, then) => { const st = R.setSearchQuery(s, q); return then ? then(st, q) : st; };
  return [
    q('zz'), q('zz', (st, query) => R.searchContent(st, { query, items: [], hasMore: false })), q('zz', (st, query) => R.searchFailed(st, { query })),
    q('T', (st, query) => R.searchContent(st, { query, items: [{ sessionId: 's1', snippet: 'a T b', match: [2, 3] }], hasMore: true })),
  ];
}

// the states stage 1 can show: loading, a conversation with every kind, a group thinking, Details, the task kinds, Settings, the
// conversation off and loading, a bad status, the rail folded
export function everyState() {
  const base = R.hostList(emptyState(), { conversations: [conv('s1', { messages: KINDS, running: true, usage: { tokenUsage: { outputTokens: 1 }, contextPressure: 0.5 }, stats: { turns: 1, steps: 2, llmMs: 900, toolMs: 0, ttftMs: 300, ttftSteps: 2, decodeMs: 500, decodeTokens: 20 }, created: NOW }), conv('g', { kind: 'group', members: ['gravit', 'buffett'], thinking: 'text', messages: [m('g1', { from: 'buffett', text: 'hold', data: { name: 'Buffett Type', markdown: true, memberSessionId: 'm1', memberTurn: 2 } })] })], channels: [{ workspaceId: 'w0', name: 'workbench', isRoot: true }, { workspaceId: 'w-cn', name: 'cn-market', isRoot: false, status: 'researching' }], bots: [{ id: 'buffett', name: 'Buffett Type' }] });
  const open = onConv(base, 's1');
  return [
    emptyState(), open, lunhuiStates(open), ...stockStates(open), lunhuiStates(open, { 's1-p1': { tile: 'environment', breadth: 'dist' } }), onConv(base, 'g'), R.toggleDetails(open), R.askConfirm(R.toggleDetails(open), { action: 'stopGravit', id: 's1' }),
    // (where the rename editor, New message and its New channel… stood: one-entry plan 2 Task 5 drew them away) the task kinds,
    // the conversation off, and its tasks loading
    taskKindStates(base), R.openSettings(open), R.tasksOff(open, { at: NOW }),
    R.nav(R.hostList(emptyState(), { conversations: base.conversations, channels: base.channels }), { screen: 'messages', id: null }),
    R.hostStatus(open, { line: 'Reconnecting…', bad: true }), R.toggleRail(open),
    ...searchStates(R.hostList(open, { conversations: [...open.conversations, conv('old', { title: 'T old', archived: 'face' })] })), // (where the pinned row stood: one-entry plan 2 Task 6)
    // where the side panel stood beside a strategy's page, gravit's dot on: S01's record loading (strategies-in-memory plan 1 Task 8)
    R.strategyLoading(recordOn(R.hostList(open, { conversations: open.conversations.map(c => (c.id === 's1' ? { ...c, updatedAt: NOW + MIN } : c)) })), { name: S01 }),
    R.traceLoaded(onConv(base, 'g'), { convId: 'g', msgId: 'g1', messages: [m('tg1', { kind: 'tool', text: 'account', data: { callId: 'g1c', name: 'mcp__alpaca-kit__account', result: JSON.stringify({ ok: true, equity: '1' }) } }), m('tg2', { from: 'system', text: 'context' })] }),
    R.toggleDetails(R.hostList(R.hostProjection(open, { convId: 's1', key: 'subagentCatalog', value: [{ id: 'k1', createdAt: 1, mode: 'continuable', label: 'Check' }, { id: 'k2', createdAt: 2, mode: 'unknown' }] }), { conversations: open.conversations, childRows: [{ sessionId: 'k1', parentSessionId: 's1', running: true, origin: 'subagent' }] })), ...marketStates(), ...accountStates(), ...strategyStates(), ...discoverStates(), ...tradeStates(),
    // the golden is append-only (golden-write.js): a state added later goes after these, so every pinned name keeps its state
    ...laterStates(),
    ...shortcutStates(open),
    // Slack in Account › Identity (plan B2 Task 7), merged from main after plan 6
    ...slackStates(identitySigning(R.nav(seatedOf(accountRead()), { screen: 'account', tab: 'identity' }))),
    // Settings › Language (plan 7 Task 9) pressed on 中文; the Settings states under ZH are screens-zh.json's (Task 10)
    R.setLang(R.openSettings(open), 'zh'),
    ...focusedMarketStates(),
    ...providerMarketStates(),
    // plan 2 of one entry, Task 3: a task's page, history and its list, and an old link waiting on the tasks
    ...sessionPageStates(base),
    // plan 2 of one entry, Task 4: the rail of tasks on Messages
    ...taskRailStates(base),
    // plan 2 of one entry, Task 5: the conversation known but not listed yet (its empty state, the rail beside it), and the
    // tasks' first read failed
    R.tasksLoaded(onConv(base, 'fresh'), { conversation: 'fresh', tasks: [{ id: 'ru', title: 'Price the basket', origin: 'web', state: 'running', group: 'running', steps: [], startedAt: NOW - 3 * MIN, lastEventAt: NOW - MIN, lastSeq: 1 }], at: NOW }),
    R.tasksFailed(R.nav(R.hostList(emptyState(), { conversations: base.conversations, channels: base.channels }), { screen: 'messages', id: null }), { at: NOW }),
    // plan 2 of one entry, Task 7: History's rows with a strategy and a preview, and one session read-only with its gates closed
    ...historyStates(base),
    // plan 2 of one entry, Task 8: a task's full process
    ...taskPageStates(base),
    // the final review's fixes: a waiting line whose gate this page has not seen yet (after a reload) points at its full process
    R.nav(R.tasksLoaded(R.hostList(base, { conversations: [...base.conversations, conv('wr', { title: 'Buy back the hedge' })] }), { conversation: 's1', tasks: [{ id: 'wr', title: 'Buy back the hedge', origin: 'web', state: 'waiting', group: 'you', steps: [], startedAt: NOW - 3 * MIN, lastEventAt: NOW - MIN, lastSeq: 1, waitingFor: { kind: 'approval', id: 'c9', tool: 'mcp__account__portfolio_place_order' } }], at: NOW }), { screen: 'messages', id: null }),
    // plan 3 of one entry, Task 7: the desk in the conversation - a phone text from each network and one naming none, a
    // schedule line, an alert line, and a line with no body
    deskFoldState(base),
    // plan 3 of one entry, Task 8: the rail beside the desk's lines and standing orders (no line of it since desk-page plan
    // 1 Task 6), a phone task naming its origin, and (a strategy's page listing its standing order until strategies-in-memory
    // plan 1 Task 8) S01's folder record
    ...deskRailStates(base),
    // iMessage in Account › Identity (the iMessage plan), appended after the states above (after one entry's plan 3 since the merge)
    ...imessageStates(identitySigning(R.nav(seatedOf(accountRead()), { screen: 'account', tab: 'identity' }))),
    // plan 4 of one entry, Task 5: Available to gravit on, off and unreadable, and a bot task's line on the rail
    ...rosterStates(base),
    // sign-only-money Task 5: Identity on a page that does not sign — This is me refused on Slack's sheet 3, quiet hours' clocks open
    // with the account's refusal under them, Block's refusal in Not you
    ...unsignedIdentityStates(R.nav(seatedOf(accountRead()), { screen: 'account', tab: 'identity' })),
    // sign-only-money Task 7: a browser that does not sign with Get a code, then asked with the code box; Settings › Devices with
    // how each signer came in and Remove; the removeDevice sheet
    ...deviceStates(accountRead()),
  ];
}

// the event tables (analog event table Task 7), pinned by name: in Messages, a report line carrying the NVDA view under it, one
// whose view is no longer kept and one whose read failed; on a task's page, its three named views newest first — the newest
// still being read, then one whose first group has its medians, then the NVDA view
const GONE_VIEW_ID = 'an-20260801-0000dead';
const FAILED_VIEW_ID = 'an-20260802-0000fa11';
const MEDIAN_VIEW_ID = 'an-20261112-0000cafe';
const NEWER_VIEW_ID = 'an-20261112-0000beef';
export function namedStates() {
  const report = (id, views) => m(id, { from: 'system', kind: 'task', text: '[task · CEO analogs · ready]', data: { form: 'report', task: 'wt', status: 'ready', title: 'CEO analogs', body: `Read ${views.join(', ')}`, views } });
  const named = EVENT_VIEW.groups.named.map((g, i) => (i === 0 ? { ...g, summary: { ...g.summary, x0: -0.0581, x60: 0.0203 } } : g));
  const median = { ...EVENT_VIEW, id: MEDIAN_VIEW_ID, groups: { ...EVENT_VIEW.groups, named } };
  const views = { [EVENT_VIEW_ID]: { status: 'loaded', view: EVENT_VIEW }, [GONE_VIEW_ID]: { status: 'failed', error: 'HTTP 404', gone: true },
    [FAILED_VIEW_ID]: { status: 'failed', error: 'HTTP 500', gone: false }, [MEDIAN_VIEW_ID]: { status: 'loaded', view: median }, [NEWER_VIEW_ID]: { status: 'loading' } };
  const messages = [report('r1', [EVENT_VIEW_ID]), report('r2', [GONE_VIEW_ID]), report('r3', [FAILED_VIEW_ID])];
  const thread = onConv(R.hostList(emptyState(), { conversations: [conv('ev', { messages, loaded: true })], channels: [], bots: [] }), 'ev');
  const task = { id: 'wt', title: 'CEO analogs', origin: 'web', state: 'done', group: 'done', steps: [], startedAt: NOW - 12 * MIN, lastEventAt: NOW - MIN, lastSeq: 1 };
  const worker = conv('wt', { title: 'CEO analogs', loaded: true, messages: [m('wt1', { text: 'Measured the cases' })] });
  const page = R.nav(R.tasksLoaded(R.hostList(emptyState(), { conversations: [conv('ev'), worker], channels: [], bots: [] }), { conversation: 'ev', tasks: [task], at: NOW }), { screen: 'task', id: 'wt' });
  const read = { status: 'loaded', task: { ...task, eventViews: [EVENT_VIEW_ID, MEDIAN_VIEW_ID, NEWER_VIEW_ID], namedViews: [EVENT_VIEW_ID, MEDIAN_VIEW_ID, NEWER_VIEW_ID] } };
  return [
    ['thread-event-table', { ...thread, analog: { tasks: {}, views } }],
    ['task-event-table', { ...page, analog: { tasks: { wt: read }, views } }],
    ['market-event-window', marketEventWindow()],
    ...abilityStates(),
    // the Desk page (desk-page plan 1 Task 3): its title alone before the desk's status is read
    ['desk-page', R.nav(emptyState(), { screen: 'desk', id: null })],
    // the Desk page drawn (desk-page plan 1 Task 4; desk-feed plan 3 Task 5, the switch over the Feed): monitoring with More
    // open on NVDA's card; paused; the desk off; an empty Feed with a standing order
    ...deskPageStates(),
    // the Routines tab (desk-page plan 2 Task 7; #/desk/routines since desk-feed plan 3 Task 5): a routine open with its history
    // and a test running, the other paused with a refused act's line, a standing order after them; Delete asked; the cap
    // spent; a store that cannot be read; and the Feed under its Reports filter with the report opened
    ...deskRoutineStates(),
    // the routine card in Messages (desk-page plan 3 Task 3): pending, with the turn's closing words left out; added, with its
    // first run; a change waiting, with the routine it replaces; a confirm refused for the limit
    ...routineCardStates(),
    // the memory's lessons on an order card (memory order card Task 6): on a task's page, a caveat; a red line with its
    // override form over a batch of two lines; an untold lesson beside a position not read; a memory not connected and a
    // line's fault; an answered card with what was registered; and the rail's line pointing at the task
    ...memoryGateStates(),
    // the owner's lessons on a Lunhui run's leaders (memory alert and Lunhui Task 5): under the ladder, a leader's caveat and
    // another's untold lesson; a run not checked; a memory not connected; and the drawer of a leader with a lesson
    ...memoryLunhuiStates(),
    // the gravit box (plan 1 of the box, Task 2): the ball on the Desk with two waiting and working; on Markets with a new
    // reply; the panel open on Markets with three messages and earlier ones; open on Account beside the Statement; open on Trade
    // beside a ticket; open on Discover with the conversation not listed yet
    ...boxStates(),
    // the gravit box (plan 1 of the box, Task 4): the panel open on the Desk with four tasks waiting on you (three lines and the
    // count) and, in the compact thread, a composed answer and an event table each one line to Messages
    ['box-panel-waiting', boxWaitingState()],
    // the page chip (plan 2 of the box, Task 2): the panel open on Markets with × taken, the ghost key that puts the page back
    ['box-panel-detached', R.boxDetach(R.boxOpen(R.nav(R.tasksLoaded(R.hostList(emptyState(), { conversations: [conv('bx')], channels: [], bots: [] }), { conversation: 'bx', tasks: [], at: NOW }), { screen: 'markets', id: null })))],
    // the caption (plan 2 of the box, Task 3): Messages with a message sent from the box on a stock's page, its words under
    // Asked from Markets · NVDA, the tag line not drawn
    ['thread-asked-from', onConv(R.hostList(emptyState(), { conversations: [conv('af', { loaded: true, messages: [m('af1', { from: 'you', text: 'why is it down', data: { onScreen: { page: 'Markets', id: 'stock:NVDA', at: null } } })] })], channels: [], bots: [] }), 'af')],
    // the Memory screen's frame (memory screen plan Task 2; the Desk's Memory since strategies-in-memory plan 1 Task 8):
    // before its reads answer; a memory not connected, its words and
    // the command that makes the home; a read that failed with nothing kept; one that failed over what it kept, with two
    // proposals waiting; its Lessons tab (memory screen plan Task 3); and its Decisions, Waiting and Health tabs (Task 4)
    ...memoryPageStates(),
    // Markets by underlying (plan 2026-11-19 Task 8): each filter's popover open, the chips, the empty filtered tab, a search
    // naming each result's class
    ...marketsByUnderlyingStates(),
    // Markets regions (plan 2026-11-21 Task 12): Hong Kong's own table, Europe's indices, Korea's read failed, Hong Kong closed and
    // re-served as last read; a Hong Kong share's page with its facts and 1M closes, an index's page with a refused 1D; a search
    // with Hong Kong and Korean hits beside an A share
    ...marketsRegionsStates(),
    // Markets options (plan 2026-11-22 Task 8): Crypto's and US stocks' option rows with the market's notes; BTC's chain at Deribit
    // (the venue switch, the expiry tabs, the ATM strike, the money shaded); a ticker Nasdaq lists no options for; a search's option row
    ...marketsOptionsStates(),
    // Markets compute (plan 2026-11-22-markets-compute Task 5): Compute › Spot's indices, each price with its unit, the market's note under
    // them; no form, the indices then a question on one; H100's page with its facts, current value and 3M settles; its current value not
    // answering; a token's page
    ...marketsComputeStates(),
    // the event table of a version 2 view (event analog redesign Task 9): under a report line in Messages, the view measured
    // from its price against SPY and the same view raw, its benchmark not read; on the task's page, the two drawn open
    ...eventTableV2States(),
    // the market page at a version 2 event (event analog redesign Task 10): SPLB's listing from the v2 view, 250 sessions
    // after day 0, a flag at each horizon, its price over its split a dashed level, the line against SPY
    ['market-event-window-v2', marketEventWindowV2()],
    // the Desk's notice and the Feed's own states (desk-feed plan 3 Task 5): muted, stopped, no prices, the status unavailable;
    // More sources with a visit's dots and the box standing; an arrival behind the pill; Earlier refused
    ...deskFeedStates(),
    // the Desk's Memory position (strategies-in-memory plan 1 Task 8), under the desk status: the switch on Memory over the
    // strategies' cards; S01's folder record; the memory's record while the page signs, Void… on its decisions
    ...deskMemoryStates(),
    // the follow card in Messages (followed-news plan 3 Task 9): OpenAI pending, the turn's closing words left out; 腾讯控股
    // pending, listed in Hong Kong; OpenAI's stop pending; OpenAI followed, with View on Desk; a confirm refused for the limit
    ...followCardStates(),
    // the Following list (followed-news plan 3 Task 10), the approved mockups' boards: the four follows, the rule's, a holding,
    // a level and market-wide; the sources opened; Stop asked; the store and the Account's holdings unreadable; then the
    // refusal under a row, the follows held through an unreadable store, the Market's names failed, the news ledger unreadable,
    // the head before the bus's first read and with the bus down, nothing followed yet, and the desk off
    ...followingStates(),
    // the Feed's news cards (followed-news plan 4 Task 11), the approved boards: NEWS_ITEMS beside the price cards; then More
    // opened and the sources unfolded on NVDA's news card, and More opened on OpenAI's as the main board draws it
    ...deskFeedNewsStates(),
  ];
}

// the Feed's news cards (followed-news plan 4 Task 11) under the News chip's row, the box standing (Ask gravit on each card),
// read at the desk status' own clock
function deskFeedNewsStates() {
  const boxed = st => R.tasksLoaded(R.hostList(st, { conversations: [], channels: [], bots: [] }), { conversation: 'c-gravit', tasks: [], at: DESK_NOW });
  const mixed = boxed(deskAt({ feed: deskFeed(MIXED_ITEMS()) }));
  const opened = R.deskFeedMore(R.deskFeedSources(R.deskFeedMore(mixed, { id: 'news:s-nvda' }), { id: 'news:s-nvda' }), { id: 'news:s-openai' });
  // plan 3's final fix wave (I3): the 大盘 story held for quiet hours, then brought by the morning's catch-up
  const caughtUp = MIXED_ITEMS().map(it => (it.id === 'news:s-market' ? { ...it, alerts: it.alerts.map(r => ({ ...r, caughtUp: true })) } : it));
  return [
    ['desk-feed-news', mixed],
    ['desk-feed-news-open', opened],
    ['desk-feed-news-caught-up', boxed(deskAt({ feed: deskFeed(caughtUp) }))],
  ];
}

// the Following list's states (followed-news plan 3 Task 10), on #/desk/following under a desk status carrying the news step's
// status, read at the desk status' own clock
function followingStates() {
  const { OPENAI, TENCENT, ALTMAN, NIKKEI } = FOLLOWING;
  const four = deskFollows({ follows: [OPENAI, TENCENT, ALTMAN, NIKKEI].map(deskFollow) });
  const at = ({ news = followingNews(), follows = four, status = deskPageStatus({ news }) } = {}) =>
    R.deskFollowsLoaded(deskAt({ id: 'following', status }), { data: follows, at: DESK_NOW });
  const book = followingNews().names.slice(4);
  const unreadable = deskFollows({ load: { ok: false, error: 'follows.json is not JSON: Unexpected end of JSON input' } });
  const { watch: _watch, ...off } = deskPageStatus({ desk: { enabled: false } });
  return [
    ['desk-page-following', at()],
    ['desk-page-following-sources', R.deskFollowSources(at())],
    ['desk-page-following-stop', R.deskFollowAsk(at(), { id: OPENAI.id })],
    ['desk-page-following-unreadable', at({ follows: unreadable, news: followingNews({ names: book, follows: 'follows.json is not JSON: Unexpected end of JSON input', holdings: 'the Account did not answer: ECONNREFUSED' }) })],
    ['desk-page-following-refused', R.deskFollowSaid(at(), { id: TENCENT.id, message: `No follow ${TENCENT.id}.` })],
    ['desk-page-following-held', at({ follows: unreadable, news: followingNews({ follows: 'follows.json is not JSON: Unexpected end of JSON input' }) })],
    ['desk-page-following-names', at({ news: followingNews({ namesError: 'the Market answered 503', names: [...followingNews().names.slice(0, 4), ...book.map(r => ({ ...r, matchedBy: [r.key], noChineseName: true }))] }) })],
    ['desk-page-following-ledger', at({ news: followingNews({ names: [], ledgerError: 'EACCES: permission denied', marketLast: undefined }) })],
    ['desk-page-following-unread', at({ news: followingNews({ bus: 'not read yet', sources: [] }) })],
    ['desk-page-following-bus', at({ news: followingNews({ bus: 'the Market did not answer: ECONNREFUSED' }) })],
    ['desk-page-following-none', at({ follows: deskFollows(), news: followingNews({ names: book }) })],
    ['desk-page-following-off', at({ status: off })],
  ];
}

// the follow card's states (followed-news plan 3 Task 9): gravit's one conversation with the operator's ask, the words before
// the call, the card lifted from the result and the closing words the thread leaves out, under a follows read at the desk
// status' own clock
function followCardStates() {
  const OPENAI = { callId: 'f1', proposal: 'fp_0a1b2c3d', sha256: 'c'.repeat(64), name: 'OpenAI', kind: 'company', listing: 'unlisted', names: ['OpenAI', '奥特曼', 'Sam Altman', 'ChatGPT'] };
  const TENCENT = { callId: 'f1', proposal: 'fp_1b2c3d4e', sha256: 'd'.repeat(64), name: '腾讯控股', kind: 'company', listing: 'HK', symbol: '00700', names: ['腾讯控股', '腾讯', 'TENCENT'] };
  const STOP = { ...OPENAI, proposal: 'fp_2c3d4e5f', sha256: 'e'.repeat(64), replaces: 'f_7c1e04b9', remove: true };
  const thread = (card, ask) => [
    m('fc1', { seq: 1, from: 'you', text: ask }),
    m('fc2', { seq: 2, text: card.remove ? 'Proposing to stop following it.' : 'Proposing it as a follow.', data: { markdown: true } }),
    m('tf1', { seq: 3, kind: 'tool', text: '', data: { callId: 'f1', name: 'follow_propose', result: '', isError: false } }),
    m('ff1', { seq: 3, kind: 'follow', text: card.name, data: card }),
    m('fc4', { seq: 4, text: "I've proposed it; confirm the card above.", data: { markdown: true } }),
  ];
  // the proposal the read holds for a card, as src/follow-routes.ts answers it
  const held = (card, over = {}) => {
    const { callId: _callId, proposal, ...fields } = card;
    return followProposal({ id: proposal, ...fields, ...over });
  };
  const at = (card, proposal, ask) => R.deskFollowsLoaded(onConv(R.hostList(emptyState(), { conversations: [conv('s1', { messages: thread(card, ask), loaded: true })], channels: [], bots: [] }), 's1'),
    { data: deskFollows({ proposals: [proposal] }), at: DESK_NOW });
  const ask = "Follow OpenAI's news for me. Count Sam Altman and ChatGPT too.";
  return [
    ['messages-follow-card', at(OPENAI, held(OPENAI), ask)],
    ['messages-follow-listed', at(TENCENT, held(TENCENT), 'Follow Tencent in Hong Kong.')],
    ['messages-follow-stop', at(STOP, held(STOP), 'Stop following OpenAI.')],
    ['messages-follow-followed', at(OPENAI, held(OPENAI, { state: 'confirmed', settledAt: '2026-11-02T15:00:00.000Z', follow: 'f_7c1e04b9' }), ask)],
    ['messages-follow-limit', R.deskFollowProposalSaid(at(OPENAI, held(OPENAI), ask), { proposal: OPENAI.proposal, said: 'limit' })],
    // plan 3's final fix wave: a refused answer in the route's own words (I1: a second card for a name followed meanwhile);
    // a card under a store that cannot be read, saying so, with no keys (M5)
    ['messages-follow-refused', R.deskFollowProposalSaid(at(OPENAI, held(OPENAI), ask), { proposal: OPENAI.proposal, said: { words: `Proposal ${OPENAI.proposal} is superseded, not pending.` } })],
    ['messages-follow-unreadable', R.deskFollowsLoaded(at(OPENAI, held(OPENAI), ask), { data: deskFollows({ load: { ok: false, error: 'follows.json is not JSON: Unexpected end of JSON input' }, proposals: [] }), at: DESK_NOW })],
  ];
}

function deskMemoryStates() {
  const cards = R.strategiesLoaded(memoryOn(deskAt()), { data: { connected: true, strategies: [cardWire(), cardOfFolder(rowOf(S02), overviewOf(S02))] }, at: NOW });
  const record = data => R.strategyLoaded(recordOn(deskAt()), { name: S01, data, at: NOW });
  return [
    ['desk-memory-strategies', cards],
    ['desk-memory-record', record(folderRecord())],
    ['desk-memory-record-signs', R.ownerStanding(record(recordWire()), { role: 'signs', kid: 'k1' })],
  ];
}

const RAW_V2_VIEW_ID = 'an-20261124-0000dead';
function eventTableV2States() {
  const report = (id, views) => m(id, { from: 'system', kind: 'task', text: '[task · IPO analogs · ready]', data: { form: 'report', task: 'wv', status: 'ready', title: 'IPO analogs', body: `Read ${views.join(', ')}`, views } });
  const views = { [EVENT_VIEW_V2_ID]: { status: 'loaded', view: EVENT_VIEW_V2 }, [RAW_V2_VIEW_ID]: { status: 'loaded', view: { ...EVENT_VIEW_V2_RAW, id: RAW_V2_VIEW_ID } } };
  const thread = onConv(R.hostList(emptyState(), { conversations: [conv('ew', { messages: [report('v1', [EVENT_VIEW_V2_ID, RAW_V2_VIEW_ID])], loaded: true })], channels: [], bots: [] }), 'ew');
  const task = { id: 'wv', title: 'IPO analogs', origin: 'web', state: 'done', group: 'done', steps: [], startedAt: NOW - 12 * MIN, lastEventAt: NOW - MIN, lastSeq: 1 };
  const worker = conv('wv', { title: 'IPO analogs', loaded: true, messages: [m('wv1', { text: 'Measured the listings' })] });
  const page = R.nav(R.tasksLoaded(R.hostList(emptyState(), { conversations: [conv('ew'), worker], channels: [], bots: [] }), { conversation: 'ew', tasks: [task], at: NOW }), { screen: 'task', id: 'wv' });
  const read = { status: 'loaded', task: { ...task, eventViews: [EVENT_VIEW_V2_ID, RAW_V2_VIEW_ID], namedViews: [EVENT_VIEW_V2_ID, RAW_V2_VIEW_ID] } };
  return [
    ['thread-event-table-v2', { ...thread, analog: { tasks: {}, views } }],
    ['task-event-table-v2', { ...page, analog: { tasks: { wv: read }, views } }],
  ];
}

function marketsComputeStates() {
  const on = R.setMarketsTab(R.nav(emptyState(), { screen: 'markets', id: null }), 'compute');
  const list = (st, body) => R.exploreLoaded(st, { tab: 'compute', data: body, at: NOW, query: exploreQueryOf(st.markets) });
  const spot = list(R.setMarketsForm(on, 'spot'), computeSpot());
  const page = (id, quote, candles = null) => {
    let s = R.computeQuoteLoaded(R.nav(spot, { screen: 'markets', id }), { id, data: computeQuoteOf(quote), at: NOW });
    if (candles) s = R.candlesLoaded(R.candlesLoading(s, { id, range: candles.range }), { id, range: candles.range, data: candles, at: NOW });
    return s;
  };
  return [
    ['markets-compute-spot', spot],
    ['markets-compute-all', list(on, computeAll())],
    ['markets-page-compute-h100', page('cmp:h100', h100Quote(), h100History('3M'))],
    ['markets-page-compute-current-down', page('cmp:h100', h100Quote({ current: null }))],
    ['markets-page-compute-token', page('cmp:tok-deepseek', deepseekQuote())],
  ];
}

function marketsOptionsStates() {
  const on = R.nav(emptyState(), { screen: 'markets', id: null });
  const list = (tab, body) => {
    const st = R.setMarketsForm(R.setMarketsTab(on, tab), 'option');
    return R.exploreLoaded(st, { tab, data: body, at: NOW, query: exploreQueryOf(st.markets) });
  };
  const crypto = list('crypto', cryptoOptionsList());
  const chainOf = (st, id, { chain = null, refusal = null } = {}) => {
    let s = R.nav(st, { screen: 'markets', id });
    const query = chainQueryOf(s.markets, id);
    s = R.chainLoading(s, { query });
    if (chain) s = R.chainLoaded(s, { query, data: optionChainOf({ ok: true, value: chain }), at: NOW });
    if (refusal) s = R.chainFailed(s, { query, at: NOW, message: refusal });
    return s;
  };
  const search = R.optionHitsLoaded(R.resultsLoaded(R.setMarketsQuery(R.setMarketsTab(on, 'stocks'), 'nvda'), { data: { ok: true, items: [], movers: [], closing: [], mostTraded: [], tabs: [], missing: [], notes: [] }, at: NOW }),
    { q: 'nvda', asset: 'stocks', data: { ...usOptionsList(), items: usOptionsList().items.filter(i => i.base === 'NVDA') } });
  return [
    ['markets-options-crypto', crypto],
    ['markets-options-us', list('stocks', usOptionsList())],
    ['markets-chain-btc', chainOf(crypto, 'opt:BTC', { chain: btcChain() })],
    ['markets-chain-refused', chainOf(on, 'opt:BRK.A', { refusal: NO_OPTIONS })],
    ['markets-search-options', search],
  ];
}

function marketsRegionsStates() {
  const fx = name => JSON.parse(readFileSync(new URL(`../../fixtures/account/${name}.json`, import.meta.url), 'utf8'));
  const on = R.nav(emptyState(), { screen: 'markets', id: null });
  const region = (tab, r) => R.setMarketsRegion(R.setMarketsTab(on, tab), r);
  const rank = (st, venue, items, over = {}) => {
    const query = rankQueryOf(st.markets);
    const data = { ok: true, venue, query, sort: 'volume', total: items.length, asOf: '2026-11-21T02:30:00Z', session: { phase: 'trading', lastSession: '2026-11-20' },
      status: { state: 'live', said: '' }, stale: false, items, ...over };
    return R.rankLoaded(R.rankLoading(st, { sort: 'volume', query }), { sort: 'volume', query, data, at: NOW });
  };
  const hkItems = [
    { id: 'hk:00700', symbol: '00700', name: 'Tencent', name_local: '騰訊控股', kind: 'share', price: 400, change_pct: 1.27, turnover: 4.8e9, currency: 'HKD', quote_from: 'Tencent' },
    { id: 'hk:09988', symbol: '09988', name: 'Alibaba', kind: 'share', price: 80, change_pct: -0.5, turnover: 3e9, currency: 'HKD', quote_from: 'Tencent' }];
  const euItems = [
    { id: 'ix:eu:dax', symbol: 'dax', name: 'DAX', kind: 'index', price: 18000.5, change: 12.5, change_pct: 0.07, quote_from: 'Naver · 15 min delayed' },
    { id: 'ix:eu:ftse', symbol: 'ftse', name: 'FTSE 100', kind: 'index', price: 8100.2, change: -20.1, change_pct: -0.25, quote_from: 'Eastmoney' }];
  const hk = rank(region('stocks', 'hk'), 'hk', hkItems);
  const kr = region('stocks', 'kr');
  const krQuery = rankQueryOf(kr.markets);
  const facts = { prevClose: 395, open: 396, high: 402.4, low: 394.2, volume: 18_200_000, turnover: 7.3e9, lastSession: '2026-11-20', phase: 'midday', quoteStatus: 'unsaid' };
  const tencent = localQuoteOf({ venue: 'hk', symbol: '00700', market: { symbol: '00700', name: 'Tencent', price: 400, change24h: 5, changePct24h: 1.27, quoteAt: '2026-11-21T03:30:00Z', quoteFrom: 'Tencent', currency: 'HKD', local: facts } }, NOW);
  const dax = localQuoteOf({ venue: 'ix', symbol: 'eu:dax', market: { symbol: 'eu:dax', name: 'DAX', price: 18000.5, change24h: 12.5, changePct24h: 0.07, quoteAt: '2026-11-21T10:00:00Z', quoteFrom: 'Naver · 15 min delayed',
    local: { prevClose: 17988, open: 17990, high: 18050.25, low: 17950, volume: null, turnover: null, lastSession: '2026-11-20', phase: 'closed', quoteStatus: 'delayed' } } }, NOW);
  const hkPage = R.setRange(R.quotesUpdated(R.nav(hk, { screen: 'markets', id: 'hk:00700' }), { quotes: { 'hk:00700': tencent }, connection: 'polling' }), { id: 'hk:00700', range: '1M' });
  const ixPage = R.quotesUpdated(R.nav(on, { screen: 'markets', id: 'ix:eu:dax' }), { quotes: { 'ix:eu:dax': dax }, connection: 'polling' });
  const search = fx('explore-search-china');
  search.items.push({ key: 'hk:00700', kind: 'share', name: 'Tencent', nameLocal: '騰訊控股', base: '00700', currency: 'HKD', price: 400, changePct24h: 1.27, quoteFrom: 'Tencent', tabs: ['hk'], at: [] },
    { key: 'kr:005930', kind: 'share', name: '삼성전자', base: '005930', currency: 'KRW', price: 71500, changePct24h: -0.69, quoteFrom: 'Naver', tabs: ['kr'], at: [] });
  return [
    ['markets-region-hk', hk],
    ['markets-region-eu-indices', rank(region('indices', 'eu'), 'ix', euItems)],
    ['markets-region-kr-down', R.rankFailed(R.rankLoading(kr, { sort: 'volume', query: krQuery }), { sort: 'volume', query: krQuery, at: NOW })],
    ['markets-region-hk-closed-stale', rank(region('stocks', 'hk'), 'hk', hkItems, { session: { phase: 'closed', lastSession: '2026-11-20' }, stale: true })],
    ['markets-page-hk', R.candlesLoaded(hkPage, { id: 'hk:00700', range: '1M', at: NOW,
      data: { ok: true, range: '1M', candles: [{ t: Date.parse('2026-11-19T07:00:00Z'), c: 390 }, { t: Date.parse('2026-11-20T07:00:00Z'), c: 395 }] } })],
    // an index opens on 3M (its market reads no intraday chart): a refusal of that range, in the market's sentence
    ['markets-page-index-refused', R.candlesFailed(R.candlesLoading(ixPage, { id: 'ix:eu:dax', range: '3M' }), { id: 'ix:eu:dax', range: '3M', at: NOW, message: "No source is answering: that index's history cannot be read now" })],
    ['markets-search-local', R.resultsLoaded(R.setMarketsQuery(R.setMarketsTab(on, 'stocks'), 'te'), { data: search, at: NOW })],
  ];
}

// Markets by underlying (spec 2026-11-19 G1-G8): Stocks with Region's popover open (piece 2's regions greyed); Macro & events with
// Form's open (the forms its sources lack none here, Options piece 3); Crypto with Spot set (so All sources), both chips and
// Source's popover open over the registry's names; Crypto on Perp whose read answered nothing (Back to the main sources); a
// search from Stocks naming each result's class, Back to Stocks
function marketsByUnderlyingStates() {
  const fx = name => JSON.parse(readFileSync(new URL(`../../fixtures/account/${name}.json`, import.meta.url), 'utf8'));
  const on = R.nav(emptyState(), { screen: 'markets', id: null });
  const tab = id => R.setMarketsTab(on, id);
  const registry = { ok: true, value: [{ id: 'hyperliquid', name: 'Hyperliquid' }, { id: 'coinbase', name: 'Coinbase' }, { id: 'kraken', name: 'Kraken' }, { id: 'okx', name: 'OKX' },
    { id: 'kalshi', name: 'Kalshi' }, { id: 'polymarket', name: 'Polymarket' }] };
  const coins = { ...fx('explore-all'), items: fx('explore-all').items.filter(i => i.kind === 'coin') };
  const spot = R.setMarketsForm(R.marketSourcesLoaded(tab('crypto'), { data: registry, at: NOW }), 'spot');
  const empty = { ...fx('explore-all'), items: [], movers: [], closing: [], mostTraded: [] };
  const all = fx('explore-all');
  const results = { ...all, items: [{ ...all.items.find(i => i.key === 'stock:NVDA'), asset: 'stocks', form: 'spot', region: 'us' },
    { ...all.items.find(i => i.key === 'perp:BTC'), asset: 'crypto', form: 'perp', region: null },
    { ...fx('explore-predictions').items[0], asset: 'macro', form: 'event', region: null }] };
  return [
    ['markets-region-open', R.openMarketsFilter(exploreFor(tab('stocks'), empty), 'region')],
    ['markets-form-open', R.openMarketsFilter(exploreFor(tab('macro'), fx('explore-predictions')), 'form')],
    ['markets-source-open', R.openMarketsFilter(exploreFor(spot, coins), 'source')],
    ['markets-filters-empty', exploreFor(R.setMarketsForm(tab('crypto'), 'perp'), empty)],
    ['markets-search-class', R.resultsLoaded(R.setMarketsQuery(tab('stocks'), 'n'), { data: results, at: NOW })],
  ];
}

// the Desk's Memory (the Memory screen until strategies-in-memory plan 1 Task 8), on Lessons and then on each other tab, its
// reads answered at NOW
function memoryPageStates() {
  const on = memoryOn(emptyState(), 'lessons');
  const loaded = (st, read, data) => R.memoryPageLoaded(st, { read, data, at: NOW });
  const kept = loaded(loaded(on, 'lessons', memoryLessons()), 'waiting', memoryWaiting({ proposals: memoryProposals() }));
  const decisionsOn = memoryOn(on, 'decisions');
  const { command: _none, ...noInstall } = memoryNotConnected({ why: 'no install', say: 'the memory is not connected: gravit-memory is not installed; run npm ci in face/' });
  return [
    ['memory-page', on],
    ['memory-page-not-connected', loaded(loaded(on, 'lessons', memoryNotConnected()), 'waiting', memoryNotConnected())],
    ['memory-page-unavailable', R.memoryPageFailed(on, { read: 'lessons', at: NOW, message: 'the memory could not be read' })],
    ['memory-page-kept', R.memoryPageFailed(kept, { read: 'lessons', at: NOW, message: 'the memory did not answer in time' })],
    // the Lessons tab (memory screen plan Task 3): an armed card with its cases open, an unarmed and a retired one; a changed
    // card with its two texts shown; the owner's chain broken over a broken card; no card at all
    ['memory-page-lessons', R.memoryPageToggle(loaded(on, 'lessons', memoryLessons({ lessons: [armedLesson(), unarmedLesson(), retiredLesson()] })), { id: 'no-chasing' })],
    ['memory-page-lessons-changed', R.memoryPageDiff(loaded(on, 'lessons', memoryLessons({ lessons: [changedLesson()] })), { id: 'trim-into-strength' })],
    ['memory-page-lessons-chain', loaded(on, 'lessons', memoryLessons({ ownerChainBroken: true, reseal: memoryReseal, lessons: [brokenLesson(), refusedLesson()] }))],
    ['memory-page-lessons-empty', loaded(on, 'lessons', memoryLessons())],
    // the other three tabs (memory screen plan Task 4): an owner's and an agent's decisions, one void, one with what followed;
    // a new card, a change and a retire waiting, with decisions past their horizon; nothing waiting; a home with the owner's
    // chain broken and a partial line; a home naming no price source
    ['memory-page-decisions', loaded(memoryOn(on, 'decisions'), 'decisions', memoryDecisions({ items: memoryDecisionRows(), more: true }))],
    ['memory-page-waiting', loaded(memoryOn(on, 'waiting'), 'waiting', memoryWaiting({ proposals: memoryWaitingProposals(), pastHorizon: ['d-20261101-0a1b2c3d', 'd-20261102-1b2c3d4e'], withoutWrongIf: 2 }))],
    ['memory-page-waiting-empty', loaded(memoryOn(on, 'waiting'), 'waiting', memoryWaiting())],
    ['memory-page-health', loaded(memoryOn(on, 'health'), 'health', memoryHealthFull())],
    ['memory-page-health-no-source', loaded(memoryOn(on, 'health'), 'health', memoryHealthFull({ prices: { url: '' } }))],
    // the final review's fix wave: an older window of decisions, with Back to the newest and Show older; a symbol typed that
    // finds none; a read that failed with the memory's own why under the face's line; a standing with no command
    ['memory-page-decisions-older', loaded(R.memoryPageBefore(decisionsOn, { id: 'd-20261115-4e5f6a7b' }), 'decisions', memoryDecisions({ items: memoryDecisionRows(), more: true }))],
    ['memory-page-decisions-none-for', loaded(R.memoryPageSymbol(decisionsOn, { symbol: 'nvda' }), 'decisions', memoryDecisions())],
    ['memory-page-why', R.memoryPageFailed(kept, { read: 'lessons', at: NOW, message: 'the memory could not be read', why: 'config.json is not valid JSON' })],
    ['memory-page-not-connected-no-install', loaded(on, 'lessons', noInstall)],
    // the owner's acts (memory owner acts plan Task 4): the three tabs while the page signs, each row's keys in place of its
    // commands; a page the Account answered does not sign, its line under the head; the act's drawer ready for an arm, with
    // What you sign; waiting for the words of a retire; a void refused, its words kept and its command under them; an edit
    // done, with the file it wrote; an arm whose prepare the Account did not answer; an accept whose card has a source
    ...memoryActStates(on, loaded),
  ];
}

// the owner's acts on the Desk's Memory, each over a page that signs but the one that says it does not
function memoryActStates(on, loaded) {
  const signs = st => R.ownerStanding(st, { role: 'signs', kid: 'a5048199a8081854' });
  const lessonsOn = signs(loaded(on, 'lessons', memoryLessons({ lessons: [armedLesson(), changedLesson(), unarmedLesson(), refusedLesson()] })));
  const waitingOn = signs(loaded(memoryOn(on, 'waiting'), 'waiting', memoryWaiting({ proposals: memoryWaitingProposals() })));
  const decisionsOn = signs(loaded(memoryOn(on, 'decisions'), 'decisions', memoryDecisions({ items: memoryDecisionRows() })));
  const attest = (act, subject) => ({
    ok: true, action: { type: 'attest', service: 'gravit-memory', act, subject, digest: '9f'.repeat(32), nonce: 1763380800000 },
    primaryType: 'AccountAttest:Sign', domain: { name: 'AgentAccountSignTransaction', version: '1', chainId: 424242 }, accountChain: 'Simulation',
    shown: [{ name: 'service', value: 'gravit-memory' }, { name: 'act', value: act }, { name: 'subject', value: subject }, { name: 'digest', value: '9f'.repeat(32) }, { name: 'nonce', value: '1763380800000' }],
  });
  const card = unarmedLesson();
  const armReady = R.memoryActPrepared(R.memoryActPreparing(R.memoryActShown(R.memoryActOpen(lessonsOn, { act: 'arm', subject: card.id }),
    { show: { kind: 'card', lesson: card.id, state: 'unarmed', text: card.file.text } })), { prepared: attest('arm', card.id) });
  const armed = armedLesson();
  const retireWords = R.memoryActWords(R.memoryActShown(R.memoryActOpen(lessonsOn, { act: 'retire', subject: armed.id }),
    { show: { kind: 'card', lesson: armed.id, state: 'armed', text: armed.armed.text } }), { words: 'It fired on names that kept going' });
  const [decision] = memoryDecisionRows();
  const voidRefused = R.memoryActRefused(R.memoryActSigning(R.memoryActPrepared(R.memoryActPreparing(R.memoryActWords(R.memoryActShown(
    R.memoryActOpen(decisionsOn, { act: 'void', subject: decision.view.line.id }), { show: { kind: 'decision', decision: decision.view.line } }),
    { words: 'Entered on the wrong ticket' })), { prepared: attest('void', decision.view.line.id) })), { message: 'it changed while it was shown: nothing was done' });
  const [proposal] = memoryWaitingProposals();
  const editDone = R.memoryActDone(R.memoryActSigning(R.memoryActPrepared(R.memoryActPreparing(R.memoryActShown(R.memoryActOpen(waitingOn, { act: 'edit', subject: proposal.id }),
    { show: { kind: 'proposal', proposal } })), { prepared: attest('edit', proposal.id) })),
  { done: { ok: true, act: 'edit', subject: proposal.id, lesson: 'chase-gap', path: '/srv/owner/memory/lessons/chase-gap.md' } });
  // a prepare the Account did not answer: the face's sentence and, under it, the arm's own command from the lessons read
  const armUnreachable = R.memoryActRefused(R.memoryActPreparing(R.memoryActShown(R.memoryActOpen(lessonsOn, { act: 'arm', subject: card.id }),
    { show: { kind: 'card', lesson: card.id, state: 'unarmed', text: card.file.text } })), { message: said('memory.act.noAnswer') });
  // an accept ready, the proposed card with its source
  const sourced = { ...proposal, card: { ...proposal.card, source: ['d-20261103-0a1b2c3d', 'the owner\'s note of 2026-11-03'] } };
  const acceptSource = R.memoryActPrepared(R.memoryActPreparing(R.memoryActShown(R.memoryActOpen(waitingOn, { act: 'accept', subject: proposal.id }),
    { show: { kind: 'proposal', proposal: sourced } })), { prepared: attest('accept', proposal.id) });
  return [
    ['memory-page-lessons-signs', lessonsOn],
    ['memory-page-waiting-signs', waitingOn],
    ['memory-page-decisions-signs', decisionsOn],
    ['memory-page-not-signing', R.ownerStanding(loaded(on, 'lessons', memoryLessons({ lessons: [armedLesson()] })), { role: 'pending', kid: 'a5048199a8081854' })],
    ['memory-page-act-arm-ready', armReady],
    ['memory-page-act-retire-words', retireWords],
    ['memory-page-act-void-refused', voidRefused],
    ['memory-page-act-edit-done', editDone],
    ['memory-page-act-arm-unreachable', armUnreachable],
    ['memory-page-act-accept-source', acceptSource],
  ];
}

// a composed answer with a ladder on the sealed 10-27 run's view, and the face's answer for that run's lessons
function memoryLunhuiStates() {
  const run = VIEW_1027.run;
  const answer = m('lp1', { kind: 'composed', text: '弱势日', data: { callId: 'lp', strategy: 'cn-market', run, summary: '弱势日', blocks: [{ kind: 'ladder' }], choices: [], modules: [] } });
  const key = `cn-market/${run}/`;
  const thread = R.lunhuiViewLoaded(onConv(R.hostList(emptyState(), { conversations: [conv('lm', { messages: [answer], loaded: true })], channels: [], bots: [] }), 'lm'), { key, view: VIEW_1027 });
  const caveat = { id: 'L-1', strength: 'caveat', says: 'careful', words: 'Do not chase a third board after a weak open', fired: 3, followed: 2, overridden: 1 };
  const leader = (code, boards, over = {}) => ({ code, boards, lessons: [], lessonsMore: 0, untold: [], untoldMore: 0, ...over });
  const checked = { state: 'checked', strategy: 'cn-market', run, askedAt: '2026-10-27T08:00:00Z', leaders: [
    leader('600001', 5, { recall: 'R-1', lessons: [caveat], lessonsMore: 1 }), leader('600011', 4, { recall: 'R-2', untold: [{ id: 'L-3', needs: ['industry'] }] }), leader('600012', 4, { recall: 'R-3' })] };
  const kept = lessons => R.memoryLunhuiLoaded(thread, { runKey: `cn-market/${run}`, lessons });
  return [
    ['lunhui-memory-ladder', kept(checked)],
    ['lunhui-memory-not-checked', kept({ state: 'not checked', why: 'old', words: 'lessons were not checked for this run' })],
    ['lunhui-memory-not-connected', kept({ state: 'not connected', words: 'no memory here' })],
    ['lunhui-memory-drawer', R.lunhuiStockOpen(kept(checked), { key, code: '600001' })],
  ];
}

// the order card's lessons (memory order card Task 6), each drawn on a task's page from the gate the face kept for its call,
// and the rail's line of a card a lesson applies to
function memoryGateStates() {
  const card = (id, callId, over = {}) => m(id, { seq: 2, kind: 'card', text: 'Your call: buy 2 NVDA · limit 120 · paper-us', ...over, data: { eventId: id, sessionId: 'wm', toolName: 'mcp__account__portfolio_place_order', callId, venue: 'paper-us', line: 'Account seat - mcp__account__portfolio_place_order: side=buy qty=2 symbol=NVDA type=limit limit=120 venue=paper-us' } });
  const lesson = (over = {}) => ({ id: 'L-1', strength: 'caveat', says: 'careful', words: 'Do not chase a gap up on the open', fired: 3, followed: 2, overridden: 1, ...over });
  const red = lesson({ id: 'L-2', strength: 'red-line', says: 'dont', words: 'Never add to a position down more than 8%', fired: 2, followed: 2, overridden: 0 });
  const line = (over = {}) => ({ order: 'buy 2 NVDA limit 120', considering: ['add'], positionRead: true, market: 'US', lessons: [], lessonsMore: 0, untold: [], untoldMore: 0, ...over });
  const gate = (callId, over = {}) => ({ callId, state: 'checked', lines: [line()], redLine: false, overridden: false, ...over });
  const task = { id: 'wm', title: 'Buy a little NVDA', origin: 'web', state: 'waiting', group: 'you', steps: ['Read the tape'], startedAt: NOW - 12 * MIN, lastEventAt: NOW - MIN, lastSeq: 2, waitingFor: { kind: 'approval', id: 'm1', tool: 'mcp__account__portfolio_place_order' } };
  const page = (cards, gates) => {
    const worker = conv('wm', { title: 'Buy a little NVDA', loaded: true, messages: [m('wm1', { text: 'Placing the order' }), ...cards] });
    const s = R.nav(R.tasksLoaded(R.hostList(emptyState(), { conversations: [conv('mg'), worker], channels: [], bots: [] }), { conversation: 'mg', tasks: [task], at: NOW }), { screen: 'task', id: 'wm' });
    return gates.reduce((st, g) => R.memoryGateLoaded(st, { callId: g.callId, gate: g }), s);
  };
  const rail = R.nav(R.memoryGateLoaded(R.hostGate(R.tasksLoaded(R.hostList(emptyState(), { conversations: [conv('mg'), conv('wm', { title: 'Buy a little NVDA' })], channels: [], bots: [] }), { conversation: 'mg', tasks: [task], at: NOW }),
    { convId: 'wm', message: card('m1', 'm1') }), { callId: 'm1', gate: gate('m1', { lines: [line({ lessons: [lesson()] })] }) }), { screen: 'messages', id: null });
  return [
    ['task-memory-caveat', page([card('m1', 'm1')], [gate('m1', { lines: [line({ lessons: [lesson()], lessonsMore: 2 })] })])],
    ['task-memory-red-line', page([card('m1', 'm1')], [gate('m1', { redLine: true, lines: [line({ leg: 0, lessons: [red] }), line({ leg: 1, order: 'sell 1 AMD limit 150', considering: ['trim'], lessons: [lesson()] })] })])],
    ['task-memory-untold', page([card('m1', 'm1')], [gate('m1', { lines: [line({ positionRead: false, untold: [{ id: 'L-3', needs: ['change_5d_pct', 'market'] }], untoldMore: 1 })] })])],
    ['task-memory-fault', page([card('m1', 'm1'), card('m2', 'm2', { seq: 3 })], [gate('m1', { state: 'not connected', words: 'no memory here', lines: [] }), gate('m2', { lines: [line({ fault: 'the memory did not answer in time' })] })])],
    ['task-memory-registered', page([card('m1', 'm1', { answer: 'approved' })], [gate('m1', { redLine: true, overridden: true, lines: [line({ lessons: [red], registered: 'registered: add' })] })])],
    ['messages-memory-rail', rail],
  ];
}

function boxWaitingState() {
  const gated = ['bq1', 'bq2', 'bq3', 'bq4'];
  const asks = gated.map(id => ({ id, title: 'Check ' + id, origin: 'web', state: 'waiting', group: 'you', waitingFor: { kind: 'approval', id: 'c', tool: 'x' }, steps: [], startedAt: NOW, lastEventAt: NOW, lastSeq: 1 }));
  const said = [m('bq0', { from: 'you', text: 'How was the A-share market?' }),
    m('bqc', { seq: 2, kind: 'composed', text: 'A weak day.', data: { callId: '2', strategy: 'cn-market', run: '20261027T201627Z-6937d208', summary: 'A weak day.', blocks: [{ kind: 'ladder' }], choices: [], modules: ['environment'] } }),
    m('bqr', { seq: 3, from: 'system', kind: 'task', text: '[task · CEO analogs · ready]', data: { form: 'report', task: 'bq1', status: 'ready', title: 'CEO analogs', body: `Read ${EVENT_VIEW_ID}`, views: [EVENT_VIEW_ID] } })];
  let s = R.nav(R.tasksLoaded(R.hostList(emptyState(), { conversations: [conv('bx', { messages: said, loaded: true }), ...gated.map(id => conv(id))], channels: [], bots: [] }), { conversation: 'bx', tasks: asks, at: NOW }), { screen: 'desk', id: null });
  for (const id of gated) s = R.hostGate(s, { convId: id, message: m('g' + id, { kind: 'card', text: 'Buy 1 NVDA', seq: 1.5, data: { eventId: 'g' + id, sessionId: id, title: 'Buy 1 NVDA', venue: 'paper' } }) });
  return R.boxOpen(s);
}

// the gravit box's states (plan 1 of the box, Task 2): gravit's one conversation 'bx' named by the tasks, a screen it stands on
function boxStates() {
  const gated = ['bw1', 'bw2'];
  const asks = gated.map(id => ({ id, title: 'Check ' + id, origin: 'web', state: 'waiting', group: 'you', waitingFor: { kind: 'approval', id: 'c', tool: 'x' }, steps: [], startedAt: NOW, lastEventAt: NOW, lastSeq: 1 }));
  const base = (screen, over = {}, tasks = []) => R.nav(R.tasksLoaded(R.hostList(emptyState(), { conversations: [conv('bx', over), ...tasks.map(t => conv(t.id))], channels: [], bots: [] }), { conversation: 'bx', tasks, at: NOW }), { screen, id: null });
  let waiting = base('desk', { running: true }, asks);
  for (const id of gated) waiting = R.hostGate(waiting, { convId: id, message: m('g' + id, { kind: 'card', text: 'Buy 1 NVDA', seq: 1.5, data: { eventId: 'g' + id, sessionId: id, title: 'Buy 1 NVDA', venue: 'paper' } }) });
  const said = [m('bx1', { from: 'you', text: 'Why is NVDA down?' }), m('bx2', { seq: 2, text: 'Its supplier cut guidance this morning.' }), m('bx3', { seq: 3, from: 'you', text: 'Watch it for me.' })];
  const open = R.boxOpen(base('markets', { messages: said, loaded: true, window: { start: 3, through: 3, hasMore: true, replaced: [] } }));
  const account = R.boxOpen(base('account', { messages: said, loaded: true }));
  const trade = R.boxOpen(base('trade', { messages: said, loaded: true }));
  return [
    ['box-ball-desk', waiting],
    ['box-ball-fresh', base('markets', { updatedAt: NOW, lastSeen: NOW - MIN })],
    ['box-panel-markets', open],
    ['box-panel-drawer', { ...account, account: { ...account.account, statementOpen: true } }],
    ['box-panel-ticket', { ...trade, trade: { ...trade.trade, ticket: { id: 'stock:NVDA', side: 'buy', venue: null, outcome: 0 } } }],
    // the conversation named but not listed yet: one plain line in place of the thread
    ['box-panel-new', R.boxOpen(R.nav(R.tasksLoaded(R.hostList(emptyState(), { conversations: [], channels: [], bots: [] }), { conversation: 'bx', tasks: [], at: NOW }), { screen: 'discover', id: null }))],
  ];
}

// the routine card's states (desk-page plan 3 Task 3): gravit's one conversation with an operator's ask, the words before the
// call, the card and the closing words the thread leaves out, under a routines read at the desk status' own clock
function routineCardStates() {
  const P = 'p-0a1b2c3d';
  const data = {
    callId: 'k1', proposal: P, name: 'Idea screening', when: 'Trading days, every 30 min, 08:30–16:00 ET · 16 runs a day',
    instruction: 'Read quotes and headlines and screen for trade ideas.\nFor each idea give the ticker, a one-line thesis and the number it rests on.\nPlace no orders.',
    note: 'No economic calendar is connected; it screens without one.',
  };
  const thread = card => [
    m('rc1', { seq: 1, from: 'you', text: 'Screen for trade ideas every 30 minutes on trading days and post them to News.' }),
    m('rc2', { seq: 2, text: 'Drafting it as a routine.', data: { markdown: true } }),
    m('tk1', { seq: 3, kind: 'tool', text: '', data: { callId: 'k1', name: 'routine_propose', result: '', isError: false } }),
    m('uk1', { seq: 3, kind: 'routine', text: card.name, data: card }),
    m('rc4', { seq: 4, text: "I've drafted the routine; confirm it above.", data: { markdown: true } }),
  ];
  const view = over => ({ id: P, name: data.name, when: data.when, instruction: data.instruction, note: data.note, state: 'pending', current: false, proposedAt: '2026-11-02T14:59:00.000Z', ...over });
  const at = (card, proposal) => R.deskRoutinesLoaded(onConv(R.hostList(emptyState(), { conversations: [conv('s1', { messages: thread(card), loaded: true })], channels: [], bots: [] }), 's1'),
    { data: deskRoutines({ proposals: [proposal] }), at: DESK_NOW });
  const change = { ...data, replaces: 'idea-screening', instruction: 'Read quotes and headlines and screen for trade ideas.\nPost at most three.' };
  return [
    ['messages-routine-card', at(data, view())],
    ['messages-routine-added', at(data, view({ state: 'confirmed', current: true, routine: 'idea-screening', settledAt: '2026-11-02T15:00:00.000Z', next: { date: '2026-11-02', slot: '15:30', at: '2026-11-02T20:30:00.000Z' } }))],
    ['messages-routine-change', at(change, view({ instruction: change.instruction, replaces: 'idea-screening', replacesName: 'Idea screening' }))],
    ['messages-routine-limit', R.deskProposalSaid(at(data, view()), { proposal: P, said: 'limit' })],
  ];
}

// the Desk on its tab (desk-feed plan 3 Task 5) under a status, with the Feed read (none for null), at the desk status' own clock
const deskAt = ({ status = deskPageStatus(), feed = deskFeed(), id = null } = {}) => {
  const s = R.deskLoaded(R.nav(emptyState(), { screen: 'desk', id }), { data: status, at: DESK_NOW });
  return feed ? R.deskFeedLoaded(s, { data: feed, at: DESK_NOW }) : s;
};
const deskScheduled = { scheduled: [{ order: 'pre-close', next: '2026-11-02T20:30:00.000Z', enabled: true, expired: false }], lines: [] };

// the Routines tab's states (desk-page plan 2 Task 7, on #/desk/routines since desk-feed plan 3 Task 5), read at the desk
// status' own clock; and the Feed's Reports filter with the report opened, where the routines' reports now stand
function deskRoutineStates() {
  const desk = routines => R.deskRoutinesLoaded(deskAt({ id: 'routines' }), { data: routines, at: DESK_NOW });
  const open = R.deskRoutineOpen(desk(deskRoutines()), { id: 'idea-screening' });
  const reports = R.deskFeedMore(R.deskFeedFilter(deskAt(), { value: 'reports' }), { id: 'report:idea-screening:2026-10-30' });
  return [
    ['desk-page-routines', R.deskRoutineSaid(R.tasksLoaded(open, { conversation: 's1', tasks: [], desk: deskScheduled, at: DESK_NOW }), { id: 'close-recap', message: said('desk.routines.refusedPaused') })],
    ['desk-page-routine-delete', R.deskRoutineAsk(open, { id: 'idea-screening' })],
    ['desk-page-cap-spent', desk(deskRoutines({ cap: { dailyTokens: 10_000_000, used: 10_200_000, spent: true } }))],
    ['desk-page-routines-unreadable', desk(deskRoutines({ load: { ok: false, error: 'routines.json: Unexpected end of JSON input' } }))],
    ['desk-page-reports', R.deskRoutinesLoaded(reports, { data: deskRoutines({ routines: [] }), at: DESK_NOW })],
  ];
}

// the Desk page's states (desk-page plan 1 Task 4; the switch over the Feed since desk-feed plan 3 Task 5), read at the desk
// status' own clock
function deskPageStates() {
  return [
    ['desk-page-monitoring', R.deskFeedMore(deskAt(), { id: 'p-3' })],
    ['desk-page-paused', deskAt({ status: deskPageStatus({ off: { setAt: '2026-11-02T14:00:00.000Z', by: 'telegram', until: '2026-11-02T16:00:00.000Z' } }) })],
    ['desk-page-off', deskAt({ status: deskPageStatus({ desk: { enabled: false } }), feed: deskFeed([]) })],
    ['desk-page-empty', R.tasksLoaded(deskAt({ feed: deskFeed([]) }), { conversation: 's1', tasks: [], desk: deskScheduled, at: DESK_NOW })],
  ];
}

// the Desk's notice and the Feed's own states (desk-feed plan 3 Task 5), at the end of namedStates: muted until a time; the
// watch held elsewhere; no US prices for fifteen minutes with the watch's error; the status read failing; the box standing with
// More sources open on NVDA's card and a visit's mark dotting two cards; one arrival waiting behind the pill with the badge;
// Earlier refused; and p-3's first picture open in the lightbox, 1 of 2
function deskFeedStates() {
  const watch = patch => { const s = deskPageStatus(); return { ...s, watch: { ...s.watch, ...patch } }; };
  const us = patch => { const s = deskPageStatus(); return { ...s, watch: { ...s.watch, markets: { ...s.watch.markets, us: { ...s.watch.markets.us, ...patch } } } }; };
  const visited = st => R.deskFeedVisit({ ...st, feedSeen: '2026-11-02T14:45:00.000Z' });
  const boxed = st => R.tasksLoaded(R.hostList(st, { conversations: [], channels: [], bots: [] }), { conversation: 'c-gravit', tasks: [], at: DESK_NOW });
  const arrival = feedAlert({ id: 'p-9', t: '2026-11-02T15:20:00.000Z', updatedAt: '2026-11-02T15:20:00.000Z', alerts: [feedRow({ id: 'a-9', t: '2026-11-02T15:20:00.000Z', symbol: 'QQQ', movePct: 1.53, session: 'post' })] });
  const paged = deskAt({ feed: deskFeed(FEED_ITEMS(), { hasMore: true }) });
  return [
    ['desk-page-muted', deskAt({ status: watch({ muted: { setAt: '2026-11-02T14:00:00.000Z', by: 'telegram', until: '2026-11-02T16:00:00.000Z' } }) })],
    ['desk-page-stopped', deskAt({ status: watch({ state: 'held-elsewhere', holder: { pid: 5151 } }) })],
    // the goldens draw at NOW: its last good poll a quarter of an hour before it, inside a session that opened at 09:30 ET
    ['desk-page-no-prices', deskAt({ status: us({ lastGoodPollAt: new Date(NOW - 15 * MIN).toISOString(), lastError: 'Nasdaq answered 503',
      session: { date: '2026-10-19', open: new Date(NOW - 157 * MIN).toISOString(), close: new Date(NOW + 233 * MIN).toISOString() } }) })],
    ['desk-page-unavailable', R.deskFailed(deskAt(), { at: DESK_NOW, message: said('desk.notStatus') })],
    ['desk-feed-sources', R.deskFeedSources(visited(boxed(deskAt())), { id: 'p-3' })],
    ['desk-feed-pill', R.deskFeedLoaded(visited(deskAt()), { data: deskFeed([arrival, ...FEED_ITEMS()]), at: DESK_NOW + 1 })],
    ['desk-feed-earlier', R.deskFeedEarlierFailed(paged, { message: said('desk.feed.notFeed') })],
    ['desk-feed-lightbox', R.openFeedPicture(R.deskFeedLoaded(deskAt(), { data: deskFeed(FEED_ITEMS()), at: DESK_NOW, take: true }), { item: FEED_ITEMS().find(it => it.id === 'p-3'), index: 0 })],
    // Ask gravit on p-3 (Task 8): the box open on the Desk with the quote chip and the page chip; and Messages with that message
    ['box-panel-quote', R.boxQuote(R.boxOpen(boxed(deskAt())), { line: '> NVDA −5.11% · 09:58 ET · AI 交易整体降杠杆 <b>芯片股</b> 板块同跌' })],
    ['thread-quote', R.nav(R.tasksLoaded(R.hostList(emptyState(), { conversations: [{ id: 'qt', title: 'T', kind: 'gravit', members: ['gravit'], memberSessions: [], channel: null, preset: 'gravit', running: false, live: true, updatedAt: 5, created: null, loaded: true, preview: null, usage: null, thinking: null, lastSeen: 0,
      messages: [m('qt1', { from: 'you', text: 'why with the sector?', data: { onScreen: { page: 'Desk', id: null, at: null }, quote: 'NVDA −5.11% · 09:58 ET · AI 交易整体降杠杆 <b>芯片股</b> 板块同跌' } })] }], channels: [], bots: [] }), { conversation: 'qt', tasks: [], at: NOW }), { screen: 'messages', id: null })],
  ];
}

// a stock's page at an event (analog event table Task 9): WYNN at 2018-01-26 from the NVDA view with WYNN's second event, its
// window's bars the view's WYNN window on weekdays from 2017-12-15, read from Nasdaq
function marketEventWindow() {
  const fx = name => JSON.parse(readFileSync(new URL(`../../fixtures/account/${name}.json`, import.meta.url), 'utf8'));
  const all = fx('explore-all');
  const nvda = all.items.find(i => i.key === 'stock:NVDA');
  all.items.push({ ...nvda, key: 'stock:WYNN', base: 'WYNN', name: 'Wynn Resorts', at: nvda.at.map(l => ({ ...l, symbol: 'WYNN' })) });
  const rows = EVENT_VIEW_WITH_B.cases[0].window;
  const candles = [];
  for (let t = Date.parse('2017-12-15T14:30:00Z'); candles.length < rows.length; t += 86_400_000) {
    const wd = new Date(t).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const [, o, h, l, c, v] = rows[candles.length];
    candles.push({ t, o, h, l, c, v });
  }
  const route = { screen: 'markets', id: 'stock:WYNN', event: { at: '2018-01-26', view: EVENT_VIEW_ID, case: 'ev-WYNN-2018-01-26' } };
  let s = exploreFor(R.nav(emptyState(), route), all);
  s = R.statementLoaded(R.holdingsLoaded(R.accountLoaded(s, { data: fx('account'), at: NOW }), { data: fx('holdings'), at: NOW }), { data: fx('statement'), at: NOW });
  s = R.eventBarsLoaded(s, { key: 'stock:WYNN@2018-01-26', at: NOW,
    data: { ok: true, candles, source: 'Nasdaq · WYNN', adjustment: 'split-adjusted, not dividend-adjusted', more: true } });
  return { ...s, analog: { tasks: {}, views: { [EVENT_VIEW_ID]: { status: 'loaded', view: EVENT_VIEW_WITH_B } } } };
}

// a stock's page at a version 2 event (event analog redesign Task 10): SPLB at its 2019-05-10 listing from the v2 view, its
// route's after 250 (the view's last horizon), its window synthetic weekday bars from day 0 near 40 (its price 160 over ×4),
// and its line against SPY a made-up rise; every figure is made up
function marketEventWindowV2() {
  const fx = name => JSON.parse(readFileSync(new URL(`../../fixtures/account/${name}.json`, import.meta.url), 'utf8'));
  const all = fx('explore-all');
  const nvda = all.items.find(i => i.key === 'stock:NVDA');
  all.items.push({ ...nvda, key: 'stock:SPLB', base: 'SPLB', name: 'SPLB', at: nvda.at.map(l => ({ ...l, symbol: 'SPLB' })) });
  const candles = [];
  for (let t = Date.parse('2019-05-10T13:30:00Z'); candles.length < 260; t += 86_400_000) {
    const wd = new Date(t).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const i = candles.length;
    const c = Math.round((44 + 6 * Math.sin(i / 18) + i * 0.02) * 100) / 100;
    const o = i === 0 ? 42 : candles[i - 1].c;
    candles.push({ t, o, h: Math.max(o, c) + 0.6, l: Math.min(o, c) - 0.6, c, v: 1_000_000 });
  }
  const rel = Array.from({ length: 251 }, (_, k) => [k, Math.round((100 + 8 * Math.sin(k / 25) + k * 0.06) * 100) / 100]);
  const view = { ...EVENT_VIEW_V2, cases: EVENT_VIEW_V2.cases.map(c => (c.id === 'ev-SPLB-2019-05-10' ? { ...c, rel, relOf: 'benchmark' } : c)) };
  const route = { screen: 'markets', id: 'stock:SPLB', event: { at: '2019-05-10', view: EVENT_VIEW_V2_ID, case: 'ev-SPLB-2019-05-10', after: 250 } };
  let s = exploreFor(R.nav(emptyState(), route), all);
  s = R.statementLoaded(R.holdingsLoaded(R.accountLoaded(s, { data: fx('account'), at: NOW }), { data: fx('holdings'), at: NOW }), { data: fx('statement'), at: NOW });
  s = R.eventBarsLoaded(s, { key: 'stock:SPLB@2019-05-10@250', at: NOW,
    data: { ok: true, candles, source: 'Nasdaq · SPLB', adjustment: 'split-adjusted, not dividend-adjusted', more: false } });
  return { ...s, analog: { tasks: {}, views: { [EVENT_VIEW_V2_ID]: { status: 'loaded', view } } } };
}

// Get a code and Settings › Devices (sign-only-money Task 7)
function deviceStates(read) {
  const KID = 'a5048199a8081854';
  const page = { ...read.account.data, signers: { ...read.account.data.signers, owners: [
    { id: `device:${KID}`, kind: 'device', label: 'gravit face', via: 'first', addedAt: '2026-11-01T14:05:00.000Z' },
    { id: 'device:0f0f0f0f0f0f0f0f', kind: 'device', label: 'Laptop', via: 'letIn', by: `device:${KID}`, addedAt: '2026-11-02T15:30:00.000Z' },
    { id: 'device:1234123412341234', kind: 'device', label: 'Phone', via: 'code', addedAt: '2026-11-09T21:10:00.000Z' },
  ], pendingDevices: [{ kid: 'fedcba9876543210', at: '2026-11-09T21:00:00.000Z' }] } };
  const signs = R.ownerStanding(R.accountLoaded(read, { data: page, at: NOW }), { role: 'signs', kid: KID });
  const seed = removeDeviceSeedOf(page, signs.owner, 'device:1234123412341234');
  return [
    R.ownerStanding(read, { role: 'pending', kid: 'fedcba9876543210' }), R.ownerStanding(read, { role: 'asked', kid: 'fedcba9876543210' }),
    R.openSettings(signs),
    R.sheetOpen(signs, { kind: 'removeDevice', seed, fields: fieldsOf('removeDevice', seed) }),
  ];
}

// Identity with no signature (sign-only-money Task 5): the read of identitySigning on a page that does not sign
function unsignedIdentityStates(base) {
  const read = identitySigning(base).identity.data;
  const page = R.ownerStanding(R.identityLoaded(base, read), { role: 'needs-code', kid: '' });
  const pending = { id: 'fedcba9876543210fedcba9876543210', network: 'slack', bot: { id: 'T0FAKE001:U0BOT0001', username: 'gravit', name: 'gravit' }, workspace: 'Fake Co', link: 'https://slack.com/app_redirect?app=A0FAKE0001&team=T0FAKE001', qr: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: '2026-11-04T15:10:00.000Z', state: 'heard', sender: { id: 'T0FAKE001:U0OPER7QK', name: 'Pan', handle: '@pan', userId: 'U0OPER7QK', masked: '…7QK', text: 'hi' } };
  return [
    R.identityConnectSet(R.identityConnectOpen(page, 'slack'), { step: 3, pending, error: 'This connection is gone: it expired or was closed. Start again.' }),
    R.identitySaid(R.identityQuietEdit(page, true), { at: 'quiet', words: 'Quiet hours start and end at different times' }),
    R.identitySaid(page, { at: 'strangers', words: 'That sender is blocked already' }),
  ];
}

// the one roster (one-entry plan 4 Task 5): a bot's page and a connected CLI agent's with the switch on, off, and the roster
// file unreadable (the switches disabled under its line); then a bot task's rail line beside a gravit task's
function rosterStates(base) {
  let all = emptyState();
  for (const [shelf, v] of Object.entries(listings())) all = R.shelfLoaded(all, { shelf, data: v.data, at: 1 });
  const page = (id, roster) => R.rosterLoaded(R.nav(all, { screen: 'plugin', id }), roster);
  const on = { ok: true, agents: ['codex'], bots: ['buffett'] };
  const off = { ok: true, agents: [], bots: [] };
  const bad = { ok: false, corrupt: true };
  const task = (id, over = {}) => ({ id, title: `Task ${id}`, origin: 'web', state: 'running', group: 'running', steps: [], startedAt: NOW - 12 * MIN, lastEventAt: NOW - MIN, lastSeq: 1, ...over });
  const tasks = [task('bb', { title: 'Argue the bull case', bot: 'drill-bull' }), task('gg', { title: 'Price the basket' })];
  return [
    page('bot:buffett', on), page('agent:codex', on), page('bot:buffett', off), page('agent:codex', off), page('bot:buffett', bad), page('agent:codex', bad),
    R.nav(R.tasksLoaded(base, { conversation: 's1', tasks, at: NOW }), { screen: 'messages', id: null }),
  ];
}

// the desk folded into the conversation (one-entry plan 3 Task 7): the operator's phone texts under their chip, and the
// face's firings and alerts as centred lines under theirs
function deskFoldState(base) {
  const messages = [
    m('d1', { from: 'you', text: 'NVDA now?', seq: 1, data: { source: 'telegram', network: 'telegram' } }),
    m('d2', { from: 'system', kind: 'desk', text: 'Check the book before the close.\nName what moved.', seq: 2, data: { line: 'schedule', order: 'preclose', firing: 'preclose:2026-11-09', date: '2026-11-09' } }),
    m('d3', { from: 'system', kind: 'desk', text: 'NVDA fell 6% on guidance', seq: 3, data: { line: 'alert', alert: 'a-1', symbol: 'NVDA' } }),
    m('d4', { from: 'you', text: 'sell half', seq: 4, data: { source: 'telegram', network: 'slack' } }),
    m('d5', { from: 'you', text: 'and the rest?', seq: 5, data: { source: 'telegram' } }),
    m('d6', { from: 'system', kind: 'desk', text: '', seq: 6, data: { line: 'alert' } }),
  ];
  return R.tasksLoaded(R.nav(R.hostList(base, { conversations: [...base.conversations, conv('dk', { messages, loaded: true })] }), { screen: 'messages', id: null }), { conversation: 'dk', tasks: [], at: NOW });
}

// a task's full process (one-entry plan 2 Task 8): a running worker with its strategy, a brief, an answer with follow-ups and
// an approval still open (answerable here), the stock drawer open over it; one stalled with Stop and Continue busy and Details
// on its jobs; one done (no keys); one whose transcript the list does not carry yet
function taskPageStates(base) {
  const task = (id, over = {}) => ({ id, title: `Task ${id}`, origin: 'web', state: 'running', group: 'running', steps: [], startedAt: NOW - 12 * MIN, lastEventAt: NOW - MIN, lastSeq: 1, ...over });
  const messages = [
    m('wb', { from: 'system', kind: 'task', text: 'Read the tape\n\nPrice the leaders', seq: 1, data: { form: 'brief' } }),
    m('wp', { kind: 'composed', text: '弱势日', seq: 2, data: { callId: 'w', strategy: 'cn-market', run: 'loaded', summary: '弱势日', blocks: [{ kind: 'ladder' }], choices: [{ label: 'Look again at the leaders' }], modules: [] } }),
    m('wa', { kind: 'approval', text: 'run it', seq: 3, data: { eventId: 'wa', sessionId: 'wk', toolName: 'bash', reason: 'reads the tape' } }),
  ];
  const workers = [conv('wk', { title: 'Read the tape', messages, loaded: true, live: true }), conv('ws', { title: 'Scan filings', loaded: true, messages: [m('ws1', { text: 'Opened EDGAR' })] }), conv('wd', { title: 'Morning read', loaded: true })];
  const tasks = [task('wk', { title: 'Read the tape', strategy: 'cn-market', steps: ['Read quotes'] }), task('ws', { title: 'Scan filings', state: 'stalled', group: 'you' }), task('wd', { title: 'Morning read', state: 'done', group: 'done' }), task('wn', { title: 'Fresh one' })];
  const on = R.tasksLoaded(R.hostList(base, { conversations: [...base.conversations, ...workers] }), { conversation: 's1', tasks, at: NOW });
  const opened = R.nav(on, { screen: 'task', id: 'wk' });
  const read = { ...opened, lunhui: { ...opened.lunhui, views: { 'cn-market/loaded/': { status: 'loaded', view: VIEW_1027 } }, ui: {}, stock: { key: 'cn-market/loaded/', code: '600001' } } };
  const job = { id: 'wj', kind: 'bash', label: 'fetch filings', owner: 'ws', status: 'running', startedAt: NOW - 64_000, output: { total: 6, earliest: 0 } };
  const stalled = R.toggleDetails(R.taskBusy(R.hostJobs(R.watchJobs(R.nav(on, { screen: 'task', id: 'ws' }), 'ws'), { convId: 'ws', jobs: [job] }), { id: 'ws', on: true }));
  return [read, stalled, R.nav(on, { screen: 'task', id: 'wd' }), R.nav(on, { screen: 'task', id: 'wn' })];
}

// History (one-entry plan 2 Task 7): rows naming a strategy, with a preview and without; one session opened read-only, an
// approval and a question still open in its record drawn closed, an answered card, earlier pages to load, one loading them
function historyStates(base) {
  const gates = [
    m('h1', { from: 'you', text: 'Price the basket', seq: 1, at: NOW - 9 * MIN }),
    m('h2', { kind: 'approval', text: 'run it', seq: 2, data: { eventId: 'h2', sessionId: 'old', toolName: 'bash', reason: 'reads the tape' } }),
    m('h3', { kind: 'question', text: '', seq: 3, data: { eventId: 'h3', sessionId: 'old', questions: [{ id: 'q1', header: 'Venue', question: 'Which paper venue?', options: [{ label: 'Paper US' }] }] } }),
    m('h4', { kind: 'card', text: 'Buy 2 NVDA', seq: 4, answer: 'approved', data: { eventId: 'h4', sessionId: 'old', title: 'Buy 2 NVDA', venue: 'paper', line: 'limit 120' } }),
  ];
  const old = conv('old', { title: 'Last week', channel: { workspaceId: 'w-cn', name: 'cn-market' }, preview: 'Held the line\nsold half', updatedAt: NOW - 2 * MIN, messages: gates, loaded: true, window: { start: 1, through: 4, hasMore: true } });
  const quiet = conv('quiet', { title: 'A quiet one', channel: { workspaceId: 'w0', name: 'workbench' }, updatedAt: NOW - 3 * 24 * 60 * MIN });
  const listed = R.tasksLoaded(R.hostList(base, { conversations: [...base.conversations, old, quiet] }), { conversation: 's1', tasks: [], at: NOW });
  const loading = R.hostEarlierLoading(R.nav(listed, { screen: 'history', id: 'old' }), { convId: 'old', on: true });
  return [R.nav(listed, { screen: 'history', id: null }), R.nav(listed, { screen: 'history', id: 'old' }), loading];
}

// the task source kind (one-entry plan 2 Task 5): a report relayed into the conversation (its title read, and one unread named
// by the tasks slice), a worker's brief and a steer gravit relayed, a recovery note, a stop
function taskKindStates(base) {
  const k = (id, form, text, data = {}) => m(id, { from: 'system', kind: 'task', text, data: { form, ...data } });
  const messages = [
    k('k1', 'report', '[task · Read the tape · ready]', { task: 'rt', status: 'ready', title: 'Read the tape', body: 'Held the line; sold half' }),
    k('k2', 'report', 'no head', { task: 'sf', status: 'blocked', title: null, body: 'No paper venue is granted' }),
    k('k3', 'brief', 'Scan filings\n\nRead the 10-Q'), k('k4', 'steer', 'Carry on with the second filing'),
    k('k5', 'recovery', 'The face restarted while you worked.'), k('k6', 'stopped', 'Stopped by the conversation.'),
  ];
  const listed = R.hostList(base, { conversations: [...base.conversations, conv('tk', { messages, loaded: true })] });
  return R.tasksLoaded(R.nav(listed, { screen: 'messages', id: null }), { conversation: 'tk', tasks: [{ id: 'sf', title: 'Scan filings', origin: 'web', state: 'blocked', group: 'you', steps: [], startedAt: NOW, lastEventAt: NOW, lastSeq: 1 }], at: NOW });
}

// the rail of tasks under Messages' head: a line in every state — a worker's order card and a question waiting on it, one
// stalled with Stop and Continue busy, one blocked and one failed with their results, one running with its strategy and
// steps, one done with its tokens, one stopped — and a rail of running lines alone
function taskRailStates(base) {
  const task = (id, over = {}) => ({ id, title: `Task ${id}`, origin: 'web', state: 'running', group: 'running', steps: [], startedAt: NOW - 12 * MIN, lastEventAt: NOW - MIN, lastSeq: 1, ...over });
  const usage = { uncachedInputTokens: 1200, cacheReadTokens: 300, outputTokens: 80, cacheWriteTokens: 0, routes: [] };
  const tasks = [
    task('w1', { title: 'Buy a little NVDA', state: 'waiting', group: 'you', strategy: 'cn-market', steps: ['Read the tape'], waitingFor: { kind: 'approval', id: 'c1', tool: 'mcp__account__portfolio_place_order' } }),
    task('w2', { title: 'Pick a venue', state: 'waiting', group: 'you', waitingFor: { kind: 'question', id: 'c2', tool: 'ask_user_question' } }),
    task('st', { title: 'Scan filings', state: 'stalled', group: 'you', steps: ['Opened EDGAR'] }),
    task('bl', { title: 'Hedge the book', state: 'blocked', group: 'you', result: { status: 'blocked', text: 'No paper venue is granted' } }),
    task('fa', { title: 'Read the brief', state: 'failed', group: 'you', result: { status: 'failed', text: 'The market did not answer' } }),
    task('ru', { title: 'Price the basket', strategy: 'cn-market', steps: ['Read quotes', 'Priced three'] }),
    task('dn', { title: 'Morning read', state: 'done', group: 'done', result: { status: 'ready', text: 'Nothing to do today' }, usage }),
    task('sp', { title: 'Old idea', state: 'stopped', group: 'done' }),
  ];
  const workers = [conv('w1', { title: 'Buy a little NVDA' }), conv('w2', { title: 'Pick a venue' })];
  let on = R.tasksLoaded(R.hostList(base, { conversations: [...base.conversations, ...workers] }), { conversation: 's1', tasks, at: NOW });
  on = R.hostGate(on, { convId: 'w1', message: m('gw1', { kind: 'card', text: 'Buy 2 NVDA', seq: 1.5, data: { eventId: 'gw1', sessionId: 'w1', title: 'Buy 2 NVDA', venue: 'paper', line: 'limit 120' } }) });
  on = R.hostGate(on, { convId: 'w2', message: m('gw2', { kind: 'question', text: '', seq: 1.5, data: { eventId: 'gw2', sessionId: 'w2', questions: [{ id: 'q1', header: 'Venue', question: 'Which paper venue?', options: [{ label: 'Paper US' }] }] } }) });
  on = R.taskBusy(R.nav(on, { screen: 'messages', id: null }), { id: 'st', on: true });
  const running = R.nav(R.tasksLoaded(base, { conversation: 's1', tasks: [task('ru', { title: 'Price the basket' })], at: NOW }), { screen: 'messages', id: null });
  return [on, running];
}

// the desk beside the rail (one-entry plan 3 Task 8): a task from each network's phone; a firing running, one done with
// its session, one failed, an annotation with its text; the standing orders armed with a next firing, a last outcome and a
// strategy, armed with none next, disabled and expired - none of the desk's a rail line since desk-page plan 1 Task 6, so
// the first draws the phone's tasks alone; then a standing order alone, no rail; then, where a strategy's page drew its
// order, S01's folder record (strategies-in-memory plan 1 Task 8), which draws none
function deskRailStates(base) {
  const iso = ms => new Date(ms).toISOString();
  const task = (id, over = {}) => ({ id, title: `Task ${id}`, origin: 'web', state: 'running', group: 'running', steps: [], startedAt: NOW - 12 * MIN, lastEventAt: NOW - MIN, lastSeq: 1, ...over });
  const tasks = [task('ph', { title: 'Why did NVDA fall', origin: 'phone', network: 'telegram' }), task('sl', { title: 'Size the hedge', origin: 'phone', network: 'slack', state: 'done', group: 'done' })];
  const desk = {
    scheduled: [
      { order: 'pre-close', strategy: 'cn-market', next: iso(NOW + 60 * MIN), last: { outcome: 'finished', t: iso(NOW - 24 * 60 * MIN), sessionId: 'desk-s1' }, enabled: true, expired: false },
      { order: 'brief', enabled: true, expired: false },
      { order: 'old-watch', enabled: false, expired: false, last: { outcome: 'failed', t: iso(NOW - 2 * 24 * 60 * MIN) } },
      { order: 'report-q3', strategy: 'cn-market', enabled: true, expired: true },
    ],
    lines: [
      { id: 'pre-close:2026-10-19', kind: 'firing', title: 'pre-close', state: 'running', startedAt: iso(NOW - 4 * MIN), sessionId: 'desk-s2' },
      { id: 'brief:2026-10-19', kind: 'firing', title: 'brief', state: 'done', startedAt: iso(NOW - 90 * MIN), endedAt: iso(NOW - 80 * MIN), sessionId: 'desk-s3' },
      { id: 'report:2026-10-19', kind: 'firing', title: 'report', state: 'failed', startedAt: iso(NOW - 70 * MIN), endedAt: iso(NOW - 69 * MIN) },
      { id: 'annotation:p7', kind: 'annotation', title: 'NVDA AMD', state: 'done', startedAt: iso(NOW - 30 * MIN), endedAt: iso(NOW - 30 * MIN), sessionId: 'desk-s4', text: 'NVDA fell 6% on export news; AMD followed.' },
    ],
  };
  const on = R.nav(R.tasksLoaded(base, { conversation: 's1', tasks, desk, at: NOW }), { screen: 'messages', id: null });
  const alone = R.nav(R.tasksLoaded(base, { conversation: 's1', tasks: [], desk: { scheduled: desk.scheduled.slice(1, 2), lines: [] }, at: NOW }), { screen: 'messages', id: null });
  const page = recordOn(R.tasksLoaded(base, { conversation: 's1', tasks: [], desk, at: NOW }));
  const strategy = R.strategyLoaded(page, { name: S01, data: folderRecord(), at: NOW });
  return [on, alone, strategy];
}

// the read-only pages Tasks 7 and 8 of plan 2 replace: a task's page, a history session, one gone, one before the list, the
// history list full and empty; and Messages while an old #/messages/<id> link waits for the tasks (no composer bound to it)
function sessionPageStates(base) {
  const task = { id: 'g', title: 'Debate', origin: 'web', state: 'running', group: 'running', steps: [], startedAt: NOW, lastEventAt: NOW, lastSeq: 1 };
  const ready = R.tasksLoaded(base, { conversation: 's1', tasks: [task], at: NOW });
  const plain = R.tasksLoaded(base, { conversation: 's1', tasks: [], at: NOW });
  return [
    R.nav(ready, { screen: 'task', id: 'g' }), R.nav(plain, { screen: 'history', id: 'g' }), R.nav(plain, { screen: 'history', id: 'gone' }),
    R.nav(emptyState(), { screen: 'history', id: 'x' }), R.nav(plain, { screen: 'history', id: null }), R.nav(ready, { screen: 'history', id: null }),
    R.nav(base, { screen: 'messages', id: 's1' }),
  ];
}

// The perps of the two Hyperliquid deployers, each a local source badge on its contract: Crypto on its main source
// (Hyperliquid), Stocks on All sources (trade.xyz's). Appended so existing golden state names stay put.
function focusedMarketStates() {
  return [
    ['hyperliquid', 'hyperliquid', 'BTC', 'BTC-PERP', 'Bitcoin perp'],
    ['xyz', 'trade-xyz', 'xyz:NVDA', 'xyz:NVDA-PERP', 'NVIDIA perp'],
  ].map(([scope, venue, base, symbol, name]) => {
    const category = scope === 'xyz' ? 'stocks' : 'crypto';
    const tab = R.setMarketsTab(R.nav(emptyState(), { screen: 'markets', id: null }), category);
    const s = scope === 'xyz' ? R.setMarketsSource(tab, 'all') : tab;
    const row = { key: `perp:${base}`, kind: 'perp', name, base, price: 100, changePct24h: 1, volumeUsd24h: 1e6, tabs: ['all', 'perps', category],
      asset: category, form: 'perp', ...(scope === 'xyz' ? { region: 'us' } : {}),
      at: [{ venue, symbol, venueName: scope === 'xyz' ? 'trade.xyz' : 'Hyperliquid', public: true, connected: false,
        connector: 'live:hyperliquid-trade', connectTo: 'hyperliquid-trade', price: 100 }] };
    return exploreFor(s, { ok: true, items: [row], movers: [], closing: [], mostTraded: [], tabs: [{ id: 'all', count: 1 }, { id: category, count: 1 }], missing: [], notes: [] });
  });
}

// The registry names the Source dropdown's families; a family picked reads that venue alone (Stocks › Robinhood Stock Tokens).
function providerMarketStates() {
  const s = focusedMarketStates()[0];
  const data = { ok: true, value: [{ id: 'okx', name: 'OKX' }, { id: 'robinhood-stock-tokens', name: 'Robinhood Stock Tokens', kind: 'tokens' },
    { id: 'okx-preipo', name: 'OKX' }, { id: 'hyperliquid-preipo', name: 'Hyperliquid' }] };
  const ready = R.marketSourcesLoaded(s, { data, at: NOW });
  const picked = R.setMarketsSource(R.setMarketsTab(ready, 'stocks'), 'robinhood-stock-tokens');
  const item = { key: 'rwa:NVDA', kind: 'rwa', base: 'NVDA', name: 'NVIDIA', price: 100, tabs: ['all', 'rwas'],
    at: [{ venue: 'robinhood-stock-tokens', venueName: 'Robinhood Stock Tokens', symbol: 'NVDA', public: true, connected: false, price: 100 }] };
  return [ready, exploreFor(picked, { ok: true, items: [item], tabs: [{ id: 'all', count: 1 }, { id: 'rwas', count: 1 }] }),
    R.marketSourcesLoading(s), R.marketSourcesFailed(s, { at: NOW })];
}

// the Account's page as accountStates reads it, before the seat
function accountRead() {
  const fx = name => JSON.parse(readFileSync(new URL(`../../fixtures/account/${name}.json`, import.meta.url), 'utf8'));
  let read = R.accountLoaded(R.nav(emptyState(), { screen: 'account', tab: 'portfolio' }), { data: fx('account'), at: NOW });
  for (const [loaded, name] of [['holdingsLoaded', 'holdings'], ['paperLoaded', 'holdings-paper'], ['historyLoaded', 'history'], ['statementLoaded', 'statement'], ['agentsLoaded', 'agents']]) {
    read = R[loaded](read, { data: fx(name), at: NOW });
  }
  return read;
}

// Slack (plan B2 Task 7): connected with its Details open, and Install app…'s sheets 1 to 4 (1 with the manifest, 2 in conflict, 4 with
// its note)
function slackStates(signing) {
  const read = { ...signing.identity.data, networks: [...signing.identity.data.networks, { network: 'slack', speaksAs: '@gravit', talksOnlyWith: '@pan', since: '2026-11-04T14:00:00.000Z', fingerprint: 'cd56ef78', state: 'connected', polling: true }], slackManifest: '{\n  "a": 1\n}' };
  const both = R.identityDetails(R.identityLoaded(signing, read), 'slack');
  const pending = { id: 'fedcba9876543210fedcba9876543210', network: 'slack', bot: { id: 'T0FAKE001:U0BOT0001', username: 'gravit', name: 'gravit' }, workspace: 'Fake Co', link: 'https://slack.com/app_redirect?app=A0FAKE0001&team=T0FAKE001', qr: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: '2026-11-04T15:10:00.000Z', state: 'conflict' };
  const heard = { ...pending, state: 'heard', sender: { id: 'T0FAKE001:U0OPER7QK', name: 'Pan', handle: '@pan', userId: 'U0OPER7QK', masked: '…7QK', text: 'hi' } };
  const open = R.identityConnectOpen(both, 'slack');
  return [
    both,
    R.identityConnectSet(open, { copied: true }),
    R.identityConnectSet(open, { step: 2, pending }),
    R.identityConnectSet(open, { step: 3, pending: heard }),
    // (where sheet 4 stood until sign-only-money) the Identity tab after This is me connected Slack
    R.identityConnectClose(R.identityConnectSet(open, { step: 3, pending: heard })),
  ];
}

// iMessage (the iMessage plan): connected with its Details open and a fresh gap; refused; and Connect iMessage's sheets 1 to 4 (1 with
// its three fields, 2 with a stranger heard, 3 the number heard, 4 the owner sheet) and Disconnect iMessage with its note
function imessageStates(signing) {
  const net = { network: 'imessage', speaksAs: '+14155550123', talksOnlyWith: '+14155550100', since: '2026-11-04T14:00:00.000Z', fingerprint: 'ef90ab12', state: 'connected', polling: true };
  const read = { ...signing.identity.data, networks: [...signing.identity.data.networks, { ...net, gapAt: new Date(NOW - 3_600_000).toISOString() }], routing: { ...signing.identity.data.routing, chat: ['imessage', 'telegram'] } };
  const both = R.identityDetails(R.identityLoaded(signing, read), 'imessage');
  const refused = R.identityLoaded(signing, { ...read, networks: [signing.identity.data.networks[0], { ...net, refusedAt: '2026-11-04T14:40:00.000Z' }] });
  const pending = { id: 'aaaabbbbccccddddaaaabbbbccccdddd', network: 'imessage', bot: { id: 'prj_1:+14155550123', username: '+14155550123', name: 'iMessage' }, link: 'sms:+14155550123', qr: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: '2026-11-04T15:10:00.000Z', state: 'waiting', strangerHeard: { masked: '…com', at: '2026-11-04T15:01:00.000Z' } };
  const heard = { ...pending, state: 'heard', sender: { id: '+14155550100', name: '+14155550100', handle: '+14155550100', masked: '…100', text: 'hi' } };
  const open = R.identityConnectOpen(signing, 'imessage');
  return [
    both,
    refused,
    R.identityConnectSet(open, { error: t('identity.connect.imessageShape') }),
    R.identityConnectSet(open, { step: 2, pending }),
    R.identityConnectSet(open, { step: 3, pending: heard }),
    // (where sheet 4 and the Disconnect iMessage sheet stood until sign-only-money) the Identity tab after This is me connected
    // iMessage, and Disconnect… asking in its place
    both,
    R.askConfirm(both, { action: 'identityDisconnect', network: 'imessage' }),
  ];
}

// the shortcut sheet (plan 6 Task 15): open over a conversation (its -pc twin draws it off a Mac), with a query, with none
// left, and over Settings, as Show all opens it
function shortcutStates(open) {
  const sheet = q => R.setShortcutsQuery(R.openShortcuts(open), q);
  return [sheet(''), sheet('conv'), sheet('zzz'), R.openShortcuts(R.openSettings(open))];
}

// added in plan 6's first fix round: Account's Money and Rules tabs; a sheet of every kind the owner signs; a move prepared,
// with its Can't be undone.; a market's order book, latest trades and a perpetual's funding; the watchlist's refusals by
// their codes, as the markets host writes them
function laterStates() {
  const fx = name => JSON.parse(readFileSync(new URL(`../../fixtures/account/${name}.json`, import.meta.url), 'utf8'));
  const loaded = (page = fx('account')) => {
    let s = R.accountLoaded(R.nav(emptyState(), { screen: 'account', tab: 'portfolio' }), { data: page, at: NOW });
    for (const [done, name] of [['holdingsLoaded', 'holdings'], ['paperLoaded', 'holdings-paper'], ['statementLoaded', 'statement'], ['agentsLoaded', 'agents']]) s = R[done](s, { data: fx(name), at: NOW });
    return s;
  };
  const read = loaded();
  const signing = s => R.ownerStanding(s, { role: 'signs', kid: 'a5048199a8081854' });
  const tab = (s, name) => R.nav(s, { screen: 'account', tab: name });
  const page = read.account.data;
  const row = receiveRowsOf(page)[0];
  const key = row ? `${row.venue}|${row.asset}|${row.network}` : 'none';
  const money = [
    tab(read, 'money'), tab(signing(read), 'money'),
    R.receiveLoaded(tab(signing(read), 'money'), { key, data: { address: '0x00000000000000000000000000000000000000cd', tag: '123', whose: 'yours', note: 'checked' }, at: NOW }),
    R.receiveFailed(tab(read, 'money'), { key, at: NOW, message: 'The venue did not answer' }), R.receiveLoading(tab(read, 'money'), key),
    R.earnLoaded(tab(signing(loaded(earnPage())), 'money'), { data: earnBody(), at: NOW }), R.earnFailed(tab(loaded(earnPage()), 'money'), { at: NOW, message: 'Kraken did not answer' }),
  ];
  const rules = [
    tab(read, 'rules'), tab(signing(read), 'rules'), R.guardSaid(tab(signing(read), 'rules'), 'Guard is on'), R.guardRefused(tab(signing(read), 'rules'), 'refused'),
  ];
  // every kind's sheet, opened on a seed the screens would hand it, on a page that signs
  const signs = signing(read);
  const position = positionsOf(fx('holdings'))[0] ?? {};
  const order = openOrdersOf(page).map(o => amendSeedOf(o, page)).find(Boolean) ?? {};
  const owner = signs.owner;
  const ADDRESS = '0x00000000000000000000000000000000000000ab';
  const seeds = {
    endLimit: { address: ADDRESS, name: 'Claude Code', allow: ['paper-1'], scope: 'trade' }, revoke: { address: ADDRESS, name: 'Claude Code' },
    paper: paperSeedOf(page, null), topUp: { venue: 'paper-momentum', name: 'Momentum' }, resetPaper: { venue: 'paper-momentum', name: 'Momentum' },
    disconnect: { venue: 'ex', name: 'Stand-in Exchange' }, declineAsk: { ask: 'ask-1' }, letDevice: letDeviceSeedOf(page, owner, '0123456789abcdef'),
    signOut: signOutSeedOf(page, owner), reopen: { venue: 'ex', name: 'Stand-in Exchange' },
    close: closeSeedOf(position) ?? {}, amend: order, leverage: leverageSeedOf(position, page) ?? {},
    beast: {}, cap: { capUsd: 250 }, session: {}, leverageCap: {},
    move: moveSeedOf(page, { from: 'ex' }), earn: earnSeedOf(earnBody(), earnPage()), subWallet: subWalletSeedOf(page),
  };
  const kinds = [...SHEET_KINDS.filter(k => Object.hasOwn(seeds, k)), ...Object.keys(seeds).filter(k => !SHEET_KINDS.includes(k))];
  // Identity's three kinds stood last until sign-only-money, which made them no sheet: their places draw what replaced each —
  // Disconnect… asking in place, the grid after its Save, Block asking in place
  const id = identitySigning(R.nav(signs, { screen: 'account', tab: 'identity' }));
  const saved = R.identityLoaded(id, { ...id.identity.data, routing: { ...id.identity.data.routing, brief: ['telegram'] } });
  const sheets = [
    ...kinds.map(kind => R.sheetOpen(signs, { kind, seed: seeds[kind], fields: fieldsOf(kind, seeds[kind]) })),
    R.askConfirm(id, { action: 'identityDisconnect', network: 'telegram' }), saved,
    R.askConfirm(id, { action: 'identityBlock', network: 'telegram', sender: '0123456789ab', masked: '…789' }),
  ];
  // a move prepared, its lines under the quote
  const move = sheets[kinds.indexOf('move')];
  const prepared = R.sheetPrepared(move, { prepared: { ok: true, action: { type: 'liveMove', kind: 'transfer', from: 'ex', to: 'agent-claude-code', toAddress: '0xcd' }, shown: [{ name: 'Move', value: '10 USDC' }] }, at: NOW, asked: askedOf(move.sheet), deadline: NOW + 125_000 });
  // a market page's book, latest trades and funding: read, failed; a perpetual's funding with what it could not read
  const on = R.nav(R.statementLoaded(R.holdingsLoaded(R.accountLoaded(exploreFor(R.nav(emptyState(), { screen: 'markets', id: null }), fx('explore-all')), { data: page, at: NOW }), { data: fx('holdings'), at: NOW }), { data: fx('statement'), at: NOW }), { screen: 'markets', id: 'coin:BTC' });
  const depth = (s, id, part, data) => R.depthLoaded(s, { id, part, data, at: NOW });
  const book = depth(depth(on, 'coin:BTC', 'book', fx('book')), 'coin:BTC', 'trades', fx('trades'));
  const perp = R.nav(on, { screen: 'markets', id: 'perp:BTC' });
  const funding = {
    ok: true, lines: [{ at: '2026-10-19T10:00:00.000Z', symbol: 'BTC/USDT:USDT', side: 'long', qty: 0.01, rate: 0.0001, usd: 0.06, venue: 'ex', venueName: 'Stand-in Exchange' }],
    missing: [{ venue: 'ex', venueName: 'Stand-in Exchange', why: 'no answer in time.', part: 'funding' }],
  };
  const markets = [
    book, R.depthFailed(R.depthFailed(on, { id: 'coin:BTC', part: 'book', at: NOW, message: 'the account layer is not mounted' }), { id: 'coin:BTC', part: 'trades', at: NOW }),
    depth(perp, 'perp:BTC', 'funding', funding), depth(perp, 'perp:BTC', 'funding', { ok: true, lines: [], missing: [] }), R.depthFailed(perp, { id: 'perp:BTC', part: 'funding', at: NOW }),
  ];
  const marketsOn = exploreFor(R.nav(emptyState(), { screen: 'markets', id: null }), fx('explore-all'));
  const watch = ['read', 'unsaved'].map(error => R.watchlistLoaded(marketsOn, { items: [], error }));
  // Settings' sizes and fonts (plan 6 Task 13): both sizes at their tops, both at their bottoms, a family in each box
  const prefs = (s, kv) => Object.entries(kv).reduce((acc, [name, value]) => R.setPref(acc, { name, value }), s);
  const settings = R.openSettings(read);
  const sized = [prefs(settings, { textSize: 20, codeSize: 16 }), prefs(settings, { textSize: 12, codeSize: 10 }), prefs(settings, { textFont: 'Inter', codeFont: 'JetBrains Mono' })];
  return [...money, ...rules, ...sheets, prepared, ...markets, ...watch, ...sized];
}
// the composer's states (plan 3 of the dsh UI port, Task 3): a / menu with headings and with a query, an @ menu with every kind,
// a folder walk with its crumb, in a conversation's composer; a draft with each chip kind in the editor; the operator's words
// with a conversation mention, a chip in the bubble (D17)
// a conversation's composer, each piece its own entry (composerPieces): a / menu with headings and with a query, an @ menu with
// every kind, a folder walk with its crumb; the operator's words with a conversation mention, a chip in the bubble (D17); a draft
// with each chip kind in the editor
function composerBuild() {
  const open = onConv(R.hostList(emptyState(), { conversations: [conv('s1')], channels: [{ workspaceId: 'w0', name: 'workbench', isRoot: true, dir: '/r' }] }), 's1');
  const menus = [
    { kind: '/', from: 0, query: '', groups: slashItems({ commands: [{ name: 'compact', description: 'Shrink' }], skills: [{ name: 'rules', description: 'R' }], query: '', atStart: true }), active: 0 },
    { kind: '/', from: 0, query: 'r', groups: slashItems({ commands: [], skills: [{ name: 'rules' }], query: 'r', atStart: true }), active: 0 },
    { kind: '@', from: 0, query: '', active: 1, groups: atItems({ bots: [{ id: 'buffett', name: 'Buffett Type' }], files: [{ path: 'a/b.md', kind: 'file' }, { path: 'desk', kind: 'directory' }], conversations: [{ kind: 'conversation', id: 's7', title: 'Is BTC cheap?', age: 'Just now' }], query: '' }) },
    { kind: '@', from: 0, query: 'strategies/', active: 0, groups: atItems({ files: [{ path: 'strategies/alpha', kind: 'directory' }], query: 'strategies/' }) },
  ];
  const chips = [{ kind: 'bot', id: 'buffett', label: 'Buffett Type' }, { kind: 'file', path: 'a/b.md', dir: false, label: 'b.md' }, { kind: 'file', path: 'desk', dir: true, label: 'desk/' }, { kind: 'conversation', id: 's7', label: 'Is BTC cheap?' }];
  const mention = R.hostList(open, { conversations: [conv('s1', { messages: [m('y1', { from: 'you', text: `see @[Is BTC cheap?](${sessionUri('s7')})` })] })] });
  // the attachments (plan 4, Task 2): a rail with an image and a file in each state, a note above the box, the overlay, the lightbox
  const file = (key, over) => ({ key, kind: 'file', name: key + '.csv', bytes: 2048, mediaType: 'text/csv', status: 'ready', loaded: 0, ...over });
  const files = [{ ...file('i1'), kind: 'image', name: 'i.png', mediaType: 'image/png', url: 'blob:x' }, file('f1'), file('f2', { status: 'uploading', loaded: 1024 }), file('f3', { status: 'failed' }), file('f4', { status: 'up' })];
  const attached = renderMessagesScreen(open, NOW, { menu: null, files, note: 'Up to 20 images a message' }) + dropOverlay(DEFAULT_LIMITS) + lightboxHtml({ src: 'blob:x', name: 'i.png' });
  // attachments in history (plan 4, Task 3): a lone image loaded and loading, squares loaded and loading, an image the host
  // cannot give back, a file
  const img = (id, over = {}) => ({ type: 'image', attachmentId: id, mediaType: 'image/png', bytes: 2048, width: 4, height: 3, name: id + '.png', ...over });
  const sent = [[img('h1')], [img('h0')], [img('h1'), img('h0'), img('hx'), { type: 'file', attachmentId: 'hf', name: 'q3.csv', bytes: 2048 }]];
  const history = { ...R.hostWindow(open, { convId: 's1', messages: sent.map((attachments, i) => m('ya' + i, { from: 'you', text: i ? '' : 'look', data: { attachments } })) }), thumbs: { h1: 'data:image/png;base64,AA', hx: null } };
  // masking (plan 5, Task 2): two keys in the operator's words, the second revealed
  const sk = 'sk-proj-aB3dE6fG9hJ2kL5mN8pQ1rS4';
  const masked = R.hostWindow(open, { convId: 's1', messages: [m('yk', { from: 'you', text: `${sk} and ${sk}x9` })] });
  const secrets = renderMessagesScreen(masked, NOW, {}, { revealed: new Set(['s1|yk|1']) });
  // the history window (plan 5, Task 4): the earlier key above a window with more before it
  const paging = renderMessagesScreen(R.hostWindow(open, { convId: 's1', messages: [m('yw', { seq: 30, from: 'you' })], window: { start: 30, through: 40, hasMore: true, replaced: [] } }), NOW);
  // the turn rail (plan 5, Task 7): a mark in the thread, a tick in each state, the hovered tick's card with its reply
  const outline = [1, 2, 3].map(turn => ({ turn, seq: turn * 10, prompt: 'ask ' + turn, response: 'reply ' + turn }));
  const railed = R.hostWindow(open, { convId: 's1', messages: [m('yr', { seq: 25, from: 'you' })], window: { start: 15, through: 40, hasMore: true, replaced: [] } });
  const rail = renderMessagesScreen({ ...railed, conversations: railed.conversations.map(c => ({ ...c, outline })) }, NOW, {}, { rail: { active: 2, hover: 2, pulse: 1 } });
  // background jobs (plan 5, Task 9): the chip live and finished; Details with a running job open, one asking Stop, one
  // stopping, and the finished fold with each end
  const job = (id, status, more = {}) => ({ id, kind: 'bash', label: 'run ' + id, owner: 's1', status, startedAt: NOW - 64_000, output: { total: 6, earliest: 0 }, ...more });
  const watched = rows => R.hostJobs(R.watchJobs(open, 's1'), { convId: 's1', jobs: rows });
  const jobRows = [job('j1', 'running', { progress: '3/10' }), job('j2', 'running'), job('j3', 'stopping'), job('f1', 'completed', { detail: 'exit code: 0', finishedAt: NOW }), job('f2', 'killed', { finishedAt: NOW }), job('f3', 'failed', { output: { total: 0, earliest: 0 }, finishedAt: NOW })];
  const jobsOn = R.toggleDetails(R.askConfirm(R.openJob(watched(jobRows), 'j1'), { action: 'stopJob', id: 'j2', conv: 's1' }));
  const jobsHtml = renderMessagesScreen(jobsOn, NOW) + renderMessagesScreen(watched([job('f1', 'completed', { finishedAt: NOW })]), NOW);
  const runs = [{ type: 'text', text: 'ask ' }, ...chips.map(chip => ({ type: 'chip', chip }))];
  const editor = editorHtml(runs);
  const pieces = [
    ...menus.map((menu, i) => [`menu-${i}`, renderMessagesScreen(open, NOW, { menu })]), ['mention', renderMessagesScreen(mention, NOW)], ['attached', attached],
    ['history', renderMessagesScreen(history, NOW)], ['secrets', secrets], ['paging', paging], ['rail', rail], ['jobs', jobsHtml], ['editor', editor],
  ];
  // what the pieces are drawn from, for corpusStrings
  const inputs = [open, menus, mention, files, { note: 'Up to 20 images a message' }, DEFAULT_LIMITS, history, masked, railed, outline, jobsOn, jobRows, runs];
  return { pieces, inputs };
}
export const composerPieces = () => composerBuild().pieces;

// the Desk Feed's panel (render/desk-feed.js), until the Desk screen mounts it (plan 3 Task 5): a first visit, the box standing with
// its cards opened and their sources unfolded, a dotted card under the pill, Earlier busy, an empty filter, loading and failed.
// Each piece its own entry (feedPieces); the states are what they are drawn from, for corpusStrings
function feedBuild() {
  const nav = R.nav(emptyState(), { screen: 'desk', id: null });
  const loaded = (st, items = FEED_ITEMS(), over = {}) => R.deskFeedLoaded(st, { data: deskFeed(items, over), at: DESK_NOW });
  const boxed = st => R.tasksLoaded(R.hostList(st, { conversations: [], channels: [] }), { conversation: 'c-gravit', tasks: [], at: DESK_NOW });
  // a level's row (its label and threshold where a move goes) under a reply cut at the limit
  const cut = feedAlert({
    id: 'p-8', t: '2026-11-02T13:50:00.000Z', updatedAt: '2026-11-02T13:50:00.000Z',
    alerts: [feedRow({ id: 'a-4', t: '2026-11-02T13:50:00.000Z', symbol: 'AAPL', kind: 'level', movePct: undefined, label: 'stop', threshold: 170 })],
    reason: feedReason({ headline: 'Below its stop', cut: true, sources: [] }),
  });
  const first = loaded(nav, [...FEED_ITEMS(), cut]);
  let opened = boxed(first);
  for (const it of [...FEED_ITEMS(), cut]) opened = R.deskFeedSources(R.deskFeedMore(opened, { id: it.id }), { id: it.id });
  const marked = R.deskFeedVisit({ ...first, feedSeen: '2026-11-02T14:45:00.000Z' });
  const arrival = feedAlert({ id: 'p-9', t: '2026-11-02T15:20:00.000Z', updatedAt: '2026-11-02T15:20:00.000Z', alerts: [feedRow({ id: 'a-9', t: '2026-11-02T15:20:00.000Z', symbol: 'QQQ', movePct: 1.53, session: 'post' })] });
  const pilled = R.deskFeedLoaded(marked, { data: deskFeed([arrival, ...FEED_ITEMS()]), at: DESK_NOW + 1 });
  const paged = loaded(nav, FEED_ITEMS(), { hasMore: true });
  const states = [
    ['first', first], ['opened', opened], ['pilled', pilled], ['earlier', paged], ['earlier-busy', R.deskFeedEarlierLoading(paged)],
    ['empty', R.deskFeedFilter(loaded(nav, [feedAlert()]), { value: 'reports' })], ['loading', nav],
    ['failed', R.deskFeedFailed(nav, { at: DESK_NOW, message: said('desk.feed.notFeed') })],
  ];
  return { pieces: states.map(([name, st]) => [name, renderFeed(st, DESK_NOW)]), inputs: states.map(([, st]) => st), content: [...FEED_ITEMS(), cut] };
}
export const feedPieces = () => feedBuild().pieces;
export const screenOf = (st, now) => (st.route.screen === 'markets' ? renderMarketsScreen(st, now) : st.route.screen === 'desk' ? renderDeskScreen(st, now) : st.route.screen === 'account' ? renderAccountScreen(st, now)
  : st.route.screen === 'trade' ? renderTradeScreen(st, now) : st.route.screen === 'discover' ? renderDiscover(st, now)
  : st.route.screen === 'history' ? renderHistoryScreen(st, now)
  : st.route.screen === 'task' ? renderTaskScreen(st, now)
  : st.route.screen === 'plugin' ? renderPlugin(st, now) : st.route.screen === 'module' ? renderModule(st, now) : renderMessagesScreen(st, now));

// a Desk picture open at full size, as app.js lays it over the page
function feedLightboxOf(st) {
  const held = st.lightbox?.feed;
  const pics = held ? picturesOf(held.item) : [];
  const p = pics[held?.index];
  return p ? feedLightboxHtml({ src: p.src, name: p.caption, index: held.index, count: pics.length }) : '';
}

// a state's page as css.test.js draws it: the nav, the screen, the right column beside it (on Messages, a task and History),
// then every drawer and sheet that may stand over it
export function pageHtml(st, { mac = true } = {}) {
  return renderNav(st) + screenOf(st, NOW) + renderColumn(st, NOW, { mac }) + renderBox(st, NOW, {}, { mac }) + (st.settingsOpen ? renderSettings(st, { mac }) : '') + stockDrawerHtml(st) + renderSellMany(st) +
    renderSheet(st, NOW) + renderConnectDrawer(st) + renderRunSheet(st, NOW) + (isMemoryRoute(st.route) ? renderMemoryAct(st, NOW) : '') + renderShortcuts(st, { mac }) + feedLightboxOf(st);
}

const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };

// lines a host writes into the store from its own source, drawn as the page would: a module card's Run that could not send,
// or found gravit's conversation not known (host/run-sheet.js); an Answer pressed with a question unanswered (app.js). The states come from running the host, so a
// word moved there shows here
export async function hostCorpus() {
  const entries = [];
  {
    const known = R.tasksLoaded(R.nav(emptyState(), { screen: 'discover', id: null }), { conversation: 'c-gravit', tasks: [], at: NOW });
    const store = createStore({ initial: known, reducers: R });
    const sheet = startRunSheet({ store, actions: { send: async () => null }, readListing: async () => modulesListing(), go: () => {}, now: () => NOW });
    await sheet.open('theme');
    await sheet.run();
    entries.push(['host-run-sheet-failed', renderRunSheet(store.get(), NOW)]);
  }
  {
    const store = createStore({ initial: R.nav(emptyState(), { screen: 'discover', id: null }), reducers: R });
    const sheet = startRunSheet({ store, actions: { send: async () => null }, readListing: async () => modulesListing(), go: () => {}, now: () => NOW });
    await sheet.open('theme');
    await sheet.run();
    entries.push(['host-run-sheet-no-conversation', renderRunSheet(store.get(), NOW)]);
  }
  {
    const f = fakeWindow({ hash: '' });
    let opts = null;
    const mux = { stream: () => ({ cancel() {} }), answer: async () => {}, close() {} };
    const rows = [{ sessionId: 's1', updatedAt: 5, agentAvailable: false, running: false, blank: false }];
    const call = async endpoint => (endpoint === 'session/list' ? { items: rows } : endpoint === 'session/projections' ? { asOfSeq: 20, values: {} } : endpoint === 'session/page' ? { records: [] } : undefined);
    const getJson = async path => (path === '/data/channels.json' ? { ok: true, root: '/r', channels: [{ workspaceId: 'w0', name: 'workbench', isRoot: true, sessionIds: [] }], ungrouped: [], archived: [], presets: {} }
      : path === '/data/sessions-meta.json' ? { ok: true, archived: [], deleted: [] } : path === '/data/tasks' ? { ok: true, conversation: 's1', tasks: [] } : { ok: true, bots: [] });
    const store = boot(f.win, { editor: valueEditor, openMux: o => { opts = o; return mux; }, call, getJson, postJson: async () => ({ ok: true }), markdown: null, now: () => NOW });
    try {
      await settle();
      opts.onReady({});
      await settle();
      opts.onGate({ type: 'waterfall', event: 'user-questions/request', eventId: 'ev-2', agentId: 's1', request: { questions: [{ id: 'q1', question: 'Pin the paper account?', header: 'Gate 2', options: [{ label: 'Yes' }] }] } });
      await settle();
      f.click({ tagName: 'BUTTON', dataset: { action: 'answerQuestion', conv: 's1', msg: 'ev-2' } });
      await settle();
      entries.push(['host-app-answer-first', pageHtml(store.get())]);
    } finally {
      store.timers.clear();
    }
  }
  // a red-lined order card's override pressed with no reason, then refused by the face (memory order card Task 6, app.js)
  {
    const f = fakeWindow({ hash: '' });
    let opts = null;
    const mux = { stream: () => ({ cancel() {} }), answer: async () => {}, close() {} };
    const rows = [{ sessionId: 's1', updatedAt: 5, agentAvailable: false, running: false, blank: false }];
    const call = async endpoint => (endpoint === 'session/list' ? { items: rows } : endpoint === 'session/projections' ? { asOfSeq: 20, values: {} } : endpoint === 'session/page' ? { records: [] } : undefined);
    const gate = { callId: 'c9', state: 'checked', redLine: true, overridden: false, lines: [{ order: 'buy $10 of BTC/USD', considering: ['open'], positionRead: true, lessons: [{ id: 'L-1', strength: 'red-line', says: 'dont', words: 'Never buy a gap', fired: 1, followed: 1, overridden: 0 }], lessonsMore: 0, untold: [], untoldMore: 0 }] };
    const getJson = async path => (path === '/data/channels.json' ? { ok: true, root: '/r', channels: [{ workspaceId: 'w0', name: 'workbench', isRoot: true, sessionIds: [] }], ungrouped: [], archived: [], presets: {} }
      : path === '/data/sessions-meta.json' ? { ok: true, archived: [], deleted: [] } : path === '/data/tasks' ? { ok: true, conversation: 's1', tasks: [] }
        : path === '/data/memory/gate?callId=c9' ? { ok: true, gate } : { ok: true, bots: [] });
    const postJson = async path => { if (path === '/data/memory/gate/override') throw Object.assign(new Error('this card is answered'), { status: 409 }); return { ok: true }; };
    const store = boot(f.win, { editor: valueEditor, openMux: o => { opts = o; return mux; }, call, getJson, postJson, markdown: null, now: () => NOW });
    try {
      await settle();
      opts.onReady({});
      await settle();
      opts.onGate({ type: 'waterfall', event: 'approval/request', eventId: 'ev-9', agentId: 's1', request: { toolName: 'mcp__account__portfolio_live_order', callId: 'c9', reason: 'Account seat - mcp__account__portfolio_live_order: side=buy usd=10 symbol=BTC/USD venue=paper-1' } });
      await settle();
      const press = () => f.click({ tagName: 'BUTTON', dataset: { action: 'overrideGate', conv: 's1', msg: 'ev-9', call: 'c9' } });
      press();
      await settle();
      entries.push(['host-app-override-no-reason', pageHtml(store.get())]);
      f.withId('mg-ev-9-reason', { tagName: 'INPUT', type: 'text' }).value = 'I sized it small';
      press();
      await settle();
      entries.push(['host-app-override-refused', pageHtml(store.get())]);
    } finally {
      store.timers.clear();
    }
  }
  return entries;
}

// every entry the golden pins: the corpus, then the host-written lines
export async function goldenEntries() {
  return [...corpus(), ...await hostCorpus()];
}

// the corpus, named and in order: every state, again off a Mac where the right column is drawn (its search key names the chord), then
// the composer's pieces; the markdown renderer unset, as the screens draw with it
export function corpus() {
  setMarkdown(null);
  const states = everyState().flatMap((st, i) => [[`state-${i}`, pageHtml(st)], ...(COLUMN_SCREENS.has(st.route.screen) ? [[`state-${i}-pc`, pageHtml(st, { mac: false })]] : [])]);
  return [...states, ...namedStates().map(([name, st]) => [name, pageHtml(st)]), ...composerPieces().map(([name, html]) => [`composer-${name}`, html]), ...feedPieces().map(([name, html]) => [`feed-${name}`, html])];
}

// the fields whose strings are words a screen draws as they come — the operator's, gravit's, a bot's, a venue's or the
// Account's prose, a name, a ticker, a path — and the only ones corpusStrings counts outside an upstream's content: a code
// (a status, a screen, a phase, a run's state, an id) is never one, so a code word drawn as a word (failed, running,
// messages) is the probe's to find. An ability's blurb, about, asks and limits are none of them, nor are its parts' names (its
// tools' and skills', which `name` would make content: DECLARED below): their words are known nowhere, and the probe passes
// each as a whole run (abilityRuns below)
const CONTENT_FIELDS = new Set([
  // prose
  'text', 'title', 'name', 'label', 'note', 'notes', 'message', 'description', 'question', 'header', 'prompt', 'response', 'detail',
  'displayReason', 'reason', 'why', 'whyNot', 'said', 'error', 'words', 'what', 'example', 'via', 'readOnlyBecause', 'noTradeBecause',
  'proven', 'lands', 'guard', 'beast', 'door', 'request', 'plan', 'soul', 'legs', 'line', 'broken', 'setupIssues', 'freezes',
  'placeholder', 'rate', 'whose', 'by', 'sub', 'subtitle', 'frontLine', 'category', 'age', 'steps', 'body',
  // names: a venue's, a product's, an agent's, an account's, a market's, a network's
  'productName', 'protocol', 'quoteFrom', 'sourceWord', 'venueName', 'accountName', 'agentName', 'byName', 'toName', 'unitWord',
  'network', 'networks', 'chain', 'chains', 'bridgeChains', 'funded', 'exchange', 'feed', 'source', 'model', 'route', 'runtime',
  'server', 'bin', 'bot', 'handle', 'speaksAs', 'talksOnlyWith', 'username', 'tile', 'tools', 'toolName', 'headline', 'channelWords',
  'strategy', 'where', 'roleId', 'zone', 'clock', 'code', 'workspace',
  // tickers, assets and currencies
  'symbol', 'asset', 'assets', 'base', 'quote', 'token', 'sourceToken', 'toAssets', 'dollars', 'currency',
  // paths, commands and links
  'file', 'path', 'dir', 'crumb', 'folder', 'command', 'turnOn', 'link', 'url', 'home', 'homeCwd', 'defaultRef',
  // what the operator typed: a search, a font family
  'q', 'query', 'textFont', 'codeFont',
  // an address, a key's id, a signer, a hash: drawn as they come
  'address', 'toAddress', 'agent', 'signer', 'kid', 'hash', 'fingerprint', 'userId',
  // the Account's sentences and lists: a market with no trades, a limit's hosts and venues, a venue that only watches
  'none', 'allow', 'watchOnly',
  // a starred market's key: the probe reads its symbol
  'watch',
]);
// the Desk's strategies (strategies-in-memory plan 1 Task 8) as their source answered them: of the list's and the record's
// read not connected, the memory's words; of a card, gravit's conclusion, next step, the thesis' first line and each number's
// name and value; of the record, who set its status, the thesis' falsification now and in each earlier version, the runs and
// decisions a note cites, its decisions as the Decisions tab's read holds them and its research runs whole (Lunhui's
// output). Never the record or a card whole: a status, a task's state and a ref's kind are codes
const CARD_PROSE = [['oneLine'], ['next'], ['thesisFirstLine'], ['numbers', 'k'], ['numbers', 'v']];
const STRATEGIES_CONTENT = [
  ['strategies', 'list', 'data', 'say'], ['strategies', 'record', 'data', 'say'],
  ...CARD_PROSE.map(f => ['strategies', 'list', 'data', 'strategies', ...f]), ...CARD_PROSE.map(f => ['strategies', 'record', 'data', 'strategy', 'card', ...f]),
  ...[['setBy'], ['thesis', 'wrongIf'], ['thesis', 'earlier', 'wrongIf'], ['notes', 'refs', 'runs'], ['notes', 'refs', 'decisions'], ['decisions', 'view', 'line', '*'], ['decisions', 'command'], ['analysis']]
    .map(f => ['strategies', 'record', 'data', 'strategy', ...f]),
];
// the parts of a state that are an upstream's content as a whole, drawn as they come, every string in them and its keys too
// (a metric's name): a run's view and its artifacts (Lunhui's output), the Desk's strategies' prose (STRATEGIES_CONTENT,
// above), What you sign's lines
// (the Account's: every `shown`), and the two rows the face draws in the Account's own grammar, codes and all — an open
// order (venue · side size · type · status · who) and an agent's limit (scope · status · allow); an event analog view and its
// task as the face read them (the worker's and web pages' words); the desk's news as the face answered it (its ledgers' and
// gravit's words), and a routine's when line and instruction (the face's line, the operator's words), a routine card's too
// (gravit's call and the face's when line) and a proposal's the read holds, and the names a follow card's proposal is matched
// by (gravit's and the Market's, as the store holds them), a follow's names on the Following list, a Stop's refusal (the route's
// words), what the news step matches each name by and its reasons (the store's, the Account's, the Market's, the ledger's, the
// bus's); the gate the face kept for an order card's call
// (the face's order words and sentences, the memory's lessons), and of a Lunhui run's leaders the memory's words: a lesson's
// words, what an untold lesson needs, a leader's fault; and of a Memory screen's read not connected the face's words and the
// command that makes the home, and of a failed read the memory's own why; of its lessons read the memory's texts - each card's
// id, fault, texts and their faults, a card's words and codes and scope, what it checks (each fact, operator and value) and how
// each fact is defined, by the card and by the face, the face's commands and the reseal command, and
// each case's date, symbol and action; the symbol the owner typed; of its decisions read each decision's line and its void
// command; of its waiting read each proposal whole and the ids past their horizon; of its health read the home, each ledger's
// name, the price source's address and when it last ran, the face's facts and its commands; of the owner's act open in its
// drawer its subject, the owner's words, the refusal's words, what the face showed it acts on and what the done act
// answered (an edit's file); `*` is any one key
const CONTENT = [['memoryGate', '*', 'gate'], ['memoryLunhui', '*', 'lessons', 'leaders', 'lessons', 'words'], ['memoryLunhui', '*', 'lessons', 'leaders', 'untold', 'needs'],
  ['memoryLunhui', '*', 'lessons', 'leaders', 'fault'],['lunhui', 'views', '*', 'view'], ['discover', 'shelves', 'modules', 'data'], ...STRATEGIES_CONTENT, ['**', 'shown'],
  ['account', 'data', 'orders'], ['account', 'agents', 'data', 'agents', 'limits'], ['analog', 'views', '*', 'view'], ['analog', 'tasks', '*', 'task'],
  ['deskPage', 'feed', 'items'], ['deskPage', 'feed', 'arrived'], ['desk', 'data', 'watch', 'markets', 'us', 'lastError'],
  ['deskPage', 'routines', 'data', 'routines', 'when'], ['deskPage', 'routines', 'data', 'routines', 'instruction'],
  ['conversations', 'messages', 'data', 'when'], ['conversations', 'messages', 'data', 'instruction'], ['conversations', 'messages', 'data', 'names'],
  ['deskPage', 'follows', 'data', 'follows', 'names'], ['deskPage', 'fSaid', '*'], ['desk', 'data', 'news', 'names', 'matchedBy'], ['desk', 'data', 'news', 'follows'],
  ['desk', 'data', 'news', 'holdings'], ['desk', 'data', 'news', 'bus'], ['desk', 'data', 'news', 'namesError'], ['desk', 'data', 'news', 'ledgerError'],
  ['deskPage', 'routines', 'data', 'proposals', 'when'], ['deskPage', 'routines', 'data', 'proposals', 'instruction'], ['deskPage', 'routines', 'data', 'proposals', 'replacesName'],
  ['memoryPage', '*', 'data', 'say'], ['memoryPage', '*', 'data', 'command'], ['memoryPage', '*', 'why'], ['memoryPage', 'lessons', 'data', 'reseal'],
  ['memoryPage', 'lessons', 'data', 'lessons', 'id'], ['memoryPage', 'lessons', 'data', 'lessons', 'fault'], ['memoryPage', 'lessons', 'data', 'lessons', '*', 'text'], ['memoryPage', 'lessons', 'data', 'lessons', '*', 'fault'],
  ['memoryPage', 'lessons', 'data', 'lessons', '*', 'card', 'words'], ['memoryPage', 'lessons', 'data', 'lessons', '*', 'card', 'says'], ['memoryPage', 'lessons', 'data', 'lessons', '*', 'card', 'strength'], ['memoryPage', 'lessons', 'data', 'lessons', '*', 'card', 'actions'],
  ['memoryPage', 'lessons', 'data', 'lessons', '*', 'card', 'scope', 'market'], ['memoryPage', 'lessons', 'data', 'lessons', '*', 'card', 'scope', 'symbols'],
  ['memoryPage', 'lessons', 'data', 'lessons', 'checks', 'fact'], ['memoryPage', 'lessons', 'data', 'lessons', 'checks', 'definition'], ['memoryPage', 'lessons', 'data', 'lessons', 'commands', '*'],
  ['memoryPage', 'lessons', 'data', 'lessons', 'checks', 'own'], ['memoryPage', 'lessons', 'data', 'lessons', 'checks', 'op'], ['memoryPage', 'lessons', 'data', 'lessons', 'checks', 'value'],
  ['memoryPage', 'lessons', 'data', 'lessons', 'record', '*', 'date'], ['memoryPage', 'lessons', 'data', 'lessons', 'record', '*', 'symbol'], ['memoryPage', 'lessons', 'data', 'lessons', 'record', '*', 'action'],
  ['memoryPage', 'symbol'], ['memoryPage', 'decisions', 'data', 'items', 'view', 'line', '*'], ['memoryPage', 'decisions', 'data', 'items', 'command'],
  ['memoryPage', 'waiting', 'data', 'proposals', '*'], ['memoryPage', 'waiting', 'data', 'pastHorizon'],
  ['memoryPage', 'health', 'data', 'home'], ['memoryPage', 'health', 'data', 'lines'], ['memoryPage', 'health', 'data', 'partial'], ['memoryPage', 'health', 'data', 'chains', 'file'],
  ['memoryPage', 'health', 'data', 'prices', 'url'], ['memoryPage', 'health', 'data', 'prices', 'last', 't'], ['memoryPage', 'health', 'data', 'facts', '*'], ['memoryPage', 'health', 'data', 'commands', '*'],
  ['memoryPage', 'act', 'subject'], ['memoryPage', 'act', 'words'], ['memoryPage', 'act', 'message'], ['memoryPage', 'act', 'show', '*'], ['memoryPage', 'act', 'done', '*']];
const isContent = at => CONTENT.some(c => (c[0] === '**' ? at.at(-1) === c[1] : c.length === at.length && c.every((p, i) => p === '*' || p === at[i])));
// the content read by its values alone, its keys not: the Feed's items (desk-feed plan 3 Task 5) are the ledgers' and gravit's
// texts, but their keys are the wire's names (a read-through's `logic`, `verdict`), never drawn
const VALUES_ONLY = [['deskPage', 'feed', 'items'], ['deskPage', 'feed', 'arrived']];
const isValuesOnly = at => VALUES_ONLY.some(c => c.length === at.length && c.every((p, i) => p === at[i]));
// the strings a content field holds that are an ability's declared parts, its tools' and skills' names in the abilities listing
// (an array adds nothing to a path): drawn each whole, they pass as runs (abilityRuns below) and lend no known word
const DECLARED = [['discover', 'shelves', 'abilities', 'data', 'abilities', 'tools', 'name'], ['discover', 'shelves', 'abilities', 'data', 'abilities', 'skills', 'name']];
const isDeclared = at => DECLARED.some(c => c.length === at.length && c.every((p, i) => p === at[i]));

// every string, as { text, key }, the corpus' own states, the composer pieces' inputs and the module catalog (its sub-titles,
// roles, codes and rulings' citations: content, spec §5.10) hold in a content field, or anywhere inside an upstream's content:
// the words a screen may draw that are not the face's (words-probe.test.js). An object met again is walked again when it is
// met in another mode (inside content or not), never twice in the same one
export function corpusStrings() {
  const out = [];
  const seen = new Map();
  const walk = (v, key, path, content) => {
    if (typeof v === 'string') { if ((content || CONTENT_FIELDS.has(key)) && !isDeclared(path)) out.push({ text: v, key }); return; }
    if (v === null || typeof v !== 'object') return;
    const modes = seen.get(v) ?? new Set();
    if (modes.has(content)) return;
    seen.set(v, modes.add(content));
    if (v instanceof Map) { for (const [k, x] of v) { walk(k, null, path, content); walk(x, typeof k === 'string' ? k : null, path, content); } return; }
    if (v instanceof Set || Array.isArray(v)) { for (const x of v) walk(x, key, path, content); return; }
    for (const [k, x] of Object.entries(v)) {
      const at = [...path, k];
      const inside = content || (isContent(at) ? (isValuesOnly(at) ? 'values' : true) : false);
      if (inside === true) out.push({ text: k, key: null });
      walk(x, k, at, inside);
    }
  };
  for (const st of [...everyState(), ...namedStates().map(([, st]) => st)]) walk(st, null, [], false);
  walk(composerBuild().inputs, null, [], false);
  walk(feedBuild().inputs, null, [], false);
  walk(feedBuild().content, null, [], 'values'); // the ledgers' and gravit's own texts, a page's outlet and title
  walk(MODULES, null, [], 'values'); // every value, its keys not
  // iMessage's region list: each region's name as the browser gives it (Intl.DisplayNames), content as a venue's name is
  for (const lang of ['en', 'zh-CN']) for (const o of regionOptions(lang)) out.push({ text: o.name, key: null });
  return out;
}

// an ability's declared text (spec 2026-11-13 §4.1) in the abilities listings the corpus' states hold — its blurb, each line of
// its about, each ask and each limit, top level and zh overlay, trimmed — and its parts' names: each tool's and skill's name,
// a present skill's link (its name and ›), each row's and role's id. These are the runs its card and page draw each whole,
// which the words probe passes as they are (words-probe.test.js), never as a source of known words: a code word one holds (the
// event analog's ask about a trial that just failed, a row's `tool`) stays unknown everywhere else
export function abilityRuns() {
  const runs = new Set();
  const lines = v => (typeof v === 'string' ? v.split('\n') : Array.isArray(v) ? v.filter(s => typeof s === 'string').flatMap(s => s.split('\n')) : []);
  const names = (v, key) => (Array.isArray(v) ? v.filter(x => x && typeof x[key] === 'string').map(x => x[key]) : []);
  for (const st of [...everyState(), ...namedStates().map(([, st]) => st)]) {
    const listed = st.discover?.shelves?.abilities?.data?.abilities;
    for (const a of Array.isArray(listed) ? listed : []) {
      for (const text of [a, a?.zh]) {
        if (!text || typeof text !== 'object') continue;
        for (const s of [...lines(text.blurb), ...lines(text.about), ...lines(text.asks), ...lines(text.limits)]) if (s.trim()) runs.add(s.trim());
      }
      const skills = names(a?.skills, 'name');
      for (const s of [...names(a?.tools, 'name'), ...skills, ...skills.map(k => `${k} ›`), ...names(a?.rows, 'id'), ...names(a?.roles, 'id')]) {
        if (s.trim()) runs.add(s.trim());
      }
    }
  }
  return runs;
}
