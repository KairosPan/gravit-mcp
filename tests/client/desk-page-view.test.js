// The Desk page's views (desk-page plan 1 Task 4): the head bar's six states from hand-built statuses - a Saturday's closed
// market reads Off hours, never Monitoring; a desk off reads off - and the Routines tab's rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deskHeadOf, routinesViewOf, runNoteOf, deskNoticeOf, routineCountOf, NO_PRICES_MS } from '../../client/js/host/desk-page-view.js';
import { followCountOf } from '../../client/js/host/follow-view.js';
import { deskPageStatus, deskRoutines, deskFollows, deskFollow, FOLLOWING } from './helpers/desk-page.js';
import { deskStatus, DESK_NOW } from './helpers/desk-status.js';

const NOW = new Date(DESK_NOW).toISOString();
const withWatch = patch => { const s = deskPageStatus(); return { ...s, watch: { ...s.watch, ...patch } }; };

test('the head reads null without a status, and off, paused, muted, stopped, monitoring, off hours in that order', () => {
  assert.equal(deskHeadOf(null, NOW), null);
  assert.equal(deskHeadOf({ ok: false, error: 'boom' }, NOW), null);
  assert.deepEqual(deskHeadOf(deskPageStatus({ desk: { enabled: false } }), NOW), { state: 'off', rules: 2 }, 'FACE_DESK=0 is off, whatever the rest says');
  assert.deepEqual(deskHeadOf(deskPageStatus({ off: { setAt: '2026-11-02T14:00:00.000Z', by: 'telegram', until: '2026-11-02T16:00:00.000Z' } }), NOW),
    { state: 'paused', rules: 2, off: { by: 'telegram', since: '09:00 ET', until: '11:00 ET' } });
  assert.deepEqual(deskHeadOf(deskPageStatus({ off: { setAt: '2026-11-02T14:00:00.000Z', by: 'page' } }), NOW).off, { by: 'page', since: '09:00 ET' }, 'a pause with no end');
  assert.deepEqual(deskHeadOf({ ...deskStatus(), watch: { ...deskStatus().watch, rules: [{}] } }, NOW), { state: 'muted', rules: 1, until: '11:00 ET' });
  assert.deepEqual(deskHeadOf(withWatch({ muted: { setAt: '2026-11-02T14:00:00.000Z', by: 'terminal' } }), NOW), { state: 'muted', rules: 2 }, 'muted until a terminal unmutes');
  assert.deepEqual(deskHeadOf(withWatch({ state: 'held-elsewhere' }), NOW), { state: 'stopped', rules: 2, reason: 'held-elsewhere' });
  const { watch: _w, ...noWatch } = deskPageStatus();
  assert.deepEqual(deskHeadOf(noWatch, NOW), { state: 'stopped', rules: 0, reason: 'none' }, 'no watch: stopped, no rules');
  assert.deepEqual(deskHeadOf(deskPageStatus(), NOW), { state: 'monitoring', rules: 2 });
  const saturday = withWatch({ markets: { us: { state: 'closed' }, cn: { state: 'closed' } } });
  assert.deepEqual(deskHeadOf(saturday, '2026-11-14T15:00:00.000Z'), { state: 'offHours', rules: 2 }, 'a Saturday: Off hours, never Monitoring');
  assert.equal(deskHeadOf(withWatch({ markets: { us: { state: 'after-close' } } }), NOW).state, 'offHours');
});

// the Routines column (plan 2 Task 7)
test("a run's note: a succeeded run's headline as it came, each code's words, an error's detail, none while it runs", () => {
  assert.equal(runNoteOf({ status: 'succeeded', note: '1 idea: long AMD <b>' }), '1 idea: long AMD <b>', 'the headline is content');
  assert.equal(runNoteOf({ status: 'succeeded', note: 'late' }), 'late', "a headline that reads like a code is the model's words");
  assert.equal(runNoteOf({ status: 'running', note: '' }), '');
  for (const [status, note, words] of [['failed', 'timed-out', 'timed out after 10 min'], ['failed', 'no-answer', 'no answer'], ['missed', 'asleep', 'asleep'],
    ['missed', 'down', 'the face was not running'], ['missed', 'late', 'found late'], ['missed', 'busy', 'another run was going'],
    ['skipped', 'paused', 'the desk was paused'], ['skipped', 'cap', 'the daily cap was spent'], ['failed', 'interrupted', 'the face stopped mid-run'],
    ['failed', 'cancelled', 'cancelled'], ['failed', 'error', 'error'], ['failed', 'something-new', 'something-new']]) {
    assert.equal(runNoteOf({ status, note }), words, note);
  }
  assert.equal(runNoteOf({ status: 'failed', note: 'error', detail: 'model said <no>' }), 'model said <no>', "an error's detail as it came");
});

test('the routines: rows with their when line or Paused, the opened one with its runs worded, busy and said; the cap line', () => {
  assert.equal(routinesViewOf(null, {}, NOW), null);
  const view = routinesViewOf(deskRoutines(), { rOpen: 'idea-screening', rAsk: 'idea-screening', rBusy: {}, rSaid: { 'close-recap': 'nope' } }, NOW);
  assert.equal(view.error, null);
  assert.deepEqual(view.cap, { line: '2,500,000 of 10,000,000 tokens today', spent: false });
  const [idea, close] = view.rows;
  assert.deepEqual([idea.name, idea.when, idea.on, idea.open, idea.asking, idea.busy], ['Idea screening', 'Trading days, every 30 min, 08:30–16:00 ET · 16 runs a day', true, true, true, true],
    'busy: the face runs a test of it');
  assert.equal(idea.schedule, idea.when);
  assert.match(idea.instruction, /<b>Place no orders\.<\/b>/, 'passed as it came, for the renderer to escape');
  assert.deepEqual(idea.runs.map(u => [u.time, u.status, u.tone, u.note, u.test]), [
    ['09:58', 'Running', 'grey', '', true],
    ['09:30', 'Succeeded', 'ok', '1 idea: long AMD <img src=x onerror=alert(1)>', false],
    ['09:00', 'Failed', 'down', 'timed out after 10 min', false],
    ['08:45', 'Failed', 'down', 'model answered <nothing>', true],
    ['08:40', 'Failed', 'down', 'error', false],
    ['08:30', 'Missed', 'warn', 'asleep', false],
    ['08:00', 'Skipped', 'grey', 'the daily cap was spent', false],
    ['07:30', 'Failed', 'down', 'the face stopped mid-run', false],
    ['2026-10-30 15:30', 'Missed', 'warn', 'the face was not running', false],
  ]);
  assert.equal(idea.runs[1].sessionId, 'desk-r1');
  assert.equal(idea.runs[0].sessionId, undefined);
  assert.deepEqual([close.when, close.on, close.open, close.busy, close.said, close.runs], ['Paused', false, false, false, 'nope', undefined], 'a closed row carries no parts');
  const asked = routinesViewOf(deskRoutines({ running: undefined }), { rOpen: '', rBusy: { 'close-recap': 'test' } }, NOW);
  assert.equal(asked.rows[0].busy, false, 'no test under way');
  assert.equal(asked.rows[1].busy, true, 'a Test asked here');
  assert.equal(asked.rows[0].asking, false);
  assert.equal(routinesViewOf(deskRoutines({ cap: { dailyTokens: 10_000_000, used: 10_200_000, spent: true } }), {}, NOW).cap.spent, true);
});

test('a store that cannot be read is its error and no rows', () => {
  const view = routinesViewOf(deskRoutines({ load: { ok: false, error: 'routines.json: Unexpected end of JSON input' } }), {}, NOW);
  assert.deepEqual(view.rows, []);
  assert.equal(view.error, 'routines.json: Unexpected end of JSON input');
});

// R11 (desk-feed plan 3): the no-prices notice counts ten minutes from the later of the last good poll (the boot before one)
// and 04:00 ET of the session - the fixture's open 14:30Z puts it at 09:00Z - and only while the US market is polling
test('R11: no US prices for over ten minutes inside the watch\'s hours, and none otherwise', () => {
  assert.equal(NO_PRICES_MS, 600_000);
  const us = (patch, over = {}) => { const s = deskPageStatus(over); return { ...s, watch: { ...s.watch, markets: { ...s.watch.markets, us: { ...s.watch.markets.us, ...patch } } } }; };
  const { lastGoodPollAt: _g, ...neverGood } = deskPageStatus().watch.markets.us;
  const none = (bootedAt, patch = {}) => { const s = deskPageStatus({ bootedAt }); return { ...s, watch: { ...s.watch, markets: { ...s.watch.markets, us: { ...neverGood, ...patch } } } }; };
  const NO_PRICES = { lead: null, text: 'The watch has had no US prices for over ten minutes', hint: null };
  assert.deepEqual(deskNoticeOf(us({ lastGoodPollAt: '2026-11-02T14:45:00.000Z' }), null, NOW), NO_PRICES, 'fifteen minutes since the last good poll');
  assert.equal(deskNoticeOf(us({ lastGoodPollAt: '2026-11-02T14:55:00.000Z' }), null, NOW), null, 'five minutes: none');
  assert.equal(deskNoticeOf(none('2026-11-02T14:52:00.000Z'), null, NOW), null, 'no good poll yet, booted eight minutes ago: none');
  assert.equal(deskNoticeOf(none('2026-11-02T03:00:00.000Z'), null, '2026-11-02T09:05:00.000Z'), null, 'five minutes into the hours: none');
  assert.deepEqual(deskNoticeOf(none('2026-11-02T03:00:00.000Z'), null, '2026-11-02T09:11:00.000Z'), NO_PRICES, 'eleven minutes into the hours');
  assert.equal(deskNoticeOf(us({ lastGoodPollAt: '2026-11-02T14:45:00.000Z', state: 'after-close' }), null, NOW), null, 'after the close: none');
  assert.deepEqual(deskNoticeOf(us({ lastGoodPollAt: '2026-11-02T14:45:00.000Z', lastError: 'busy' }), null, NOW),
    { lead: null, text: 'The watch has had no US prices for over ten minutes: busy', hint: null }, 'its last error said after the words');
  assert.equal(deskNoticeOf(us({ lastError: 'busy' }), null, NOW), null, 'an error with a good poll just now: none');
  assert.equal(deskNoticeOf(null, null, NOW), null, 'no status: none');
  assert.deepEqual(deskNoticeOf(null, 'HTTP 502', NOW), { lead: 'Desk status unavailable', text: 'HTTP 502', hint: null }, 'a failed read');
});

test("routineCountOf: a RoutinesStatus read's routines, 0 with none", () => {
  assert.equal(routineCountOf(deskRoutines()), 2);
  assert.equal(routineCountOf(deskRoutines({ routines: [] })), 0);
  assert.equal(routineCountOf(deskRoutines({ load: { ok: false, error: 'x' }, routines: [] })), 0);
  assert.equal(routineCountOf(null), 0);
  assert.equal(routineCountOf({ ok: true }), 0);
});

test("followCountOf: a FollowsStatus read's follows for the Following tab, 0 with none, no read or a store that cannot be read", () => {
  assert.equal(followCountOf(deskFollows({ follows: [FOLLOWING.OPENAI, FOLLOWING.TENCENT, FOLLOWING.ALTMAN].map(deskFollow) })), 3);
  assert.equal(followCountOf(deskFollows()), 0);
  assert.equal(followCountOf(deskFollows({ load: { ok: false, error: 'x' } })), 0);
  assert.equal(followCountOf(null), 0);
  assert.equal(followCountOf({ ok: true }), 0);
});
