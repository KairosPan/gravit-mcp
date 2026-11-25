// Fixtures for the Desk Feed's client (desk-feed plan 3): a FeedAnswer as GET /data/desk/feed answers it (src/desk-feed.ts),
// six items around DESK_NOW (10:00 ET, Monday 2 November 2026), newest first. The builders spread `over` last.
export const PIC_A = 'cf369bd1da44a94709474bdbaa37cc15';
export const PIC_B = '63fe14c4add8d11242a50d4497b637bd';

export const feedRow = (over = {}) => ({
  id: 'a-1', t: '2026-11-02T14:58:00.000Z', symbol: 'NVDA', market: 'us', kind: 'move', movePct: -5.11, price: 138.52,
  session: null, nth: 1, delivery: 'sent', network: 'imessage', label: 'watch-nvda', threshold: 5, ...over,
});

export const feedReason = (over = {}) => ({
  headline: 'AI 交易整体降杠杆 <b>芯片股</b> 板块同跌', basis: '媒体解读 · 公司没发公告',
  text: 'Chip names fell together.\n<script>alert(1)</script>\nNo company filing.',
  sources: [
    { outlet: 'CNBC TV18', url: 'https://www.cnbctv18.com/a', host: 'cnbctv18.com', title: 'Nvidia slides with chip peers', picture: PIC_A },
    { outlet: '证券时报', url: 'https://www.stcn.com/b' },
    { outlet: '21世纪经济报道', title: '芯片股回调' },
    { outlet: 'The Motley Fool', url: 'https://www.fool.com/c', title: 'Why Nvidia fell today', picture: PIC_B },
    { outlet: 'desk_quotes' },
  ],
  sessionId: 'desk-s9', pages: 13, outcome: 'ended', cut: false, ...over,
});

export const feedAlert = (over = {}) => ({
  kind: 'alert', id: 'p-3', t: '2026-11-02T14:58:00.000Z', updatedAt: '2026-11-02T15:01:30.000Z',
  alerts: [feedRow()], pending: false, ...over,
});

export const feedReport = (over = {}) => ({
  kind: 'report', id: 'report:idea-screening:2026-10-30', t: '2026-10-30T13:30:00.000Z', updatedAt: '2026-10-30T17:30:00.000Z',
  routine: { id: 'idea-screening', name: 'Idea screening' }, headline: '1 idea: long AMD',
  body: '## Ideas\n- long AMD\n<script>alert(2)</script>',
  sources: [{ outlet: 'Reuters', url: 'https://www.reuters.com/x' }],
  earlier: [{ t: '2026-10-30T14:00:00.000Z', headline: '2 ideas' }, { t: '2026-10-30T13:30:00.000Z', headline: '1 idea' }], ...over,
});

export const deskFeed = (items = FEED_ITEMS(), over = {}) => ({ ok: true, items, hasMore: false, ...over });

export const FEED_ITEMS = () => [
  feedAlert({
    reason: feedReason(),
    direction: { peers: ['AMD', 'AVGO'], verdict: 'Peers fell with it', logic: 'One leverage unwind, not company news.' },
  }),
  feedAlert({
    id: 'p-2', t: '2026-11-02T14:50:00.000Z', updatedAt: '2026-11-02T14:50:00.000Z', pending: true,
    alerts: [feedRow({ id: 'a-8', t: '2026-11-02T14:50:00.000Z', symbol: 'AMD', movePct: -7.51, price: 160.1, delivery: 'pending', network: null })],
  }),
  feedAlert({
    id: 'a-7', t: '2026-11-02T14:40:00.000Z', updatedAt: '2026-11-02T14:40:00.000Z',
    alerts: [feedRow({ id: 'a-7', t: '2026-11-02T14:40:00.000Z', symbol: 'CRWV', movePct: -6.2, price: 80, delivery: 'undelivered', held: 'cooldown', network: null })],
  }),
  feedAlert({
    id: 'p-1', t: '2026-11-02T14:05:00.000Z', updatedAt: '2026-11-02T14:30:00.000Z',
    alerts: [
      feedRow({ id: 'a-5', t: '2026-11-02T14:05:00.000Z', symbol: 'SPY', movePct: -1.53, price: 704.93, session: 'pre', network: 'telegram', cause: 'Tariff headline', label: 'watch-spy', threshold: 1.5 }),
      feedRow({ id: 'a-6', t: '2026-11-02T14:05:00.000Z', symbol: 'QQQ', movePct: -2.98, price: 625.79, session: 'pre', network: 'telegram', cause: 'Tech selloff', label: 'watch-qqq', threshold: 2.5 }),
    ],
    reason: feedReason({ headline: 'Index futures slipped', basis: null, text: 'Futures down.', sources: [], pages: 3 }),
    folded: { count: 3, lastT: '2026-11-02T14:30:00.000Z', lastPrice: 701.2 },
  }),
  feedAlert({
    id: 'p-0', t: '2026-10-30T21:10:00.000Z', updatedAt: '2026-10-30T21:10:00.000Z',
    alerts: [feedRow({ id: 'a-0', t: '2026-10-30T21:10:00.000Z', symbol: 'INTC', movePct: -5.0, price: 22.4, session: 'post', network: 'slack', label: 'watch-intc', threshold: 5 })],
    reason: { outcome: 'timed-out', headline: 'timed out after 4 min', basis: null, text: '', sources: [], sessionId: 'desk-s1', pages: 4, cut: false },
  }),
  feedReport(),
];
