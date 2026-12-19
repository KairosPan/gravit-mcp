// face/client/js/host/desk-page-view.js — the Desk page's views (spec 2026-11-14 §6.1–§6.2): the head bar's state from
// /data/desk/status (src/desk.ts DeskStatus, src/watch.ts WatchStatus), a held-back alert's word (the Feed's too), and the
// Routines column (plan 2 Task 7) from /data/desk/routines (src/routine-clock.ts RoutinesStatus): each routine's row, its
// run history worded, the cap's line; and the routine card in the thread (plan 3 Task 3) from the same read's proposals; and
// (desk-feed plan 3 Task 5) the Desk's notice line under its switch and the Routines tab's count. Every text from the
// ledgers is passed as it came, for the renderer to escape; the page translates nothing. Pure: nothing here reads, polls or
// touches the DOM.
import { t, sayOf } from '../i18n/words.js';
import { deskTime, etWhen, watchHead } from './desk-view.js';
import { etDate } from '../time.js';

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const records = v => (Array.isArray(v) ? v.filter(isRecord) : []);
const str = v => (typeof v === 'string' ? v : '');
const nowOf = iso => (Number.isFinite(Date.parse(iso)) ? Date.parse(iso) : Date.now());

/** The head bar's state of a DeskStatus read at `nowIso`, or null with no status: `off` the desk disabled (FACE_DESK=0),
 *  `paused` a pause in force (`off`: who paused it, since and until when, as deskTime writes them), `muted` the watch's
 *  alerts muted (`until` as deskTime writes it, none while a terminal must unmute), `stopped` no watch or one not watching
 *  (`reason` its state, `none` with no watch), `monitoring` the watch polling US shares, `offHours` anything else - in
 *  that order. `rules` counts the watch's rules (desk/rules.yml), 0 with no watch. */
export function deskHeadOf(status, nowIso) {
  if (!isRecord(status) || status.ok !== true) return null;
  const now = nowOf(nowIso);
  const w = isRecord(status.watch) ? status.watch : null;
  const rules = w && Array.isArray(w.rules) ? w.rules.length : 0;
  if (status.desk?.enabled !== true) return { state: 'off', rules };
  if (isRecord(status.off)) {
    const o = status.off;
    return { state: 'paused', rules, off: { by: str(o.by), since: deskTime(o.setAt, now), ...(o.until === undefined ? {} : { until: deskTime(o.until, now) }) } };
  }
  if (w && isRecord(w.muted)) return { state: 'muted', rules, ...(w.muted.until === undefined ? {} : { until: deskTime(w.muted.until, now) }) };
  if (!w || w.state !== 'watching') return { state: 'stopped', rules, reason: w ? str(w.state) : 'none' };
  if (w.markets?.us?.state === 'polling') return { state: 'monitoring', rules };
  return { state: 'offHours', rules };
}

/** How long the watch may go without a US price inside its hours before the notice says so (R11): ten minutes. */
export const NO_PRICES_MS = 600_000;
// 04:00 ET, where the watch's hours begin: the session's open (09:30 ET) less five and a half hours
const HOURS_BEFORE_OPEN_MS = 5.5 * 3_600_000;

// the no-prices notice (R11): the US market polling, and more than NO_PRICES_MS since the later of its last good poll (the
// face's boot before one) and 04:00 ET of its session, so the ten minutes count inside the watch's hours only
function noPricesOf(us, bootedAt, now) {
  if (!isRecord(us) || us.state !== 'polling') return null;
  const good = Date.parse(typeof us.lastGoodPollAt === 'string' ? us.lastGoodPollAt : str(bootedAt));
  const open = Date.parse(str(us.session?.open));
  const since = Math.max(Number.isFinite(good) ? good : -Infinity, Number.isFinite(open) ? open - HOURS_BEFORE_OPEN_MS : -Infinity);
  if (!Number.isFinite(since) || now - since <= NO_PRICES_MS) return null;
  const reason = str(us.lastError);
  return { lead: null, text: reason ? t('desk.feed.noPricesWhy', { reason }) : t('desk.feed.noPrices'), hint: null };
}

/** The Desk's notice line under its switch, or null: a failed status read (`message` the desk slice's) says Desk status
 *  unavailable and its sentence, so a paused desk never looks quiet; no status read draws none; then the desk off, paused
 *  (by whom, since and until when, and how to resume), muted (until when), its watch stopped (none, or the watch's line), and
 *  no US prices for over ten minutes inside the watch's hours (R11) - the first that holds. `{ lead, text, hint }`, `lead`
 *  and `hint` null when the line has none. A failing headline, filing or calendar read draws nothing. */
export function deskNoticeOf(status, message, nowIso) {
  if (message != null) return { lead: t('desk.page.unavailable'), text: sayOf(message), hint: null };
  const head = deskHeadOf(status, nowIso);
  if (!head) return null;
  const line = text => ({ lead: null, text, hint: null });
  switch (head.state) {
    case 'off': return line(t('desk.page.off'));
    case 'paused': {
      const o = head.off;
      return { lead: t('desk.page.paused'), text: o.until === undefined ? t('desk.page.pausedBy', { by: o.by, since: o.since }) : t('desk.page.pausedUntil', { by: o.by, since: o.since, until: o.until }), hint: t('desk.page.resume') };
    }
    case 'muted': return line(head.until === undefined ? t('desk.chip.mutedOn') : t('desk.chip.muted', { time: head.until }));
    case 'stopped': return line(head.reason === 'none' ? t('desk.page.noWatch') : watchHead(status.watch));
    case 'monitoring': return noPricesOf(status.watch.markets.us, status.bootedAt, nowOf(nowIso));
    default: return null;
  }
}

/** The routines a RoutinesStatus read holds, for the Routines tab's count: 0 with none, or no read. */
export function routineCountOf(data) {
  return isRecord(data) ? records(data.routines).length : 0;
}

/** A held-back alert's word, by why the watch held it (src/desk-feed.ts FeedHeld): a news push held for the quiet hours'
 *  catch-up (`quiet`), a news update past its story's three of the day (`updates`) too; a code it does not name as it came. */
export function heldWord(code) {
  switch (code) {
    case 'cooldown': return t('desk.row.cooldown');
    case 'cap': return t('desk.row.cap');
    case 'muted': return t('desk.row.muted');
    case 'off': return t('desk.row.paused');
    case 'window': return t('desk.row.window');
    case 'quiet': return t('desk.row.quiet');
    case 'updates': return t('desk.row.updates');
    default: return code;
  }
}

// ---- the Routines column (plan 2 Task 7, spec 2026-11-14 §6.7)

// a run's status as its word and its chip's tone; a status it does not name is drawn as it came
function statusOf(status) {
  switch (status) {
    case 'running': return { text: t('desk.routines.statusRunning'), tone: 'grey' };
    case 'succeeded': return { text: t('desk.routines.statusSucceeded'), tone: 'ok' };
    case 'failed': return { text: t('desk.routines.statusFailed'), tone: 'down' };
    case 'missed': return { text: t('desk.routines.statusMissed'), tone: 'warn' };
    case 'skipped': return { text: t('desk.routines.statusSkipped'), tone: 'grey' };
    default: return { text: str(status), tone: 'grey' };
  }
}
// a run's note code as its words (src/routine-clock.ts runNote); a code it does not name is drawn as it came
function noteWord(code) {
  switch (code) {
    case 'timed-out': return t('desk.routines.noteTimedOut');
    case 'no-answer': return t('desk.routines.noteNoAnswer');
    case 'asleep': return t('desk.routines.noteAsleep');
    case 'down': return t('desk.routines.noteDown');
    case 'late': return t('desk.routines.noteLate');
    case 'busy': return t('desk.routines.noteBusy');
    case 'paused': return t('desk.routines.notePaused');
    case 'cap': return t('desk.routines.noteCap');
    case 'interrupted': return t('desk.routines.noteInterrupted');
    case 'cancelled': return t('desk.routines.noteCancelled');
    default: return code;
  }
}

/** A run's note as the history draws it: a succeeded run's headline as it came (the model's words, for the renderer to
 *  escape); a code's words - an `error` its run's `detail` when it has one, else the word; none while it runs. */
export function runNoteOf(run) {
  const note = str(run?.note);
  if (run?.status === 'succeeded') return note;
  if (run?.status === 'running') return '';
  if (note === 'error') return str(run?.detail) || t('desk.routines.noteError');
  return noteWord(note);
}

/** A run as a history row: its time (`HH:MM` on `now`'s New York date, else with its date), its status word and tone, its
 *  note, whether it was a test, and the session it ran in. */
export function runRowOf(run, now) {
  const { text, tone } = statusOf(run?.status);
  return {
    time: etWhen(str(run?.at), now), status: text, tone, note: runNoteOf(run), test: run?.test === true,
    ...(str(run?.sessionId) ? { sessionId: run.sessionId } : {}),
  };
}

const tokens = n => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.round(n).toLocaleString('en-US') : '0');
// a test of `id` the face holds under way (a test run's key is `<routine>:test:<ISO time>`)
const testRunning = (data, id) => typeof data.running === 'string' && data.running.startsWith(`${id}:test:`);

/** The Routines column from a RoutinesStatus body under the slice's choices `ui` (`rOpen`, `rAsk`, `rBusy`, `rSaid`) at
 *  `nowIso`, or null with no body: `error` the store's load error when it cannot be read (and then no rows), `cap` its
 *  line ("{used} of {cap} tokens today") and whether it is spent; `rows` each routine - `when` its when line or Paused, `on`,
 *  `open`, `asking` (its delete question), `busy` (a Test under way: asked here, or the face running a test of it),
 *  `said` (a refused act's line, a said or a string), and, opened, its `instruction`, `schedule` (the when line) and `runs`. */
export function routinesViewOf(data, ui = {}, nowIso) {
  if (!isRecord(data) || data.ok !== true) return null;
  const now = nowOf(nowIso);
  const load = isRecord(data.load) ? data.load : { ok: true };
  const cap = isRecord(data.cap) ? data.cap : {};
  const capView = { line: t('desk.routines.cap', { used: tokens(cap.used), cap: tokens(cap.dailyTokens) }), spent: cap.spent === true };
  if (load.ok !== true) return { error: str(load.error) || t('desk.requestFailed'), cap: capView, rows: [] };
  const busy = isRecord(ui.rBusy) ? ui.rBusy : {};
  const saidBy = isRecord(ui.rSaid) ? ui.rSaid : {};
  const rows = records(data.routines).filter(r => str(r.id)).map(r => {
    const on = r.enabled === true;
    const open = ui.rOpen === r.id;
    return {
      id: r.id, name: str(r.name), on, when: on ? str(r.when) : t('desk.routines.paused'), open, asking: open && ui.rAsk === r.id,
      busy: busy[r.id] === 'test' || testRunning(data, r.id), said: saidBy[r.id] ?? null,
      ...(open ? { instruction: str(r.instruction), schedule: str(r.when), runs: records(r.runs).map(run => runRowOf(run, now)) } : {}),
    };
  });
  return { error: null, cap: capView, rows };
}

// ---- the routine card in the thread (plan 3 Task 3, spec 2026-11-14 §6.5)

// a settled card's chip, by its proposal's state
function settledChip(p) {
  switch (p.state) {
    case 'confirmed': return p.current === true ? 'added' : 'replaced';
    case 'superseded': return 'replaced';
    case 'dismissed': return 'dismissed';
    case 'expired': return 'expired';
    default: return 'closed';
  }
}

/** The routine card of a lifted `routine` message (host/kinds.js routineLift) under the routines read `data` (a
 *  RoutinesStatus body, or null before one): `name`, `when`, `instruction` and `note` the call's and the result's, as they
 *  came; `chip` from the proposal the read holds by the card's id - `new` pending (`change` when the call replaces a
 *  routine), `added` confirmed and its routine's current version, `replaced` confirmed but replaced since or superseded,
 *  `dismissed`, `expired`, `closed` for a proposal the read does not hold or one whose name or instruction (trimmed) is not
 *  the call's, and null - no chip - before a read has answered; `keys` only while pending and no answer of the card's is in flight (`busy`).
 *  `line`: a pending card's refused answer (`refused`: `limit`, else `failed`), else a pending change's `replaces` (the
 *  routine's name, while the read holds it); an added card's `first` run (`next` for a change) with `day` (the word for
 *  today, else its New York date) and `time` (`HH:MM` New York) from the read's next slot, none without one; a dismissed
 *  card's `notAdded`. `desk` an added card's View on Desk. `now` (an ISO time or ms) is the day the card reads as today. */
export function routineCardOf(message, data, { refused = null, busy = false, now } = {}) {
  const d = isRecord(message?.data) ? message.data : {};
  const id = str(d.proposal);
  const held = isRecord(data) && data.ok === true && id ? records(data.proposals).find(x => x.id === id) : undefined;
  // what the card shows must be what ✓ would add: a proposal whose name or instruction is not the call's is not this card's
  const same = held && str(held.name).trim() === str(d.name).trim() && str(held.instruction).trim() === str(d.instruction).trim();
  const p = same ? held : undefined;
  const replaces = str(d.replaces) !== '';
  // before a routines read has answered there is nothing to say of the proposal: no chip at all, not Closed
  const chip = !isRecord(data) ? null : !p ? 'closed' : p.state === 'pending' ? (replaces ? 'change' : 'new') : settledChip(p);
  const keys = p?.state === 'pending' && !busy;
  const card = { proposal: id, name: str(d.name), when: str(d.when), instruction: str(d.instruction), note: str(d.note), chip, keys, desk: chip === 'added' };
  if (keys && refused) return { ...card, line: { kind: refused === 'limit' ? 'limit' : 'failed' } };
  if (chip === 'change' && str(p.replacesName)) return { ...card, line: { kind: 'replaces', name: p.replacesName } };
  if (chip === 'dismissed') return { ...card, line: { kind: 'notAdded' } };
  if (chip === 'added' && isRecord(p.next) && Number.isFinite(Date.parse(p.next.at))) {
    const at = p.next.at;
    const today = new Date(typeof now === 'number' ? now : nowOf(now)).toISOString();
    const day = etDate(at) === etDate(today) ? t('time.today') : etDate(at);
    return { ...card, line: { kind: replaces ? 'next' : 'first', day, time: etWhen(at, Date.parse(at)) } };
  }
  return card;
}
