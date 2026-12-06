// face/client/js/host/follow-view.js — the follow card in the thread (followed-news plan 3 Task 9, spec 2026-12-04 §5.3b, the
// approved mockups): what a lifted `follow` message (host/kinds.js followLift) shows under the follows read
// (/data/desk/follows, src/follow-routes.ts FollowsStatus) - its title, its kind line in words, its names, its note, its chip
// from the proposal the read holds, its keys and a refused answer's line. And the Desk's Following list (Task 10, spec §5.14):
// every name the news step judges as a row, from the same read and the news step's status (/data/desk/status `news`,
// src/news-step.ts NewsStatus), its sources head and the lines above it; and the Following tab's count. Every text from the
// store, the status or the Market is passed as it came, for the renderer to escape. Pure: nothing here reads, polls or touches
// the DOM.
import { t } from '../i18n/words.js';

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const records = v => (Array.isArray(v) ? v.filter(isRecord) : []);
const str = v => (typeof v === 'string' ? v : '');
const strings = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : []);

// the markets a listed follow trades on, drawn as the Market writes them before its symbol: `HK 00700`
const MARKETS = ['US', 'HK', 'KR', 'TW', 'CN']; // en-kept: the Market's codes for its markets, drawn as it writes them

// a follow's kind as its word; a kind the face does not name is drawn as it came
function kindWord(kind) {
  switch (kind) {
    case 'company': return t('thread.follow.company');
    case 'share': return t('thread.follow.share');
    case 'index': return t('thread.follow.index');
    case 'person': return t('thread.follow.person');
    default: return kind;
  }
}
// where it trades: unlisted's word; a market's code and the symbol; an index's own id alone (`jp:n225`: the kind already says
// index); none for a person, or a listing the face does not name
function listingPart(listing, symbol) {
  if (listing === 'unlisted') return t('thread.follow.unlisted');
  if (listing === 'index') return symbol;
  if (MARKETS.includes(listing)) return symbol ? `${listing} ${symbol}` : listing;
  return '';
}
// a follow's kind line: its kind's word and where it trades, `company · unlisted`, `company · HK 00700`, `index · jp:n225`,
// `person`
function kindLineOf(d) {
  return [kindWord(str(d?.kind)), listingPart(d?.listing, str(d?.symbol))].filter(Boolean).join(' · '); // words-order: a label's two parts, its kind and its listing
}

// a settled card's chip, by its proposal's state and what the card proposed: a stop, a change, or a follow
function settledChip(p, remove, replaces) {
  switch (p.state) {
    case 'confirmed': return remove ? 'stopped' : replaces ? 'changed' : 'followed';
    case 'superseded': return 'replaced';
    case 'dismissed': return remove ? 'kept' : 'dismissed';
    case 'expired': return 'expired';
    default: return 'closed';
  }
}

/** The follow card of a lifted `follow` message under the follows read `data` (a FollowsStatus body, or null before one):
 *  `title` `follow`, or `stop` for a removal; `name`, `names` and `note` as the proposal was stored; `kindLine` its kind and
 *  listing in words; `chip` from the read's proposal of the card's id whose sha256 is the card's - pending `new`, `change` (a
 *  replace) or `stop` (a removal); confirmed `followed`, `changed` or `stopped`; superseded `replaced` (a waiting removal the
 *  Following list's Stop overtook among them); dismissed `dismissed`, or `kept` for a removal; `expired`; `closed` for a
 *  proposal a read taken after the card arrived does not hold, or holds in another version; and null - no chip - before a read
 *  has answered, while the card waits for a read taken after it arrived (`waiting`: the read on screen may predate the
 *  proposal, Task 9 fix round F1), or under a store that cannot be read (it says nothing of the proposal). `settled` once a
 *  read has a chip that is not pending: the card is then its head and kind line alone. `keys` only while pending and no answer
 *  of the card's is in flight (`busy`); `line` then a refused answer's (`refused`: `limit`; `said` with `said` the route's own
 *  words, `{ words }`, the final review's I1; else `failed`); `desk` a confirmed follow's View on Desk. `why`, the final review's
 *  M5: with no read to judge the card by, one line saying why it has no keys - the store cannot be read (its error), or the
 *  first read failed (`failed`, that read's words); absent before a read answers. */
export function followCardOf(message, data, { refused = null, busy = false, waiting = false, failed = null } = {}) {
  const d = isRecord(message?.data) ? message.data : {};
  const id = str(d.proposal);
  const remove = d.remove === true;
  const replaces = str(d.replaces) !== '';
  const read = isRecord(data) && data.ok === true;
  const readable = read && data.load?.ok !== false;
  const why = read && !readable ? t('thread.follow.unreadable', { error: str(data.load?.error) || t('desk.requestFailed') })
    : !read && typeof failed === 'string' && failed !== '' ? failed : '';
  const held = readable && id ? records(data.proposals).find(x => x.id === id) : undefined;
  // what the card shows must be what Follow would confirm: a proposal of another version is not this card's
  const p = held && str(d.sha256) !== '' && held.sha256 === d.sha256 ? held : undefined;
  // nothing to say of the proposal - no read yet, a store that cannot be read, or a read older than the card that lacks it: no
  // chip at all, not Closed
  const pending = p?.state === 'pending';
  const chip = !readable || (!p && waiting) ? null : !p ? 'closed' : pending ? (remove ? 'stop' : replaces ? 'change' : 'new') : settledChip(p, remove, replaces);
  const keys = pending && !busy;
  const card = {
    proposal: id, title: remove ? 'stop' : 'follow', name: str(d.name), kindLine: kindLineOf(d),
    names: Array.isArray(d.names) ? d.names.filter(n => typeof n === 'string') : [], note: str(d.note),
    chip, settled: chip !== null && !pending, keys, desk: chip === 'followed', ...(why ? { why } : {}),
  };
  if (!keys || !refused) return card;
  if (refused === 'limit') return { ...card, line: 'limit' };
  const words = isRecord(refused) ? str(refused.words) : '';
  return words ? { ...card, line: 'said', said: words } : { ...card, line: 'failed' };
}

// ---- the Following list (Task 10, spec 2026-12-04 §5.14, the approved mockups)

/** The bus's sources in the order an answer lists them: src/news-wire.ts NEWS_SOURCE_IDS (tests/client/desk-following.test.js
 *  reads that file and holds the two the same). */
export const SOURCE_ORDER = ['benzinga', 'finnhub', 'nasdaq', 'cls', 'futu', 'em', 'sina', 'ths'];
/** Every word a source's state says, in the order the head counts them: src/news-wire.ts NEWS_SOURCE_WORDS. */
export const STATE_ORDER = ['ok', 'polling', 'delayed', 'off', 'refused', 'unavailable'];
// the news step's bus before its first read (src/news-step.ts NewsStatus `bus`): compared, never drawn
const BUS_NOT_READ = 'not read yet'; // en-kept: the step's own code for a bus not read yet, compared and never drawn
// a source's state's chip: answering green, off and polling grey, the rest a warning
const STATE_TONE = { ok: 'up', polling: 'grey', delayed: 'warn', off: 'grey', refused: 'warn', unavailable: 'warn' };
// where a name the news rule brings comes from (NewsStatus names[].from), a follow's aside
const FROMS = ['rules', 'holdings', 'levels'];
const [US] = MARKETS;

function sourceName(id) {
  switch (id) {
    case 'benzinga': return t('desk.following.sourceBenzinga');
    case 'finnhub': return t('desk.following.sourceFinnhub');
    case 'nasdaq': return t('desk.following.sourceNasdaq');
    case 'cls': return t('desk.following.sourceCls');
    case 'futu': return t('desk.following.sourceFutu');
    case 'em': return t('desk.following.sourceEm');
    case 'sina': return t('desk.following.sourceSina');
    default: return t('desk.following.sourceThs');
  }
}
function stateWord(state) {
  switch (state) {
    case 'ok': return t('desk.following.stateOk');
    case 'polling': return t('desk.following.statePolling');
    case 'delayed': return t('desk.following.stateDelayed');
    case 'off': return t('desk.following.stateOff');
    case 'refused': return t('desk.following.stateRefused');
    default: return t('desk.following.stateUnavailable');
  }
}
function fromWord(from) {
  switch (from) {
    case 'rules': return t('desk.following.fromRules');
    case 'holdings': return t('desk.following.fromHoldings');
    default: return t('desk.following.fromLevels');
  }
}
// a follow's listing as a word: unlisted's, a person's (no listing), an index's, or the Market's code for a market
function listingWord(listing) {
  if (listing === null) return t('desk.following.person');
  if (listing === 'unlisted') return t('desk.following.unlisted');
  if (listing === 'index') return t('desk.following.index');
  return MARKETS.includes(listing) ? listing : '';
}

const ET_STAMP = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// an instant as New York's `MM-DD HH:MM`; '' for one that does not parse
function etStamp(iso) {
  const ms = Date.parse(str(iso));
  if (!Number.isFinite(ms)) return '';
  const p = Object.fromEntries(ET_STAMP.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
// a story sent, `{ t, line }`, as a row shows it: its New York time and its line; null for none
const lastOf = v => (isRecord(v) && typeof v.line === 'string' ? { time: etStamp(v.t), line: v.line } : null);

/** The sources head of the bus's source states (NewsStatus `sources`): `line` each state that has sources, in STATE_ORDER, as
 *  `<n> <word>` joined by ` · ` (`7 ok · 1 off`); `rows` each source in SOURCE_ORDER - its `id`, `name`, `state`, its state's
 *  `word` and chip `tone`, and its `reason` as the Market gave it. A source or a state the face does not name is left out;
 *  null with none. */
export function sourcesLineOf(sources) {
  const rows = records(sources).filter(s => SOURCE_ORDER.includes(s.id) && STATE_ORDER.includes(s.state))
    .sort((a, b) => SOURCE_ORDER.indexOf(a.id) - SOURCE_ORDER.indexOf(b.id))
    .map(s => ({ id: s.id, name: sourceName(s.id), state: s.state, word: stateWord(s.state), tone: STATE_TONE[s.state], reason: str(s.reason) }));
  if (!rows.length) return null;
  const line = STATE_ORDER.map(state => [state, rows.filter(r => r.state === state).length]).filter(([, n]) => n > 0)
    .map(([state, n]) => `${n} ${stateWord(state)}`).join(' · ');
  return { line, rows };
}

// the head: the bus read - its sources counted, `open` while pressed -; before its first read, a word and nothing to open;
// down, the bus's reason in the warn tone over the last sources it gave
function headOf(news, pressed) {
  const bus = str(news.bus);
  const listed = sourcesLineOf(news.sources);
  if (bus === 'ok') return listed ? { state: 'ok', line: listed.line, rows: listed.rows, open: pressed } : null;
  if (bus === '' || bus === BUS_NOT_READ) return { state: 'unread', line: t('desk.following.notRead'), rows: [], open: false };
  const rows = listed?.rows ?? [];
  return { state: 'down', line: t('desk.following.busDown', { reason: bus }), rows, open: pressed && rows.length > 0 };
}

/** The Following tab's count: the follows a FollowsStatus read holds; 0 with none, no read, or a store it cannot read. */
export function followCountOf(data) {
  return isRecord(data) && data.ok === true && data.load?.ok !== false ? records(data.follows).length : 0;
}

/** The Following list from the follows read `follows` (a FollowsStatus body, or null before one) and the news step's status
 *  `news` (/data/desk/status `news`; none with the desk off or no watch) under the slice's choices `ui` (`fAsk`, `fBusy`,
 *  `fSaid`, `fSources`), or null with neither. `rows`: each follow of the read in the store's order - `id`, `label` (a US
 *  follow's symbol, else its name), `kind` its listing's word, `names` what it is matched by (the status row whose `follow` is
 *  its id: its `matchedBy`; without one, its name and names), `warn` (that row's `noChineseName`), `last` from the read (its
 *  30 days), `stop`, `asking`, `busy` and `said` -; then each status row not drawn as a follow - the rule's, the holdings' and
 *  the levels' with `from` their word, and one whose follow the read does not hold (a Stop the step has not polled since, or
 *  a follow held through an unreadable store, A27) with none -, `last` the status' (its 72 hours). No warning while the
 *  Market's names cannot be read (every listed name would have none). `market` the market-wide row, on or off, its last
 *  story; `sources` the head; `error` the store unreadable - the read's load error, else the watch's `follows` when not ok -
 *  with `held` the distinct follows the step's last poll still judges; `holdings`, `names` and `ledger` the Account's
 *  holdings', the Market's names' and the news ledger's failures; `none` a read that holds no follow. `nowIso` is the
 *  render's clock, as routinesViewOf takes it; every time here is absolute. */
export function followingViewOf(follows, news, ui = {}, nowIso) { // eslint-disable-line no-unused-vars
  const read = isRecord(follows) && follows.ok === true ? follows : null;
  const n = isRecord(news) ? news : null;
  if (!read && !n) return null;
  const loadError = read && isRecord(read.load) && read.load.ok === false ? str(read.load.error) || t('desk.requestFailed') : '';
  const held = read && !loadError ? records(read.follows).filter(f => str(f.id) !== '') : [];
  const ids = new Set(held.map(f => f.id));
  const status = n ? records(n.names) : [];
  const rowOf = new Map(status.filter(r => str(r.follow) !== '').map(r => [r.follow, r]));
  const namesError = n ? str(n.namesError) : '';
  const ask = str(ui.fAsk);
  const busy = isRecord(ui.fBusy) ? ui.fBusy : {};
  const refusals = isRecord(ui.fSaid) ? ui.fSaid : {};
  const followRows = held.map(f => {
    const row = rowOf.get(f.id);
    const listed = f.listing !== 'unlisted' && f.listing !== null;
    return {
      id: f.id, label: f.listing === US && str(f.symbol) ? f.symbol : str(f.name), kind: listingWord(f.listing ?? null),
      names: row ? strings(row.matchedBy) : [...new Set([str(f.name), ...strings(f.names)].filter(Boolean))],
      warn: listed && !namesError && row?.noChineseName === true, last: lastOf(f.last), from: null, stop: true,
      asking: ask === f.id, busy: busy[f.id] === true, said: refusals[f.id] ?? null,
    };
  });
  const bookRows = status.filter(r => !(str(r.follow) !== '' && ids.has(r.follow))).map(r => {
    const followed = str(r.follow) !== '';
    return {
      id: null, label: str(r.label), kind: followed && r.key === r.follow ? '' : US, names: strings(r.matchedBy),
      warn: !namesError && r.noChineseName === true, last: lastOf(r.last), from: FROMS.includes(r.from) ? fromWord(r.from) : null,
      stop: false, asking: false, busy: false, said: null,
    };
  });
  const storeWhy = loadError || (n && typeof n.follows === 'string' && n.follows !== 'ok' ? n.follows : '');
  return {
    error: storeWhy ? { error: storeWhy, held: rowOf.size } : null,
    holdings: n && typeof n.holdings === 'string' && n.holdings !== 'ok' ? n.holdings : null,
    names: namesError || null,
    ledger: n ? str(n.ledgerError) || null : null,
    sources: n ? headOf(n, ui.fSources === true) : null,
    rows: [...followRows, ...bookRows],
    market: n ? { on: n.marketWide === true, last: lastOf(n.marketLast) } : null,
    none: read !== null && !loadError && held.length === 0,
  };
}
