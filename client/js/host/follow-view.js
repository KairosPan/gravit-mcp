// face/client/js/host/follow-view.js — the follow card in the thread (followed-news plan 3 Task 9, spec 2026-12-04 §5.3b, the
// approved mockups): what a lifted `follow` message (host/kinds.js followLift) shows under the follows read
// (/data/desk/follows, src/follow-routes.ts FollowsStatus) - its title, its kind line in words, its names, its note, its chip
// from the proposal the read holds, its keys and a refused answer's line. Every text from the store is passed as it came, for
// the renderer to escape. Pure: nothing here reads, polls or touches the DOM.
import { t } from '../i18n/words.js';

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const records = v => (Array.isArray(v) ? v.filter(isRecord) : []);
const str = v => (typeof v === 'string' ? v : '');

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
 *  of the card's is in flight (`busy`); `line` then a refused answer's (`refused`: `limit`, else `failed`); `desk` a confirmed
 *  follow's View on Desk. */
export function followCardOf(message, data, { refused = null, busy = false, waiting = false } = {}) {
  const d = isRecord(message?.data) ? message.data : {};
  const id = str(d.proposal);
  const remove = d.remove === true;
  const replaces = str(d.replaces) !== '';
  const readable = isRecord(data) && data.ok === true && data.load?.ok !== false;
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
    chip, settled: chip !== null && !pending, keys, desk: chip === 'followed',
  };
  return keys && refused ? { ...card, line: refused === 'limit' ? 'limit' : 'failed' } : card;
}
