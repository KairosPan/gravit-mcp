// face/tests/news-names.test.ts
/** The names the news step judges (src/news-names.ts, spec §5.3, §5.4): the follows, then the rule's tickers, its
 * holdings (the book's and the Account's) and its levels', US only, each key once; a US row's names from the Market's
 * answer and the rule's aliases, each tagged by its script; the US symbols the bus is asked for. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveSymbols, type Book, type NewsRule, type SymbolSet } from "../src/desk-book.ts";
import { matchItem, type FollowName } from "../src/news-match.ts";
import { NEWS_SYMBOLS_MAX, US_TICKER, buildNewsNames, busSymbols, nameOfSymbol, stripCompanySuffix, type NewsNamesInput } from "../src/news-names.ts";
import type { BusItem, NamesAnswer } from "../src/news-wire.ts";
import { marketOf } from "../src/symbols.ts";

const MARKET: NamesAnswer = {
  NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] },
  AAPL: { en: "Apple Inc.", zh: ["苹果"] },
  CRWV: { en: "CoreWeave, Inc.", zh: [] },
};

/** The news rule as desk-book.ts loads it, its symbols and aliases as given. */
const rule = (symbols: Partial<SymbolSet>, aliases: Record<string, string[]> = {}): NewsRule => ({
  file: "desk/rules.yml",
  index: 6,
  id: "news",
  kind: "news",
  symbols: { holdings: false, levels: false, symbols: [], ...symbols },
  annotate: false,
  urgent: false,
  market: true,
  aliases,
  brief: true,
});
const RULE = rule({ holdings: true, levels: true, symbols: ["NVDA", "CRWV"] });
const BOOK: Book = { holdings: ["NVDA", "AAPL", "600519"], levels: ["INTC"] };
const input = (over: Partial<NewsNamesInput>): NewsNamesInput => ({ rule: RULE, book: BOOK, follows: [], accountSymbols: [], marketNames: MARKET, ...over });

const OPENAI: FollowName = {
  id: "f_openai",
  name: "OpenAI",
  kind: "company",
  listing: "unlisted",
  names: ["OpenAI", "奥特曼", "Sam Altman", "ChatGPT"],
};
const NVDA_FOLLOW: FollowName = { id: "f_nvda", name: "英伟达", kind: "share", listing: "US", symbol: "NVDA", names: ["老黄"] };

test("the rule's tickers, then its holdings and levels, US only, each once", () => {
  assert.deepEqual(buildNewsNames(input({})), [
    { key: "NVDA", label: "NVDA", from: "rules", usSymbol: "NVDA", names: [{ text: "NVIDIA", lang: "en" }, { text: "英伟达", lang: "zh" }] },
    { key: "CRWV", label: "CRWV", from: "rules", usSymbol: "CRWV", names: [{ text: "CoreWeave", lang: "en" }] },
    { key: "AAPL", label: "AAPL", from: "holdings", usSymbol: "AAPL", names: [{ text: "Apple", lang: "en" }, { text: "苹果", lang: "zh" }] },
    { key: "INTC", label: "INTC", from: "levels", usSymbol: "INTC", names: [] },
  ]);
  /* a word the rule does not say brings nothing */
  assert.deepEqual(buildNewsNames(input({ rule: rule({ symbols: ["NVDA"] }) })).map((n) => n.key), ["NVDA"]);
});

test("aliases join their symbol's names, each by its script", () => {
  const names = buildNewsNames(input({ rule: rule(RULE.symbols, { NVDA: ["黄仁勋", "Jensen Huang", "NVDA"], MSFT: ["微软"] }) }));
  assert.deepEqual(names[0]!.names, [
    { text: "NVIDIA", lang: "en" },
    { text: "英伟达", lang: "zh" },
    { text: "黄仁勋", lang: "zh" },
    { text: "Jensen Huang", lang: "en" },
  ]);
  /* an alias key the rule never resolves to is kept, unused */
  assert.deepEqual(names.map((n) => n.key), ["NVDA", "CRWV", "AAPL", "INTC"]);
  /* English once in any case, Chinese once, and no ticker form in any case */
  assert.deepEqual(nameOfSymbol("NVDA", "holdings", MARKET, ["Nvidia", "英伟达", "$nvda", "NVDA.O", "nvda.us", "老黄"]), {
    key: "NVDA",
    label: "NVDA",
    from: "holdings",
    usSymbol: "NVDA",
    names: [{ text: "NVIDIA", lang: "en" }, { text: "英伟达", lang: "zh" }, { text: "老黄", lang: "zh" }],
  });
  /* a symbol the Market has not named has its aliases alone */
  assert.deepEqual(nameOfSymbol("TSLA", "rules", {}, ["特斯拉"]), { key: "TSLA", label: "TSLA", from: "rules", usSymbol: "TSLA", names: [{ text: "特斯拉", lang: "zh" }] });
});

test("no rule and no follow is no name", () => {
  assert.deepEqual(buildNewsNames(input({ rule: null })), []);
  assert.deepEqual(buildNewsNames(input({ rule: rule({}) })), []);
  /* with no rule, the follows alone: no holdings, no levels, no Account */
  assert.deepEqual(buildNewsNames(input({ rule: null, follows: [OPENAI], accountSymbols: ["MSFT"] })).map((n) => n.key), ["f_openai"]);
});

test("a follow is a row of its own; a US-listed follow takes its symbol's row", () => {
  const names = buildNewsNames(input({ follows: [OPENAI, NVDA_FOLLOW] }));
  assert.deepEqual(names.map((n) => n.key), ["f_openai", "NVDA", "CRWV", "AAPL", "INTC"]);
  assert.deepEqual(names[0], {
    key: "f_openai",
    label: "OpenAI",
    from: "follow",
    follow: OPENAI,
    names: [
      { text: "OpenAI", lang: "en" },
      { text: "奥特曼", lang: "zh" },
      { text: "Sam Altman", lang: "en" },
      { text: "ChatGPT", lang: "en" },
    ],
  });
  assert.deepEqual(names[1], {
    key: "NVDA",
    label: "NVDA",
    from: "follow",
    follow: NVDA_FOLLOW,
    usSymbol: "NVDA",
    names: [{ text: "英伟达", lang: "zh" }, { text: "老黄", lang: "zh" }, { text: "NVIDIA", lang: "en" }],
  });
  /* a follow listed elsewhere is keyed by its id, its symbol no US one */
  const tencent: FollowName = { id: "f_tencent", name: "腾讯", kind: "share", listing: "HK", symbol: "00700", names: ["腾讯控股", "Tencent"] };
  assert.deepEqual(buildNewsNames(input({ rule: null, follows: [tencent] })), [
    { key: "f_tencent", label: "腾讯", from: "follow", follow: tencent, names: [{ text: "腾讯", lang: "zh" }, { text: "腾讯控股", lang: "zh" }, { text: "Tencent", lang: "en" }] },
  ]);
});

test("the Account's US symbols are holdings", () => {
  const names = buildNewsNames(input({ accountSymbols: ["MSFT", "600519", "NVDA"] }));
  assert.deepEqual(names.map((n) => [n.key, n.from]), [["NVDA", "rules"], ["CRWV", "rules"], ["AAPL", "holdings"], ["MSFT", "holdings"], ["INTC", "levels"]]);
  /* they are what the rule's holdings brings: a rule without it takes none of them */
  assert.deepEqual(buildNewsNames(input({ rule: rule({ symbols: ["NVDA"], levels: true }), accountSymbols: ["MSFT"] })).map((n) => n.key), ["NVDA", "INTC"]);
});

test("buildNewsNames resolves as resolveSymbols does", () => {
  const book: Book = { holdings: ["AAPL", "600519", "NVDA", "MSFT"], levels: ["INTC", "000001", "AAPL", "TSLA"] };
  for (const holdings of [false, true]) {
    for (const levels of [false, true]) {
      for (const symbols of [[], ["NVDA", "CRWV"], ["TSLA", "AMD", "AAPL"]]) {
        const set: SymbolSet = { holdings, levels, symbols };
        const keys = buildNewsNames(input({ rule: rule(set), book })).map((n) => n.key);
        assert.equal(new Set(keys).size, keys.length);
        assert.deepEqual([...keys].sort(), resolveSymbols(set, book).filter((s) => marketOf(s) === "us"), JSON.stringify(set));
      }
    }
  }
});

test("stripCompanySuffix", () => {
  assert.equal(stripCompanySuffix("NVIDIA Corporation"), "NVIDIA");
  assert.equal(stripCompanySuffix("Apple Inc."), "Apple");
  assert.equal(stripCompanySuffix("CoreWeave, Inc."), "CoreWeave");
  assert.equal(stripCompanySuffix("Alphabet Holdings Ltd"), "Alphabet");
  assert.equal(stripCompanySuffix("Corp"), "Corp");
  /* Tencent's own English names, its legal suffix after a comma and a period */
  assert.equal(stripCompanySuffix("Coreweave, Inc."), "Coreweave");
  assert.equal(stripCompanySuffix("Nvidia Corporation"), "Nvidia");
  assert.equal(stripCompanySuffix("Intel Corporation"), "Intel");
  /* in any case */
  assert.equal(stripCompanySuffix("NVIDIA CORPORATION"), "NVIDIA");
  /* a share class goes with the legal suffixes, a comma or a hyphen before it or not */
  assert.equal(stripCompanySuffix("Alphabet Inc. Class A"), "Alphabet");
  assert.equal(stripCompanySuffix("Berkshire Hathaway Inc. Class B"), "Berkshire Hathaway");
  assert.equal(stripCompanySuffix("Coinbase Global, Inc. Class A"), "Coinbase Global");
  assert.equal(stripCompanySuffix("Under Armour, Inc. - Class C"), "Under Armour");
  assert.equal(stripCompanySuffix("Example Corp, Class B"), "Example");
  /* and nothing else: only a trailing suffix, only a whole word, one capital for a class */
  assert.equal(stripCompanySuffix("Meta Platforms, Inc."), "Meta Platforms");
  assert.equal(stripCompanySuffix("Taiwan Semiconductor Manufacturing Company Ltd."), "Taiwan Semiconductor Manufacturing Company");
  assert.equal(stripCompanySuffix("Example Inc. Class AB"), "Example Inc. Class AB");
  assert.equal(stripCompanySuffix("Class A"), "Class A");
  assert.equal(stripCompanySuffix("Zinc"), "Zinc");
  assert.equal(stripCompanySuffix(""), "");
});

test("a Chinese name's class mark: the name as it is and without the mark", () => {
  const market: NamesAnswer = { GOOGL: { en: "Alphabet Inc. Class A", zh: ["谷歌-A"] } };
  const googl = nameOfSymbol("GOOGL", "rules", market, ["谷歌", "Google"]);
  assert.deepEqual(googl.names, [
    { text: "Alphabet", lang: "en" },
    { text: "谷歌-A", lang: "zh" },
    { text: "谷歌", lang: "zh" },
    { text: "Google", lang: "en" },
  ]);
  /* a Latin name keeps its hyphen and letter; a Chinese name with no mark is one name */
  assert.deepEqual(nameOfSymbol("X", "rules", {}, ["Foo-A", "英伟达"]).names, [{ text: "Foo-A", lang: "en" }, { text: "英伟达", lang: "zh" }]);
  const item: BusItem = {
    seq: 1, id: "cls:2", source: "cls", outlet: "财联社", time: "2026-12-04T19:02:00.000Z", seenAt: "2026-12-04T19:02:05.000Z",
    title: "谷歌发布新一代模型", summary: "", url: null, symbols: [], lang: "zh", importance: null,
  };
  assert.deepEqual(matchItem(item, [googl]), [{ key: "GOOGL", how: "name", via: "谷歌" }]);
});

test("Tencent's English name matches the headline's spelling", () => {
  const names = buildNewsNames(input({ rule: rule({ symbols: ["CRWV"] }), marketNames: { CRWV: { en: "Coreweave, Inc.", zh: [] } } }));
  assert.deepEqual(names[0]!.names, [{ text: "Coreweave", lang: "en" }]);
  const item: BusItem = {
    seq: 1, id: "em:1", source: "em", outlet: "东方财富", time: "2026-12-04T19:02:00.000Z", seenAt: "2026-12-04T19:02:05.000Z",
    title: "CoreWeave raises $2bn", summary: "", url: null, symbols: [], lang: "en", importance: null,
  };
  assert.deepEqual(matchItem(item, names), [{ key: "CRWV", how: "name", via: "Coreweave" }]);
});

test("busSymbols: at most 30 US symbols in the names' order", () => {
  assert.equal(NEWS_SYMBOLS_MAX, 30);
  /* TAA, TAB, …, TBI: tickers by the Market's rule */
  const tickers = Array.from({ length: 35 }, (_, i) => `T${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
  const names = buildNewsNames(input({ rule: rule({ symbols: tickers }), follows: [OPENAI] }));
  assert.equal(names.length, 36);
  assert.deepEqual(busSymbols(names), tickers.slice(0, 30));
  assert.deepEqual(busSymbols(buildNewsNames(input({ follows: [OPENAI, NVDA_FOLLOW] }))), ["NVDA", "CRWV", "AAPL", "INTC"]);
  assert.deepEqual(busSymbols([]), []);
});

test("busSymbols hands the bus only what the Market's bus takes: a hyphenated class is a name, never a symbol asked", () => {
  const names = buildNewsNames(input({ rule: rule({ symbols: ["NVDA", "BF-B", "BRK.B", "T10"] }) }));
  assert.deepEqual(names.map((n) => n.key), ["NVDA", "BF-B", "BRK.B", "T10"], "each is still a name");
  assert.deepEqual(busSymbols(names), ["NVDA", "BRK.B"]);
  /* the check is the Market's own rule (market/src/live/us-quotes.ts, which its bus and names routes apply) */
  const market = readFileSync(new URL("../../market/src/live/us-quotes.ts", import.meta.url), "utf8");
  assert.ok(market.includes(`export const US_TICKER = ${String(US_TICKER)};`), String(US_TICKER));
});
