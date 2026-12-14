// The Desk Feed's cards in words (desk-feed plan 3 Task 3): the page's status, its chips and days, an alert card and a report
// card, where an alert went (R5), a check's outcome (R6), the rule lines (R8), the fold line (R9), the sources' rows with
// Review Focus 5's links and pictures that stay text, the pill and the badge, in English and Chinese.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  feedViewOf, feedBadgeOf, cardOf, sourceRowsOf, moveTextOf, wentOf, outcomeWordOf, ruleLinesOf, marketHrefOf, quoteLineOf, QUOTE_MAX,
} from '../../client/js/host/desk-feed-view.js';
import {
  PIC_A, PIC_B, feedRow, feedAlert, feedReason, FEED_ITEMS, feedNews, newsStory, newsBrief, newsRow, NEWS_ITEMS, MIXED_ITEMS, NEWS_INVITE,
} from './helpers/desk-feed.js';
import { withTable, said } from '../../client/js/i18n/words.js';
import { ZH } from '../../client/js/i18n/zh.js';

const MINUS = String.fromCharCode(0x2212);
const feedOf = (over = {}) => ({
  status: 'ready', items: FEED_ITEMS(), arrived: [], more: false, paged: false, at: 1, message: null,
  earlier: { status: 'idle', message: null }, filter: 'all', open: {}, sources: {}, mark: null, cleared: {}, ...over,
});
const item = id => FEED_ITEMS().find(it => it.id === id);
const cards = view => view.days.flatMap(d => d.cards);

test('status: loading before a read answers, failed with nothing held, ready with the failure said over what it holds', () => {
  const idle = feedViewOf(feedOf({ status: 'idle', items: [], at: null }));
  assert.equal(idle.status, 'loading');
  assert.equal(idle.failure, null);
  assert.equal(feedViewOf(feedOf({ status: 'loading', items: [], at: null })).status, 'loading');
  const failed = feedViewOf(feedOf({ status: 'error', items: [], at: 5, message: said('desk.feed.notFeed') }));
  assert.equal(failed.status, 'failed');
  assert.equal(failed.failure, 'not the desk feed');
  assert.equal(withTable(ZH, () => feedViewOf(feedOf({ status: 'error', items: [], at: 5, message: said('desk.feed.notFeed') })).failure), '不是值守台动态');
  const over = feedViewOf(feedOf({ status: 'error', at: 5, message: 'socket hang up' }));
  assert.equal(over.status, 'ready');
  assert.equal(over.failure, 'socket hang up');
  assert.equal(cards(over).length, 6);
  const ok = feedViewOf(feedOf());
  assert.equal(ok.status, 'ready');
  assert.equal(ok.failure, null);
  assert.equal(ok.empty, false);
  assert.equal(feedViewOf(feedOf({ items: [] })).empty, true);
});

test('chips: All 6, Alerts 5, News 0, Reports 1, then NVDA, AMD, CRWV, SPY, QQQ, INTC; a filter on a symbol no longer held reads All', () => {
  const v = feedViewOf(feedOf());
  assert.deepEqual(v.chips.map(c => [c.id, c.label, c.count, c.on]), [
    ['all', 'All', 6, true], ['alerts', 'Alerts', 5, false], ['news', 'News', 0, false], ['reports', 'Reports', 1, false],
    ['sym:NVDA', 'NVDA', 1, false], ['sym:AMD', 'AMD', 1, false], ['sym:CRWV', 'CRWV', 1, false],
    ['sym:SPY', 'SPY', 1, false], ['sym:QQQ', 'QQQ', 1, false], ['sym:INTC', 'INTC', 1, false],
  ]);
  assert.deepEqual(withTable(ZH, () => feedViewOf(feedOf()).chips.slice(0, 4).map(c => c.label)), ['全部', '提醒', '新闻', '报告']);
  const spy = feedViewOf(feedOf({ filter: 'sym:SPY' }));
  assert.deepEqual(cards(spy).map(c => c.id), ['p-1']);
  assert.equal(spy.chips.find(c => c.id === 'sym:SPY').on, true);
  assert.deepEqual(cards(feedViewOf(feedOf({ filter: 'reports' }))).map(c => c.id), ['report:idea-screening:2026-10-30']);
  assert.equal(cards(feedViewOf(feedOf({ filter: 'alerts' }))).length, 5);
  const gone = feedViewOf(feedOf({ filter: 'sym:TSLA' }));
  assert.equal(gone.chips[0].on, true);
  assert.equal(cards(gone).length, 6);
});

test('days: Mon Nov 2 then Fri Oct 30; 11月2日 周一 then 10月30日 周五 under ZH', () => {
  const v = feedViewOf(feedOf());
  assert.deepEqual(v.days.map(d => d.head), ['Mon Nov 2', 'Fri Oct 30']);
  assert.deepEqual(v.days.map(d => d.cards.map(c => c.id)), [['p-3', 'p-2', 'a-7', 'p-1'], ['p-0', 'report:idea-screening:2026-10-30']]);
  assert.deepEqual(withTable(ZH, () => feedViewOf(feedOf()).days.map(d => d.head)), ['11月2日 周一', '10月30日 周五']);
});

test('an alert card', () => {
  const c = cardOf(item('p-3'));
  assert.equal(c.kind, 'alert');
  assert.equal(c.id, 'p-3');
  assert.equal(c.kindWord, 'Alert');
  assert.equal(c.time, '09:58 ET');
  assert.equal(c.unseen, false);
  assert.deepEqual(c.went, [{ text: 'Sent to iMessage', tone: 'dim' }]);
  assert.equal(c.rows.length, 1);
  const r = c.rows[0];
  assert.equal(r.symbol, 'NVDA');
  assert.equal(r.href, '#/markets/stock:NVDA');
  assert.deepEqual(r.move, { text: MINUS + '5.11%', dir: 'down' });
  assert.equal(r.mark, null);
  assert.equal(r.price, '138.52');
  assert.equal(r.session, null);
  assert.equal(r.went, null);
  assert.equal(r.cause, null);
  assert.equal(c.checking, false);
  assert.equal(c.outcome, null);
  assert.equal(c.headline, 'AI 交易整体降杠杆 <b>芯片股</b> 板块同跌');
  assert.equal(c.basis, '媒体解读 · 公司没发公告');
  assert.deepEqual(c.readThrough, { chip: 'Read-through · AMD, AVGO', logic: 'One leverage unwind, not company news.', verdict: 'Peers fell with it' });
  assert.deepEqual(c.charts, [{ label: 'NVDA chart', href: '#/markets/stock:NVDA' }]);
  assert.equal(c.folded, null);
  assert.equal(c.ask, false);
  assert.equal(cardOf(item('p-3'), { ask: true, unseen: true, open: true }).ask, true);
  const z = withTable(ZH, () => cardOf(item('p-3')));
  assert.equal(z.kindWord, '提醒');
  assert.deepEqual(z.went, [{ text: '已发到 iMessage', tone: 'dim' }]);
  assert.equal(z.readThrough.chip, '推演 · AMD、AVGO');
  assert.deepEqual(z.charts, [{ label: 'NVDA 走势', href: '#/markets/stock:NVDA' }]);
  const none = cardOf({ ...item('p-3'), direction: { peers: [], verdict: 'v', logic: 'l' } });
  assert.equal(none.readThrough.chip, 'Read-through · No direction');
  assert.equal(withTable(ZH, () => cardOf({ ...item('p-3'), direction: { peers: [], verdict: 'v', logic: 'l' } }).readThrough.chip), '推演 · 没有方向');
  assert.equal(cardOf(item('p-1')).readThrough, null);
});

test('pending: gravit is checking why, no headline', () => {
  const c = cardOf(item('p-2'));
  assert.equal(c.checking, true);
  assert.equal(c.headline, null);
  assert.equal(c.outcome, null);
  assert.deepEqual(c.went, [{ text: 'Sending', tone: 'dim' }], 'pending: no "no reason"');
  assert.equal(withTable(ZH, () => cardOf(item('p-2')).went[0].text), '发送中');
});

test('R6: each outcome\'s word, in both languages; an unknown one the fallback; with a word, no headline, basis or text', () => {
  const words = [
    ['no-text', "gravit's check ended without an answer", 'gravit 查完了，但没有写下回答'],
    ['timed-out', "gravit couldn't check this one in time", 'gravit 没能及时查完这一条'],
    ['refused', "gravit's check stopped at the desk's fence", 'gravit 的检查碰到值守台的边界，已停下'],
    ['cancelled', "gravit's check of this one was cancelled", 'gravit 对这一条的检查被取消了'],
    ['failed', "gravit's check of this one failed", 'gravit 查这一条时出错了'],
    ['restart', "a restart cut gravit's check of this one", '一次重启打断了 gravit 对这一条的检查'],
    ['later', "gravit couldn't check this one", 'gravit 没能查这一条'],
  ];
  for (const [outcome, en, zh] of words) {
    const it = outcome === 'timed-out' ? item('p-0') : { ...item('p-3'), reason: feedReason({ outcome }) };
    const c = cardOf(it);
    assert.equal(c.outcome, en, outcome);
    assert.equal(outcomeWordOf(it.reason), en);
    assert.equal(withTable(ZH, () => cardOf(it).outcome), zh, outcome);
    assert.equal(c.headline, null);
    assert.equal(c.basis, null);
    assert.equal(c.more.text, null);
    assert.equal(c.checking, false);
  }
  assert.equal(outcomeWordOf(feedReason()), null);
  const p0 = cardOf(item('p-0'));
  assert.equal(p0.more.session, '#/history/desk-s1');
  assert.equal(p0.more.pages, '4 pages read');
  assert.deepEqual(p0.more.rules, ['Rule: watch-intc · ±5% move']);
});

test('More: the text, the read-through, the rule line, pages read and the session', () => {
  const c = cardOf(item('p-3'), { open: true });
  assert.equal(c.open, true);
  assert.equal(c.more.text, 'Chip names fell together.\n<script>alert(1)</script>\nNo company filing.');
  assert.deepEqual(c.more.rules, ['Rule: watch-nvda · ±5% move']);
  assert.equal(c.more.pages, '13 pages read');
  assert.equal(c.more.session, '#/history/desk-s9');
  assert.equal(c.more.cut, null);
  assert.equal(withTable(ZH, () => cardOf(item('p-3')).more.pages), '已读 13 个网页');
  assert.equal(withTable(ZH, () => cardOf(item('p-3')).more.rules[0]), '规则：watch-nvda · ±5% 涨跌');
  const cut = cardOf({ ...item('p-3'), reason: feedReason({ cut: true }) });
  assert.equal(cut.more.cut, 'This reply was cut at 2,000 characters; the whole of it is in its session.');
  assert.equal(cardOf({ ...item('p-3'), reason: feedReason({ cut: true, outcome: 'failed' }) }).more.cut, null, 'cut words only for ended');
  assert.equal(cardOf({ ...item('p-3'), reason: feedReason({ pages: 1 }) }).more.pages, '1 page read');
  assert.equal(cardOf({ ...item('p-3'), reason: feedReason({ pages: 0 }) }).more.pages, null);
  assert.equal(cardOf({ ...item('p-3'), reason: feedReason({ sessionId: 'a b/c' }) }).more.session, '#/history/a%20b%2Fc');
  const gap = { ...item('p-3'), alerts: [feedRow({ kind: 'gap', label: 'gap-spy', threshold: 3, symbol: 'SPY' })] };
  assert.deepEqual(ruleLinesOf(gap), ['Rule: gap-spy · ±3% gap']);
  const level = { ...item('p-3'), alerts: [feedRow({ kind: 'level', label: 'stop', threshold: 170, movePct: null })] };
  assert.deepEqual(ruleLinesOf(level), []);
  assert.equal(cardOf(level).rows[0].mark, 'stop 170');
  assert.equal(cardOf(level).rows[0].move, null);
  const filing = { ...item('p-3'), alerts: [feedRow({ kind: 'filing', label: '8-K', threshold: null, movePct: null })] };
  assert.equal(cardOf(filing).rows[0].mark, '8-K');
  assert.deepEqual(ruleLinesOf(filing), []);
  const bare = { ...item('p-3'), alerts: [feedRow({ threshold: null })] };
  assert.deepEqual(ruleLinesOf(bare), ['Rule: watch-nvda']);
  const twice = { ...item('p-3'), alerts: [feedRow(), feedRow({ id: 'a-2', symbol: 'AMD' })] };
  assert.deepEqual(ruleLinesOf(twice), ['Rule: watch-nvda · ±5% move'], 'one line per distinct rule');
  assert.deepEqual(ruleLinesOf(item('report:idea-screening:2026-10-30')), []);
});

test('a pass of several: a row each with its cause, price and Pre-market; the head word shared', () => {
  const c = cardOf(item('p-1'));
  assert.deepEqual(c.went, [{ text: 'Sent to Telegram', tone: 'dim' }]);
  assert.deepEqual(c.rows.map(r => [r.symbol, r.move.text, r.price, r.session, r.cause, r.went]), [
    ['SPY', MINUS + '1.53%', '704.93', 'Pre-market', 'Tariff headline', null],
    ['QQQ', MINUS + '2.98%', '625.79', 'Pre-market', 'Tech selloff', null],
  ]);
  assert.deepEqual(c.more.rules, ['Rule: watch-spy · ±1.5% move', 'Rule: watch-qqq · ±2.5% move']);
  assert.deepEqual(c.charts.map(x => x.label), ['SPY chart', 'QQQ chart']);
  assert.equal(withTable(ZH, () => cardOf(item('p-1')).rows[0].session), '盘前');
  const split = { ...item('p-1'), alerts: [item('p-1').alerts[0], { ...item('p-1').alerts[1], delivery: 'undelivered', network: null }] };
  const s = cardOf(split);
  assert.deepEqual(s.went, []);
  assert.deepEqual(s.rows.map(r => r.went), [{ text: 'Sent to Telegram', tone: 'dim' }, { text: 'Undelivered', tone: 'warn' }]);
});

test('a lone held alert: Held back: cooldown and no reason', () => {
  const c = cardOf(item('a-7'));
  assert.deepEqual(c.went, [{ text: 'Held back: cooldown', tone: 'held' }, { text: 'no reason', tone: 'warn' }]);
  assert.equal(c.headline, null);
  assert.equal(c.outcome, null);
  assert.equal(c.checking, false);
  assert.deepEqual(wentOf({ delivery: 'held' }), { text: 'Held back', tone: 'held' });
  assert.deepEqual(withTable(ZH, () => cardOf(item('a-7')).went), [{ text: '已拦下：冷却中', tone: 'held' }, { text: '无原因', tone: 'warn' }]);
  assert.deepEqual(wentOf({ delivery: 'queued' }), { text: 'Queued', tone: 'held' });
  assert.deepEqual(wentOf({ delivery: 'sent', network: null }), { text: 'Sent', tone: 'dim' });
  assert.deepEqual(wentOf({ delivery: 'sent', network: 'slack' }), { text: 'Sent to Slack', tone: 'dim' });
  assert.deepEqual(wentOf({ delivery: 'pending' }), { text: 'Sending', tone: 'dim' });
  assert.deepEqual(wentOf({ delivery: 'undelivered' }), { text: 'Undelivered', tone: 'warn' });
  assert.deepEqual(withTable(ZH, () => wentOf({ delivery: 'queued' })), { text: '排队待发', tone: 'held' });
});

test('the fold line', () => {
  assert.equal(cardOf(item('p-1')).folded, '3 more alerts that day, the last at 09:30 ET');
  assert.equal(cardOf({ ...item('p-1'), folded: { count: 1, lastT: '2026-11-02T14:30:00.000Z', lastPrice: null } }).folded, '1 more alert that day, at 09:30 ET');
  assert.equal(withTable(ZH, () => cardOf(item('p-1')).folded), '当天另有 3 条提醒，最后一条在 09:30 ET');
});

test('a report card', () => {
  const c = cardOf(item('report:idea-screening:2026-10-30'), { open: true });
  assert.equal(c.kind, 'report');
  assert.equal(c.kindWord, 'Report');
  assert.equal(c.time, '13:30 ET');
  assert.equal(c.name, 'Idea screening');
  assert.equal(c.runs, '3 runs that day');
  assert.equal(c.headline, '1 idea: long AMD');
  assert.equal(c.body, '## Ideas\n- long AMD\n<script>alert(2)</script>');
  assert.deepEqual(c.earlier, [{ time: '10:00 ET', headline: '2 ideas' }, { time: '09:30 ET', headline: '1 idea' }]);
  assert.equal(c.open, true);
  assert.equal(c.ask, false);
  assert.equal(c.sources.rows.length, 1);
  assert.equal(cardOf({ ...item('report:idea-screening:2026-10-30'), earlier: [] }).runs, '1 run that day');
  const z = withTable(ZH, () => cardOf(item('report:idea-screening:2026-10-30')));
  assert.equal(z.kindWord, '报告');
  assert.equal(z.runs, '当天运行 3 次');
});

test('sources: three rows, then More sources (2); open, all five and Fewer sources', () => {
  const sources = feedReason().sources.map((s, i) => (i === 0 ? { ...s, time: '11-02 09:40 ET' } : s));
  const shut = sourceRowsOf(sources);
  assert.equal(shut.rows.length, 3);
  assert.deepEqual(shut.more, { label: 'More sources (2)', expanded: false });
  const r1 = shut.rows[0];
  assert.equal(r1.href, 'https://www.cnbctv18.com/a');
  assert.equal(r1.host, 'cnbctv18.com');
  assert.equal(r1.meta, 'CNBC TV18 · 11-02 09:40 ET');
  assert.equal(r1.title, 'Nvidia slides with chip peers');
  assert.equal(r1.label, 'Open the original: Nvidia slides with chip peers');
  assert.deepEqual(r1.picture, { src: '/data/desk/media/' + PIC_A, index: 0, label: 'Open the picture: Nvidia slides with chip peers', alt: 'Nvidia slides with chip peers' });
  const r2 = shut.rows[1];
  assert.equal(r2.href, 'https://www.stcn.com/b');
  assert.equal(r2.host, 'www.stcn.com');
  assert.equal(r2.meta, '证券时报');
  assert.equal(r2.title, '');
  assert.equal(r2.picture, null);
  assert.equal(shut.rows[2].href, null, '21世纪经济报道 has no link');
  assert.equal(shut.rows[2].host, null);
  const open = sourceRowsOf(sources, { open: true });
  assert.equal(open.rows.length, 5);
  assert.deepEqual(open.more, { label: 'Fewer sources', expanded: true });
  assert.deepEqual(open.rows[3].picture, { src: '/data/desk/media/' + PIC_B, index: 1, label: 'Open the picture: Why Nvidia fell today', alt: 'Why Nvidia fell today' });
  assert.equal(open.rows[4].meta, 'desk_quotes');
  assert.equal(sourceRowsOf(sources.slice(0, 3)).more, null);
  assert.deepEqual(sourceRowsOf(undefined), { rows: [], more: null });
  const z = withTable(ZH, () => sourceRowsOf(sources));
  assert.equal(z.more.label, '另有 2 个来源');
  assert.equal(z.rows[0].picture.label, '打开配图：Nvidia slides with chip peers');
  assert.equal(withTable(ZH, () => sourceRowsOf(sources, { open: true }).more.label), '收起来源');
  const c = cardOf(item('p-3'), { sourcesOpen: true });
  assert.equal(c.sources.rows.length, 5);
});

test('Review Focus 5: a link that is not http(s), or a picture that is not 32 hex, is text', () => {
  const links = ['javascript:alert(1)', 'data:text/html,x', '//evil.example', 'evil', 'ftp://x.example/a'];
  const pictures = ['../x', 'https://evil.example/p.png', PIC_A.slice(1), PIC_A.toUpperCase()];
  for (const url of links) {
    const { rows } = sourceRowsOf([{ outlet: 'X', url, title: 'T' }]);
    assert.equal(rows[0].href, null, url);
    assert.equal(rows[0].picture, null);
  }
  for (const picture of pictures) {
    const { rows } = sourceRowsOf([{ outlet: 'X', url: 'https://ok.example/a', picture }]);
    assert.equal(rows[0].picture, null, picture);
  }
});

test('the pill', () => {
  const two = { arrived: [item('p-3'), item('p-2')], items: FEED_ITEMS().slice(2) };
  assert.equal(feedViewOf(feedOf(two)).pill, '2 new · NVDA ' + MINUS + '5.11%');
  const post = { ...item('p-3'), alerts: [feedRow({ session: 'post' })] };
  assert.equal(feedViewOf(feedOf({ ...two, arrived: [post, item('p-2')] })).pill, '2 new · NVDA ' + MINUS + '5.11% After hours');
  assert.equal(withTable(ZH, () => feedViewOf(feedOf(two)).pill), '2 条新动态 · NVDA ' + MINUS + '5.11%');
  assert.equal(feedViewOf(feedOf({ arrived: [item('report:idea-screening:2026-10-30')] })).pill, '1 new');
  assert.equal(feedViewOf(feedOf()).pill, null);
});

test('the badge counts unseen cards against the visit\'s mark on the Feed, feedSeen elsewhere, plus the arrivals; none with no mark', () => {
  const mark = '2026-11-02T14:45:00.000Z';   // p-3 and p-2 updated after it
  assert.equal(feedBadgeOf(feedOf({ mark })), 2);
  assert.equal(feedBadgeOf(feedOf({ mark, arrived: [item('p-3')] })), 3);
  assert.equal(feedBadgeOf(feedOf({ mark, cleared: { 'p-3': '2026-11-02T15:01:30.000Z' } })), 1);
  assert.equal(feedBadgeOf(feedOf({ mark: null }), { onFeed: false, seen: mark }), 2);
  assert.equal(feedBadgeOf(feedOf({ mark }), { onFeed: false, seen: null }), 0);
  assert.equal(feedBadgeOf(feedOf({ mark: null })), 0);
  assert.equal(feedBadgeOf(feedOf({ mark: null, arrived: [item('p-3')] })), 0);
  const v = feedViewOf(feedOf({ mark }));
  assert.deepEqual(cards(v).filter(c => c.unseen).map(c => c.id), ['p-3', 'p-2']);
  assert.deepEqual(cards(feedViewOf(feedOf({ mark: null }), { onFeed: false, seen: mark })).filter(c => c.unseen).map(c => c.id), ['p-3', 'p-2']);
});

test('moves: −5.11%, +1.53%, 0.00% for −0.001, null for no number', () => {
  assert.deepEqual(moveTextOf(-5.11), { text: MINUS + '5.11%', dir: 'down' });
  assert.deepEqual(moveTextOf(1.53), { text: '+1.53%', dir: 'up' });
  assert.deepEqual(moveTextOf(-0.001), { text: '0.00%', dir: 'up' });
  assert.equal(moveTextOf(null), null);
  assert.equal(moveTextOf(NaN), null);
  assert.equal(moveTextOf('1'), null);
});

test('market links: us and cn, else none', () => {
  assert.equal(marketHrefOf('us', 'NVDA'), '#/markets/stock:NVDA');
  assert.equal(marketHrefOf('cn', '600519'), '#/markets/cn:600519');
  assert.equal(marketHrefOf('hk', '0700'), null);
  assert.equal(marketHrefOf('us', ''), null);
  assert.equal(cardOf({ ...item('p-3'), alerts: [feedRow({ market: 'hk', symbol: '0700' })] }).charts.length, 0);
});

test('the Earlier key: while more and items; busy while it reads; its failure said', () => {
  assert.equal(feedViewOf(feedOf()).earlier, null);
  assert.equal(feedViewOf(feedOf({ more: true, items: [] })).earlier, null);
  assert.deepEqual(feedViewOf(feedOf({ more: true })).earlier, { busy: false, failure: null });
  assert.deepEqual(feedViewOf(feedOf({ more: true, earlier: { status: 'loading', message: null } })).earlier, { busy: true, failure: null });
  assert.deepEqual(feedViewOf(feedOf({ more: true, earlier: { status: 'error', message: 'socket hang up' } })).earlier, { busy: false, failure: 'socket hang up' });
});

test('an alert card with no alert rows has no undefined where it went', () => {
  const c = cardOf({ kind: 'alert', id: 'e-0', t: '2026-11-02T14:58:00.000Z', alerts: [], pending: false });
  assert.deepEqual(c.went, [{ text: 'no reason', tone: 'warn' }]);
  assert.deepEqual(c.rows, []);
});

test('quoteLineOf: one line per item, the same bytes in either language, no headline for a pending card', () => {
  const expect = new Map([
    ['p-3', '> NVDA {M}5.11% · 09:58 ET · AI 交易整体降杠杆 <b>芯片股</b> 板块同跌'],
    ['p-1', '> SPY {M}1.53%, QQQ {M}2.98% · 09:05 ET · Index futures slipped'],
    ['p-2', '> AMD {M}7.51% · 09:50 ET'],
    ['report:idea-screening:2026-10-30', '> Idea screening · 13:30 ET · 1 idea: long AMD'],
  ].map(([id, line]) => [id, line.replaceAll('{M}', MINUS)]));
  for (const [id, line] of expect) {
    assert.equal(quoteLineOf(item(id)), line, id);
    assert.equal(withTable(ZH, () => quoteLineOf(item(id))), line, `${id} in Chinese`);
  }
});

test('quoteLineOf: a break or a leading > in the headline stays on one line; 300 characters give exactly 200 ending in an ellipsis', () => {
  const odd = feedAlert({ reason: feedReason({ headline: '> first\n second' }) });
  assert.equal(quoteLineOf(odd), `> NVDA ${MINUS}5.11% · 09:58 ET · > first second`);
  const long = quoteLineOf(feedAlert({ reason: feedReason({ headline: 'x'.repeat(300) }) }));
  assert.equal(long.length, QUOTE_MAX);
  assert.ok(long.endsWith('…'));
  assert.doesNotMatch(long, /[\r\n]/);
  // final review: the cut never splits a character written as two UTF-16 units (an emoji), whichever unit it falls on
  for (const pad of ['', 'x']) {
    const astral = quoteLineOf(feedAlert({ reason: feedReason({ headline: pad + '😀'.repeat(150) }) }));
    assert.ok(astral.isWellFormed(), `no lone half (pad ${pad.length})`);
    assert.ok(astral.length <= QUOTE_MAX);
    assert.ok(astral.endsWith('😀…'));
  }
});

// ---- the news card (followed-news plan 4 Task 11, the approved boards FeedNews, FeedNews-zh, FeedNews-states)

const news = id => NEWS_ITEMS().find(it => it.id === id);
const NVDA_HEADLINE = '发生了什么：据路透报道，美国 SEC 正调查英伟达的会计处理；SEC 与英伟达均未置评，调查范围尚不清楚。';

test("a news card: its kind, time, delivery word, first line's parts, line, sources with ET times and the brief's headline", () => {
  const c = cardOf(news('news:s-nvda'));
  assert.equal(c.kind, 'news');
  assert.equal(c.id, 'news:s-nvda');
  assert.equal(c.kindWord, 'News');
  assert.equal(c.time, '14:13 ET');
  assert.equal(c.unseen, false);
  assert.deepEqual(c.went, [{ text: 'Sent to iMessage', tone: 'dim' }]);
  assert.equal(c.symbol, 'NVDA');
  assert.equal(c.href, '#/markets/stock:NVDA');
  assert.equal(c.head, '监管与诉讼 · 媒体报道');
  assert.equal(c.unjudged, false);
  assert.equal(c.price, '132.61', "the price at the push, at the row's end");
  assert.equal(c.line, '据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理');
  assert.equal(c.late, 'pushed 11 minutes after it was published');
  assert.equal(c.briefing, false);
  assert.equal(c.outcome, null);
  assert.equal(c.headline, NVDA_HEADLINE);
  assert.deepEqual(c.sources.rows.map(r => r.meta), ['Benzinga · 14:02 ET', '财联社 · 14:03 ET', '富途 · 14:04 ET']);
  assert.equal(c.sources.rows[0].href, 'https://www.benzinga.com/news/26/10/nvidia-sec');
  assert.equal(c.sources.rows[0].host, 'benzinga.com');
  assert.equal(c.sources.rows[0].title, 'Nvidia faces SEC probe over accounting, Reuters says');
  assert.equal(c.sources.rows[1].href, null);
  assert.deepEqual(c.sources.more, { label: 'More sources (1)', expanded: false });
  assert.equal(cardOf(news('news:s-nvda'), { sourcesOpen: true }).sources.rows[3].meta, '富途 · 15:31 ET');
  assert.deepEqual(c.charts, [{ label: 'NVDA chart', href: '#/markets/stock:NVDA' }]);
  assert.equal(c.open, false);
  assert.equal(c.ask, false);
  assert.equal(cardOf(news('news:s-nvda'), { ask: true, unseen: true }).unseen, true);
  const z = withTable(ZH, () => cardOf(news('news:s-nvda')));
  assert.equal(z.kindWord, '新闻');
  assert.deepEqual(z.went, [{ text: '已发到 iMessage', tone: 'dim' }]);
  assert.equal(z.late, '发布 11 分钟后推送');
  assert.deepEqual(z.charts, [{ label: 'NVDA 走势', href: '#/markets/stock:NVDA' }]);
  assert.deepEqual(z.sources.more, { label: '另有 1 个来源', expanded: false });
  assert.equal(z.head, '监管与诉讼 · 媒体报道', "the wire's words as written");
  assert.equal(cardOf(feedNews({ news: newsStory({ late: 1 }) })).late, 'pushed 1 minute after it was published');
  for (const late of [undefined, 0, -3, NaN, '11']) assert.equal(cardOf(feedNews({ news: newsStory({ late }) })).late, null, String(late));
});

test('an update folds into the card with its own word', () => {
  assert.deepEqual(cardOf(news('news:s-nvda')).updates, [{ time: '15:31 ET', line: '英伟达回应：尚未收到 SEC 的正式通知（公司声明）', went: { text: 'Held back: cap', tone: 'held' } }]);
  const updates = [
    { id: 'u-1', t: '2026-10-30T19:31:00.000Z', line: 'sent one', delivery: 'sent' },
    { id: 'u-2', t: '2026-10-30T20:02:00.000Z', line: 'past the day\'s three', delivery: 'held', held: 'updates' },
    { id: 'u-3', t: '2026-10-30T20:40:00.000Z', line: 'never left', delivery: 'undelivered' },
  ];
  const c = cardOf(feedNews({ news: newsStory({ updates }) }));
  assert.deepEqual(c.updates, [
    { time: '15:31 ET', line: 'sent one', went: { text: 'Sent', tone: 'dim' } },
    { time: '16:02 ET', line: 'past the day\'s three', went: { text: 'Held back: past 3 updates today', tone: 'held' } },
    { time: '16:40 ET', line: 'never left', went: { text: 'Undelivered', tone: 'warn' } },
  ]);
  assert.deepEqual(withTable(ZH, () => cardOf(feedNews({ news: newsStory({ updates }) })).updates.map(u => u.went.text)), ['已发送', '已拦下：今日更新已满 3 条', '未送达']);
  assert.deepEqual(cardOf(news('news:s-openai')).updates, []);
  assert.deepEqual(cardOf(feedNews({ news: newsStory({ updates: 'x' }) })).updates, [], 'a wire with no list draws none');
});

test("an update sent says where, as the push row does; one the step held went nowhere", () => {
  const updates = [
    { id: 'u-1', t: '2026-10-30T19:31:00.000Z', line: 'L1', delivery: 'sent', network: 'imessage' },
    { id: 'u-2', t: '2026-10-30T19:40:00.000Z', line: 'L2', delivery: 'sent', network: 'telegram' },
    { id: 'u-3', t: '2026-10-30T19:50:00.000Z', line: 'L3', delivery: 'held', held: 'quiet', network: null },
  ];
  assert.deepEqual(cardOf(feedNews({ news: newsStory({ updates }) })).updates.map(u => u.went),
    [{ text: 'Sent to iMessage', tone: 'dim' }, { text: 'Sent to Telegram', tone: 'dim' }, { text: 'Held back: quiet hours', tone: 'held' }]);
  assert.deepEqual(withTable(ZH, () => cardOf(feedNews({ news: newsStory({ updates }) })).updates.map(u => u.went.text)), ['已发到 iMessage', '已发到 Telegram', '已拦下：静默时段']);
});

test('a news push queued, muted, paused or still sending says so, never no reason', () => {
  const cases = [
    [{ delivery: 'queued', network: null }, { text: 'Queued', tone: 'held' }],
    [{ delivery: 'held', held: 'muted', network: null }, { text: 'Held back: muted', tone: 'held' }],
    [{ delivery: 'held', held: 'off', network: null }, { text: 'Held back: paused', tone: 'held' }],
    [{ delivery: 'pending', network: null }, { text: 'Sending', tone: 'dim' }],
  ];
  for (const [row, word] of cases) {
    const c = cardOf(feedNews({ alerts: [newsRow(row)], reason: undefined }));
    assert.deepEqual(c.went, [word], row.delivery);
    assert.equal(c.outcome, null, `${row.delivery}: no brief promised, no word`);
  }
  assert.deepEqual(withTable(ZH, () => cardOf(feedNews({ alerts: [newsRow({ delivery: 'held', held: 'muted', network: null })], reason: undefined })).went), [{ text: '已拦下：静音', tone: 'held' }]);
});

test("a promised brief that never came: past pending with no record, the card says it did not come - when the phone got the promise", () => {
  const promised = over => cardOf(feedNews({ alerts: [newsRow({ promised: true, ...over })], reason: undefined }));
  assert.equal(promised().outcome, "gravit's brief did not come", 'sent, the 30 minutes past, no brief');
  assert.equal(promised({ delivery: 'queued', network: null }).outcome, "gravit's brief did not come", 'queued: it reaches the phone later, a brief never');
  assert.equal(withTable(ZH, () => promised().outcome), 'gravit 的简报没写成');
  assert.equal(cardOf(feedNews({ alerts: [newsRow({ promised: true })], reason: undefined, pending: true })).outcome, null, 'still pending: being written');
  assert.equal(cardOf(feedNews({ alerts: [newsRow()], reason: undefined })).outcome, null, 'none promised');
  // only sent (past pending) or queued: never still sending past the 30 minutes, held or undelivered - the phone never got it
  assert.equal(promised({ delivery: 'pending', network: null }).outcome, null, 'Sending past 30 minutes: nothing');
  assert.equal(promised({ delivery: 'pending', network: null }).went[0].text, 'Sending');
  assert.equal(promised({ delivery: 'undelivered', network: null }).outcome, null);
  assert.equal(promised({ delivery: 'held', held: 'quiet', network: null }).outcome, null);
  assert.equal(promised({ delivery: 'later', network: null }).outcome, null, 'a word it does not know: nothing');
  // a push a crash left unsent, replayed without its promise: the wire says no promise, so nothing is said of a brief
  assert.equal(cardOf(feedNews({ alerts: [newsRow()], reason: undefined })).outcome, null);
  // a promised push with its brief: the brief's
  assert.equal(cardOf(news('news:s-nvda')).outcome, null);
  assert.equal(cardOf(news('news:s-nvda')).headline, NVDA_HEADLINE);
});

test('a brief being written, a brief that did not come, and none promised', () => {
  const writing = cardOf(news('news:s-tencent'));
  assert.equal(writing.briefing, true);
  assert.equal(writing.headline, null);
  assert.equal(writing.outcome, null);
  assert.deepEqual(writing.went, [{ text: 'Sent to iMessage', tone: 'dim' }], 'no "no reason" while it is written');
  assert.equal(writing.href, null, "a Hong Kong follow's id: no market link");
  assert.deepEqual(writing.charts, []);
  assert.equal(writing.price, null);
  for (const outcome of ['timed-out', 'refused', 'no-text', 'cancelled', 'failed', 'later']) {
    const c = cardOf(feedNews({ reason: newsBrief({ outcome, headline: 'the lane\'s line' }) }));
    assert.equal(c.outcome, "gravit's brief did not come", outcome);
    assert.equal(withTable(ZH, () => cardOf(feedNews({ reason: newsBrief({ outcome }) })).outcome), 'gravit 的简报没写成', outcome);
    assert.equal(c.headline, null);
    assert.equal(c.briefing, false);
    assert.equal(c.more.text, null);
    assert.equal(c.more.invite, null);
    assert.equal(c.more.sources, null);
  }
  assert.equal(cardOf(news('news:s-openai-late')).outcome, "gravit's brief did not come");
  assert.equal(cardOf(news('news:s-openai-late'), { open: true }).more.session, '#/history/desk-brief-late');
  for (const id of ['news:s-market', 'news:s-nvda-raw', 'news:s-nvda-lost']) {
    const c = cardOf(news(id));
    assert.equal(c.briefing, false, id);
    assert.equal(c.outcome, null, id);
    assert.equal(c.headline, null, id);
  }
  assert.equal(withTable(ZH, () => cardOf(news('news:s-tencent'))).briefing, true);
  // pending wins over a reason, as an alert card's checking does
  assert.equal(cardOf(feedNews({ pending: true })).headline, null);
});

test('held for quiet hours, not judged by gravit, pushed 14 minutes after it was published', () => {
  const quiet = cardOf(news('news:s-market'));
  assert.deepEqual(quiet.went, [{ text: 'Held back: quiet hours', tone: 'held' }]);
  assert.deepEqual(withTable(ZH, () => cardOf(news('news:s-market')).went), [{ text: '已拦下：静默时段', tone: 'held' }]);
  assert.deepEqual(wentOf({ delivery: 'held', held: 'quiet' }), { text: 'Held back: quiet hours', tone: 'held' });
  // the final review's I3: a quiet hold the morning's catch-up brought reads so, in the sent tone; only a quiet hold does
  assert.deepEqual(wentOf({ delivery: 'held', held: 'quiet', caughtUp: true }), { text: 'Sent in the catch-up', tone: 'dim' });
  assert.deepEqual(withTable(ZH, () => wentOf({ delivery: 'held', held: 'quiet', caughtUp: true })), { text: '已随补发送达', tone: 'dim' });
  assert.deepEqual(wentOf({ delivery: 'held', held: 'cap', caughtUp: true }), { text: 'Held back: cap', tone: 'held' });
  assert.deepEqual(wentOf({ delivery: 'held', held: 'quiet', caughtUp: 'yes' }), { text: 'Held back: quiet hours', tone: 'held' }, 'true alone');
  const caught = cardOf(feedNews({
    alerts: [newsRow({ delivery: 'held', held: 'quiet', network: null, caughtUp: true })],
    news: newsStory({ updates: [{ id: 'n-nvda-2', t: '2026-10-30T19:31:00.000Z', line: 'U', delivery: 'held', held: 'quiet', caughtUp: true }], late: undefined }),
  }));
  assert.deepEqual(caught.went, [{ text: 'Sent in the catch-up', tone: 'dim' }]);
  assert.deepEqual(caught.updates.map(u => u.went), [{ text: 'Sent in the catch-up', tone: 'dim' }]);
  const raw = cardOf(news('news:s-nvda-raw'));
  assert.equal(raw.unjudged, true);
  assert.equal(raw.head, null, 'the chip stands in the place of category · certainty');
  assert.equal(raw.line, 'Nvidia faces SEC probe over accounting, Reuters says');
  assert.equal(raw.late, 'pushed 14 minutes after it was published');
  assert.equal(raw.price, '132.61');
  assert.equal(withTable(ZH, () => cardOf(news('news:s-nvda-raw')).late), '发布 14 分钟后推送');
  assert.equal(cardOf(feedNews({ news: newsStory({ judged: 'no' }) })).unjudged, false, 'judged is false only when the wire says false');
});

test('a push lost to a restart: Undelivered in the warning tone, no sources, no late line, no brief, never no reason', () => {
  const c = cardOf(news('news:s-nvda-lost'));
  assert.deepEqual(c.went, [{ text: 'Undelivered', tone: 'warn' }]);
  assert.deepEqual(c.sources, { rows: [], more: null });
  assert.equal(c.late, null);
  assert.equal(c.price, '132.61');
  assert.equal(c.head, '监管与诉讼 · 媒体报道');
  for (const it of NEWS_ITEMS()) assert.ok(!cardOf(it).went.some(w => w.text === 'no reason'), it.id);
  assert.deepEqual(cardOf(feedNews({ alerts: [] })).went, [], 'no row, no word: never no reason');
});

test('an OpenAI card and a 大盘 card have no chart; the 大盘 chip filters to it', () => {
  const openai = cardOf(news('news:s-openai'));
  assert.equal(openai.symbol, 'OpenAI');
  assert.equal(openai.href, null, "a follow's id is no ticker");
  assert.deepEqual(openai.charts, []);
  assert.equal(openai.price, null);
  assert.equal(openai.head, '财报与指引 · 媒体报道');
  const market = cardOf(news('news:s-market'));
  assert.equal(market.symbol, '大盘');
  assert.equal(market.href, null);
  assert.deepEqual(market.charts, []);
  assert.equal(market.head, '媒体报道', "A19: a market-wide card's head is the certainty alone");
  // the row's market and symbol never make a link: the label is no ticker
  assert.equal(cardOf(feedNews({ alerts: [newsRow({ symbol: 'NVDA' })], news: newsStory({ about: 'market', label: '大盘' }) })).href, null);
  assert.equal(cardOf(feedNews({ news: newsStory({ about: '' }) })).href, null);
  const v = feedViewOf(feedOf({ items: MIXED_ITEMS(), filter: 'sym:大盘' }));
  assert.deepEqual(cards(v).map(c => c.id), ['news:s-market']);
  assert.equal(v.chips.find(c => c.id === 'sym:大盘').on, true);
});

test('the News chip: All 13, Alerts the price cards alone, News 7, Reports 1, then each name in order of appearance', () => {
  const v = feedViewOf(feedOf({ items: MIXED_ITEMS() }));
  assert.deepEqual(v.chips.map(c => [c.id, c.label, c.count]), [
    ['all', 'All', 13], ['alerts', 'Alerts', 5], ['news', 'News', 7], ['reports', 'Reports', 1],
    ['sym:NVDA', 'NVDA', 4], ['sym:AMD', 'AMD', 1], ['sym:CRWV', 'CRWV', 1], ['sym:腾讯控股', '腾讯控股', 1], ['sym:SPY', 'SPY', 1],
    ['sym:QQQ', 'QQQ', 1], ['sym:OpenAI', 'OpenAI', 2], ['sym:大盘', '大盘', 1], ['sym:INTC', 'INTC', 1],
  ]);
  const shownBy = filter => cards(feedViewOf(feedOf({ items: MIXED_ITEMS(), filter }))).map(c => c.id);
  assert.deepEqual(shownBy('news'), NEWS_ITEMS().map(it => it.id));
  assert.deepEqual(shownBy('alerts'), ['p-3', 'p-2', 'a-7', 'p-1', 'p-0']);
  assert.deepEqual(shownBy('reports'), ['report:idea-screening:2026-10-30']);
  assert.deepEqual(shownBy('sym:NVDA'), ['p-3', 'news:s-nvda', 'news:s-nvda-raw', 'news:s-nvda-lost']);
  assert.equal(feedViewOf(feedOf({ items: MIXED_ITEMS(), filter: 'news' })).chips.find(c => c.id === 'news').on, true);
  assert.deepEqual(cards(feedViewOf(feedOf({ items: MIXED_ITEMS() }))).map(c => c.kind).filter(k => k === 'news').length, 7);
  assert.deepEqual(feedViewOf(feedOf({ items: MIXED_ITEMS() })).days.map(d => d.head),
    ['Mon Nov 2', 'Sun Nov 1', 'Sat Oct 31', 'Fri Oct 30', 'Thu Oct 29', 'Wed Oct 28', 'Tue Oct 27']);
  // a news arrival behind the pill: its count and its name
  assert.equal(feedViewOf(feedOf({ arrived: [news('news:s-tencent')] })).pill, '1 new · 腾讯控股');
});

test("More: the brief's parts after its first line, its own sources as it wrote them before the invitation, Open its session", () => {
  const c = cardOf(news('news:s-openai'), { open: true });
  assert.equal(c.open, true);
  assert.deepEqual(c.more, {
    text: '和你有关：CRWV（算力供应商）；微软（大股东）\n市场反应：美股已收盘。CRWV 休市，收于 75.62；MSFT 休市，收于 478.10',
    sources: { head: '来源：', lines: [{ text: 'WSJ 21:12 ET', href: null }] },
    invite: NEWS_INVITE,
    pages: null, cut: null, session: '#/history/desk-brief',
  });
  // its head from the wire as the brief wrote it, then a source a line: `<outlet> <time> · <title>`, a link only for http(s)
  const nvda = cardOf(news('news:s-nvda'), { open: true });
  assert.deepEqual(nvda.more.sources, { head: '来源：', lines: [{ text: 'Reuters 14:05 ET · SEC probes Nvidia accounting', href: 'https://www.reuters.com/x' }, { text: 'desk_quotes', href: null }] });
  const three = cardOf(feedNews({ reason: newsBrief({ sourcesHead: '**来源**：', sources: [
    { outlet: 'Reuters', time: '14:01 ET', title: 'SEC probes Nvidia', url: 'https://www.reuters.com/a', host: 'reuters.com' },
    { outlet: 'Benzinga', time: '14:02 ET', title: 'Nvidia faces SEC probe', url: 'https://www.benzinga.com/b' },
    { outlet: 'WSJ', time: '14:03 ET' },
    { outlet: 'X', title: 'T', url: 'javascript:alert(1)' },
  ] }) }));
  assert.deepEqual(three.more.sources, { head: '**来源**：', lines: [
    { text: 'Reuters 14:01 ET · SEC probes Nvidia', href: 'https://www.reuters.com/a' },
    { text: 'Benzinga 14:02 ET · Nvidia faces SEC probe', href: 'https://www.benzinga.com/b' },
    { text: 'WSJ 14:03 ET', href: null },
    { text: 'X · T', href: null },
  ] });
  const odd = cardOf(feedNews({ reason: newsBrief({ sourcesHead: undefined, sources: [{ outlet: '', title: 'only a title' }, { outlet: '' }] }) }));
  assert.deepEqual(odd.more.sources, { head: null, lines: [{ text: 'only a title', href: null }] }, 'no head written: the lines alone');
  assert.equal(cardOf(feedNews({ reason: newsBrief({ sources: [] }) })).more.sources, null, 'a head with no source: no block');
  // a brief cut short has lost its invitation: its text whole, the sources after it, the cut's words
  const cut = cardOf(feedNews({ reason: newsBrief({ cut: true, text: '和你有关：NVDA（持仓）\n市场反应：NVDA 13' }) }));
  assert.equal(cut.more.text, '和你有关：NVDA（持仓）\n市场反应：NVDA 13');
  assert.equal(cut.more.invite, null);
  assert.equal(cut.more.cut, 'This reply was cut at 2,000 characters; the whole of it is in its session.');
  // pages read, as an alert's More says them; no rule line for a news row
  assert.equal(cardOf(feedNews({ reason: newsBrief({ pages: 2 }) })).more.pages, '2 pages read');
  assert.equal(withTable(ZH, () => cardOf(feedNews({ reason: newsBrief({ pages: 2 }) })).more.pages), '已读 2 个网页');
  assert.deepEqual(ruleLinesOf(news('news:s-nvda')), []);
  // a card with nothing for More (no brief, no session): no More at all
  for (const id of ['news:s-market', 'news:s-tencent', 'news:s-nvda-raw', 'news:s-nvda-lost']) assert.equal(cardOf(news(id), { open: true }).more, null, id);
  assert.notEqual(cardOf(news('news:s-openai-late')).more, null, 'a brief that did not come: its session');
  // blank lines between the brief's last part and the invitation are not drawn
  assert.equal(cardOf(feedNews({ reason: newsBrief({ text: `和你有关：NVDA\n\n\n${NEWS_INVITE}` }) })).more.text, '和你有关：NVDA');
  // the brief's own words, as written
  assert.equal(cardOf(feedNews({ reason: newsBrief({ headline: '<b>x</b>', text: 'a <i>b</i>\nc' }) })).more.text, 'a <i>b</i>');
  // a second line the reader took for a basis (a first line `NVDA · …`) is the brief's too: More's first line
  const based = cardOf(feedNews({ reason: newsBrief({ basis: '和你有关：NVDA（持仓）', text: `市场反应：NVDA 132.61\n${NEWS_INVITE}` }) }));
  assert.equal(based.more.text, '和你有关：NVDA（持仓）\n市场反应：NVDA 132.61');
  assert.equal(based.more.invite, NEWS_INVITE);
  // a brief of one line and the invitation: More holds its sources and the invitation alone
  const short = cardOf(feedNews({ reason: newsBrief({ text: NEWS_INVITE }) }));
  assert.equal(short.more.text, null);
  assert.equal(short.more.invite, NEWS_INVITE);
});

test('the story\'s sources are the card\'s, its pictures counted across them (A20)', () => {
  const sources = [
    { outlet: 'Benzinga', time: '2026-10-30T18:02:00.000Z', title: 'T1', url: 'https://www.benzinga.com/a', host: 'benzinga.com', picture: PIC_B },
    { outlet: 'Reuters', time: 'soon', title: 'T2', url: 'https://www.reuters.com/b', picture: PIC_A },
  ];
  const c = cardOf(feedNews({ news: newsStory({ sources }), reason: newsBrief({ sources: [{ outlet: 'X', url: 'https://x.example/', picture: PIC_A }] }) }));
  assert.deepEqual(c.sources.rows.map(r => [r.meta, r.picture?.index, r.picture?.src]), [
    ['Benzinga · 14:02 ET', 0, '/data/desk/media/' + PIC_B], ['Reuters', 1, '/data/desk/media/' + PIC_A],
  ]);
});

test('quoteLineOf for a news card', () => {
  const openai = '> OpenAI · 21:14 ET · 据华尔街日报，OpenAI 11 月年化营收约 500 亿美元，与 9 月持平，比内部目标低约 20%';
  assert.equal(quoteLineOf(news('news:s-openai')), openai);
  assert.equal(withTable(ZH, () => quoteLineOf(news('news:s-openai'))), openai);
  assert.equal(quoteLineOf(news('news:s-market')), '> 大盘 · 15:21 ET · 伊朗方面称，伊斯兰革命卫队打击了巴林境内的美军基地');
  assert.equal(quoteLineOf(news('news:s-tencent')), '> 腾讯控股 · 09:32 ET · 腾讯控股公布第三季度业绩，营收同比增长 15%', 'the line, written or not');
  assert.equal(quoteLineOf(feedNews({ news: newsStory({ line: '> first\n second' }) })), '> NVDA · 14:13 ET · > first second');
  const long = quoteLineOf(feedNews({ news: newsStory({ line: 'x'.repeat(300) }) }));
  assert.equal(long.length, QUOTE_MAX);
  assert.ok(long.endsWith('…'));
});
