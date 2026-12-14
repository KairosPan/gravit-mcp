// The Desk page's fixtures: the desk's status as the page reads it (desk-status.js's, monitoring: no mute, its two rules
// listed), the routines' status and the follows' read.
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

// A FollowsStatus as GET /data/desk/follows answers it (src/follow-routes.ts): the store read, no follow and no proposal
// unless given.
export function deskFollows(over = {}) {
  return { ok: true, load: { ok: true }, follows: [], proposals: [], ...over };
}

// A proposal as that read holds it (src/follow-routes.ts FollowProposalView): OpenAI, unlisted, waiting since 14:59 on
// DESK_NOW's day, its version's sha256 `c…c`.
export function followProposal(over = {}) {
  return {
    id: 'fp_0a1b2c3d', name: 'OpenAI', kind: 'company', listing: 'unlisted', names: ['OpenAI', '奥特曼', 'Sam Altman', 'ChatGPT'],
    sha256: 'c'.repeat(64), origin: { kind: 'web' }, proposedAt: '2026-11-02T14:59:00.000Z', state: 'pending', ...over,
  };
}

// The Following list's fixtures (followed-news plan 3 Task 10), the approved mockups' data: four follows - OpenAI unlisted with
// its last story (12-03 21:14 ET), 腾讯控股 in Hong Kong, Sam Altman a person, the Nikkei 225 an index - and the news step's
// status over them, desk/rules.yml's NVDA (its last story), CRWV and INTC, a holding (SPY) and a level (AAPL), market-wide
// on with its last story; the headlines are illustrative.
const OPENAI_LAST = { t: '2026-12-04T02:14:00.000Z', line: '据华尔街日报，OpenAI 11 月营收增长停滞，低于内部目标约两成' };
export const FOLLOWING = Object.freeze({
  OPENAI: { id: 'f_7c1e04b9', name: 'OpenAI', kind: 'company', listing: 'unlisted', names: ['OpenAI', '奥特曼', 'Sam Altman', 'ChatGPT'], last: OPENAI_LAST },
  TENCENT: { id: 'f_2b3c4d5e', name: '腾讯控股', kind: 'company', listing: 'HK', symbol: '00700', names: ['腾讯控股', '腾讯', 'TENCENT'] },
  ALTMAN: { id: 'f_3c4d5e6f', name: 'Sam Altman', kind: 'person', listing: null, names: ['Sam Altman', '奥特曼'], note: 'OpenAI 的 CEO，关联 MSFT' },
  NIKKEI: { id: 'f_4d5e6f70', name: 'Nikkei 225', kind: 'index', listing: 'index', symbol: 'jp:n225', names: ['Nikkei 225', '日经225'] },
});
// A follow as the follows read answers it (src/follow-routes.ts FollowView): the store's fields, its key, its last story sent
export function deskFollow({ last, ...f }) {
  const key = f.listing === 'US' && f.symbol ? f.symbol : f.id;
  return {
    ...f, sha256: 'a'.repeat(64), proposal: 'fp_0a1b2c3d', origin: { kind: 'web' }, confirmedAt: '2026-10-30T14:00:00.000Z', key,
    ...(last ? { last } : {}),
  };
}
// The bus's eight sources as the Market answers them, as they stand on the operator's machine (Benzinga and Finnhub off for
// want of their keys); `over` sets a source's [state, reason]
export function newsSources(over = {}) {
  const base = {
    benzinga: ['off', 'set NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in .env.news'], finnhub: ['off', 'set NEWS_FINNHUB_KEY in .env.news'],
    nasdaq: ['ok'], cls: ['ok'], futu: ['ok'], em: ['ok'], sina: ['ok'], ths: ['ok'], ...over,
  };
  return Object.entries(base).map(([id, [state, reason]]) => ({ id, state, ...(reason ? { reason } : {}), ...(state === 'ok' ? { lastOkAt: '2026-11-02T14:59:30.000Z' } : {}) }));
}
// The news step's status (src/news-step.ts NewsStatus, with the watch's `follows` and `holdings`) over FOLLOWING; a key of `over`
// set to undefined is left out
export function followingNews(over = {}) {
  const { OPENAI, TENCENT, ALTMAN, NIKKEI } = FOLLOWING;
  const follow = (f, matchedBy, more = {}) => ({ key: f.id, label: f.name, from: 'follow', follow: f.id, matchedBy, noChineseName: false, ...more });
  const book = (key, from, matchedBy, more = {}) => ({ key, label: key, from, matchedBy, noChineseName: false, ...more });
  const status = {
    rule: true, marketWide: true, brief: true,
    names: [
      follow(OPENAI, ['OpenAI', '奥特曼', 'Sam Altman', 'ChatGPT'], { last: OPENAI_LAST }),
      follow(TENCENT, ['腾讯控股', '腾讯', 'TENCENT', '00700.HK', '0700.HK']),
      follow(ALTMAN, ['Sam Altman', '奥特曼']),
      follow(NIKKEI, ['Nikkei 225', '日经225']),
      book('NVDA', 'rules', ['NVDA', 'NVIDIA', '英伟达'], { last: { t: '2026-11-20T19:02:00.000Z', line: '据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理' } }),
      book('CRWV', 'rules', ['CRWV', 'CoreWeave'], { noChineseName: true }),
      book('INTC', 'rules', ['INTC', 'Intel', '英特尔']),
      book('SPY', 'holdings', ['SPY', 'State Street SPDR S&P 500 ETF Trust'], { noChineseName: true }),
      book('AAPL', 'levels', ['AAPL', 'Apple'], { noChineseName: true }),
    ],
    marketLast: { t: '2026-11-21T20:21:00.000Z', line: '伊朗方面称，伊斯兰革命卫队打击了巴林境内的美军基地' },
    bus: 'ok', sources: newsSources(), perSymbolLeftOut: 0, lastPollAt: '2026-11-02T14:59:30.000Z', queued: { names: 0, market: 0 },
    holdings: 'ok', follows: 'ok', ...over,
  };
  return Object.fromEntries(Object.entries(status).filter(([, v]) => v !== undefined));
}
