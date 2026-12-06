// face/tests/news-match.test.ts
/** Which bus item names which of the names the news step judges (src/news-match.ts, spec §5.4): a source's own tag, a
 * `$TICKER` or a dotted ticker form, a listed name by its script, a bare ticker in capitals; one match a name, the first
 * way found. Then the title key that makes a cross-feed copy one item (§5.5), the market-wide sources, and the macro and
 * hard words as decision 5 reads them. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  HARD_WORDS_EN, HARD_WORDS_ZH, INDEX_ETFS, MACRO_WORDS_EN, MACRO_WORDS_ZH, hardWordOf, isMarketWideSource, langOf, macroWordOf, matchItem,
  tickerForms, titleKey, type NewsName,
} from "../src/news-match.ts";
import type { BusItem } from "../src/news-wire.ts";

/** A 财联社 item in Chinese, its fields `over` it. */
const item = (over: Partial<BusItem>): BusItem => ({
  seq: 1,
  id: "cls:1",
  source: "cls",
  outlet: "财联社",
  time: "2026-12-04T19:02:00.000Z",
  seenAt: "2026-12-04T19:02:05.000Z",
  title: "",
  summary: "",
  url: null,
  symbols: [],
  lang: "zh",
  importance: null,
  ...over,
});

/** A US share's row from the rule, its names tagged by their script. */
const row = (key: string, ...texts: string[]): NewsName => ({
  key,
  label: key,
  from: "rules",
  usSymbol: key,
  names: texts.map((text) => ({ text, lang: langOf(text) })),
});
const NAMES: readonly NewsName[] = [
  row("NVDA", "英伟达", "NVIDIA", "黄仁勋"),
  row("TSLA", "特斯拉"),
  row("ON", "安森美"),
  row("IT", "高德纳"),
  row("A"),
  row("INTC"),
  row("SOHU", "张朝阳"),
  row("AAPL", "苹果"),
];
const matched = (title: string, over: Partial<BusItem> = {}) => matchItem(item({ title, ...over }), NAMES);

test("a source's own tag is a tag match", () => {
  assert.deepEqual(matched("特斯拉(TSLA.O)发布FSD v15", { source: "futu", outlet: "富途", symbols: ["TSLA"] }), [
    { key: "TSLA", how: "tag", via: "TSLA" },
  ]);
});

test("a Chinese name is a substring match", () => {
  assert.deepEqual(matched("英伟达遭SEC调查"), [{ key: "NVDA", how: "name", via: "英伟达" }]);
  /* title and summary together, whatever the item's lang, and never across the two */
  assert.deepEqual(matchItem(item({ title: "Chip stocks slide", summary: "黄仁勋称需求强劲", lang: "en" }), NAMES), [
    { key: "NVDA", how: "name", via: "黄仁勋" },
  ]);
  assert.deepEqual(matchItem(item({ title: "传闻张", summary: "朝阳区" }), NAMES), []);
  /* a one-character Chinese name is never matched */
  assert.deepEqual(matchItem(item({ title: "金价上涨" }), [row("GLD", "金")]), []);
});

test("an English name matches whole, capitalised as a word begins; $TICKER and a dotted form are names", () => {
  assert.deepEqual(matched("Nvidia faces probe"), [{ key: "NVDA", how: "name", via: "NVIDIA" }]);
  /* the one-word rule (B2): NVIDIA is one word that begins with a capital, so a word in lower case is not it */
  assert.deepEqual(matched("nvidia faces probe"), []);
  assert.deepEqual(matched("Nvidian rally"), []);
  assert.deepEqual(matched("Buy $nvda now"), [{ key: "NVDA", how: "name", via: "$NVDA" }]);
  assert.deepEqual(matched("Intel (INTC.O) falls"), [{ key: "INTC", how: "name", via: "INTC.O" }]);
  /* the Market's own spelling of a name matches the headline's */
  assert.deepEqual(matchItem(item({ title: "CoreWeave signs a new deal" }), [row("CRWV", "Coreweave")]), [
    { key: "CRWV", how: "name", via: "Coreweave" },
  ]);
  /* an ideograph, a full-width bracket or punctuation beside an English name is a boundary; a Latin letter (accented
   * too) or a digit is none */
  assert.deepEqual(matchItem(item({ title: "英伟达NVIDIA" }), [row("X", "NVIDIA")]), [{ key: "X", how: "name", via: "NVIDIA" }]);
  const openai: NewsName = { key: "f_openai", label: "OpenAI", from: "follow", names: [{ text: "OpenAI", lang: "en" }] };
  for (const title of ["据报OpenAI 11月营收增长停滞", "OpenAI要求", "【OpenAI发布GPT-5】"]) {
    assert.deepEqual(matchItem(item({ title }), [openai]), [{ key: "f_openai", how: "name", via: "OpenAI" }], title);
  }
  assert.deepEqual(matchItem(item({ title: "CoreWeave股价大涨" }), [row("CRWV", "Coreweave")]), [{ key: "CRWV", how: "name", via: "Coreweave" }]);
  for (const title of ["Zincé rallies", "3NVIDIA", "NVIDIA2"]) {
    assert.deepEqual(matchItem(item({ title }), [row("X", "Zinc", "NVIDIA")]), [], title);
  }
  /* a dotted form in capitals, found before a listed name, the longer form when the shorter runs on, and never inside
   * another ticker's */
  assert.deepEqual(matched("英伟达涨超3%(NVDA.OQ)"), [{ key: "NVDA", how: "name", via: "NVDA.OQ" }]);
  assert.deepEqual(matchItem(item({ title: "NVDA.OQ涨超3%" }), [row("NVDA")]), [{ key: "NVDA", how: "name", via: "NVDA.OQ" }]);
  assert.deepEqual(matchItem(item({ title: "Rally (NVDA.O)" }), [row("A")]), []);
  assert.deepEqual(matchItem(item({ title: "intc.o falls" }), [row("INTC")]), []);
});

test("a bare ticker matches in capitals, three letters or more", () => {
  assert.deepEqual(matched("NVDA falls 5%"), [{ key: "NVDA", how: "ticker", via: "NVDA" }]);
  for (const title of ["nvda falls", "ON the move", "IT spending rises", "A shares slip"]) assert.deepEqual(matched(title), [], title);
  assert.deepEqual(matched("$ON jumps"), [{ key: "ON", how: "name", via: "$ON" }]);
  /* bounded by letters and digits, not by ideographs */
  assert.deepEqual(matchItem(item({ title: "NVDA盘前涨3%" }), [row("NVDA")]), [{ key: "NVDA", how: "ticker", via: "NVDA" }]);
  for (const title of ["XNVDA up", "NVDAX up", "NVDA2 up", "FOO.NVDA up"]) assert.deepEqual(matchItem(item({ title }), [row("NVDA")]), [], title);
});

test("full-width text is folded before it is matched; via is the name as listed", () => {
  /* full-width capitals and digits, made from their ASCII ones */
  const wide = (s: string): string => s.replace(/[A-Za-z0-9]/g, (c) => String.fromCodePoint(c.codePointAt(0)! + 0xfee0));
  assert.deepEqual(matched(`${wide("NVDA")}盘前涨3%`), [{ key: "NVDA", how: "ticker", via: "NVDA" }]);
  assert.deepEqual(matched(`${wide("NVIDIA")}发布`), [{ key: "NVDA", how: "name", via: "NVIDIA" }]);
  assert.deepEqual(matched(`英伟达（${wide("NVDA")}.${wide("O")}）`), [{ key: "NVDA", how: "name", via: "NVDA.O" }]);
  /* a name listed in full-width is compared folded, and reported as listed */
  const listed = wide("OpenAI");
  assert.deepEqual(matchItem(item({ title: "OpenAI raises" }), [row("X", listed)]), [{ key: "X", how: "name", via: listed }]);
});

test("a namesake and the fruit are matches the judge settles", () => {
  assert.deepEqual(matched("张朝阳被证监会出具警示函"), [{ key: "SOHU", how: "name", via: "张朝阳" }]);
  assert.deepEqual(matched("苹果价格上涨"), [{ key: "AAPL", how: "name", via: "苹果" }]);
});

test("one match a name, the tag first", () => {
  assert.deepEqual(matched("英伟达遭SEC调查", { symbols: ["NVDA"] }), [{ key: "NVDA", how: "tag", via: "NVDA" }]);
  /* each name once, in the names' order */
  assert.deepEqual(matched("英伟达与特斯拉 NVDA TSLA"), [
    { key: "NVDA", how: "name", via: "英伟达" },
    { key: "TSLA", how: "name", via: "特斯拉" },
  ]);
  /* a name with no US symbol is found by its names alone */
  const openai: NewsName = { key: "f_openai", label: "OpenAI", from: "follow", names: [{ text: "OpenAI", lang: "en" }] };
  assert.deepEqual(matchItem(item({ title: "OpenAI raises", symbols: ["OPENAI"] }), [openai]), [{ key: "f_openai", how: "name", via: "OpenAI" }]);
  /* an unlisted follow is never a tag match: a 富途 item tagged TSLA that names 奥特曼 is the follow's by name alone, and
   * OPENAI in capitals is its name, never a ticker */
  const follow: NewsName = {
    key: "f_openai", label: "OpenAI", from: "follow",
    names: ["OpenAI", "奥特曼", "Sam Altman", "ChatGPT"].map((text) => ({ text, lang: langOf(text) })),
  };
  assert.deepEqual(matchItem(item({ source: "futu", outlet: "富途", title: "奥特曼称特斯拉(TSLA.O)将用上GPT", symbols: ["TSLA"] }), [follow]), [
    { key: "f_openai", how: "name", via: "奥特曼" },
  ]);
  assert.deepEqual(matchItem(item({ title: "OPENAI TO RAISE $40BN", symbols: ["OPENAI"] }), [follow]), [{ key: "f_openai", how: "name", via: "OpenAI" }]);
});

test("a one-word English name that begins with a capital is found only where the text's word begins with one (B2)", () => {
  const one = (text: string, ...names: string[]): NewsName => ({ key: "X", label: "X", from: "follow", names: [text, ...names].map((t) => ({ text: t, lang: langOf(t) })) });
  const hit = (title: string, name: NewsName): boolean => matchItem(item({ title }), [name]).length > 0;
  /* Intel misses a lower-case intel; Title Case and ALL CAPS are it */
  const intel = one("Intel");
  for (const title of ["US intel says the strike was planned", "intel briefing"]) assert.equal(hit(title, intel), false, title);
  for (const title of ["Intel cuts 15% of jobs", "INTEL TO CUT JOBS", "英特尔Intel裁员"]) assert.equal(hit(title, intel), true, title);
  /* the text's every word is looked at: a later capitalised one is it */
  assert.deepEqual(matchItem(item({ title: "intel on Intel's fab" }), [intel]), [{ key: "X", how: "name", via: "Intel" }]);
  /* OPENAI still finds OpenAI; News misses market news */
  assert.equal(hit("OPENAI TO RAISE $40BN", one("OpenAI")), true);
  assert.equal(hit("openai to raise", one("OpenAI")), false);
  assert.equal(hit("market news today", one("News")), false);
  assert.equal(hit("News Corp to sell its stake", one("News")), true);
  /* beside an ideograph still */
  assert.equal(hit("据报OpenAI营收", one("OpenAI")), true);
  /* a name the operator wrote in lower case is matched as written, in any case */
  const chatgpt = one("chatgpt");
  for (const title of ["ChatGPT outage", "CHATGPT DOWN", "chatgpt is down"]) assert.equal(hit(title, chatgpt), true, title);
  /* a name of two words or more, in any case, as before */
  for (const title of ["sam altman says", "SAM ALTMAN SAYS", "Sam Altman says"]) assert.equal(hit(title, one("Sam Altman")), true, title);
  /* a ticker form and a Chinese name, as before */
  assert.deepEqual(matchItem(item({ title: "Buy $nvda now" }), [row("NVDA", "NVIDIA")]), [{ key: "NVDA", how: "name", via: "$NVDA" }]);
  assert.equal(hit("腾讯控股(00700.hk)涨3%", one("00700.HK")), true, "a listing's form, which begins with a digit");
  assert.equal(hit("英伟达遭调查", one("英伟达")), true);
  /* a name listed in full-width is read in its NFKC form: it begins with a capital */
  const wide = "OpenAI".replace(/[A-Za-z]/g, (c) => String.fromCodePoint(c.codePointAt(0)! + 0xfee0));
  assert.equal(hit("openai to raise", one(wide)), false);
  assert.equal(hit("OpenAI to raise", one(wide)), true);
});

test("the ticker forms", () => {
  assert.deepEqual(tickerForms("NVDA"), ["NVDA", "$NVDA", "NVDA.O", "NVDA.OQ", "NVDA.N", "NVDA.US"]);
  assert.equal(langOf("Jensen Huang"), "en");
  assert.equal(langOf("黄仁勋"), "zh");
  assert.equal(langOf("英伟达NVIDIA"), "zh");
});

test("titleKey: the FSD copies are one key, a dateline is no part of it", () => {
  const key = titleKey("【特斯拉开始推送FSDv15】");
  assert.equal(key, "特斯拉开始推送fsdv15");
  for (const copy of ["特斯拉开始推送 FSDv 15", "财联社11月22日电，特斯拉开始推送FSDv15", "特斯拉开始推送ＦＳＤｖ１５"]) {
    assert.equal(titleKey(copy), key, copy);
  }
  assert.notEqual(titleKey("特斯拉开始推送FSDv14"), key);
  assert.equal(titleKey("【】，。"), "");
  /* a dateline ends in 电 or 讯 only before whitespace, punctuation or the end: 电话 is no dateline */
  const nvda = titleKey("英伟达11月20日电话会议纪要");
  const nio = titleKey("蔚来11月20日电话会议纪要");
  assert.notEqual(nvda, nio);
  assert.ok(nvda.includes("英伟达") && nio.includes("蔚来"), `${nvda} ${nio}`);
  for (const copy of ["财联社11月22日电，特斯拉发布FSD v15", "财联社 11月22日电 特斯拉发布FSD v15"]) {
    assert.equal(titleKey(copy), titleKey("特斯拉发布FSD v15"), copy);
  }
  assert.equal(titleKey("财联社11月22日讯"), "");
  /* symbols go as punctuation does: a full-width bar is a space */
  assert.equal(titleKey("特斯拉｜FSD v15"), titleKey("特斯拉 FSD v15"));
});

test("the market-wide sources", () => {
  assert.equal(isMarketWideSource(item({})), true);
  for (const source of ["futu", "em", "sina", "ths"] as const) assert.equal(isMarketWideSource(item({ source })), true, source);
  assert.equal(isMarketWideSource(item({ source: "nasdaq", symbols: [] })), false);
  assert.equal(isMarketWideSource(item({ source: "benzinga", symbols: ["SPY"] })), true);
  assert.equal(isMarketWideSource(item({ source: "benzinga", symbols: ["NVDA"] })), false);
  assert.equal(isMarketWideSource(item({ source: "benzinga", symbols: ["SPY", "NVDA"] })), false);
  assert.equal(isMarketWideSource(item({ source: "finnhub", symbols: [] })), true);
  assert.equal(isMarketWideSource(item({ source: "finnhub", symbols: ["QQQ", "DIA", "IWM"] })), true);
  assert.deepEqual(INDEX_ETFS, ["SPY", "QQQ", "DIA", "IWM"]);
});

test("the macro and hard words, as decision 5 reads them", () => {
  assert.equal(macroWordOf("美联储意外降息50个基点"), "美联储");
  assert.equal(macroWordOf("Fed cuts rates"), "Fed");
  assert.equal(macroWordOf("fed up with it"), undefined);
  assert.equal(macroWordOf("Federal Reserve holds"), "Fed");
  assert.equal(hardWordOf("Nvidia faces SEC probe over accounting, Reuters says"), "SEC");
  assert.equal(hardWordOf("SECOND quarter"), undefined);
  assert.equal(hardWordOf("board probed"), "probe");
  assert.equal(hardWordOf("英伟达CEO辞任"), "辞任");
  /* a Latin entry read as English, its neighbours ideographs; a word starts on a boundary */
  assert.equal(hardWordOf("英伟达遭SEC调查"), "SEC");
  assert.equal(macroWordOf("美国11月CPI超预期"), "CPI");
  assert.equal(hardWordOf("Apple issued new guidance"), "guidance");
  assert.equal(macroWordOf("OPEC+会议决定增产"), "OPEC");
  /* a capitalised entry runs on with lower-case letters only, then ends on a boundary */
  assert.equal(macroWordOf("Federal Reserve"), "Fed");
  assert.equal(macroWordOf("Fed's Waller speaks"), "Fed");
  assert.equal(macroWordOf("Fed官员讲话"), "Fed");
  assert.equal(macroWordOf("FedEx beats estimates"), undefined);
  assert.equal(macroWordOf("Fed2026 outlook"), undefined);
  assert.equal(hardWordOf("SECOND probe"), "probe");
  assert.equal(hardWordOf("Rivals probed"), "probe");
  /* full-width text is folded first, as matchItem folds it */
  const wide = (s: string): string => s.replace(/[A-Za-z0-9]/g, (c) => String.fromCodePoint(c.codePointAt(0)! + 0xfee0));
  assert.equal(hardWordOf(`英伟达遭${wide("SEC")}调查`), "SEC");
  assert.equal(macroWordOf(`美国11月${wide("CPI")}超预期`), "CPI");
  assert.equal(macroWordOf(`${wide("FOMC")}会议纪要`), "FOMC");

  assert.deepEqual(
    MACRO_WORDS_ZH,
    "美联储 联储 鲍威尔 加息 降息 利率决议 非农 CPI 通胀 关税 制裁 出口管制 战争 袭击 导弹 空袭 停火 霍尔木兹 原油 欧佩克 国债 违约 债务上限 政府停摆 银行 倒闭 破产 熔断 暂停交易".split(" "),
  );
  assert.deepEqual(MACRO_WORDS_EN, [
    "Fed", "FOMC", "Powell", "rate hike", "rate cut", "tariff", "sanction", "export control", "missile", "strike", "ceasefire", "Hormuz",
    "OPEC", "Treasury", "default", "debt ceiling", "shutdown", "bank failure", "circuit breaker", "halt",
  ]);
  assert.deepEqual(HARD_WORDS_ZH, "证监会 SEC 司法部 调查 起诉 诉讼 传唤 罚款 停牌 辞任 辞职 下台 财报 指引 收购 合并 破产 出口管制 制裁".split(" "));
  assert.deepEqual(HARD_WORDS_EN, [
    "SEC", "DOJ", "FTC", "probe", "investigation", "subpoena", "lawsuit", "sued", "indicted", "fined", "halted", "resigns", "steps down",
    "guidance", "earnings", "acquire", "merger", "bankruptcy", "export control", "sanction",
  ]);
});
