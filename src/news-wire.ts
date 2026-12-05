// face/src/news-wire.ts
/**
 * The news bus's wire, as the face reads it: the Market's `GET /api/news/bus` answer (market/src/live/news-bus.ts
 * `BusAnswer`: a cursor's items and every source's state) and its `GET /api/news/names` answer (each US share's
 * English name and Chinese names), declared here as the Market writes them. The face imports nothing of the Market's:
 * tests/news-wire.test.ts reads the Market's module as text and ties its types to these, member for member and field
 * for field.
 *
 * {@link readBusAnswer} and {@link readNamesAnswer} take what came over the wire and keep what is of the shape, so
 * nothing past them trusts the Market's bytes. A bus answer is its envelope or nothing; each item is kept made safe -
 * its times ISO instants written in UTC, its id bounded with no control, format or line-break character, its texts
 * through one cleaner (format characters out, one line, trimmed, cut; a title with nothing left drops its item), its
 * link a parsed `https://` one with no whitespace, control or format character or `null`, its symbols US tickers - or
 * dropped and counted; a source state of an unknown id or word is dropped, its reason cleaned as the texts are, its
 * times as an item's. The Market's `ok: true` beside the fields is not read.
 *
 * MODULE WEIGHT. Imports only src/symbols.ts, a leaf.
 * @module
 */
import { SYMBOL_RE } from "./symbols.ts";

export type NewsSourceId = "benzinga" | "finnhub" | "nasdaq" | "cls" | "futu" | "em" | "sina" | "ths";
export type NewsSourceWord = "ok" | "polling" | "delayed" | "off" | "refused" | "unavailable";
export interface BusItem {
  seq: number; id: string;                 // id is "<source>:<native id>"
  source: NewsSourceId; outlet: string;
  time: string; seenAt: string;            // ISO UTC
  title: string;                           // plain text, at most 200 characters
  summary: string;                         // plain text, at most 600 characters
  url: string | null;                      // https, at most 500 characters
  symbols: string[];                       // the US tickers the source itself tagged
  lang: "zh" | "en";
  importance: "high" | null;
}
export interface SourceState { id: NewsSourceId; state: NewsSourceWord; reason?: string; lastOkAt?: string; lastItemAt?: string }
export interface BusAnswer { epoch: string; next: number; items: BusItem[]; sources: SourceState[] }

/** Each US share's names, by its ticker: the English name (`""` when the Market knows none) and the Chinese names (none
 * when there is no Chinese name). */
export type NamesAnswer = Record<string, { en: string; zh: string[] }>;

/** Every source, in the order a bus answer lists them. */
export const NEWS_SOURCE_IDS: readonly NewsSourceId[] = ["benzinga", "finnhub", "nasdaq", "cls", "futu", "em", "sina", "ths"];
/** Every word a source's state says. */
export const NEWS_SOURCE_WORDS: readonly NewsSourceWord[] = ["ok", "polling", "delayed", "off", "refused", "unavailable"];
/** A bus item's fields, as {@link BusItem} declares them. */
export const BUS_ITEM_FIELDS: readonly (keyof BusItem)[] = ["seq", "id", "source", "outlet", "time", "seenAt", "title", "summary", "url", "symbols", "lang", "importance"];
/** A source state's fields, as {@link SourceState} declares them. */
export const SOURCE_STATE_FIELDS: readonly (keyof SourceState)[] = ["id", "state", "reason", "lastOkAt", "lastItemAt"];

/** The longest epoch an answer may carry, and the longest id (the Market's own bound), in characters. */
const EPOCH_MAX = 64,
  ID_MAX = 600;
/** The longest title, summary, outlet and source's reason kept, in code points, and the longest link kept, in
 * characters. */
const TITLE_MAX = 200,
  SUMMARY_MAX = 600,
  OUTLET_MAX = 80,
  REASON_MAX = 200,
  URL_MAX = 500;
/** An ISO-8601 instant that says its offset, `Z` or ±hh:mm: the Market's own rule (market/src/live/news-bus.ts
 * `INSTANT`). `Date.parse` alone is no check: V8's fallback parser reads `Dec 4 2026 (any text)` as a time. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
/** What an id may not hold: a control character, a format character (zero-width and bidi marks among them) or a line
 * break (a line or a paragraph separator). */
const ID_REFUSED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
/** What a link may not hold: whitespace (line breaks among them), a control character or a format character. */
const LINK_REFUSED = /[\s\p{Cc}\p{Cf}]/u;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** A seq or a cursor: a safe integer, at least 0. */
const isSeq = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isSourceId = (v: unknown): v is NewsSourceId => typeof v === "string" && (NEWS_SOURCE_IDS as readonly string[]).includes(v);
const isSourceWord = (v: unknown): v is NewsSourceWord => typeof v === "string" && (NEWS_SOURCE_WORDS as readonly string[]).includes(v);
/** The first `max` code points of `s` (a surrogate pair is one). */
const cut = (s: string, max: number): string => Array.from(s).slice(0, max).join("");
/** The one cleaner every outside text the reader keeps goes through: format characters (`\p{Cf}`: zero-width and bidi
 * marks among them) out, each run of control characters and whitespace (line breaks among it) one space, trimmed,
 * then cut at `max` code points. */
const cleanText = (s: string, max: number): string => cut(s.replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\s]+/gu, " ").trim(), max);

/** An {@link INSTANT} that names a time, written as ISO UTC (`toISOString`); `undefined` for anything else. */
function instantOf(v: unknown): string | undefined {
  if (typeof v !== "string" || !INSTANT.test(v)) return undefined;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

/** A link the face may print, as it came: `https://`, read by the URL parser as `https:`, holding nothing
 * {@link LINK_REFUSED} names (the parser itself would strip a line break and encode a bidi mark, so the text is checked
 * first), at most {@link URL_MAX} characters; `null` for any other. */
function linkOf(v: unknown): string | null {
  if (typeof v !== "string" || v.length > URL_MAX || !v.startsWith("https://") || LINK_REFUSED.test(v) || !URL.canParse(v)) return null;
  return new URL(v).protocol === "https:" ? v : null;
}

/** An item of the shape, made safe; `undefined` for any other. */
function itemOf(v: unknown): BusItem | undefined {
  if (!isRecord(v)) return undefined;
  const { seq, id, source, title, summary, lang, importance } = v;
  if (!isSeq(seq) || !isSourceId(source) || typeof id !== "string" || !id.startsWith(`${source}:`) || id.length > ID_MAX || ID_REFUSED.test(id)) {
    return undefined;
  }
  const time = instantOf(v.time);
  const seenAt = instantOf(v.seenAt);
  const titleText = typeof title === "string" ? cleanText(title, TITLE_MAX) : "";
  if (time === undefined || seenAt === undefined || titleText === "" || typeof summary !== "string") return undefined;
  if ((lang !== "zh" && lang !== "en") || (importance !== "high" && importance !== null)) return undefined;
  return {
    seq,
    id,
    source,
    outlet: typeof v.outlet === "string" ? cleanText(v.outlet, OUTLET_MAX) : "",
    time,
    seenAt,
    title: titleText,
    summary: cleanText(summary, SUMMARY_MAX),
    url: linkOf(v.url),
    symbols: Array.isArray(v.symbols) ? v.symbols.filter((s): s is string => typeof s === "string" && SYMBOL_RE.test(s)) : [],
    lang,
    importance,
  };
}

/** A source state of a known id and word, its optional fields kept when they are of the shape (left out, never
 * `undefined`): its reason cleaned and cut, left out when nothing is left; its two times as ISO UTC. `undefined` for
 * any other. */
function sourceStateOf(v: unknown): SourceState | undefined {
  if (!isRecord(v) || !isSourceId(v.id) || !isSourceWord(v.state)) return undefined;
  const reason = typeof v.reason === "string" ? cleanText(v.reason, REASON_MAX) : "";
  const lastOkAt = instantOf(v.lastOkAt);
  const lastItemAt = instantOf(v.lastItemAt);
  return {
    id: v.id,
    state: v.state,
    ...(reason !== "" ? { reason } : {}),
    ...(lastOkAt !== undefined ? { lastOkAt } : {}),
    ...(lastItemAt !== undefined ? { lastItemAt } : {}),
  };
}

/**
 * A bus answer as the face keeps it.
 * @param x - the Market's answer, parsed: `{ ok: true, epoch, next, items, sources }`.
 * @returns `undefined` unless `epoch` is a string of 1 to 64 characters, `next` a safe integer at least 0, and `items`
 * and `sources` arrays; else the answer, each item kept made safe or dropped (`dropped` counts them), each source state
 * of an unknown id or word dropped.
 */
export function readBusAnswer(x: unknown): { answer: BusAnswer; dropped: number } | undefined {
  if (!isRecord(x)) return undefined;
  const { epoch, next, items, sources } = x;
  if (typeof epoch !== "string" || epoch.length < 1 || epoch.length > EPOCH_MAX || !isSeq(next) || !Array.isArray(items) || !Array.isArray(sources)) {
    return undefined;
  }
  const kept: BusItem[] = [];
  for (const raw of items) {
    const item = itemOf(raw);
    if (item !== undefined) kept.push(item);
  }
  const states: SourceState[] = [];
  for (const raw of sources) {
    const state = sourceStateOf(raw);
    if (state !== undefined) states.push(state);
  }
  return { answer: { epoch, next, items: kept, sources: states }, dropped: items.length - kept.length };
}

/**
 * A names answer as the face keeps it.
 * @param x - the Market's answer, parsed: `{ ok: true, names: { <SYM>: { en, zh } } }`.
 * @returns `undefined` when `names` is no object; else its entries keyed by a US ticker (src/symbols.ts `SYMBOL_RE`,
 * so no answer is ever keyed `unreachable`) whose `en` is a string and `zh` an array of strings.
 */
export function readNamesAnswer(x: unknown): NamesAnswer | undefined {
  if (!isRecord(x) || !isRecord(x.names)) return undefined;
  const kept: [string, { en: string; zh: string[] }][] = [];
  for (const [symbol, v] of Object.entries(x.names)) {
    if (!SYMBOL_RE.test(symbol) || !isRecord(v) || typeof v.en !== "string" || !Array.isArray(v.zh)) continue;
    const zh = v.zh;
    if (zh.every((name): name is string => typeof name === "string")) kept.push([symbol, { en: v.en, zh: [...zh] }]);
  }
  return Object.fromEntries(kept);
}
