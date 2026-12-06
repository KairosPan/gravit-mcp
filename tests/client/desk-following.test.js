// The Desk's Following list (followed-news plan 3 Task 10, spec 2026-12-04 §5.14, the approved mockups): every name the news
// step judges is a row - the follows first with Stop, then the rule's, the holdings' and the levels' with where they come from,
// then market-wide; the sources head counted by state and opened; Stop asked once more; the lines above the rows for the store,
// the Account's holdings, the Market's names and the news ledger, each true in every state the status can be in; the desk off;
// the words in Chinese; and the two orders tied to src/news-wire.ts by reading it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { renderFollowing } from '../../client/js/render/desk-following.js';
import { followingViewOf, sourcesLineOf, SOURCE_ORDER, STATE_ORDER } from '../../client/js/host/follow-view.js';
import { withTable } from '../../client/js/i18n/words.js';
import { ZH } from '../../client/js/i18n/zh.js';
import { deskPageStatus, deskFollows, deskFollow, followingNews, newsSources, FOLLOWING } from './helpers/desk-page.js';
import { DESK_NOW } from './helpers/desk-status.js';

const { OPENAI, TENCENT, ALTMAN, NIKKEI } = FOLLOWING;
// the Following tab under a desk status carrying `news` (none: the desk off, no watch) and a follows read
const at = ({ news = followingNews(), follows = deskFollows({ follows: [OPENAI, TENCENT, ALTMAN, NIKKEI].map(deskFollow) }), status } = {}) => {
  let s = R.nav(emptyState(), { screen: 'desk', id: 'following' });
  const desk = status ?? (news === null ? deskPageStatus({ desk: { enabled: false } }) : deskPageStatus({ news }));
  if (news === null) delete desk.watch;
  s = R.deskLoaded(s, { data: desk, at: DESK_NOW });
  return follows ? R.deskFollowsLoaded(s, { data: follows, at: DESK_NOW }) : s;
};
const draw = s => renderFollowing(s, DESK_NOW);
const view = s => followingViewOf(s.deskPage.follows.data, s.desk.data?.news, s.deskPage, new Date(DESK_NOW).toISOString());
const rowsOf = html => [...html.matchAll(/<article class="dk-rt">([\s\S]*?)<\/article>/g)].map(m => m[1]);
const labelOf = row => row.match(/<strong class="fw-name">(.*?)<\/strong>/)?.[1];
// the stylesheet's rules for a selector, each rule's body (a selector list split at its commas)
const CSS = readFileSync(new URL('../../client/css/app.css', import.meta.url), 'utf8');
const rulesOf = sel => [...CSS.matchAll(/^([^{}\n]+)\{([^}]*)\}/gm)].filter(m => m[1].split(',').map(s => s.trim()).includes(sel)).map(m => m[2]);

test('every name the news step judges is a row: follows first with Stop, then the rule\'s, holdings\' and levels\' with where they come from, then market-wide', () => {
  const html = draw(at());
  const rows = rowsOf(html);
  assert.deepEqual(rows.map(labelOf), ['OpenAI', '腾讯控股', 'Sam Altman', 'Nikkei 225', 'NVDA', 'CRWV', 'INTC', 'SPY', 'AAPL', 'market-wide']);
  // a follow: its label, its listing word, what the status says it is matched by, its last story sent (New York), Stop
  assert.equal(rows[0], '<div class="dk-rt-top"><div class="fw-b"><div class="fw-t"><strong class="fw-name">OpenAI</strong><span class="fd-kind">unlisted</span></div>' +
    '<div class="fw-t"><span class="fw-names">OpenAI · 奥特曼 · Sam Altman · ChatGPT</span></div>' +
    '<div class="fw-last"><span class="fw-time">12-03 21:14</span><span>据华尔街日报，OpenAI 11 月营收增长停滞，低于内部目标约两成</span></div></div>' +
    '<button type="button" class="btn-sm" data-action="dkFollowStop" data-id="f_7c1e04b9" aria-label="Stop following OpenAI">Stop</button></div>');
  assert.match(rows[1], /<strong class="fw-name">腾讯控股<\/strong><span class="fd-kind">HK<\/span>/);
  assert.match(rows[1], /<span class="fw-names">腾讯控股 · 腾讯 · TENCENT · 00700\.HK · 0700\.HK<\/span>/, "the listing's forms, as the status matches them");
  assert.match(rows[1], /<span class="fw-time">—<\/span><\/div>/, 'no story sent: a dash');
  assert.match(rows[2], /<span class="fd-kind">person<\/span>/);
  assert.match(rows[3], /<span class="fd-kind">index<\/span>/);
  // the rule's, the holdings' and the levels': US, no button, where they come from
  assert.match(rows[4], /<strong class="fw-name">NVDA<\/strong><span class="fd-kind">US<\/span>[\s\S]*NVDA · NVIDIA · 英伟达[\s\S]*<span class="fw-time">11-20 14:02<\/span><span>据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理<\/span><\/div><\/div><span class="chip grey">rules\.yml<\/span><\/div>$/);
  assert.match(rows[7], /<span class="chip grey">holdings<\/span><\/div>$/);
  assert.match(rows[8], /<span class="chip grey">levels<\/span><\/div>$/);
  for (const row of rows.slice(4)) assert.doesNotMatch(row, /<button/, 'no button on a name the rule, the holdings or the levels bring');
  // market-wide: on, its last story
  assert.equal(rows[9], '<div class="dk-rt-top"><div class="fw-b"><div class="fw-t"><strong class="fw-name">market-wide</strong><span class="chip up">on</span></div>' +
    '<div class="fw-last"><span class="fw-time">11-21 15:21</span><span>伊朗方面称，伊斯兰革命卫队打击了巴林境内的美军基地</span></div></div></div>');
  const off = rowsOf(draw(at({ news: followingNews({ marketWide: false, marketLast: undefined }) })));
  assert.match(off.at(-1), /<strong class="fw-name">market-wide<\/strong><span class="chip grey">off<\/span><\/div><div class="fw-last"><span class="fw-time">—<\/span><\/div>/);
  // the foot, no add box
  assert.match(html, /<p class="dk-dim">Names are followed from <a href="#\/messages">Messages<\/a>: tell gravit what to follow, and it replies with a card\. Confirm the card and the name appears here\.<\/p><\/div>$/);
});

test("a follow's last is the follows read's (30 days), a book row's the status' (72 hours); confirmedAt is never drawn", () => {
  const news = followingNews();
  news.names[0] = { ...news.names[0], last: { t: '2026-11-30T15:00:00.000Z', line: 'the step had another' } };
  const html = draw(at({ news }));
  assert.match(html, /<span class="fw-time">12-03 21:14<\/span><span>据华尔街日报/, "the follow's from the follows read");
  assert.doesNotMatch(html, /the step had another/);
  assert.doesNotMatch(html, /2026-10-30|10-30|since/i, 'when it was confirmed is not drawn');
});

test('a name both followed and in rules.yml is one row, the follow\'s, and after Stop the rule\'s row stands', () => {
  const NVDA = { id: 'f_5e6f7081', name: 'NVIDIA', kind: 'share', listing: 'US', symbol: 'NVDA', names: ['英伟达', 'Nvidia'] };
  const nvdaFollowed = followingNews();
  nvdaFollowed.names[4] = { ...nvdaFollowed.names[4], from: 'follow', follow: NVDA.id };
  const both = rowsOf(draw(at({ news: nvdaFollowed, follows: deskFollows({ follows: [deskFollow(NVDA)] }) })));
  const nvda = both.filter(r => labelOf(r) === 'NVDA');
  assert.equal(nvda.length, 1, 'one row');
  assert.match(nvda[0], /data-action="dkFollowStop" data-id="f_5e6f7081"/, "the follow's, with Stop");
  assert.match(nvda[0], /NVDA · NVIDIA · 英伟达/, "matched by what the status row says");
  assert.equal(labelOf(both[0]), 'NVDA', 'first, among the follows');
  // Stopped: the follows read lacks it while the step's last poll still names it a follow (A27): the book's row, no button
  const gap = rowsOf(draw(at({ news: nvdaFollowed, follows: deskFollows() })));
  const left = gap.filter(r => labelOf(r) === 'NVDA');
  assert.equal(left.length, 1, 'still a row: the step judges it until its next poll');
  assert.doesNotMatch(left[0], /<button/);
  assert.match(left[0], /<span class="fd-kind">US<\/span>/);
  // the step's next poll: the rule's row, rules.yml
  const after = rowsOf(draw(at({ news: followingNews(), follows: deskFollows() }))).filter(r => labelOf(r) === 'NVDA');
  assert.match(after[0], /<span class="chip grey">rules\.yml<\/span>/);
});

test('a listed name with no Chinese name warns; an unlisted one never does; none while the Market\'s names cannot be read', () => {
  const rows = rowsOf(draw(at()));
  const warned = rows.filter(r => /no Chinese name/.test(r)).map(labelOf);
  assert.deepEqual(warned, ['CRWV', 'SPY', 'AAPL']);
  assert.match(rows[5], /<div class="fw-t"><span class="fw-names">CRWV · CoreWeave<\/span><span class="chip warn"><svg[^>]*>.*?<\/svg>no Chinese name<\/span><\/div>/);
  // an unlisted follow whose status row (wrongly) says so still does not warn: only a listed name's warning is drawn
  const news = followingNews();
  news.names[0] = { ...news.names[0], noChineseName: true };
  news.names[2] = { ...news.names[2], noChineseName: true };
  const v = view(at({ news }));
  assert.equal(v.rows[0].warn, false, 'unlisted');
  assert.equal(v.rows[2].warn, false, 'a person');
  const failed = draw(at({ news: followingNews({ namesError: 'the Market answered 503' }) }));
  assert.doesNotMatch(failed, /no Chinese name/, 'the names read failed: no warning');
});

test('the sources head counts by state and opens to each source\'s state and reason', () => {
  const html = draw(at({ news: followingNews({ sources: newsSources({ benzinga: ['ok'] }) }) }));
  assert.match(html, /^<div class="dk-following"><button type="button" class="pill fw-head" data-action="dkSources" aria-expanded="false"><span class="fw-k">sources<\/span><span class="dk-n">7 ok · 1 off<\/span><svg/);
  assert.doesNotMatch(html, /fw-sources/, 'closed: no box');
  assert.deepEqual(sourcesLineOf(newsSources()).line, '6 ok · 2 off');
  assert.equal(sourcesLineOf([{ id: 'cls', state: 'delayed' }, { id: 'em', state: 'ok' }, { id: 'futu', state: 'refused', reason: 'HTTP 403' }, { id: 'x', state: 'ok' }, { id: 'ths', state: 'gone' }]).line, '1 ok · 1 delayed · 1 refused', 'in STATE_ORDER; an unknown source or word left out');
  assert.equal(sourcesLineOf([]), null);
  const opened = draw(R.deskFollowSources(at({ news: followingNews({ sources: newsSources({ benzinga: ['ok'] }) }) })));
  assert.match(opened, /class="pill fw-head pressed" data-action="dkSources" aria-expanded="true"/);
  const box = opened.match(/<div class="fw-sources">(.*?)<\/div>/)?.[1] ?? '';
  assert.deepEqual([...box.matchAll(/<span class="fw-src">(.*?)<\/span>/g)].map(m => m[1]), ['Benzinga', 'Finnhub', 'Nasdaq', 'Cailian Press', 'Futu', 'Eastmoney', 'Sina Finance', 'Tonghuashun'], "the bus's order");
  assert.match(box, /<span class="fw-src">Finnhub<\/span><span class="chip grey">off<\/span><span class="fw-why">set NEWS_FINNHUB_KEY in \.env\.news<\/span>/);
  assert.match(box, /<span class="fw-src">Nasdaq<\/span><span class="chip up">ok<\/span><span class="fw-why"><\/span>/);
  assert.equal(draw(R.deskFollowSources(R.deskFollowSources(at()))).includes('fw-sources'), false, 'pressed again: closed');
});

test('the head before the first bus read and with the bus down', () => {
  const unread = draw(at({ news: followingNews({ bus: 'not read yet', sources: [] }) }));
  assert.match(unread, /^<div class="dk-following"><span class="pill fw-head"><span class="fw-k">sources<\/span><span class="dk-n">not read yet<\/span><\/span>/, 'nothing to open');
  const down = draw(at({ news: followingNews({ bus: 'the Market did not answer: <ECONNREFUSED>' }) }));
  assert.match(down, /<button type="button" class="pill fw-head warn" data-action="dkSources" aria-expanded="false"><span class="fw-k">sources<\/span><span class="dk-n">news bus unavailable: the Market did not answer: &lt;ECONNREFUSED&gt;<\/span>/, 'the last sources still open');
  assert.match(draw(R.deskFollowSources(at({ news: followingNews({ bus: 'down' }) }))), /fw-sources/);
  assert.match(draw(at({ news: followingNews({ bus: 'down', sources: [] }) })), /<span class="pill fw-head warn">/, 'down with no sources to show: nothing to open');
});

test("the head's look: with the bus down its word sources in the full warn colour (board H); opened with the bus down, pressed", () => {
  // the bus down: the word takes the head's warn colour, and no rule dims it
  assert.ok(rulesOf('.fw-head.warn .fw-k').some(r => /color: inherit;/.test(r)));
  assert.ok(rulesOf('.fw-head.warn .fw-k').every(r => !/opacity/.test(r)), 'no opacity on the warn head\'s word');
  // opened, the pill is pressed whatever the bus says - the word at .8, as board A draws it - and .fw-head.warn does not undo it
  assert.ok(rulesOf('.fw-head.pressed .fw-k').some(r => /opacity: \.8;/.test(r)));
  assert.ok(rulesOf('.fw-head.warn.pressed').some(r => /background: var\(--primary\);/.test(r) && /color: var\(--on-primary\);/.test(r)));
  assert.match(draw(R.deskFollowSources(at({ news: followingNews({ bus: 'down' }) }))), /class="pill fw-head warn pressed" data-action="dkSources" aria-expanded="true"/);
});

test('a hostile follow name and id stay text: the Stop key\'s aria-label and data-id, the ask and its Stop', () => {
  const evil = { id: 'f_"><img src=x>', name: '<img src=x onerror=alert(1)>"\'', kind: 'company', listing: 'unlisted', names: [] };
  const s = at({ news: null, follows: deskFollows({ follows: [deskFollow(evil)] }) });
  const html = draw(R.deskFollowAsk(s, { id: evil.id }));
  assert.ok(html.includes('data-action="dkFollowStop" data-id="f_&quot;&gt;&lt;img src=x&gt;" aria-label="Stop following &lt;img src=x onerror=alert(1)&gt;&quot;&#39;">Stop</button>'));
  assert.ok(html.includes('<strong>Stop following &lt;img src=x onerror=alert(1)&gt;&quot;&#39;?</strong>'));
  assert.ok(html.includes('data-action="dkFollowStopYes" data-id="f_&quot;&gt;&lt;img src=x&gt;">Stop</button>'));
  assert.ok(html.includes('<strong class="fw-name">&lt;img src=x onerror=alert(1)&gt;&quot;&#39;</strong>'));
  assert.doesNotMatch(html, /<img/);
});

test('Stop asks once more; Keep closes it; a refusal is a line under the row', () => {
  const asked = draw(R.deskFollowAsk(at(), { id: OPENAI.id }));
  const row = rowsOf(asked)[0];
  assert.match(row, /<div class="dk-ask" role="alert"><strong>Stop following OpenAI\?<\/strong><span class="confirm"><button type="button" class="btn-danger" data-action="dkFollowStopYes" data-id="f_7c1e04b9">Stop<\/button><button type="button" class="btn-sm" data-action="dkFollowStopNo">Keep<\/button><\/span><\/div>$/);
  assert.equal((asked.match(/dk-ask/g) ?? []).length, 1, 'under its own row alone');
  assert.doesNotMatch(draw(R.deskFollowAskOff(R.deskFollowAsk(at(), { id: OPENAI.id }))), /dk-ask/);
  const refused = rowsOf(draw(R.deskFollowSaid(at(), { id: TENCENT.id, message: 'No follow <f_2b3c4d5e>.' })))[1];
  assert.match(refused, /<\/div><p class="dk-said" role="status">No follow &lt;f_2b3c4d5e&gt;\.<\/p>$/);
  const busy = rowsOf(draw(R.deskFollowBusy(at(), { id: OPENAI.id, busy: true })))[0];
  assert.match(busy, /data-action="dkFollowStop" data-id="f_7c1e04b9" aria-label="Stop following OpenAI" disabled>Stop</, 'a Stop in flight: its key disabled');
});

test('the store unreadable and the holdings failed each say so above the rows', () => {
  const unreadable = deskFollows({ load: { ok: false, error: 'follows.json is not JSON: Unexpected <end>' } });
  const bookOnly = followingNews({ names: followingNews().names.slice(4), follows: 'follows.json is not JSON: Unexpected <end>', holdings: 'the Account did not answer: ECONNREFUSED' });
  const html = draw(at({ news: bookOnly, follows: unreadable }));
  assert.match(html, /<p class="fw-warn">The follows cannot be read: follows\.json is not JSON: Unexpected &lt;end&gt;\. No followed name is judged until it reads\.<\/p>/);
  assert.match(html, /<p class="fw-warn">The Account&#39;s holdings could not be read: the Account did not answer: ECONNREFUSED\. Until it answers, the holdings judged are those listed here\.<\/p>/);
  assert.ok(html.indexOf('fw-warn') < html.indexOf('dk-groups'), 'above the rows');
  assert.doesNotMatch(html, /dkFollowStop|Nothing is followed yet/, 'no follow rows, and nothing said of how many there are');
  assert.deepEqual(rowsOf(html).map(labelOf), ['NVDA', 'CRWV', 'INTC', 'SPY', 'AAPL', 'market-wide'], "the rule's names go on");
  // the watch still holds follows read before (the distinct follow ids its last poll names): the held form, and their rows drawn
  // as the book's (no Stop: the read has no follow to stop)
  const held = draw(at({ news: followingNews({ follows: 'follows.json is not JSON: x' }), follows: unreadable }));
  assert.match(held, /The follows cannot be read: follows\.json is not JSON: Unexpected &lt;end&gt;\. Until it reads, the 4 follows read before are still judged\./);
  assert.deepEqual(rowsOf(held).slice(0, 4).map(labelOf), ['OpenAI', '腾讯控股', 'Sam Altman', 'Nikkei 225']);
  assert.doesNotMatch(held, /dkFollowStop/);
  const one = followingNews({ names: followingNews().names.slice(0, 1).concat(followingNews().names.slice(4)) });
  assert.match(draw(at({ news: one, follows: unreadable })), /Until it reads, the 1 follow read before is still judged\./);
  // the watch's own read cut or failed while the page's loads: the status' sentence, the follows held
  const cut = draw(at({ news: followingNews({ follows: 'follows.json did not answer in 10 s' }) }));
  assert.match(cut, /The follows cannot be read: follows\.json did not answer in 10 s\. Until it reads, the 4 follows read before are still judged\./);
  // absent until first read, and ok: no line
  for (const follows of [undefined, 'ok']) assert.doesNotMatch(draw(at({ news: followingNews({ follows, holdings: follows }) })), /fw-warn/);
  // a failed follows read says why and keeps what it had
  const failed = draw(R.deskFollowsFailed(at(), { at: DESK_NOW, message: 'HTTP 502' }));
  assert.match(failed, /<p class="dk-dim">HTTP 502<\/p>/);
  assert.match(failed, /data-id="f_7c1e04b9"/);
});

test("the Market's names and the news ledger each say so above the rows", () => {
  const names = draw(at({ news: followingNews({ namesError: 'the Market answered <503>' }) }));
  assert.match(names, /<p class="fw-warn">The Market&#39;s names could not be read: the Market answered &lt;503&gt;\. Until it answers, a name is matched only by what its row lists\.<\/p>/);
  const ledger = draw(at({ news: followingNews({ names: [], ledgerError: 'EACCES', marketLast: undefined }) }));
  assert.match(ledger, /<p class="fw-warn">The news ledger cannot be read: EACCES\. No news is judged until it reads\.<\/p>/);
  assert.deepEqual(rowsOf(ledger).map(labelOf), ['OpenAI', '腾讯控股', 'Sam Altman', 'Nikkei 225', 'market-wide'], 'the follows from their read, no name of the step');
  assert.match(rowsOf(ledger)[1], /腾讯控股 · 腾讯 · TENCENT<\/span>/, 'with no status row: its name and names');
});

test('the desk off: the follows alone, with Stop, no head', () => {
  const html = draw(at({ news: null }));
  assert.doesNotMatch(html, /fw-head|fw-sources|market-wide|rules\.yml/);
  assert.deepEqual(rowsOf(html).map(labelOf), ['OpenAI', '腾讯控股', 'Sam Altman', 'Nikkei 225']);
  assert.equal((html.match(/data-action="dkFollowStop"/g) ?? []).length, 4);
  assert.match(rowsOf(html)[1], /<span class="fw-names">腾讯控股 · 腾讯 · TENCENT<\/span>/, 'its name and names: no status row to give the forms');
  // before any read: the foot alone
  assert.equal(draw(R.nav(emptyState(), { screen: 'desk', id: 'following' })), `<div class="dk-following"><p class="dk-dim">Names are followed from <a href="#/messages">Messages</a>: tell gravit what to follow, and it replies with a card. Confirm the card and the name appears here.</p></div>`);
});

test('Nothing is followed yet. once a read says so, with no margin of its own as board I draws it; no add box', () => {
  const html = draw(at({ follows: deskFollows(), news: followingNews({ names: followingNews().names.slice(4) }) }));
  assert.match(html, /<p class="fw-none">Nothing is followed yet\.<\/p><div class="dk-groups">/);
  assert.ok(rulesOf('.fw-none').some(r => /margin: 0;/.test(r)), '.fw-none { margin: 0 }');
  assert.doesNotMatch(draw(at()), /Nothing is followed yet/);
  assert.doesNotMatch(draw(at({ follows: null })), /Nothing is followed yet/, 'not before the read answers');
  for (const s of [at(), at({ follows: deskFollows() }), at({ news: null })]) assert.doesNotMatch(draw(s), /<input|<textarea|<form|data-action="dkFollowAdd/);
});

test('ZH: 关注, 未上市, 来源 7 正常 · 1 未开', () => {
  const html = withTable(ZH, () => draw(R.deskFollowSources(at({ news: followingNews({ sources: newsSources({ benzinga: ['ok'] }) }) }))));
  assert.match(html, /<span class="fw-k">来源<\/span><span class="dk-n">7 正常 · 1 未开<\/span>/);
  assert.match(html, /<strong class="fw-name">OpenAI<\/strong><span class="fd-kind">未上市<\/span>/);
  for (const word of ['人物', '指数', '持仓', '价位', '大盘', '开', '取消关注', '财联社', '东方财富', '新浪财经', '同花顺', '富途', '无中文名']) assert.ok(html.includes(word), word);
  assert.match(html, /在 <a href="#\/messages">消息<\/a> 中关注：告诉 gravit 要关注什么，它会回复一张卡片。确认卡片后，名字就会出现在这里。/);
  const asked = withTable(ZH, () => draw(R.deskFollowAsk(at(), { id: OPENAI.id })));
  assert.match(asked, /<strong>取消关注 OpenAI？<\/strong>[\s\S]*>取消关注<\/button><button type="button" class="btn-sm" data-action="dkFollowStopNo">保留<\/button>/);
});

test("the source and state orders are src/news-wire.ts' own, and the bus's not-read word the step's", () => {
  const wire = readFileSync(new URL('../../src/news-wire.ts', import.meta.url), 'utf8');
  const listed = name => JSON.parse(wire.match(new RegExp(`export const ${name}: readonly \\w+\\[\\] = (\\[[^\\]]*\\]);`))[1]);
  assert.deepEqual(SOURCE_ORDER, listed('NEWS_SOURCE_IDS'));
  assert.deepEqual(STATE_ORDER, listed('NEWS_SOURCE_WORDS'));
  const step = readFileSync(new URL('../../src/news-step.ts', import.meta.url), 'utf8');
  assert.match(step, /let bus = "not read yet";/, "the step's bus before its first read");
  assert.match(step, /bus: "ok" \| string; \/\/ "ok", "not read yet" before the first read, or the reason it cannot be read/);
});
