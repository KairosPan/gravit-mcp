// face/src/news-names.ts
/**
 * The names the news step judges (spec 2026-12-04-followed-company-news-design.md §5.3, §5.4), built from the news rule,
 * the book, the follows, what the Account holds and the Market's names answer - and the US symbols the bus is asked for.
 *
 * {@link buildNewsNames} takes them in this order, each key once (a later source adds its names to the row already
 * there, which keeps its `from`): the follows; the rule's own tickers (`rules`); what the rule's `holdings` brings, the
 * book's holdings then the Account's (`holdings`, §5.3: the file joined with the Account); the book's levels' symbols
 * when the rule says `levels` (`levels`). The rule's three are resolveSymbols' union (desk-book.ts, pinned by
 * tests/news-names.test.ts), written here so this module stays light. Only a US ticker is a symbol's row: an A share is
 * no name. With no rule there are the follows alone.
 *
 * A US row's names ({@link nameOfSymbol}): the Market's English name with its legal suffix and share class stripped, its
 * Chinese names, then the rule's aliases for the symbol; a US-listed follow's row has its own `name` and `names` before
 * them. Each is tagged by its script, kept once (English in any case) and never a ticker form, which the matcher finds
 * by itself; a Chinese name with a class mark (`谷歌-A`) is kept as it is and without the mark (`谷歌`).
 *
 * A FOLLOW'S ROW (spec §5.4 "A followed company's names"; plan 3's decision 4) is keyed as src/follow-shape.ts
 * `followKey` keys it - a US share's ticker, else the follow's id - and labelled by that ticker or the follow's `name`;
 * its names are its `name`, its `names`, then, for a listing outside the US, the forms a source writes it in
 * (src/follow-listing.ts `listingForms`: `00700.HK`, `0700.HK`), each once, the forms tagged English as any Latin name.
 * Only a US follow has a `usSymbol`: an unlisted company, an index, a person and a listing abroad are found by their
 * names alone. Two follows of one key (a hand-edited `follows.json` can hold them) are one row, the first's, the others'
 * names joined to it.
 *
 * MODULE WEIGHT. Light: types from desk-book.ts and news-wire.ts; values from news-match.ts, symbols.ts, follow-shape.ts
 * (a leaf) and follow-listing.ts, all light - never src/follows.ts nor src/desk.ts, which reaches this module through
 * src/news-headlines.ts (an import cycle: tests/news-names.test.ts probes it).
 * @module
 */
import type { Book, NewsRule } from "./desk-book.ts";
import { listingForms } from "./follow-listing.ts";
import { followKey } from "./follow-shape.ts";
import { langOf, tickerForms, type FollowName, type NewsName } from "./news-match.ts";
import type { NamesAnswer } from "./news-wire.ts";
import { marketOf } from "./symbols.ts";

/** The most US symbols the bus is asked for (the Market refuses a 31st). */
export const NEWS_SYMBOLS_MAX = 30;

/** A US ticker by the Market's rule (market/src/live/us-quotes.ts `US_TICKER`): the bus, names and per-symbol news
 * routes refuse a read naming any other. A face symbol may be wider (src/symbols.ts `SYMBOL_RE` takes `BF-B`). */
export const US_TICKER = /^[A-Z]{1,5}(\.[A-Z])?$/;

/** What the names are built from. */
export interface NewsNamesInput {
  rule: NewsRule | null; // desk-book.ts
  book: Book; // desk-book.ts
  follows: readonly FollowName[]; // [] until plan 3
  accountSymbols: readonly string[]; // US tickers the Account holds; [] until plan 3
  marketNames: Readonly<Record<string, { en: string; zh: string[] }>>;
}

/** A legal suffix at the end of an English name, in any case, with the comma or spaces before it and an optional
 * period. */
const COMPANY_SUFFIX = /[,\s]+(?:Inc|Corp|Corporation|Ltd|Holdings)\.?$/i;
/** A share class at the end of an English name (`Class A`), with the spaces and an optional comma or hyphen before it. */
const SHARE_CLASS = /[,\s-]+(?:Class|CLASS)\s+[A-Z]$/;
/** A class mark at the end of a Chinese name: a hyphen and one capital Latin letter (`谷歌-A`). */
const CLASS_MARK = /\s*-[A-Z]$/;

/**
 * An English company name without its trailing legal suffixes and share class: `Inc`, `Corp`, `Corporation`, `Ltd` and
 * `Holdings` in any case, each with an optional period and the comma or spaces before it, and `Class <one capital>` with
 * an optional comma or hyphen before it, removed again while one ends the name. Nothing else (`Platforms`, `Company`)
 * goes.
 * @param en - the Market's English name ("CoreWeave, Inc.", "Alphabet Inc. Class A").
 * @returns the name stripped ("CoreWeave", "Alphabet"), trimmed; a name that would be left empty stays as it was.
 */
export function stripCompanySuffix(en: string): string {
  let name = en.trim();
  for (;;) {
    const next = name.replace(SHARE_CLASS, "").replace(COMPANY_SUFFIX, "").trim();
    if (next === name || next === "") return name;
    name = next;
  }
}

/** `texts` added to `names`, each trimmed and tagged by its script - a Chinese name with a class mark both as it is and
 * without the mark; one left out when empty, already there (English in any case) or a ticker form of `usSymbol` in any
 * case. */
function addNames(names: NewsName["names"], texts: readonly string[], usSymbol: string | undefined): void {
  const forms = usSymbol === undefined ? [] : tickerForms(usSymbol);
  const sameOf = (text: string): string => (langOf(text) === "en" ? text.toLowerCase() : text);
  const held = new Set(names.map((n) => sameOf(n.text)));
  const each = texts.flatMap((raw) => {
    const text = raw.trim();
    return langOf(text) === "zh" && CLASS_MARK.test(text) ? [text, text.replace(CLASS_MARK, "")] : [text];
  });
  for (const text of each) {
    if (text === "" || forms.includes(text.toUpperCase()) || held.has(sameOf(text))) continue;
    held.add(sameOf(text));
    names.push({ text, lang: langOf(text) });
  }
}

/** A US symbol's names from the Market's answer: its English name stripped, then its Chinese names. */
function marketTexts(symbol: string, market: Readonly<NamesAnswer>): string[] {
  const named = Object.hasOwn(market, symbol) ? market[symbol] : undefined;
  return named === undefined ? [] : [stripCompanySuffix(named.en), ...named.zh];
}

/**
 * A US symbol's row.
 * @param symbol - a US ticker.
 * @param from - where it came from.
 * @param market - the Market's names answer; a symbol it does not name has its aliases alone.
 * @param aliases - the rule's aliases for it.
 * @returns `key`, `label` and `usSymbol` the symbol; its names the Market's English name stripped (when not empty), its
 * Chinese names, then the aliases, each tagged by its script, once (English in any case), none a ticker form.
 */
export function nameOfSymbol(symbol: string, from: NewsName["from"], market: NamesAnswer, aliases: readonly string[] = []): NewsName {
  const names: NewsName["names"] = [];
  addNames(names, [...marketTexts(symbol, market), ...aliases], symbol);
  return { key: symbol, label: symbol, from, usSymbol: symbol, names };
}

/** The forms a source writes a follow's listing in (src/follow-listing.ts `listingForms`): none for a US share, whose
 * ticker forms the matcher finds by itself, nor for an index, an unlisted company or a person. */
function formsOf(follow: FollowName): string[] {
  return follow.listing === null || follow.listing === "unlisted" || follow.symbol === undefined ? [] : listingForms(follow.listing, follow.symbol);
}

/**
 * The names the news step judges.
 * @param input - the rule (`null`: none), the book, the follows, the Account's US symbols and the Market's names.
 * @returns the rows in order - the follows, the rule's tickers, its holdings, its levels' - each key once; `[]` when
 * there is no rule and no follow. A follow's row is described in the module header.
 */
export function buildNewsNames(input: NewsNamesInput): NewsName[] {
  const { rule, book, follows, accountSymbols, marketNames } = input;
  const rows = new Map<string, NewsName>();
  const aliasesOf = (symbol: string): readonly string[] => (rule !== null && Object.hasOwn(rule.aliases, symbol) ? rule.aliases[symbol]! : []);
  const addSymbol = (symbol: string, from: NewsName["from"]): void => {
    if (marketOf(symbol) !== "us") return;
    const made = nameOfSymbol(symbol, from, marketNames, aliasesOf(symbol));
    const row = rows.get(symbol);
    if (row === undefined) rows.set(symbol, made);
    else addNames(row.names, made.names.map((n) => n.text), row.usSymbol);
  };

  for (const follow of follows) {
    const key = followKey(follow);
    /* followKey gives a US follow's ticker, any other follow's id */
    const us = key === follow.id ? undefined : key;
    let row = rows.get(key);
    if (row === undefined) {
      row = { key, label: us ?? follow.name, from: "follow", follow, ...(us !== undefined ? { usSymbol: us } : {}), names: [] };
      rows.set(key, row);
    }
    addNames(row.names, [follow.name, ...follow.names, ...formsOf(follow)], row.usSymbol);
    if (us !== undefined) addSymbol(us, "follow");
  }
  if (rule !== null) {
    for (const symbol of rule.symbols.symbols) addSymbol(symbol, "rules");
    if (rule.symbols.holdings) for (const symbol of [...book.holdings, ...accountSymbols]) addSymbol(symbol, "holdings");
    if (rule.symbols.levels) for (const symbol of book.levels) addSymbol(symbol, "levels");
  }
  return [...rows.values()];
}

/**
 * The US symbols the bus is asked for: those the Market's bus takes ({@link US_TICKER}) - one it refuses would fail the
 * whole read - so a symbol like `BF-B` stays a name, matched by its names, with no per-symbol read.
 * @param names - the names the step judges.
 * @returns each name's US symbol the Market's rule takes, in the names' order, once, at most {@link NEWS_SYMBOLS_MAX}.
 */
export function busSymbols(names: readonly NewsName[]): string[] {
  const symbols = new Set<string>();
  for (const name of names) if (name.usSymbol !== undefined && US_TICKER.test(name.usSymbol)) symbols.add(name.usSymbol);
  return [...symbols].slice(0, NEWS_SYMBOLS_MAX);
}
