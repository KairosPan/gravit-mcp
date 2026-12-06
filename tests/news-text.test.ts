// face/tests/news-text.test.ts
/** The news message (src/news-text.ts), pure: spec §5.7's four examples and its unlisted one word for word, then the
 * details plan 2's decision 7 fixed - the sources line (at most four, the weekend mark, the age), the price line (the
 * sign, the stamp, an unavailable read), the brief's word, the catch-up after quiet hours, the cap's line and the step's
 * phone lines.
 * NOW = 2026-11-20T19:13:30Z, 14:13:30 ET (EST), a Friday; quotes on feed `nasdaq` unless said. Offline. */
import test from "node:test";
import assert from "node:assert/strict";
import type { MarketQuote } from "../src/market-quotes.ts";
import {
  CATCH_UP_LINES, NEWS_LINES, NEWS_MARKET_LABEL, NEWS_PERSON, NEWS_SOURCES_SHOWN, NEWS_UNJUDGED, NEWS_UNLISTED, catchUpText, marketPriceLine, newsBatchLine,
  newsText, newsTime, priceLine, sourcesLine, type NewsMessage, type NewsStamp, type PriceRead,
} from "../src/news-text.ts";

const NOW = Date.parse("2026-11-20T19:13:30Z");
/** The minus sign a price's change carries: U+2212 MINUS SIGN, never a hyphen. */
const MINUS = String.fromCodePoint(0x2212);

/** A US quote as the Market's read gives one: NVDA-like, on feed `nasdaq`, at 14:13:00 ET, no change. */
function quote(symbol: string, over: Partial<MarketQuote> = {}): MarketQuote {
  return {
    id: `us:${symbol}`, market: "us", symbol, transport: "poll", price: 132.61, prev_close: null, change: null, change_pct: null, volume: null,
    as_of: "2026-11-20T19:13:00Z", received_at: "2026-11-20T19:13:00Z", volume_as_of: null, source: "market", feed: "nasdaq",
    basis: "previous_close", quote_status: "live", market_status: "unknown", message: "", ...over,
  };
}

const stamp = (outlet: string, time: string): NewsStamp => ({ outlet, time });

test("the constants", () => {
  assert.equal(NEWS_MARKET_LABEL, "大盘");
  assert.equal(NEWS_UNJUDGED, "未经 gravit 判断");
  assert.equal(NEWS_SOURCES_SHOWN, 4);
  assert.equal(CATCH_UP_LINES, 10);
});

test("a share's push, word for word", () => {
  const price = priceLine("NVDA", { quote: quote("NVDA", { price: 132.61, change_pct: -9.16, as_of: "2026-11-20T19:13:00Z" }) }, NOW);
  assert.equal(price, "NVDA 132.61 −9.16% · NASDAQ 14:13 ET");
  assert.equal(price.split(" ")[2]?.codePointAt(0), 0x2212, "the change's sign is U+2212 MINUS SIGN");
  assert.equal(newsText({
    kind: "push", label: "NVDA", category: "监管与诉讼", certainty: "媒体报道", line: "据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理",
    sources: [stamp("Benzinga", "2026-11-20T19:02:00Z"), stamp("财联社", "2026-11-20T19:03:00Z"), stamp("富途", "2026-11-20T19:04:00Z")],
    price,
  }, NOW), [
    "NVDA · 监管与诉讼 · 媒体报道",
    "据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理",
    "来源：Benzinga 14:02 · 财联社 14:03 · 富途 14:04 (ET)",
    "NVDA 132.61 −9.16% · NASDAQ 14:13 ET",
  ].join("\n"));
});

test("an update, word for word", () => {
  const now = Date.parse("2026-11-20T20:31:30Z");
  const price = priceLine("NVDA", { quote: quote("NVDA", { price: 130.24, change_pct: -10.78, as_of: "2026-11-20T20:31:00Z" }) }, now);
  assert.equal(newsText({
    kind: "update", label: "NVDA", category: "监管与诉讼", line: "英伟达回应：尚未收到 SEC 的正式通知（公司声明）",
    previous: { t: "2026-11-20T19:02:00Z", line: "据路透报道，SEC 调查聚焦会计处理" },
    sources: [stamp("富途", "2026-11-20T20:31:00Z")], price,
  }, now), [
    "NVDA · 更新 · 监管与诉讼",
    "英伟达回应：尚未收到 SEC 的正式通知（公司声明）",
    "上一条 14:02：据路透报道，SEC 调查聚焦会计处理",
    "来源：富途 15:31 (ET)",
    "NVDA 130.24 −10.78% · NASDAQ 15:31 ET",
  ].join("\n"));
  /* a market-wide update: its label is its category, said once */
  const market = newsText({
    kind: "update", label: "大盘", category: "大盘", line: "降息后十年期美债收益率跌破 4%", previous: { t: "2026-11-20T19:02:00Z", line: "美联储紧急降息 50 个基点" },
    sources: [stamp("财联社", "2026-11-20T20:31:00Z")], price: "SPY / QQQ 休市",
  }, now);
  assert.equal(market.split("\n")[0], "大盘 · 更新");
});

test("market-wide on a Saturday, word for word", () => {
  const now = Date.parse("2026-11-21T20:21:30Z");
  const spy = { quote: quote("SPY", { price: 600.12, change_pct: -1.2, as_of: "2026-11-20T21:00:00Z", feed: "nasdaq close" }) };
  const qqq = { quote: quote("QQQ", { price: 510.3, change_pct: -1.8, as_of: "2026-11-20T21:00:00Z", feed: "nasdaq close" }) };
  assert.equal(newsText({
    kind: "market", certainty: "媒体报道", line: "伊朗方面称，伊斯兰革命卫队打击了巴林境内的美军基地", why: "油价与霍尔木兹航运",
    sources: [stamp("财联社", "2026-11-21T20:21:00Z"), stamp("东方财富", "2026-11-21T20:21:00Z")],
    price: marketPriceLine(spy, qqq, true, now),
  }, now), [
    "大盘 · 媒体报道",
    "伊朗方面称，伊斯兰革命卫队打击了巴林境内的美军基地",
    "可能影响：油价与霍尔木兹航运",
    "来源：财联社 15:21 · 东方财富 15:21 (ET, 周六)",
    "SPY / QQQ 休市",
  ].join("\n"));
  /* without a why, no 可能影响 line */
  const bare = newsText({ kind: "market", certainty: "传闻", line: "x", sources: [stamp("财联社", "2026-11-21T20:21:00Z")], price: "SPY / QQQ 休市" }, now);
  assert.equal(bare, ["大盘 · 传闻", "x", "来源：财联社 15:21 (ET, 周六)", "SPY / QQQ 休市"].join("\n"));
});

test("without a judgment, word for word", () => {
  const price = priceLine("NVDA", { quote: quote("NVDA", { price: 132.61, change_pct: -9.16, as_of: "2026-11-20T19:13:00Z" }) }, NOW);
  assert.equal(newsText({
    kind: "unjudged", label: "NVDA", title: "Nvidia faces SEC probe over accounting, Reuters says",
    sources: [stamp("Benzinga", "2026-11-20T19:02:00Z")], price,
  }, NOW), [
    "NVDA · 未经 gravit 判断",
    "Nvidia faces SEC probe over accounting, Reuters says",
    "来源：Benzinga 14:02 (ET)",
    "NVDA 132.61 −9.16% · NASDAQ 14:13 ET",
  ].join("\n"));
});

test("an unlisted company's push, word for word", () => {
  assert.equal(NEWS_UNLISTED, "未上市");
  assert.equal(NEWS_PERSON, "人物");
  /* Thursday 2026-12-03, 21:14:30 ET (EST) */
  const now = Date.parse("2026-12-04T02:14:30Z");
  /* no price line of its own: the push's price is the whole last line, the brief's word joined to the mark */
  const push: NewsMessage = {
    kind: "push", label: "OpenAI", category: "财报与指引", certainty: "媒体报道", line: "据华尔街日报，OpenAI 11 月年化营收约 500 亿美元，与 9 月持平，比内部目标低约 20%",
    sources: [stamp("Benzinga", "2026-12-04T02:12:00Z"), stamp("财联社", "2026-12-04T02:14:00Z")], price: `${NEWS_UNLISTED} · 简报随后`, briefWord: null,
  };
  /* spec §5.7's unlisted example */
  assert.equal(newsText(push, now), [
    "OpenAI · 财报与指引 · 媒体报道",
    "据华尔街日报，OpenAI 11 月年化营收约 500 亿美元，与 9 月持平，比内部目标低约 20%",
    "来源：Benzinga 21:12 · 财联社 21:14 (ET)",
    "未上市 · 简报随后",
  ].join("\n"));
  /* no brief to follow: the mark alone; a person's push says 人物 where an unlisted company's says 未上市 */
  assert.ok(newsText({ ...push, price: NEWS_UNLISTED }, now).endsWith("(ET)\n未上市"));
  assert.ok(newsText({ ...push, label: "Sam Altman", price: NEWS_PERSON }, now).endsWith("(ET)\n人物"));
});

test("newsTime: the minute in ET, dated MM-DD off now's ET date; a time Date cannot read stays as given", () => {
  assert.equal(newsTime("2026-11-20T19:02:00Z", NOW), "14:02");
  assert.equal(newsTime("2026-11-20T05:00:59Z", NOW), "00:00");
  assert.equal(newsTime("2026-11-20T02:00:00Z", NOW), "11-19 21:00", "the 20th in UTC, the 19th in New York");
  assert.equal(newsTime("2026-11-21T05:00:00Z", NOW), "11-21 00:00");
  assert.equal(newsTime("not a time", NOW), "not a time");
});

test("the sources line", () => {
  const six = ["A", "B", "C", "D", "E", "F"].map((outlet, i) => stamp(outlet, `2026-11-20T19:0${2 + i}:00Z`));
  assert.equal(sourcesLine(six, NOW), "来源：A 14:02 · B 14:03 · C 14:04 · D 14:05 等 6 家 (ET)");
  assert.equal(sourcesLine(six.slice(0, 4), NOW), "来源：A 14:02 · B 14:03 · C 14:04 · D 14:05 (ET)", "four are all shown");
  assert.equal(sourcesLine([stamp("A", "2026-11-20T02:00:00Z")], NOW), "来源：A 11-19 21:00 (ET)");
  const one = [stamp("A", "2026-11-20T18:59:00Z")];
  assert.equal(sourcesLine(one, NOW, 14), "来源：A 13:59 (ET) · 发布于 14 分钟前");
  assert.equal(sourcesLine(one, NOW, 11), "来源：A 13:59 (ET) · 发布于 11 分钟前");
  assert.equal(sourcesLine(one, NOW, 10), "来源：A 13:59 (ET)", "10 minutes is not above 10");
  assert.equal(sourcesLine(one, NOW, 0), "来源：A 13:59 (ET)");
  assert.equal(sourcesLine([stamp("A", "2026-11-20T19:16:30Z")], NOW, -3), "来源：A 14:16 (ET)", "a time ahead of now says no age");
  assert.equal(sourcesLine([stamp("A", "2026-11-22T17:00:00Z")], Date.parse("2026-11-22T17:05:00Z")), "来源：A 12:00 (ET, 周日)");
  assert.equal(sourcesLine([stamp("A", "2026-11-21T20:21:00Z")], Date.parse("2026-11-21T20:21:30Z"), 12), "来源：A 15:21 (ET, 周六) · 发布于 12 分钟前");
  assert.equal(sourcesLine([stamp("Ben\nzinga", "2026-11-20T19:02:00Z")], NOW), "来源：Ben zinga 14:02 (ET)", "an outlet is one line");
});

test("the price line", () => {
  const read = (over: Partial<MarketQuote>) => ({ quote: quote("NVDA", over) });
  assert.equal(priceLine("NVDA", read({ change_pct: 1.2 }), NOW), "NVDA 132.61 +1.20% · NASDAQ 14:13 ET");
  assert.equal(priceLine("NVDA", read({ change_pct: 0.001 }), NOW), "NVDA 132.61 0.00% · NASDAQ 14:13 ET", "no sign at 0.00%");
  assert.equal(priceLine("NVDA", read({ change_pct: -0.004 }), NOW), "NVDA 132.61 0.00% · NASDAQ 14:13 ET");
  assert.equal(priceLine("NVDA", read({ prev_close: 146 }), NOW), `NVDA 132.61 ${MINUS}9.17% · NASDAQ 14:13 ET`, "the change read from prev_close");
  assert.equal(priceLine("NVDA", read({}), NOW), "NVDA 132.61 · NASDAQ 14:13 ET", "no change and no prev_close: no percent");
  assert.equal(priceLine("NVDA", read({ price: 132.6, change_pct: -9.16, as_of: "2026-11-19T21:00:00Z" }), NOW), `NVDA 132.6 ${MINUS}9.16% · NASDAQ 11-19 16:00 ET`,
    "the price as the feed gave it, the stamp dated off now's date");
  assert.equal(priceLine("NVDA", read({ change_pct: -9.16, as_of: "2026-11-19T21:00:00Z", feed: "nasdaq close" }), NOW), `NVDA 132.61 ${MINUS}9.16% · NASDAQ CLOSE 11-19 16:00 ET`);
  assert.equal(priceLine("NVDA", { unavailable: "it did not answer in 3 s" }, NOW), "NVDA 价格不可用：it did not answer in 3 s");
  assert.equal(priceLine("NVDA", read({ price: null, as_of: null }), NOW), "NVDA 价格不可用：no price");
  assert.equal(priceLine("NVDA", read({ price: null }), NOW), "NVDA 价格不可用：no price", "no price, with its time");
  assert.equal(priceLine("NVDA", read({ as_of: null }), NOW), "NVDA 价格不可用：no price", "a price without its time");
  assert.equal(priceLine("NVDA", { unavailable: "busy\nnow" }, NOW), "NVDA 价格不可用：busy now", "a reason is one line");

  const at = Date.parse("2026-11-20T20:21:30Z");
  const spy = { quote: quote("SPY", { price: 600.12, change_pct: -1.2, as_of: "2026-11-20T20:20:00Z", feed: "robinhood" }) };
  const qqq = { quote: quote("QQQ", { price: 510.3, change_pct: -1.8, as_of: "2026-11-20T20:21:00Z" }) };
  assert.equal(marketPriceLine(spy, qqq, false, at), `SPY 600.12 ${MINUS}1.20% · QQQ 510.3 ${MINUS}1.80% · NASDAQ 15:21 ET`, "QQQ's stamp");
  assert.equal(marketPriceLine(spy, qqq, true, at), "SPY / QQQ 休市");
  assert.equal(marketPriceLine({ unavailable: "busy" }, qqq, false, at), `SPY 价格不可用：busy · QQQ 510.3 ${MINUS}1.80% · NASDAQ 15:21 ET`);
  assert.equal(marketPriceLine(spy, { unavailable: "busy" }, false, at), `SPY 600.12 ${MINUS}1.20% · ROBINHOOD 15:20 ET · QQQ 价格不可用：busy`);
});

test("a foreign listing's quote facts make plan 2's price line", () => {
  /* a Hong Kong quote, which no MarketQuote can carry: the facts a price line reads, and nothing else */
  const read: PriceRead = { quote: { price: 512.5, change: -6.22, change_pct: -1.2, prev_close: 518.72, as_of: "2026-12-04T07:59:00Z", feed: "tencent" } };
  const line = priceLine("00700.HK", read, Date.parse("2026-12-04T08:00:00Z"));
  assert.equal(line, "00700.HK 512.5 −1.20% · TENCENT 02:59 ET");
  assert.equal(line.split(" ")[2]?.codePointAt(0), 0x2212, "the change's sign is U+2212 MINUS SIGN");
});

test("the brief's word is the last line", () => {
  const sources = [stamp("Benzinga", "2026-11-20T19:02:00Z")];
  const push = { kind: "push" as const, label: "NVDA", category: "财报与指引" as const, certainty: "公司公告" as const, line: "l", sources, price: "NVDA 132.61 · NASDAQ 14:13 ET" };
  assert.deepEqual(newsText({ ...push, briefWord: "简报随后" }, NOW).split("\n").slice(-2), ["NVDA 132.61 · NASDAQ 14:13 ET", "简报随后"]);
  assert.equal(newsText({ ...push, briefWord: null }, NOW), newsText(push, NOW), "null is nothing");
  assert.equal(newsText(push, NOW).split("\n").at(-1), "NVDA 132.61 · NASDAQ 14:13 ET");
  const update = { kind: "update" as const, label: "NVDA", category: "财报与指引" as const, line: "l2", previous: { t: "2026-11-20T19:02:00Z", line: "l" }, sources, price: "p" };
  assert.deepEqual(newsText({ ...update, briefWord: "简报随后" }, NOW).split("\n").slice(-2), ["p", "简报随后"]);
});

test("the age goes after the sources line's (ET) in a message", () => {
  const text = newsText({ kind: "unjudged", label: "NVDA", title: "t", sources: [stamp("Benzinga", "2026-11-20T18:59:00Z")], age: 14, price: "p" }, NOW);
  assert.equal(text.split("\n")[2], "来源：Benzinga 13:59 (ET) · 发布于 14 分钟前");
});

test("the catch-up", () => {
  const held = Array.from({ length: 12 }, (_, i) => ({ t: `2026-11-20T06:${String(i).padStart(2, "0")}:00Z`, label: `S${i}`, line: `line ${i}` }));
  assert.equal(catchUpText([...held].reverse(), NOW), [
    "静默时段的新闻 · 12 条",
    ...held.slice(0, 10).map((h, i) => `01:${String(i).padStart(2, "0")} ${h.label} · ${h.line}`),
    "另有 2 条，见 Desk",
  ].join("\n"), "oldest first, at most ten, then the rest counted");
  const three = held.slice(0, 3);
  assert.equal(catchUpText(three, NOW), ["静默时段的新闻 · 3 条", "01:00 S0 · line 0", "01:01 S1 · line 1", "01:02 S2 · line 2"].join("\n"), "three: no count line");
  assert.equal(catchUpText(three, NOW, { tail: "x" }).split("\n").at(-1), "x");
  assert.deepEqual(catchUpText(held, NOW, { tail: "x" }).split("\n").slice(-2), ["另有 2 条，见 Desk", "x"]);
  assert.equal(catchUpText([{ t: "2026-11-20T03:00:00Z", label: "大盘", line: "l" }], NOW).split("\n")[1], "11-19 22:00 大盘 · l");
});

test("the cap's line and the phone lines, word for word", () => {
  assert.equal(newsBatchLine(3), "另有 3 条新闻，见 Desk");
  assert.equal(NEWS_LINES.busDown("the Market is not reachable"), "新闻总线不可用：the Market is not reachable");
  /* a hard-word title is pushed cleaned of links and markup, not as the source wrote it: "unjudged", never "verbatim" */
  assert.equal(NEWS_LINES.judgeFailing("the judge timed out"), "新闻判断连续 3 次失败：the judge timed out。恢复之前，含硬消息词的标题不经判断直接推送，大盘消息不推");
  assert.equal(NEWS_LINES.budgetSpent(5012000, 5000000),
    "今天的新闻判断额度已用完：5,012,000 / 5,000,000 tokens（00:00 ET 起）。到 00:00 ET 前，含硬消息词的标题不经判断直接推送，大盘消息不推；额度在 standing.yml 的 budget.newsTokens");
  assert.ok(NEWS_LINES.budgetSpent(5012000, 5000000).includes("5,012,000 / 5,000,000 tokens"));
  assert.equal(NEWS_LINES.ledgerUnreadable("/home/desk/news.jsonl", "EISDIR"), "新闻记录 /home/desk/news.jsonl 读不了（EISDIR），读得到之前新闻一律不判断");
});

test("the phone lines are one line each, cut at 500 characters with …", () => {
  const long = NEWS_LINES.busDown("x".repeat(600));
  assert.equal([...long].length, 500);
  assert.ok(long.endsWith("…") && long.startsWith("新闻总线不可用：x"));
  assert.equal([...NEWS_LINES.judgeFailing("y".repeat(600))].length, 500);
  assert.equal(NEWS_LINES.busDown("a\nb"), "新闻总线不可用：a b");
  assert.equal(NEWS_LINES.ledgerUnreadable("/p", "E\r\nX"), "新闻记录 /p 读不了（E X），读得到之前新闻一律不判断");
});
