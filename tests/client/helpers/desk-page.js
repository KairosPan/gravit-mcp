// The Desk page's fixtures: the desk's status as the page reads it (desk-status.js's, monitoring: no mute, its two rules
// listed) and the routines' status.
import { deskStatus } from './desk-status.js';

// the desk's status on the Desk page: monitoring US shares, its last poll a good one (no notice), no mute, desk/rules.yml's
// two rules
export function deskPageStatus(over = {}) {
  const s = deskStatus();
  const { muted: _muted, ...watch } = s.watch;
  const markets = { ...watch.markets, us: { ...watch.markets.us, lastGoodPollAt: '2026-11-02T14:59:30.000Z' } };
  return { ...s, watch: { ...watch, markets, rules: [{ id: 'crwv-8' }, { id: 'filings' }] }, ...over };
}

// A RoutinesStatus as GET /data/desk/routines answers it (src/routine-clock.ts), read at DESK_NOW (New York's 2 November,
// 10:00): Idea screening on, a test of it running, then its history of each status and note - a headline carrying markup,
// a time-out with its session, an error with its detail, an error with none, asleep, the cap, the face stopped mid-run, and
// one of the day before; Close recap off with no runs; the cap a quarter spent.
const run = (slot, status, note, over = {}) => ({ key: `idea-screening:${slot}`, at: `2026-11-02T${slot}:00.000Z`, status, note, ...over });
export function deskRoutines(over = {}) {
  return {
    ok: true,
    load: { ok: true },
    routines: [
      {
        id: 'idea-screening', name: 'Idea screening', when: 'Trading days, every 30 min, 08:30–16:00 ET · 16 runs a day',
        instruction: 'Read quotes and headlines and screen for trade ideas. <b>Place no orders.</b>', enabled: true,
        sha256: 'a'.repeat(64), confirmedAt: '2026-10-30T14:00:00.000Z', next: { date: '2026-11-02', slot: '10:30', at: '2026-11-02T15:30:00.000Z' },
        runs: [
          run('14:58', 'running', '', { key: 'idea-screening:test:2026-11-02T14:58:00.000Z', test: true }),
          run('14:30', 'succeeded', '1 idea: long AMD <img src=x onerror=alert(1)>', { sessionId: 'desk-r1' }),
          run('14:00', 'failed', 'timed-out', { sessionId: 'desk-r2' }),
          run('13:45', 'failed', 'error', { detail: 'model answered <nothing>', test: true }),
          run('13:40', 'failed', 'error'),
          run('13:30', 'missed', 'asleep'),
          run('13:00', 'skipped', 'cap'),
          run('12:30', 'failed', 'interrupted'),
          { key: 'idea-screening:2026-10-30:15:30', at: '2026-10-30T19:30:00.000Z', status: 'missed', note: 'down' },
        ],
      },
      {
        id: 'close-recap', name: 'Close recap', when: 'Trading days at 16:10 ET · 1 run a day', instruction: 'Recap the day.', enabled: false,
        sha256: 'b'.repeat(64), confirmedAt: '2026-10-31T14:00:00.000Z', runs: [],
      },
    ],
    cap: { dailyTokens: 10_000_000, used: 2_500_000, spent: false },
    running: 'idea-screening:test:2026-11-02T14:58:00.000Z',
    queued: [],
    ...over,
  };
}
