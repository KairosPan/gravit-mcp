import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { linksOf, splitSources, SOURCES_MAX, type SourceRef } from "../src/desk-sources.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const CNBC = "https://www.cnbc.com/2026/11/18/intel-first-18a-foundry-customer.html";
const SEC = "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000123/nvda-20261130.htm";

test("the block form: outlet, time, title and link a line; the block leaves the body", () => {
  const REPLY = [
    "NVDA 盘中 -5.1% · AI 交易整体降杠杆", "媒体解读 · 公司没发公告", "· 芯片股普跌", "来源：",
    `- CNBC 11-18 20:05 ET · Intel lands a foundry customer · ${CNBC}`,
    `- 8-K 11-19 06:02 ET · NVIDIA Form 8-K · ${SEC}`,
    "- desk_quotes NASDAQ 10:23–10:24 ET",
  ].join("\n");
  const r = splitSources(REPLY);
  assert.equal(r.body, REPLY.split("\n").slice(0, 3).join("\n"));
  assert.deepEqual(r.sources, [
    { outlet: "CNBC", time: "11-18 20:05 ET", title: "Intel lands a foundry customer", url: CNBC },
    { outlet: "8-K", time: "11-19 06:02 ET", title: "NVIDIA Form 8-K", url: SEC },
    { outlet: "desk_quotes NASDAQ", time: "10:23–10:24 ET" },
  ]);
  assert.equal("url" in r.sources[2], false);
});

test("today's one line, from the ledgers", () => {
  const a = splitSources("事实\n来源：证券时报 06:08 ET · 21世纪经济报道 11-19 17:41 ET · The Motley Fool 04:26 ET / 06:50 ET · desk_quotes NASDAQ 10:23–10:24 ET");
  assert.equal(a.body, "事实");
  assert.deepEqual(a.sources, [
    { outlet: "证券时报", time: "06:08 ET" },
    { outlet: "21世纪经济报道", time: "11-19 17:41 ET" },
    { outlet: "The Motley Fool", time: "04:26 ET / 06:50 ET" },
    { outlet: "desk_quotes NASDAQ", time: "10:23–10:24 ET" },
  ]);
  const b = splitSources(`正文\n来源：CNBC 11-18 20:05 ET（${CNBC}）· 金融界 11-19 04:13 ET · 智通财经 11-18 20:53 ET`);
  assert.equal(b.body, "正文");
  assert.deepEqual(b.sources, [
    { outlet: "CNBC", time: "11-18 20:05 ET", url: CNBC },
    { outlet: "金融界", time: "11-19 04:13 ET" },
    { outlet: "智通财经", time: "11-18 20:53 ET" },
  ]);
});

test("stamps: seconds, ranges, lists and dates", () => {
  const one = (entry: string): SourceRef => splitSources(`来源：\n- ${entry}`).sources[0]!;
  assert.deepEqual(one("ROBINHOOD 10:12:08–10:14:38 ET"), { outlet: "ROBINHOOD", time: "10:12:08–10:14:38 ET" });
  assert.deepEqual(one("每经 10:11 ET／10:47 ET／04:19 ET"), { outlet: "每经", time: "10:11 ET／10:47 ET／04:19 ET" });
  assert.deepEqual(one("财联社 09:12/09:24 ET"), { outlet: "财联社", time: "09:12/09:24 ET" });
  assert.deepEqual(one("TheFly 2026-11-13"), { outlet: "TheFly", time: "2026-11-13" });
  assert.deepEqual(one("和讯·智通财经 11-12 12:08 ET"), { outlet: "和讯·智通财经", time: "11-12 12:08 ET" });
  assert.deepEqual(one("第一财经 10:59 ET（经搜狐转载）"), { outlet: "第一财经 10:59 ET（经搜狐转载）" });
  assert.deepEqual(one("Benzinga 11/15"), { outlet: "Benzinga 11/15" });
  assert.deepEqual(one("11-18 20:05 ET"), { outlet: "11-18 20:05 ET" });
  assert.deepEqual(one("a）· 金融界"), { outlet: "a）", title: "金融界" });
});

test("links: none, not http(s), too long, in a title's company, as markdown, in angle brackets", () => {
  const one = (entry: string): SourceRef => splitSources(`来源：\n- ${entry}`).sources[0]!;
  assert.deepEqual(one("X · t · ftp://x"), { outlet: "X", title: "t · ftp://x" });
  const long = "https://example.com/" + "a".repeat(2001 - 20);
  assert.equal(long.length, 2001);
  assert.deepEqual(one(`X · t · ${long}`), { outlet: "X", title: "t" });
  assert.deepEqual(one("Reuters 10:31 ET · Nvidia · the chip story · https://www.reuters.com/x"),
    { outlet: "Reuters", time: "10:31 ET", title: "Nvidia · the chip story", url: "https://www.reuters.com/x" });
  assert.deepEqual(one("CNBC · [Intel lands a customer](https://www.cnbc.com/x)"),
    { outlet: "CNBC", title: "Intel lands a customer", url: "https://www.cnbc.com/x" });
  assert.deepEqual(one("NVIDIA Newsroom 2026-11-12 · NVIDIA Announces CEO Transition · [链接](https://nvidianews.nvidia.com/x)"),
    { outlet: "NVIDIA Newsroom", time: "2026-11-12", title: "NVIDIA Announces CEO Transition", url: "https://nvidianews.nvidia.com/x" });
  assert.deepEqual(one("CNBC · <https://www.cnbc.com/x>"), { outlet: "CNBC", url: "https://www.cnbc.com/x" });
  assert.deepEqual(splitSources("来源：CNBC 11-18 20:05 ET · https://www.cnbc.com/x · 金融界").sources, [
    { outlet: "CNBC", time: "11-18 20:05 ET", url: "https://www.cnbc.com/x" },
    { outlet: "金融界" },
  ]);
});

test("a report's markdown survives; a bold head and other bullets are read", () => {
  const r = splitSources("**AMD** +3.1% pre-market.\n\n- MI400 order\n- NVDA flat\n\n**来源：**\n* Reuters 11-16 09:12 ET · AMD wins an MI400 order · https://www.reuters.com/amd-mi400\n· 金融界 11-16 · 标题");
  assert.equal(r.body, "**AMD** +3.1% pre-market.\n\n- MI400 order\n- NVDA flat");
  assert.deepEqual(r.sources, [
    { outlet: "Reuters", time: "11-16 09:12 ET", title: "AMD wins an MI400 order", url: "https://www.reuters.com/amd-mi400" },
    { outlet: "金融界", time: "11-16", title: "标题" },
  ]);
});

test("a two-symbol reply: every block read, in order, duplicates dropped, every block gone from the body", () => {
  const TWO = [
    "共同原因：AI 交易降杠杆", "NVDA 盘中 -5.1% · 跟随板块", "媒体解读 · 公司没发公告", "· 事实一", "来源：",
    "- CNBC 11-18 20:05 ET · Title A · https://www.cnbc.com/a", "- desk_quotes NASDAQ 10:23–10:24 ET",
    "AMD 盘中 -4.0% · 跟随板块", "媒体解读 · 公司没发公告", "· 事实二", "来源：",
    "- CNBC 11-18 20:05 ET · Title A · https://www.cnbc.com/a", "- desk_quotes NASDAQ 10:23–10:24 ET",
    "- Reuters 10:31 ET · Title B · https://www.reuters.com/b",
  ].join("\n");
  const r = splitSources(TWO);
  assert.deepEqual(r.sources.map((s) => [s.outlet, s.title]), [["CNBC", "Title A"], ["desk_quotes NASDAQ", undefined], ["Reuters", "Title B"]]);
  const lines = TWO.split("\n");
  assert.equal(r.body, [0, 1, 2, 3, 7, 8, 9].map((i) => lines[i]).join("\n"));
  const mixed = splitSources("甲\n来源：A 10:00 ET\n乙\n来源：\n- B 11:00 ET · t");
  assert.equal(mixed.body, "甲\n乙");
  assert.deepEqual(mixed.sources, [{ outlet: "A", time: "10:00 ET" }, { outlet: "B", time: "11:00 ET", title: "t" }]);
});

test("a text with no block comes back exactly", () => {
  const t = "NVDA 盘中 -5.1%\n· 一个事实\n";
  assert.deepEqual(splitSources(t), { body: t, sources: [] });
});

test("at most twelve, after the duplicates; every block gone; empty entries skipped", () => {
  const n = (i: number) => `- Out${i} 10:${String(i).padStart(2, "0")} ET · T${i}`;
  const text = ["正文", "来源：", ...[1, 2, 3, 4, 5, 6, 7].map(n), "中间", "来源：", ...[8, 9, 10, 11, 12, 13, 14].map(n), "- Out1 10:01 ET · T1"].join("\n");
  const r = splitSources(text);
  assert.equal(SOURCES_MAX, 12);
  assert.deepEqual(r.sources.map((s) => s.outlet), Array.from({ length: 12 }, (_, i) => `Out${i + 1}`));
  assert.equal(r.body, "正文\n中间");
  assert.deepEqual(splitSources("来源：\n- \n- ·\n- A").sources, [{ outlet: "A" }]);
});

test("CRLF reads like LF, and the text around the blocks keeps its own line ends", () => {
  const r = splitSources("甲\r\n乙\r\n来源：\r\n- A 10:00 ET · t\r\n- B\r\n丙\r\n丁");
  assert.equal(r.body, "甲\r\n乙\r\n丙\r\n丁");
  assert.deepEqual(r.sources, [{ outlet: "A", time: "10:00 ET", title: "t" }, { outlet: "B" }]);
});

test("linksOf", () => {
  assert.deepEqual(linksOf([{ outlet: "A", url: "https://a.example/1" }, { outlet: "B" }, { outlet: "C", url: "https://c.example/2" }]), ["https://a.example/1", "https://c.example/2"]);
  assert.deepEqual(linksOf(undefined), []);
});

test("desk-sources.ts imports nothing", async () => {
  const source = await readFile(join(HERE, "..", "src", "desk-sources.ts"), "utf8");
  assert.deepEqual(source.match(/^import\b.*$/gm) ?? [], []);
});

test("final review I3: a hostile whitespace run costs its length, in an entry and on the one line", () => {
  for (const run of [" ".repeat(80_000), "\t ".repeat(40_000), " ".repeat(40_000) + "·" + " ".repeat(40_000)]) {
    for (const text of ["来源：\n- CNBC" + run + "x", "来源：CNBC" + run + "x", "来源：\n- CNBC ·" + run + "11-20 10:10 ET" + run + "· title"]) {
      const started = performance.now();
      const out = splitSources(text);
      const ms = performance.now() - started;
      assert.ok(ms < 50, `${JSON.stringify(text.slice(0, 12))}: ${ms.toFixed(0)} ms for ${text.length} chars`);
      assert.equal(out.body, "");
      assert.ok(out.sources.length >= 1);
    }
  }
  // a run inside an entry reads as one space
  assert.deepEqual(splitSources("来源：\n- CNBC    11-20 10:10 ET   ·   Some   title").sources,
    [{ outlet: "CNBC", time: "11-20 10:10 ET", title: "Some title" }]);
});
