import test from "node:test";
import assert from "node:assert/strict";
import { causeOf, dropReadThroughBlocks, readReply } from "../src/desk-reply.ts";
import { splitSources } from "../src/desk-sources.ts";
import { renderBlock, renderLater } from "../plugins/readthrough/lib/block.mjs";

const INTC = [
  "INTC 盘中 -5.0% · 英伟达13F减持25%英特尔持股＋新一轮股东集体诉讼",
  "媒体报道",
  "· 英伟达13F：英特尔持股由2.148亿股降到1.611亿股，减约25% — Barron's 2026-11-17",
  "· 整个板块：QQQ -2.20%，SMH -3.40%，AMD -4.43%（NASDAQ 10:54 ET）",
  "来源：Barron's 2026-11-17 · 格隆汇 2026-11-17 10:04 ET",
  "",
  "读数：INTC 报 52.695 美元，较前收 55.47 跌 5.00%。",
  "",
  "推演：没有方向 —— PC需求下滑与元件紧缺属行业共同叙事，是板块传染而非份额转移，故不指认对手",
].join("\n");

const MULTI = [
  "两个标的一起看，共同的推动因素是 CoreWeave 11/10 盘后财报。",
  "",
  "CRWV 盘中 +27.1% · Q3 营收超预期并上调全年指引",
  "公司公布",
  "· Q3 营收 36.61 亿美元，同比 +168%",
  "来源：Yonhap Infomax 11/11 08:45 首尔 · Motley Fool 17:14 ET",
  "",
  "INTC 盘中 +7.8% · 公司无消息，随芯片板块反弹",
  "媒体解读 · 公司没发公告",
  "· 收盘 60.20，较前收 55.83 +7.83%",
  "来源：Motley Fool 17:44 ET",
].join("\n");

const AT = "2026-11-09T09:03:10.000Z";
const D = {
  symbol: "NVDA", basis: "company", event: "董事会对 CEO 启动独立调查", sources: ["NVIDIA newsroom 11-08 18:00 ET", "8-K 11-09 06:02 ET"],
  logic: "调查带来供应不确定 → 客户找备选",
  peers: [{ symbol: "AMD", reason: "数据中心 GPU 的直接替代" }, { symbol: "AVGO", reason: "云厂商自研芯片的设计伙伴" }],
  noDirection: null, counter: "调查针对个人，不改变产品和产能", certainty: "medium",
};
const t = (symbol: string, changePct: number | null, traded = true, feed = "robinhood", asOf: string | null = AT) => ({ symbol, changePct, feed, asOf, traded });
const TAPE = [t("NVDA", -7.31), t("AMD", 5.44), t("AVGO", 1.2), t("SPY", -0.36)];

test("a reply in the asked shape: the cause after \" · \", the label as basis, the rest as text, the 来源 line as sources", () => {
  const r = readReply(INTC, ["INTC"], { dropReadThrough: true });
  assert.equal(r.headline, "英伟达13F减持25%英特尔持股＋新一轮股东集体诉讼");
  assert.equal(r.basis, "媒体报道");
  assert.ok(r.text.startsWith("· 英伟达13F"));
  assert.ok(r.text.includes("读数：INTC"));
  assert.ok(!r.text.includes("来源："));
  assert.ok(!r.text.includes("推演"));
  assert.deepEqual(r.sources, splitSources("来源：Barron's 2026-11-17 · 格隆汇 2026-11-17 10:04 ET").sources);
});

test("the read-through block stays unless asked to drop", () => {
  assert.ok(readReply(INTC, ["INTC"]).text.includes("推演：没有方向 —— PC需求"));
});

test("a block with rivals goes, a later line stays, a block cut mid-way goes to its end", () => {
  const block = renderBlock({ direction: D, tape: TAPE, shut: false, forTask: false, now: AT });
  const later = renderLater({ givenAt: AT, now: AT, peers: [{ symbol: "AMD", then: 100, now: 105 }] });
  const head = "NVDA 盘中 -7.3% · 董事会对 CEO 启动独立调查\n公司公布\n· 事实";
  const reply = [head, block, later].join("\n\n");
  const out = dropReadThroughBlocks(reply);
  assert.ok(!out.includes("推演 · gravit 的推断"));
  assert.ok(!out.includes("· 逻辑："));
  assert.ok(out.includes("推演（04:03 ET 已给）：做多 AMD，此后 +5.0%"));
  const cut = [head, block].join("\n\n");
  const cutAt = cut.slice(0, head.length + 2 + 20);
  assert.ok(!dropReadThroughBlocks(cutAt).includes("推演 · "));
  assert.ok(dropReadThroughBlocks(cutAt).includes("· 事实"));
});

test("a shared cause first: the whole first line is the headline, no basis, and each ticker's line is its cause", () => {
  const r = readReply(MULTI, ["CRWV", "INTC"]);
  assert.equal(r.headline, "两个标的一起看，共同的推动因素是 CoreWeave 11/10 盘后财报。");
  assert.equal(r.basis, null);
  assert.equal(causeOf(MULTI, "CRWV"), "CRWV 盘中 +27.1% · Q3 营收超预期并上调全年指引");
  assert.equal(causeOf(MULTI, "INTC"), "INTC 盘中 +7.8% · 公司无消息，随芯片板块反弹");
  assert.equal(causeOf(MULTI, "AMD"), undefined);
});

test("another shape falls back to the first line and the rest as written", () => {
  assert.deepEqual(readReply("没找到明确原因，查过 desk_headlines。\n· 查过 SEC：不可用", ["NVDA"]),
    { headline: "没找到明确原因，查过 desk_headlines。", basis: null, text: "· 查过 SEC：不可用", sources: [] });
  assert.equal(readReply("AMDL 盘中 +9.0% · x\n公司公布", ["AMD"]).headline, "AMDL 盘中 +9.0% · x");
  assert.deepEqual(readReply("", ["NVDA"]), { headline: "", basis: null, text: "", sources: [] });
});

test("a basis is a short label, never a fact, a source or another symbol's line", () => {
  const a = readReply("NVDA 盘中 -5.1% · 跟随板块\n· 一条事实", ["NVDA"]);
  assert.equal(a.basis, null);
  assert.equal(a.text, "· 一条事实");
  assert.equal(readReply("NVDA 盘中 -5.1% · x\nAMD 盘中 -3.0% · y", ["NVDA", "AMD"]).basis, null);
  assert.equal(readReply(`NVDA 盘中 -5.1% · x\n${"字".repeat(41)}`, ["NVDA"]).basis, null);
  const s = readReply("NVDA 盘中 -5.1% · x\n来源：CNBC 10:20 ET", ["NVDA"]);
  assert.equal(s.basis, null);
  assert.deepEqual(s.sources, splitSources("来源：CNBC 10:20 ET").sources);
});

// the Feed drill (2026-11-26): a reply whose first line was bold kept its ** on the card, and its symbol's prefix with it
test("markdown's bold markers leave the headline and the basis, and a bold first line still loses its symbol's prefix", () => {
  const r = readReply("**CRWV 盘中 -8.3% · 随AI云与算力板块回吐，没有公司自身公告**\n**媒体解读 · 公司没发公告**\n· 一条事实", ["CRWV"]);
  assert.equal(r.headline, "随AI云与算力板块回吐，没有公司自身公告");
  assert.equal(r.basis, "媒体解读 · 公司没发公告");
  assert.equal(r.text, "· 一条事实");
  assert.equal(readReply("**4 candidates**: none actionable", ["NVDA"]).headline, "4 candidates: none actionable");
  const s = readReply("NVDA 盘中 -5.1% · x\n**来源**：CNBC 10:20 ET", ["NVDA"]);
  assert.equal(s.basis, null, "a bold 来源 line is no basis");
  assert.deepEqual(s.sources, splitSources("**来源**：CNBC 10:20 ET").sources);
  assert.equal(causeOf("两个标的一起看。\n\n**CRWV 盘中 +27.1% · Q3 营收超预期**", "CRWV"), "CRWV 盘中 +27.1% · Q3 营收超预期", "a ticker's bold line is its cause");
});

test("texts pass through byte for byte", () => {
  const r = readReply("<script>x</script> & more", ["NVDA"]);
  assert.equal(r.headline, "<script>x</script> & more");
  assert.equal(r.text, "");
});
