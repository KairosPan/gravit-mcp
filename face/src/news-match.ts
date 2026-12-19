// face/src/news-match.ts
/**
 * Which bus item names which of the names the news step judges (spec 2026-12-04-followed-company-news-design.md §5.4),
 * the title key that makes a cross-feed copy one item (§5.5), and the words the step's two gates read: the macro words a
 * market-wide candidate needs and the hard words that push a name's item when no judgment came (§5.6).
 *
 * {@link matchItem} gives a name one match at most, the first way found, over the NFKC form of the item's title and
 * summary together whatever its `lang`: a source's own tag (`tag`); `$TICKER` in any case or a dotted form (`NVDA.O`)
 * in capitals (`name`); a listed name by its script, compared in its NFKC form - Chinese as a substring of two
 * characters or more, English in any case with no Latin-script letter and no digit beside it (`name`); the bare ticker
 * in capitals, three characters or more (`ticker`). Around a ticker form a letter or digit is an ASCII one. So an
 * ideograph, a bracket or punctuation beside `OpenAI` or `NVDA` is a boundary, and `Nvidian` is no `Nvidia`. An
 * English name of one word that begins with a capital is found only where the text's word begins with a capital too,
 * Title Case or ALL CAPS: `Intel` is not the `intel` of `US intel says…`, `News` not the `news` of `market news`, and
 * `OPENAI` is still `OpenAI`; a name of two words or more, one written in lower case and one that starts with a digit
 * are matched in any case. A follow's names are matched as any name's: an unlisted follow has no US symbol, so it is
 * never a tag or a ticker match. The judge decides whether the item is really about the name.
 *
 * The word lists are the spec's, in order, looked for in the NFKC form of a title, read as decision 5 of the plan reads
 * them: an entry that holds an ideograph is a substring; any other is English, on a boundary where it starts (no Latin letter or digit before) - all capitals
 * is case-sensitive and whole (`SEC` is not `SECOND`), a capital first is case-sensitive and may run on with lower-case
 * letters only, then ends on a boundary (`Fed` finds `Federal`, not `fed` nor `FedEx`), lowercase is case-insensitive and
 * may run on (`probe` finds `probed`).
 *
 * {@link titleKey} drops a leading dateline only when whitespace, punctuation or the end follows its 电 or 讯, so
 * `英伟达11月20日电话会议纪要` keeps its company.
 *
 * MODULE WEIGHT. Imports types only.
 * @module
 */
import type { BusItem, NewsSourceId } from "./news-wire.ts";

/** What a follow must offer to be matched. Plan 3's `Follow` satisfies it. */
export interface FollowName {
  id: string; // "f_…"
  name: string;
  kind: "company" | "share" | "index" | "person";
  listing: "US" | "HK" | "KR" | "TW" | "CN" | "index" | "unlisted" | null;
  symbol?: string;
  names: string[];
  note?: string;
}
/** One name the news step judges. `key` is a US ticker, or a follow's id for anything else. */
export interface NewsName {
  key: string;
  label: string; // what a message's first line calls it: "NVDA", "OpenAI"
  from: "follow" | "rules" | "holdings" | "levels";
  follow?: FollowName;
  usSymbol?: string; // set when the per-symbol sources can be asked for it
  names: { text: string; lang: "zh" | "en" }[]; // ticker forms are not in here
}
/** How an item names a name: `via` is the tag, the ticker form or the listed name that matched, as the name has it. */
export interface NewsMatch {
  key: string;
  how: "tag" | "name" | "ticker";
  via: string;
}

/** The market-wide index funds: a Benzinga or Finnhub item tagged with these alone is market-wide. */
export const INDEX_ETFS: readonly string[] = ["SPY", "QQQ", "DIA", "IWM"];

/** The macro words a market-wide candidate needs in its title (§5.4), Chinese and English. */
export const MACRO_WORDS_ZH: readonly string[] = [
  "美联储", "联储", "鲍威尔", "加息", "降息", "利率决议", "非农", "CPI", "通胀", "关税", "制裁", "出口管制", "战争", "袭击", "导弹", "空袭", "停火",
  "霍尔木兹", "原油", "欧佩克", "国债", "违约", "债务上限", "政府停摆", "银行", "倒闭", "破产", "熔断", "暂停交易",
];
export const MACRO_WORDS_EN: readonly string[] = [
  "Fed", "FOMC", "Powell", "rate hike", "rate cut", "tariff", "sanction", "export control", "missile", "strike", "ceasefire", "Hormuz", "OPEC",
  "Treasury", "default", "debt ceiling", "shutdown", "bank failure", "circuit breaker", "halt",
];
/** The hard words that push a name's item with no judgment (§5.6), Chinese and English. */
export const HARD_WORDS_ZH: readonly string[] = [
  "证监会", "SEC", "司法部", "调查", "起诉", "诉讼", "传唤", "罚款", "停牌", "辞任", "辞职", "下台", "财报", "指引", "收购", "合并", "破产", "出口管制", "制裁",
];
export const HARD_WORDS_EN: readonly string[] = [
  "SEC", "DOJ", "FTC", "probe", "investigation", "subpoena", "lawsuit", "sued", "indicted", "fined", "halted", "resigns", "steps down",
  "guidance", "earnings", "acquire", "merger", "bankruptcy", "export control", "sanction",
];

/** The five flash feeds: every item of theirs is market-wide. */
const FLASH_SOURCES: readonly NewsSourceId[] = ["cls", "futu", "em", "sina", "ths"];
/** A CJK ideograph. */
const IDEOGRAPH = /\p{Script=Han}/u;
/** A Latin letter or a digit: what may not touch a ticker form or an English word-list entry. */
const LATIN = "[A-Za-z0-9]";
/** What may not come before a dotted form or a bare ticker: a Latin letter, a digit, a dot or a dollar sign. */
const BEFORE_TICKER = "[A-Za-z0-9.$]";
/** A Latin-script letter (accented ones among them) or a digit of any script: what may not touch an English name. */
const LATIN_LETTER = "[\\p{Script=Latin}\\p{N}]";
/** A capital letter at the start: of a one-word English name, and of the text's word it is found as. */
const CAPITAL = /^\p{Lu}/u;
/** The shortest ticker matched bare, and the shortest Chinese name matched, in characters. */
const BARE_TICKER_MIN = 3,
  ZH_NAME_MIN = 2;
/** The dotted forms of a ticker, after it. */
const DOTTED = [".O", ".OQ", ".N", ".US"] as const;
/** A leading dateline (`财联社11月22日电，`): two to eight letters or ideographs, a month and a day, 电 or 讯 followed by
 * whitespace, punctuation or the end (`电话` is none), and the punctuation after; read after NFKC and lower-casing. */
const DATELINE = /^[\s\p{P}]*\p{L}{2,8}\s*\d{1,2}月\d{1,2}日\s*[电讯](?=[\s\p{P}]|$)[\s\p{P}]*/u;
/** What a title key drops: whitespace, punctuation (【】 among it) and symbols (a bar, a plus, a currency sign). */
const KEY_DROPS = /[\s\p{P}\p{S}]/gu;

/** `text` with every character a pattern reads as syntax escaped. */
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `zh` when `text` holds a CJK ideograph, else `en`. */
export function langOf(text: string): "zh" | "en" {
  return IDEOGRAPH.test(text) ? "zh" : "en";
}

/** A ticker's forms: itself, `$` before it, and its four dotted forms. */
export function tickerForms(symbol: string): string[] {
  return [symbol, `$${symbol}`, ...DOTTED.map((dot) => `${symbol}${dot}`)];
}

/**
 * The title key two copies of one item share (§5.5 step 2): NFKC, lower-case, a leading dateline removed, then every
 * whitespace, punctuation and symbol character.
 * @param title - an item's title.
 */
export function titleKey(title: string): string {
  return title.normalize("NFKC").toLowerCase().replace(DATELINE, "").replace(KEY_DROPS, "");
}

/** An item's title and summary as one text in NFKC form (a line break between, so nothing is found across the two), and
 * lower-cased. Each check below makes a literal check before its pattern: a first poll matches thousands of items, and
 * a pattern costs a scan. */
interface ItemText {
  text: string;
  lower: string;
}

/** The ticker form of `symbol` the text holds, as the name has it: `$SYMBOL` in any case, then a dotted form in
 * capitals, the shorter dotted forms first; none with a Latin letter or digit after it, a dotted form with none of
 * {@link BEFORE_TICKER} before it. */
function formIn({ text }: ItemText, symbol: string): string | undefined {
  if (text.includes("$") && new RegExp(`\\$${escaped(symbol)}(?!${LATIN})`, "i").test(text)) return `$${symbol}`;
  if (!text.includes(`${symbol}.`)) return undefined;
  for (const dot of DOTTED) {
    const form = `${symbol}${dot}`;
    if (new RegExp(`(?<!${BEFORE_TICKER})${escaped(form)}(?!${LATIN})`).test(text)) return form;
  }
  return undefined;
}

/** Whether the text holds the listed name, in its NFKC form: a Chinese one as a substring of {@link ZH_NAME_MIN}
 * characters or more, an English one in any case (the two lower-cased) with no Latin-script letter and no digit on
 * either side - but an English name of one word that begins with a capital ({@link isCapitalWord}) only where the
 * text's word begins with a capital too (`Intel` is not `intel`; `OPENAI` is `OpenAI`). */
function nameIn({ text, lower }: ItemText, name: NewsName["names"][number]): boolean {
  const listed = name.text.normalize("NFKC");
  if (listed.trim() === "") return false;
  if (name.lang === "zh") return Array.from(listed).length >= ZH_NAME_MIN && text.includes(listed);
  const en = listed.toLowerCase();
  if (!lower.includes(en)) return false;
  const whole = `(?<!${LATIN_LETTER})${escaped(en)}(?!${LATIN_LETTER})`;
  if (!isCapitalWord(listed)) return new RegExp(whole, "u").test(lower);
  /* in the text as written, any case, each place looked at: the first letter of one is a capital */
  for (const found of text.matchAll(new RegExp(whole, "giu"))) if (CAPITAL.test(found[0])) return true;
  return false;
}

/** Whether a listed English name is one word that begins with a capital letter: one the operator or the Market wrote
 * `Intel`, `NVIDIA` or `OpenAI`, which a common word in lower case (`intel`, `news`) must not stand for. A name of two
 * words or more, or one written in lower case (`chatgpt`, the operator's choice) or starting with a digit (a listing's
 * form, `00700.HK`), is matched in any case. */
function isCapitalWord(listed: string): boolean {
  return CAPITAL.test(listed) && !/\s/u.test(listed.trim());
}

/** Whether the text holds the bare ticker: in capitals, {@link BARE_TICKER_MIN} characters or more, none of
 * {@link BEFORE_TICKER} before it and no Latin letter or digit after. */
function bareTickerIn({ text }: ItemText, symbol: string): boolean {
  return symbol.length >= BARE_TICKER_MIN && text.includes(symbol) && new RegExp(`(?<!${BEFORE_TICKER})${escaped(symbol)}(?!${LATIN})`).test(text);
}

/** The first way `item` names `name`, in the order {@link matchItem} reads them. */
function matchOf(item: BusItem, read: ItemText, name: NewsName): Omit<NewsMatch, "key"> | undefined {
  const symbol = name.usSymbol;
  if (symbol !== undefined && item.symbols.includes(symbol)) return { how: "tag", via: symbol };
  const form = symbol === undefined ? undefined : formIn(read, symbol);
  if (form !== undefined) return { how: "name", via: form };
  const listed = name.names.find((n) => nameIn(read, n));
  if (listed !== undefined) return { how: "name", via: listed.text };
  if (symbol !== undefined && bareTickerIn(read, symbol)) return { how: "ticker", via: symbol };
  return undefined;
}

/**
 * The names `item` names, one match a name, in the names' order.
 * @param item - a bus item; its title and summary are read together in NFKC form (never one text across the two),
 * whatever its `lang`.
 * @param names - the names the step judges ({@link NewsName}).
 * @returns each name's first match: `tag` when the source tagged its US symbol; `name` for `$SYMBOL` in any case, a
 * dotted form in capitals, or a listed name (`via` as listed; a one-word English one that begins with a capital, where
 * the text's word begins with one); `ticker` for the bare symbol in capitals, three characters or more.
 */
export function matchItem(item: BusItem, names: readonly NewsName[]): NewsMatch[] {
  const text = `${item.title}\n${item.summary}`.normalize("NFKC");
  const read: ItemText = { text, lower: text.toLowerCase() };
  const out: NewsMatch[] = [];
  for (const name of names) {
    const found = matchOf(item, read, name);
    if (found !== undefined) out.push({ key: name.key, ...found });
  }
  return out;
}

/**
 * Whether an item is from a market-wide source (§5.4): a flash feed (财联社, 富途, 东方财富, 新浪, 同花顺), or Finnhub or
 * Benzinga with no symbols or only {@link INDEX_ETFS}; never Nasdaq, which is asked per symbol.
 * @param item - a bus item.
 */
export function isMarketWideSource(item: BusItem): boolean {
  if (FLASH_SOURCES.includes(item.source)) return true;
  if (item.source === "finnhub" || item.source === "benzinga") return item.symbols.every((symbol) => INDEX_ETFS.includes(symbol));
  return false;
}

/** A word-list entry's test, as decision 5 reads it (see the module's header). */
function finderOf(entry: string): (title: string) => boolean {
  if (langOf(entry) === "zh") return (title) => title.includes(entry);
  const start = `(?<!${LATIN})${escaped(entry)}`;
  const pattern =
    entry === entry.toUpperCase()
      ? new RegExp(`${start}(?!${LATIN})`)
      : /^[A-Z]/.test(entry)
        ? new RegExp(`${start}[a-z]*(?!${LATIN})`)
        : new RegExp(start, "i");
  return (title) => pattern.test(title);
}

/** A word list's finder over the NFKC form of a title (a full-width `ＳＥＣ` is `SEC`): the Chinese list's entries, then
 * the English list's, each in its order. */
function wordFinder(zh: readonly string[], en: readonly string[]): (title: string) => string | undefined {
  const entries = [...zh, ...en].map((entry) => ({ entry, holds: finderOf(entry) }));
  return (title) => {
    const folded = title.normalize("NFKC");
    return entries.find(({ holds }) => holds(folded))?.entry;
  };
}

const macroWord = wordFinder(MACRO_WORDS_ZH, MACRO_WORDS_EN);
const hardWord = wordFinder(HARD_WORDS_ZH, HARD_WORDS_EN);

/**
 * The macro word `title` holds, in its NFKC form: the first entry found, the Chinese list's then the English list's,
 * each in its order.
 * @param title - an item's title.
 * @returns the entry as the list has it, or `undefined`.
 */
export function macroWordOf(title: string): string | undefined {
  return macroWord(title);
}

/**
 * The hard word `title` holds, in its NFKC form: the first entry found, the Chinese list's then the English list's,
 * each in its order.
 * @param title - an item's title.
 * @returns the entry as the list has it, or `undefined`.
 */
export function hardWordOf(title: string): string | undefined {
  return hardWord(title);
}
