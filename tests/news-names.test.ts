// face/tests/news-names.test.ts
/** The names the news step judges (src/news-names.ts, spec §5.3, §5.4): the follows, then the rule's tickers, its
 * holdings (the book's and the Account's) and its levels', US only, each key once; a US row's names from the Market's
 * answer and the rule's aliases, each tagged by its script; a follow's row keyed as src/follow-shape.ts keys it, its
 * listing's forms among its names; the US symbols the bus is asked for. */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { resolveSymbols, type Book, type NewsRule, type SymbolSet } from "../src/desk-book.ts";
import { listingForms } from "../src/follow-listing.ts";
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

test("a follow's row: its key, its label, its names and its listing's forms; a US-listed follow takes its symbol's row", () => {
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
  /* a follow listed elsewhere is keyed by its id, labelled by its name, its symbol no US one; its names gain the forms a
   * source writes its listing in (src/follow-listing.ts listingForms), each once, tagged English */
  const tencent: FollowName = { id: "f_tencent", name: "腾讯控股", kind: "company", listing: "HK", symbol: "00700", names: ["腾讯控股", "腾讯"] };
  const rows = buildNewsNames(input({ rule: null, follows: [OPENAI, tencent, NVDA_FOLLOW] }));
  assert.deepEqual(rows.map((n) => n.key), ["f_openai", "f_tencent", "NVDA"]);
  assert.deepEqual(rows[1], {
    key: "f_tencent",
    label: "腾讯控股",
    from: "follow",
    follow: tencent,
    names: [{ text: "腾讯控股", lang: "zh" }, { text: "腾讯", lang: "zh" }, { text: "00700.HK", lang: "en" }, { text: "0700.HK", lang: "en" }],
  });
  assert.equal(rows[2]!.usSymbol, "NVDA");
  /* a share in Korea or China has its listing's forms (src/follow-listing.ts pins which they are); an index, an unlisted
   * company and a person none */
  const forms = (follow: FollowName): string[] => buildNewsNames(input({ rule: null, follows: [follow] }))[0]!.names.map((n) => n.text);
  assert.deepEqual(forms({ id: "f_samsung", name: "三星电子", kind: "share", listing: "KR", symbol: "005930", names: ["三星电子", "Samsung"] }), [
    "三星电子", "Samsung", ...listingForms("KR", "005930"),
  ]);
  /* a Shanghai share's two forms, each joined */
  assert.deepEqual(forms({ id: "f_moutai", name: "贵州茅台", kind: "share", listing: "CN", symbol: "600519", names: ["茅台"] }), ["贵州茅台", "茅台", "600519.SH", "600519.SS"]);
  assert.ok(listingForms("KR", "005930").length > 0, "Korea has a form to add");
  const n225: FollowName = { id: "f_n225", name: "日经225", kind: "index", listing: "index", symbol: "jp:n225", names: ["日经225", "Nikkei 225"] };
  assert.deepEqual(buildNewsNames(input({ rule: null, follows: [n225] })), [
    { key: "f_n225", label: "日经225", from: "follow", follow: n225, names: [{ text: "日经225", lang: "zh" }, { text: "Nikkei 225", lang: "en" }] },
  ]);
  assert.deepEqual(forms({ id: "f_altman", name: "Sam Altman", kind: "person", listing: null, names: ["Sam Altman", "奥特曼"], note: "OpenAI 的 CEO" }), ["Sam Altman", "奥特曼"]);
});

test("a name both followed and in the rule is one row, from follow; two follows of one key are one row", () => {
  /* Review Focus 4: the rule over NVDA and a US follow of it are one row, keyed NVDA, matched once */
  const rule1 = rule({ symbols: ["NVDA"] });
  const both = buildNewsNames(input({ rule: rule1, follows: [NVDA_FOLLOW] }));
  assert.deepEqual(both.map((n) => [n.key, n.from, n.follow?.id]), [["NVDA", "follow", "f_nvda"]]);
  const item: BusItem = {
    seq: 1, id: "futu:1", source: "futu", outlet: "富途", time: "2026-12-04T19:02:00.000Z", seenAt: "2026-12-04T19:02:05.000Z",
    title: "英伟达(NVDA.O)遭SEC调查", summary: "", url: null, symbols: ["NVDA"], lang: "zh", importance: null,
  };
  assert.deepEqual(matchItem(item, both), [{ key: "NVDA", how: "tag", via: "NVDA" }]);
  /* without the follow, the rule's row */
  assert.deepEqual(buildNewsNames(input({ rule: rule1 })).map((n) => [n.key, n.from]), [["NVDA", "rules"]]);

  /* a hand-edited follows.json may hold two follows of one key: one row, the first follow's, the others' names joined */
  const again: FollowName = { id: "f_nvda2", name: "Nvidia", kind: "company", listing: "US", symbol: "NVDA", names: ["黄仁勋"] };
  const twice = buildNewsNames(input({ rule: null, follows: [NVDA_FOLLOW, again], marketNames: {} }));
  assert.deepEqual(twice, [
    {
      key: "NVDA", label: "NVDA", from: "follow", follow: NVDA_FOLLOW, usSymbol: "NVDA",
      names: [{ text: "英伟达", lang: "zh" }, { text: "老黄", lang: "zh" }, { text: "Nvidia", lang: "en" }, { text: "黄仁勋", lang: "zh" }],
    },
  ]);
  const copy: FollowName = { ...OPENAI, names: ["OpenAI", "ChatGPT", "GPT-5"] };
  assert.deepEqual(buildNewsNames(input({ rule: null, follows: [OPENAI, copy] })).map((n) => [n.key, n.follow?.names, n.names.map((x) => x.text)]), [
    ["f_openai", OPENAI.names, ["OpenAI", "奥特曼", "Sam Altman", "ChatGPT", "GPT-5"]],
  ]);
});

test("news-names.ts takes a follow's key and forms from the leaves: alone it loads no desk.ts and no follows.ts", async () => {
  const face = fileURLToPath(new URL("..", import.meta.url));
  const code = [
    'import { registerHooks } from "node:module";',
    'import { pathToFileURL } from "node:url";',
    "const seen = [];",
    "registerHooks({ resolve(specifier, context, next) { const resolved = next(specifier, context); seen.push(resolved.url); return resolved; } });",
    `await import(pathToFileURL(${JSON.stringify(join(face, "src", "news-names.ts"))}).href);`,
    'process.stdout.write(seen.join("\\n"));',
  ].join("\n");
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { cwd: face, timeout: 60_000 });
  const src = `${pathToFileURL(join(face, "src")).href}/`;
  const ours = new Set(stdout.split("\n").filter((url) => url.startsWith(src)).map((url) => url.slice(src.length)));
  for (const leaf of ["news-names.ts", "follow-shape.ts", "follow-listing.ts"]) assert.ok(ours.has(leaf), `${leaf} is loaded`);
  for (const heavy of ["desk.ts", "follows.ts"]) assert.ok(!ours.has(heavy), `${heavy} is not loaded`);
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
