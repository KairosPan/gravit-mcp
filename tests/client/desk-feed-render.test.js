// The Desk Feed drawn (desk-feed plan 3 Task 4) over states built with the real reducers: the filters, the days' cards, an alert
// card's head, rows, headline, basis, chip, source rows and keys, More opened, a report's body through the markdown renderer,
// every ledger text escaped, links and pictures that stay text (Review Focus 5), the pill, the dot, Earlier and the empty,
// loading and failed lines, and the words under ZH.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { renderFeed } from '../../client/js/render/desk-feed.js';
import { setMarkdown } from '../../client/js/render/markdown.js';
import { withTable, said } from '../../client/js/i18n/words.js';
import { ZH } from '../../client/js/i18n/zh.js';
import {
  deskFeed, feedAlert, feedRow, feedReason, FEED_ITEMS, PIC_A, feedNews, newsStory, newsBrief, newsRow, NEWS_ITEMS, MIXED_ITEMS,
} from './helpers/desk-feed.js';
import { DESK_NOW } from './helpers/desk-status.js';

const MINUS = String.fromCharCode(0x2212);
const onFeed = (items = FEED_ITEMS(), over = {}) => {
  let s = R.nav(emptyState(), { screen: 'desk', id: null });
  s = R.deskFeedLoaded(s, { data: deskFeed(items, over), at: DESK_NOW });
  return s;
};
const withBox = s => R.tasksLoaded(R.hostList(s, { conversations: [], channels: [] }), { conversation: 'conv', tasks: [], at: DESK_NOW });
const draw = s => renderFeed(s, DESK_NOW);
const cardOf = (html, id) => html.split('<article ').find(a => a.includes(`data-id="${id}"`)) ?? '';
const open = (s, id) => R.deskFeedMore(s, { id });
const count = (html, needle) => html.split(needle).length - 1;

test("the panel: the filters, then Mon Nov 2's cards and Fri Oct 30's, each an article with its data-id", () => {
  const html = draw(onFeed());
  assert.match(html, /<div class="fd-filters" role="group" aria-label="Show in the Feed">/);
  assert.match(html, /<button type="button" class="pill pressed" data-action="feedFilter" data-value="all" aria-pressed="true">All <span class="dk-n">6<\/span><\/button>/);
  assert.match(html, /data-action="feedFilter" data-value="sym:NVDA" aria-pressed="false"/);
  assert.ok(html.indexOf('Mon Nov 2') < html.indexOf('Fri Oct 30'));
  assert.equal(count(html, '<h2 class="fd-day">'), 2);
  const ids = [...html.matchAll(/<article class="fd-card" data-id="([^"]+)">/g)].map(m => m[1]);
  assert.deepEqual(ids, ['p-3', 'p-2', 'a-7', 'p-1', 'p-0', 'report:idea-screening:2026-10-30']);
});

test('an alert card: head, row, headline, basis, chip, source rows, More collapsed, NVDA chart; Ask only where the box stands', () => {
  const card = cardOf(draw(onFeed()), 'p-3');
  for (const w of ['Alert', '09:58 ET', 'Sent to iMessage', 'NVDA', MINUS + '5.11%', '138.52', 'Read-through · AMD, AVGO', 'NVDA chart', 'Sources']) assert.ok(card.includes(w), w);
  assert.match(card, /<a class="fd-sym" href="#\/markets\/stock:NVDA">NVDA<\/a>/);
  assert.match(card, /<span class="fd-move down">/);
  assert.ok(card.includes('<p class="fd-headline">AI 交易整体降杠杆'));
  assert.ok(card.includes('媒体解读 · 公司没发公告'));
  assert.match(card, /<button type="button" class="fd-key" data-action="feedMore" data-id="p-3" aria-expanded="false">More<\/button>/);
  assert.match(card, /<a class="fd-key" href="#\/markets\/stock:NVDA">NVDA chart<\/a>/);
  assert.doesNotMatch(card, /fd-more"/, 'More is collapsed');
  assert.doesNotMatch(card, /feedAsk/, 'no box, no Ask');
  assert.doesNotMatch(card, /fd-dot/, 'no mark yet, no dot');
  const asked = cardOf(draw(withBox(onFeed())), 'p-3');
  assert.match(asked, /<button type="button" class="fd-ask" data-action="feedAsk" data-id="p-3">Ask gravit<\/button>/);
});

test('a source row: the thumbnail button and img, the link with target and rel, a text row, More sources (2)', () => {
  const card = cardOf(draw(onFeed()), 'p-3');
  assert.match(card, new RegExp(`<button type="button" class="fd-shot" data-action="feedPicture" data-id="p-3" data-index="0" aria-label="Open the picture: Nvidia slides with chip peers"><img src="/data/desk/media/${PIC_A}" alt="Nvidia slides with chip peers" loading="lazy"></button>`));
  assert.match(card, /<a class="fd-src" href="https:\/\/www\.cnbctv18\.com\/a" target="_blank" rel="noopener noreferrer" aria-label="Open the original: Nvidia slides with chip peers">/);
  assert.ok(card.includes('<span class="fd-src-host">cnbctv18.com<svg'));
  assert.match(card, /<span class="fd-src-text"><span class="fd-src-meta">21世纪经济报道<\/span>/);
  assert.match(card, /<button type="button" class="fd-src-more" data-action="feedSources" data-id="p-3" aria-expanded="false">More sources \(2\)<\/button>/);
  assert.equal(count(card, 'class="fd-source"'), 3);
  const wide = cardOf(draw(R.deskFeedSources(onFeed(), { id: 'p-3' })), 'p-3');
  assert.equal(count(wide, 'class="fd-source"'), 5);
  assert.match(wide, /aria-expanded="true">Fewer sources</);
});

test('More opened: the text as written, the read-through, Rule: watch-nvda · ±5% move · 13 pages read, Open its session', () => {
  const card = cardOf(draw(open(onFeed(), 'p-3')), 'p-3');
  assert.match(card, /aria-expanded="true">Less<\/button>/);
  assert.match(card, /<div class="fd-text">Chip names fell together\.\n&lt;script&gt;alert\(1\)&lt;\/script&gt;\nNo company filing\.<\/div>/);
  assert.ok(card.includes('Peers fell with it') && card.includes('One leverage unwind, not company news.'));
  assert.ok(card.includes('Rule: watch-nvda · ±5% move') && card.includes('13 pages read'));
  assert.match(card, /<a class="fd-link" href="#\/history\/desk-s9">Open its session<\/a>/);
});

test('an outcome that did not end: its word for the headline, no basis, the read-through and the session in More', () => {
  const items = [feedAlert({
    id: 'x-1', alerts: [feedRow()], reason: feedReason({ outcome: 'timed-out', headline: 'internal line', text: 'partial', basis: 'b' }),
    direction: { peers: ['AMD'], verdict: 'v', logic: 'l' },
  })];
  const closed = cardOf(draw(onFeed(items)), 'x-1');
  assert.ok(closed.includes('gravit couldn&#39;t check this one in time'));
  assert.doesNotMatch(closed, /internal line|fd-basis|fd-rt-chip/);
  const opened = cardOf(draw(open(onFeed(items), 'x-1')), 'x-1');
  assert.ok(opened.includes('Read-through') && opened.includes('Open its session') && opened.includes('13 pages read'));
  assert.doesNotMatch(opened, /partial/);
  const pending = cardOf(draw(onFeed()), 'p-2');
  assert.ok(pending.includes('gravit is checking why') && pending.includes('Sending'));
});

test("a report opened: its body through the markdown renderer (a stub marks it), the earlier runs", () => {
  try {
    setMarkdown(text => `<div class="md-stub">${text.length}</div>`);
    const id = 'report:idea-screening:2026-10-30';
    const closed = cardOf(draw(onFeed()), id);
    assert.ok(closed.includes('Report') && closed.includes('Idea screening') && closed.includes('3 runs that day') && closed.includes('1 idea: long AMD'));
    assert.doesNotMatch(closed, /md-stub/);
    const opened = cardOf(draw(open(onFeed(), id)), id);
    assert.match(opened, /<div class="fd-body"><div class="md-stub">\d+<\/div><\/div>/);
    assert.ok(opened.includes('Earlier runs that day') && opened.includes('2 ideas') && opened.includes('1 idea<'));
  } finally { setMarkdown(null); }
});

test('every ledger text escaped: the headline, the text, an outlet and a title', () => {
  const items = [feedAlert({
    reason: feedReason({
      headline: 'h <b>bold</b>', text: 't <script>x</script>', sources: [{ outlet: 'O <img src=x>', title: 'T <img src=x>', url: 'https://e.example/a' }],
    }),
  })];
  const html = draw(open(onFeed(items), 'p-3'));
  assert.ok(html.includes('h &lt;b&gt;bold&lt;/b&gt;') && html.includes('t &lt;script&gt;x&lt;/script&gt;'));
  assert.ok(html.includes('O &lt;img src=x&gt;') && html.includes('T &lt;img src=x&gt;'));
  assert.doesNotMatch(html, /<b>bold|<script>x|<img src=x>/);
});

test('Review Focus 5: no href and no img for a bad link or picture', () => {
  const bad = ['javascript:alert(1)', 'data:text/html,x', '//evil.example', 'bare'];
  const pics = ['../x', 'https://evil.example/p.png', 'a'.repeat(31), PIC_A.toUpperCase()];
  const sources = bad.map((url, i) => ({ outlet: `o${i}`, title: `t${i}`, url, picture: pics[i] }));
  const html = draw(R.deskFeedSources(onFeed([feedAlert({ reason: feedReason({ sources }) })]), { id: 'p-3' }));
  assert.doesNotMatch(html, /href="javascript:|href="data:|href="\/\/evil|href="bare/);
  assert.doesNotMatch(html, /evil\.example/);
  assert.equal(count(html, '<img'), 0);
  const ok = draw(onFeed());
  for (const m of ok.matchAll(/<img src="([^"]*)"/g)) assert.match(m[1], /^\/data\/desk\/media\/[0-9a-f]{32}$/);
});

test('the pill, the dot with its New, Earlier and Loading…, the empty line, Loading…, the failure with The Feed cannot be read', () => {
  // a dot: items updated after the mark
  let s = onFeed();
  s = { ...s, feedSeen: '2026-11-02T14:45:00.000Z' };
  s = R.deskFeedVisit(s);
  const dotted = draw(s);
  assert.match(cardOf(dotted, 'p-3'), /<span class="fd-dot" aria-hidden="true"><\/span><span class="sr-only">New<\/span>/);
  assert.doesNotMatch(cardOf(dotted, 'a-7'), /fd-dot/);
  // the pill: an arrival while the Feed is read lower
  const later = [feedAlert({ id: 'p-9', t: '2026-11-02T15:20:00.000Z', updatedAt: '2026-11-02T15:20:00.000Z', alerts: [feedRow({ id: 'a-9', t: '2026-11-02T15:20:00.000Z', symbol: 'QQQ', movePct: 1.53, session: 'post' })] }), ...FEED_ITEMS()];
  const arrived = R.deskFeedLoaded(s, { data: deskFeed(later), at: DESK_NOW + 1 });
  const pilled = draw(arrived);
  assert.match(pilled, /<div class="fd-pill-row"><button type="button" class="fd-pill" data-action="feedTake">1 new · QQQ \+1\.53% [^<]*<\/button><\/div>/);
  assert.equal(cardOf(pilled, 'p-9'), '', 'the arrival waits behind the pill');
  // Earlier
  const more = draw(onFeed(FEED_ITEMS(), { hasMore: true }));
  assert.match(more, /<button type="button" class="btn-sm fd-earlier" data-action="feedEarlier">Earlier<\/button>/);
  const busy = draw(R.deskFeedEarlierLoading(onFeed(FEED_ITEMS(), { hasMore: true })));
  assert.match(busy, /class="btn-sm fd-earlier" data-action="feedEarlier" disabled>Loading…<\/button>/);
  // empty, loading, failed
  assert.ok(draw(R.deskFeedFilter(onFeed([feedAlert()]), { value: 'reports' })).includes('Nothing of this kind yet.'));
  assert.ok(draw(R.nav(emptyState(), { screen: 'desk', id: null })).includes('Loading…'));
  const failed = R.deskFeedFailed(R.nav(emptyState(), { screen: 'desk', id: null }), { at: 1, message: said('desk.feed.notFeed') });
  const out = draw(failed);
  assert.ok(out.includes('The Feed cannot be read') && out.includes('not the desk feed'));
});

test("ZH: 动态's words; gravit's texts as written", () => {
  const html = withTable(ZH, () => draw(open(withBox(onFeed()), 'p-3')));
  for (const w of ['筛选动态', '提醒', '已发到 iMessage', '来源', '收起', '问 gravit', 'NVDA 走势', '推演 · AMD', '已读 13 个网页', '规则：watch-nvda']) assert.ok(html.includes(w), w);
  assert.ok(html.includes('AI 交易整体降杠杆 &lt;b&gt;芯片股&lt;/b&gt; 板块同跌'));
  assert.ok(html.includes('Chip names fell together.'));
  const pending = withTable(ZH, () => cardOf(draw(onFeed()), 'p-2'));
  assert.ok(pending.includes('gravit 正在查原因'));
});

// ---- the news card (followed-news plan 4 Task 11, the approved boards)

const NVDA_LINE = '据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理';

test('a news card drawn: the article, its row, the line, the late line, the brief, the update row, the sources, the keys', () => {
  const html = draw(withBox(onFeed(MIXED_ITEMS())));
  const ids = [...html.matchAll(/<article class="fd-card( fd-news)?" data-id="([^"]+)">/g)].map(m => [m[2], m[1] === ' fd-news']);
  assert.deepEqual(ids.filter(([, isNews]) => isNews).map(([id]) => id), NEWS_ITEMS().map(it => it.id));
  assert.equal(ids.length, 13);
  assert.match(html, /<button type="button" class="pill" data-action="feedFilter" data-value="news" aria-pressed="false">News <span class="dk-n">7<\/span><\/button>/);
  const card = cardOf(html, 'news:s-nvda');
  assert.match(card, /^class="fd-card fd-news" data-id="news:s-nvda"><div class="fd-head"><span class="fd-kind">News<\/span><span class="fd-time">14:13 ET<\/span><span class="fd-went dim">Sent to iMessage<\/span><\/div>/);
  assert.ok(card.includes('<div class="fd-row"><a class="fd-sym" href="#/markets/stock:NVDA">NVDA</a><span class="fd-news-head">监管与诉讼 · 媒体报道</span><span class="fd-price">132.61</span></div>'));
  assert.ok(card.includes(`<p class="fd-news-line">${NVDA_LINE}</p>`));
  assert.ok(card.includes('<p class="fd-late">pushed 11 minutes after it was published</p>'));
  assert.ok(card.includes('<p class="fd-headline">发生了什么：据路透报道，美国 SEC 正调查英伟达的会计处理；SEC 与英伟达均未置评，调查范围尚不清楚。</p>'));
  assert.ok(card.includes('<div class="fd-update"><span class="fd-kind">Update</span><span class="fd-time">15:31 ET</span><span class="fd-update-line">英伟达回应：尚未收到 SEC 的正式通知（公司声明）</span><span class="fd-went held">Held back: cap</span></div>'));
  assert.equal(count(card, 'class="fd-source"'), 3);
  assert.match(card, /<button type="button" class="fd-src-more" data-action="feedSources" data-id="news:s-nvda" aria-expanded="false">More sources \(1\)<\/button>/);
  assert.match(card, /<a class="fd-src" href="https:\/\/www\.benzinga\.com\/news\/26\/10\/nvidia-sec" target="_blank" rel="noopener noreferrer" aria-label="Open the original: Nvidia faces SEC probe over accounting, Reuters says"><span class="fd-src-meta">Benzinga · 14:02 ET<\/span>/);
  assert.ok(card.includes('<div class="fd-keys"><button type="button" class="fd-ask" data-action="feedAsk" data-id="news:s-nvda">Ask gravit</button><button type="button" class="fd-key" data-action="feedMore" data-id="news:s-nvda" aria-expanded="false">More</button><a class="fd-key" href="#/markets/stock:NVDA">NVDA chart</a></div>'));
  // the boards' order: the story's line, the late line, the brief's first line, the updates, the sources, the keys
  const at = needle => card.indexOf(needle);
  const order = ['fd-row', 'fd-news-line', 'fd-late', 'fd-headline', 'fd-update', 'fd-sources', 'fd-keys'].map(c => at(`class="${c}"`));
  assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), order.join());
  assert.doesNotMatch(card, /fd-more"|no reason|fd-checking|fd-outcome/);
  // a brief being written; one that did not come; held for quiet hours; not judged; lost to a restart
  const tencent = cardOf(html, 'news:s-tencent');
  assert.ok(tencent.includes('<div class="fd-row"><span class="fd-sym">腾讯控股</span><span class="fd-news-head">财报与指引 · 公司公告</span></div>'));
  assert.ok(tencent.includes('<p class="fd-checking">gravit is writing the brief</p>'));
  assert.doesNotMatch(tencent, /fd-late|fd-update|fd-price|chart</);
  assert.ok(cardOf(html, 'news:s-openai-late').includes('<p class="fd-outcome">gravit&#39;s brief did not come</p>'));
  const market = cardOf(html, 'news:s-market');
  assert.ok(market.includes('<span class="fd-went held">Held back: quiet hours</span>'));
  assert.ok(market.includes('<div class="fd-row"><span class="fd-sym">大盘</span><span class="fd-news-head">媒体报道</span></div>'));
  assert.doesNotMatch(market, /fd-headline|fd-checking|fd-outcome|no reason/);
  const raw = cardOf(html, 'news:s-nvda-raw');
  assert.ok(raw.includes('<div class="fd-row"><a class="fd-sym" href="#/markets/stock:NVDA">NVDA</a><span class="chip grey fd-unjudged">Not judged by gravit</span><span class="fd-price">132.61</span></div>'));
  assert.ok(raw.includes('<p class="fd-late">pushed 14 minutes after it was published</p>'));
  assert.doesNotMatch(raw, /fd-news-head/);
  const lost = cardOf(html, 'news:s-nvda-lost');
  assert.ok(lost.includes('<span class="fd-went warn">Undelivered</span>'));
  assert.doesNotMatch(lost, /fd-sources|fd-late|fd-headline|no reason/);
  // More only where it holds something: a brief, or a brief's session
  for (const id of ['news:s-tencent', 'news:s-market', 'news:s-nvda-raw', 'news:s-nvda-lost']) {
    assert.ok(cardOf(html, id).includes(`<div class="fd-keys"><button type="button" class="fd-ask" data-action="feedAsk" data-id="${id}">Ask gravit</button>`), id);
    assert.doesNotMatch(cardOf(html, id), /data-action="feedMore"/, id);
  }
  for (const id of ['news:s-openai', 'news:s-nvda', 'news:s-openai-late']) assert.match(cardOf(html, id), /data-action="feedMore"/, id);
});

test("More opened on a news card: the brief's parts, its own sources as it wrote them before the invitation, Open its session", () => {
  const items = NEWS_ITEMS();
  const card = cardOf(draw(open(onFeed(items), 'news:s-openai')), 'news:s-openai');
  assert.match(card, /aria-expanded="true">Less<\/button>/);
  assert.ok(card.includes('<div class="fd-more"><div class="fd-text">和你有关：CRWV（算力供应商）；微软（大股东）\n市场反应：美股已收盘。CRWV 休市，收于 75.62；MSFT 休市，收于 478.10\n'
    + '来源：\nWSJ 21:12 ET\n回一句，我出完整分析（持仓 / 中下游 / 竞争对手）</div><div class="fd-foot"><a class="fd-link" href="#/history/desk-brief">Open its session</a></div></div>'));
  // the head on its own line, then a source a line with its title; a source with an http(s) link is a link, opened elsewhere
  const nvda = cardOf(draw(open(onFeed(items), 'news:s-nvda')), 'news:s-nvda');
  assert.ok(nvda.includes('\n来源：\n<a class="fd-link" href="https://www.reuters.com/x" target="_blank" rel="noopener noreferrer">Reuters 14:05 ET · SEC probes Nvidia accounting</a>\ndesk_quotes\n回一句，'));
  // a cut brief: its sources after its text, then the cut's words
  const cut = [feedNews({ reason: newsBrief({ cut: true, text: '和你有关：NVDA（持仓）', sources: [{ outlet: 'WSJ', time: '14:05 ET' }], pages: 3 }) })];
  const c = cardOf(draw(open(onFeed(cut), 'news:s-nvda')), 'news:s-nvda');
  assert.ok(c.includes('<div class="fd-text">和你有关：NVDA（持仓）\n来源：\nWSJ 14:05 ET</div><div class="fd-foot"><span>3 pages read</span><a class="fd-link" href="#/history/desk-brief-nvda">Open its session</a></div><p class="fd-cut">'));
  // no head written: the lines alone
  const bare = [feedNews({ reason: newsBrief({ sourcesHead: undefined }) })];
  assert.ok(cardOf(draw(open(onFeed(bare), 'news:s-nvda')), 'news:s-nvda').includes('盘中跌 2.1%\n<a class="fd-link" href="https://www.reuters.com/x"'));
  // nothing for More: no key, and no More drawn though the page's state says open
  const market = cardOf(draw(open(onFeed(items), 'news:s-market')), 'news:s-market');
  assert.doesNotMatch(market, /feedMore|fd-more/);
});

test('a price card draws the same bytes beside news cards', () => {
  const alone = draw(onFeed());
  const mixed = draw(onFeed(MIXED_ITEMS()));
  const article = (html, id) => cardOf(html, id).split('</article>')[0];
  for (const it of FEED_ITEMS()) assert.equal(article(mixed, it.id), article(alone, it.id), it.id);
});

test('every wire text escaped: the label, the head, the line, an update, a title, an outlet, the brief and its sources', () => {
  const img = '<img src=x>';
  const items = [feedNews({
    alerts: [newsRow({ symbol: `L ${img}` })],
    reason: newsBrief({ headline: `h ${img}`, text: `t ${img}\ninvite ${img}`, sourcesHead: `head ${img}：`, sources: [{ outlet: `S ${img}`, time: `T ${img}`, title: `BT ${img}`, url: 'https://e.example/"x' }] }),
    news: newsStory({
      label: `L ${img}`, category: `C ${img}`, certainty: `K ${img}`, line: `line ${img}`,
      sources: [{ outlet: `O ${img}`, time: '2026-10-30T18:02:00.000Z', title: `title ${img}`, url: 'https://e.example/a' }],
      updates: [{ id: 'u', t: '2026-10-30T19:31:00.000Z', line: `update ${img}`, delivery: 'sent' }],
    }),
  })];
  const html = draw(open(onFeed(items), 'news:s-nvda'));
  for (const s of ['L &lt;img src=x&gt;', 'C &lt;img src=x&gt; · K &lt;img src=x&gt;', 'line &lt;img src=x&gt;', 'update &lt;img src=x&gt;', 'O &lt;img src=x&gt;', 'title &lt;img src=x&gt;',
    'h &lt;img src=x&gt;', 't &lt;img src=x&gt;', 'invite &lt;img src=x&gt;', '\nhead &lt;img src=x&gt;：\n', 'S &lt;img src=x&gt; T &lt;img src=x&gt; · BT &lt;img src=x&gt;</a>',
    'href="https://e.example/%22x"']) assert.ok(html.includes(s), s);
  assert.doesNotMatch(html, /<img src=x>/);
  // Review Focus 5: a link that is not http(s) stays text, in the story's sources and the brief's
  const bad = [feedNews({ reason: newsBrief({ sources: [{ outlet: 'B', url: 'javascript:alert(1)' }] }), news: newsStory({ sources: [{ outlet: 'O', title: 'T', url: 'javascript:alert(2)', picture: '../x' }] }) })];
  const out = draw(open(onFeed(bad), 'news:s-nvda'));
  assert.doesNotMatch(out, /href="javascript:|<img/);
});

test("ZH: 新闻, 未经 gravit 判断, gravit 正在写简报; the wire's texts as written", () => {
  const html = withTable(ZH, () => draw(open(withBox(onFeed(MIXED_ITEMS())), 'news:s-openai')));
  for (const w of ['新闻 <span class="dk-n">7</span>', '<span class="fd-kind">新闻</span>', '未经 gravit 判断', 'gravit 正在写简报', 'gravit 的简报没写成', '已拦下：静默时段', '已拦下：达上限',
    '<span class="fd-kind">更新</span>', '发布 11 分钟后推送', '另有 1 个来源', '\n来源：\nWSJ 21:12 ET\n', '打开其会话', 'NVDA 走势', '未送达']) assert.ok(html.includes(w), w);
  for (const w of [NVDA_LINE, '据华尔街日报，OpenAI 11 月年化营收约 500 亿美元，与 9 月持平，比内部目标低约 20%', "OpenAI&#39;s November revenue run rate flat at about $50 billion, WSJ says",
    '腾讯控股', '大盘', '监管与诉讼 · 媒体报道']) assert.ok(html.includes(w), w);
  assert.doesNotMatch(html, /Not judged|writing the brief|did not come|Held back|pushed \d/);
});
