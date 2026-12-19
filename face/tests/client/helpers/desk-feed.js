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

// A news card (followed-news plan 4 Task 10, src/desk-feed.ts FeedNews): its one row the push, its story, its updates and the
// news brief as its reason. A key `over` sets to undefined is left out, as the wire leaves it out.
const defined = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export const newsRow = (over = {}) => defined({
  id: 'n-nvda', t: '2026-10-30T18:13:00.000Z', symbol: 'NVDA', market: 'us', kind: 'news', movePct: null, price: 132.61,
  session: null, nth: 1, delivery: 'sent', network: 'imessage', label: 'news', threshold: null, ...over,
});

export const newsStory = (over = {}) => defined({
  story: 's-nvda', about: 'NVDA', label: 'NVDA', category: '监管与诉讼', certainty: '媒体报道',
  line: '据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理', judged: true,
  sources: [
    { outlet: 'Benzinga', time: '2026-10-30T18:02:00.000Z', title: 'Nvidia faces SEC probe over accounting, Reuters says', url: 'https://www.benzinga.com/news/26/10/nvidia-sec', host: 'benzinga.com' },
    { outlet: '财联社', time: '2026-10-30T18:03:00.000Z', title: '路透：美国SEC调查英伟达会计处理' },
    { outlet: '富途', time: '2026-10-30T18:04:00.000Z', title: '英伟达遭美国SEC调查，焦点为会计处理' },
    { outlet: '富途', time: '2026-10-30T19:31:00.000Z', title: '英伟达回应：尚未收到SEC正式通知' },
  ],
  updates: [{ id: 'n-nvda-2', t: '2026-10-30T19:31:00.000Z', line: '英伟达回应：尚未收到 SEC 的正式通知（公司声明）', delivery: 'held', held: 'cap', network: null }],
  late: 11, ...over,
});

export const NEWS_INVITE = '回一句，我出完整分析（持仓 / 中下游 / 竞争对手）';

export const newsBrief = (over = {}) => defined({
  headline: '发生了什么：据路透报道，美国 SEC 正调查英伟达的会计处理；SEC 与英伟达均未置评，调查范围尚不清楚。', basis: null,
  text: `和你有关：NVDA（持仓）；AMD（竞争对手）\n市场反应：NVDA 132.61，盘中跌 2.1%\n${NEWS_INVITE}`,
  sources: [{ outlet: 'Reuters', time: '14:05 ET', title: 'SEC probes Nvidia accounting', url: 'https://www.reuters.com/x', host: 'reuters.com' }, { outlet: 'desk_quotes' }],
  sessionId: 'desk-brief-nvda', pages: 0, outcome: 'ended', cut: false, sourcesHead: '来源：', ...over,
});

export const feedNews = (over = {}) => defined({
  kind: 'alert', id: 'news:s-nvda', t: '2026-10-30T18:13:00.000Z', updatedAt: '2026-10-30T19:31:00.000Z',
  alerts: [newsRow()], pending: false, reason: newsBrief(), news: newsStory(), ...over,
});

// The approved boards' news cards around DESK_NOW, newest first: 腾讯控股's brief being written (board A); OpenAI's brief with
// its More (the main board); 大盘 held for quiet hours; NVDA's brief, pushed 11 minutes late, an update held by the hourly cap
// and four sources (board F); NVDA's headline pushed without a judgment (board B); OpenAI's brief that did not come (board C);
// NVDA's push lost to a restart, no story on file (board E)
export const NEWS_ITEMS = () => [
  feedNews({
    id: 'news:s-tencent', t: '2026-11-02T14:32:00.000Z', updatedAt: '2026-11-02T14:32:00.000Z', pending: true, reason: undefined,
    alerts: [newsRow({ id: 'n-tencent', t: '2026-11-02T14:32:00.000Z', symbol: '腾讯控股', price: null, promised: true })],
    news: newsStory({
      story: 's-tencent', about: 'f_7e3c9a10', label: '腾讯控股', category: '财报与指引', certainty: '公司公告', line: '腾讯控股公布第三季度业绩，营收同比增长 15%',
      sources: [{ outlet: '富途', time: '2026-11-02T14:32:00.000Z', title: '腾讯控股：第三季度营收同比增长15%' }], updates: [], late: undefined,
    }),
  }),
  feedNews({
    id: 'news:s-openai', t: '2026-11-02T02:14:00.000Z', updatedAt: '2026-11-02T02:19:00.000Z',
    alerts: [newsRow({ id: 'n-openai', t: '2026-11-02T02:14:00.000Z', symbol: 'OpenAI', price: null, promised: true })],
    reason: newsBrief({
      headline: '发生了什么：据华尔街日报报道，OpenAI 营收低于内部目标。',
      text: `和你有关：CRWV（算力供应商）；微软（大股东）\n市场反应：美股已收盘。CRWV 休市，收于 75.62；MSFT 休市，收于 478.10\n${NEWS_INVITE}`,
      sources: [{ outlet: 'WSJ', time: '21:12 ET' }], sessionId: 'desk-brief',
    }),
    news: newsStory({
      story: 's-openai', about: 'f_0a1b2c3d', label: 'OpenAI', category: '财报与指引', certainty: '媒体报道',
      line: '据华尔街日报，OpenAI 11 月年化营收约 500 亿美元，与 9 月持平，比内部目标低约 20%',
      sources: [
        { outlet: 'Benzinga', time: '2026-11-02T02:12:00.000Z', title: "OpenAI's November revenue run rate flat at about $50 billion, WSJ says", url: 'https://www.benzinga.com/news/26/11/openai-revenue', host: 'benzinga.com' },
        { outlet: '财联社', time: '2026-11-02T02:14:00.000Z', title: 'OpenAI 11月年化营收约500亿美元' },
      ],
      updates: [], late: undefined,
    }),
  }),
  feedNews({
    id: 'news:s-market', t: '2026-10-31T19:21:00.000Z', updatedAt: '2026-10-31T19:21:00.000Z', reason: undefined,
    alerts: [newsRow({ id: 'n-market', t: '2026-10-31T19:21:00.000Z', symbol: '大盘', price: null, delivery: 'held', held: 'quiet', network: null })],
    news: newsStory({
      story: 's-market', about: 'market', label: '大盘', category: '大盘', certainty: '媒体报道', line: '伊朗方面称，伊斯兰革命卫队打击了巴林境内的美军基地',
      sources: [
        { outlet: '财联社', time: '2026-10-31T19:21:00.000Z', title: '伊朗称伊斯兰革命卫队打击巴林境内美军基地' },
        { outlet: '东方财富', time: '2026-10-31T19:21:00.000Z', title: '伊朗伊斯兰革命卫队称已打击驻巴林美军基地' },
      ],
      updates: [], late: undefined,
    }),
  }),
  feedNews({ alerts: [newsRow({ promised: true })] }),
  feedNews({
    id: 'news:s-nvda-raw', t: '2026-10-29T18:16:00.000Z', updatedAt: '2026-10-29T18:16:00.000Z', reason: undefined,
    alerts: [newsRow({ id: 'n-nvda-raw', t: '2026-10-29T18:16:00.000Z' })],
    news: newsStory({
      story: 's-nvda-raw', judged: false, category: '其他重大', line: 'Nvidia faces SEC probe over accounting, Reuters says',
      sources: [{ outlet: 'Benzinga', time: '2026-10-29T18:02:00.000Z', title: 'Nvidia faces SEC probe over accounting, Reuters says', url: 'https://www.benzinga.com/news/26/10/nvidia-sec', host: 'benzinga.com' }],
      updates: [], late: 14,
    }),
  }),
  feedNews({
    id: 'news:s-openai-late', t: '2026-10-29T01:14:00.000Z', updatedAt: '2026-10-29T01:24:00.000Z',
    alerts: [newsRow({ id: 'n-openai-late', t: '2026-10-29T01:14:00.000Z', symbol: 'OpenAI', price: null, promised: true })],
    reason: newsBrief({ outcome: 'timed-out', headline: 'timed out after 10 min', text: NEWS_INVITE, sources: [], sessionId: 'desk-brief-late' }),
    news: newsStory({
      story: 's-openai-late', about: 'f_0a1b2c3d', label: 'OpenAI', category: '财报与指引', certainty: '媒体报道',
      line: '据华尔街日报，OpenAI 11 月年化营收约 500 亿美元，与 9 月持平，比内部目标低约 20%',
      sources: [
        { outlet: 'Benzinga', time: '2026-10-29T01:12:00.000Z', title: "OpenAI's November revenue run rate flat at about $50 billion, WSJ says", url: 'https://www.benzinga.com/news/26/11/openai-revenue', host: 'benzinga.com' },
        { outlet: '财联社', time: '2026-10-29T01:14:00.000Z', title: 'OpenAI 11月年化营收约500亿美元' },
      ],
      updates: [], late: undefined,
    }),
  }),
  feedNews({
    id: 'news:s-nvda-lost', t: '2026-10-27T18:13:00.000Z', updatedAt: '2026-10-27T18:13:00.000Z', reason: undefined,
    alerts: [newsRow({ id: 'n-nvda-lost', t: '2026-10-27T18:13:00.000Z', delivery: 'undelivered', network: null })],
    news: newsStory({ story: 's-nvda-lost', sources: [], updates: [], late: undefined }),
  }),
];

// FEED_ITEMS and NEWS_ITEMS in one Feed, newest first, ties by id, as the face pages them
export const MIXED_ITEMS = () => [...FEED_ITEMS(), ...NEWS_ITEMS()]
  .sort((a, b) => Date.parse(b.t) - Date.parse(a.t) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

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
