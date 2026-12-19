// face/src/news-text.ts
/** The news step's phone text (spec §5.7; plan 2's decisions 7, 8 and 12), pure: a news message in its four shapes, the
 * catch-up after quiet hours, the cap's line and the step's own phone lines. src/watch.ts's news step reads it; nothing
 * on the desk's own import path does (the plan's module weight: tests/desk-weight.test.ts lists it heavy).
 *
 * THE MESSAGE ({@link newsText}). Its lines, in order:
 * - the first line, the face's: `<label> · <category> · <certainty>` for a push, `<label> · 更新 · <category>` for an
 *   update (`大盘 · 更新` for a market-wide one, whose category is 大盘), `大盘 · <certainty>` market-wide,
 *   `<label> · 未经 gravit 判断` for a headline pushed without a judgment;
 * - the judge's line, or the source's title (as the step cleaned it) when nothing judged it;
 * - an update's `上一条 <time>：<line>`, the story's last sent line and its time; a market-wide message's
 *   `可能影响：<why>`, when the judge gave one;
 * - the sources line ({@link sourcesLine}): each outlet with its time, at most {@link NEWS_SOURCES_SHOWN}, then
 *   ` 等 <n> 家`; `(ET)`, `(ET, 周六)` or `(ET, 周日)` by the message's ET date; and ` · 发布于 <n> 分钟前` when the
 *   item was more than 10 minutes old at first sight;
 * - the price line ({@link priceLine}, {@link marketPriceLine}), rendered by the caller;
 * - the brief's word (`简报随后`), last, when there is one.
 *
 * A FOLLOW WITH NO PRICE (spec §5.7; plan 3's decision 5): an unlisted company's push is a `push` whose `price` is the
 * whole last line, {@link NEWS_UNLISTED} - `未上市 · 简报随后` when a brief follows, the word joined by the caller - and
 * whose `briefWord` is null; a person's says {@link NEWS_PERSON} in its place.
 *
 * TIMES are New York's, to the minute, dated `MM-DD` when not on the message's own ET date ({@link newsTime}). Every
 * `now` is the caller's: nothing here reads the clock.
 *
 * A PRICE is as the feed gave it, then its change - the quote's, else read from its previous close - to two places with
 * `+`, `−` (U+2212 MINUS SIGN, as the spec's examples print it) or no sign at `0.00%`, then `· <FEED> <time> ET`. A read
 * that failed, or a quote with no price, is said: `<SYMBOL> 价格不可用：<reason>`.
 *
 * Free text (a label, a line, a title, an outlet, a reason) is made one line, so a message keeps its lines; the step's
 * own phone lines ({@link NEWS_LINES}) are cut to 500 characters (code points) with a `…`, as the watch's are. The line
 * for a keyed source's refused key carries no text of the source's: its name and keys are the face's
 * ({@link KEYED_NEWS_SOURCES}), its status a number.
 * @module
 */
import { etDate, etTime } from "./et.ts";
import type { MarketQuote } from "./market-quotes.ts";
import type { NewsCategory, NewsCertainty } from "./news-ledger.ts";

/** A market-wide message's label, its first line's head. */
export const NEWS_MARKET_LABEL = "大盘";
/** What the first line says of a headline pushed without a judgment. */
export const NEWS_UNJUDGED = "未经 gravit 判断";
/** What an unlisted company's push says where a price line would be. */
export const NEWS_UNLISTED = "未上市";
/** What a person's push says where a price line would be. */
export const NEWS_PERSON = "人物";
/** The most sources a sources line names; past them it counts them all. */
export const NEWS_SOURCES_SHOWN = 4;
/** The most stories the catch-up lists; past them it counts the rest. */
export const CATCH_UP_LINES = 10;

/** The age, in minutes, at or below which a sources line says none. */
const AGE_UNSAID_MAX = 10;
/** The longest phone line of the step's own, in characters (code points). */
const LINE_MAX = 500;
/** A price change's minus: U+2212 MINUS SIGN. */
const MINUS = "−";

/** One source of a message: its outlet and the item's own time (ISO). */
export interface NewsStamp { outlet: string; time: string }

/** What a price line reads of a quote: every {@link MarketQuote} is one, and so is a foreign listing's price
 * (src/follow-listing.ts), which no `MarketQuote` can carry. */
export type QuoteFacts = Pick<MarketQuote, "price" | "prev_close" | "change" | "change_pct" | "as_of" | "feed">;

/** A price as the Market's read gave it, or why it gave none. */
export type PriceRead = { quote: QuoteFacts } | { unavailable: string };

/** A news message in one of its four shapes. `age` is the item's age at first sight, in minutes; `price` is the price
 * line as rendered; `briefWord`, when a string, is the last line. */
export type NewsMessage =
  | { kind: "push"; label: string; category: NewsCategory; certainty: NewsCertainty; line: string; sources: NewsStamp[]; age?: number; price: string; briefWord?: string | null }
  | { kind: "update"; label: string; category: NewsCategory; line: string; previous: { t: string; line: string }; sources: NewsStamp[]; age?: number; price: string; briefWord?: string | null }
  | { kind: "market"; certainty: NewsCertainty; line: string; why?: string; sources: NewsStamp[]; age?: number; price: string }
  | { kind: "unjudged"; label: string; title: string; sources: NewsStamp[]; age?: number; price: string };

/** Every line break of any kind, as src/alert-text.ts names them: CR, LF, VT, FF, NEL and the Unicode line and
 * paragraph separators. */
const LINE_BREAKS_RE = /[\n\r\v\f\x85\p{Zl}\p{Zp}]+/gu;

/** `text` as one line: each run of line breaks a space. */
const oneLine = (text: string): string => text.replace(LINE_BREAKS_RE, " ");

/** `text` as one line, cut to {@link LINE_MAX} characters (code points), the last a `…` when it is cut. */
function cut(text: string): string {
  const chars = [...oneLine(text)];
  return chars.length <= LINE_MAX ? chars.join("") : `${chars.slice(0, LINE_MAX - 1).join("")}…`;
}

/**
 * An instant as a message writes it, New York's wall clock to the minute: `14:02` on `now`'s ET date, `11-19 21:00` on
 * another. A time `Date` cannot read stays as given, on one line.
 * @param iso - the instant.
 * @param now - the message's time.
 */
export function newsTime(iso: string, now: number): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return oneLine(iso);
  const at = new Date(ms);
  const clock = etTime(at).replace(/ ET$/, "");
  const date = etDate(at);
  return date === etDate(new Date(now)) ? clock : `${date.slice(5)} ${clock}`;
}

/** The mark of a weekend ET date (`YYYY-MM-DD`): `, 周六` on a Saturday, `, 周日` on a Sunday, else nothing. */
function weekendMark(date: string): string {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 6 ? ", 周六" : day === 0 ? ", 周日" : "";
}

/**
 * The sources line: `来源：Benzinga 14:02 · 财联社 14:03 (ET)` - at most {@link NEWS_SOURCES_SHOWN} named, in the order
 * given, then ` 等 <n> 家` counting them all; `(ET, 周六)` or `(ET, 周日)` when `now`'s ET date is a weekend's; then
 * ` · 发布于 <n> 分钟前` when `age`, in whole minutes, is above 10 - none at or below it, or for a time ahead of `now`.
 * @param sources - the message's sources.
 * @param now - the message's time.
 * @param age - the item's age at first sight, in minutes; absent for none to say.
 */
export function sourcesLine(sources: readonly NewsStamp[], now: number, age?: number): string {
  const named = sources.slice(0, NEWS_SOURCES_SHOWN).map((s) => `${oneLine(s.outlet)} ${newsTime(s.time, now)}`).join(" · ");
  const more = sources.length > NEWS_SOURCES_SHOWN ? ` 等 ${sources.length} 家` : "";
  const minutes = age === undefined ? Number.NaN : Math.floor(age);
  const old = minutes > AGE_UNSAID_MAX ? ` · 发布于 ${minutes} 分钟前` : "";
  return `来源：${named}${more} (ET${weekendMark(etDate(new Date(now)))})${old}`;
}

/** A change in percent to two places with its sign: `+1.20%`, `−9.16%`, and `0.00%` for a zero as rounded. */
function signedPct(pct: number): string {
  const abs = Math.abs(pct).toFixed(2);
  if (abs === "0.00") return `${abs}%`;
  return `${pct < 0 ? MINUS : "+"}${abs}%`;
}

/** A read as a price line's parts - `<SYMBOL> <price>[ <change>]` and its stamp `<FEED> <time> ET` - or why it has no
 * price: the read's reason, or `no price` for a quote without a price or its time. */
function partsOf(symbol: string, read: PriceRead, now: number): { head: string; stamp: string } | { reason: string } {
  if ("unavailable" in read) return { reason: oneLine(read.unavailable) };
  const q = read.quote;
  if (q.price === null || q.as_of === null) return { reason: "no price" };
  const pct = q.change_pct ?? (q.prev_close !== null && q.prev_close > 0 ? ((q.price - q.prev_close) / q.prev_close) * 100 : null);
  const change = pct === null || !Number.isFinite(pct) ? "" : ` ${signedPct(pct)}`;
  const clock = `${newsTime(q.as_of, now)} ET`;
  return { head: `${symbol} ${q.price}${change}`, stamp: q.feed === "" ? clock : `${q.feed.toUpperCase()} ${clock}` };
}

/**
 * A share's price line: `NVDA 132.61 −9.16% · NASDAQ 14:13 ET`, dated `11-19 16:00` off `now`'s ET date; no change
 * when the quote has none and no previous close; `NVDA 价格不可用：<reason>` for a read that failed or a quote with no
 * price.
 * @param symbol - the share, as the line names it.
 * @param read - the Market's read of it.
 * @param now - the message's time.
 */
export function priceLine(symbol: string, read: PriceRead, now: number): string {
  const p = partsOf(symbol, read, now);
  return "reason" in p ? `${symbol} 价格不可用：${p.reason}` : `${p.head} · ${p.stamp}`;
}

/**
 * A market-wide message's price line: `SPY / QQQ 休市` on a closed day; on a session day
 * `SPY 600.12 −1.20% · QQQ 510.3 −1.80% · NASDAQ 15:21 ET`, QQQ's stamp; when either has no price, each one's
 * {@link priceLine}, joined by ` · `.
 * @param spy - the Market's read of SPY.
 * @param qqq - the Market's read of QQQ.
 * @param closed - whether the market is closed today.
 * @param now - the message's time.
 */
export function marketPriceLine(spy: PriceRead, qqq: PriceRead, closed: boolean, now: number): string {
  if (closed) return "SPY / QQQ 休市";
  const s = partsOf("SPY", spy, now);
  const q = partsOf("QQQ", qqq, now);
  if ("head" in s && "head" in q) return `${s.head} · ${q.head} · ${q.stamp}`;
  return `${priceLine("SPY", spy, now)} · ${priceLine("QQQ", qqq, now)}`;
}

/**
 * A news message's text, in spec §5.7's shapes (see the module header).
 * @param m - the message.
 * @param now - the time it is sent at, for its times' dates and the weekend mark.
 */
export function newsText(m: NewsMessage, now: number): string {
  const lines: string[] = [];
  switch (m.kind) {
    case "push":
      lines.push(`${oneLine(m.label)} · ${m.category} · ${m.certainty}`, oneLine(m.line));
      break;
    case "update":
      /* a market-wide update's label is its category: said once */
      lines.push(
        m.category === NEWS_MARKET_LABEL ? `${oneLine(m.label)} · 更新` : `${oneLine(m.label)} · 更新 · ${m.category}`,
        oneLine(m.line),
        `上一条 ${newsTime(m.previous.t, now)}：${oneLine(m.previous.line)}`,
      );
      break;
    case "market":
      lines.push(`${NEWS_MARKET_LABEL} · ${m.certainty}`, oneLine(m.line));
      if (m.why !== undefined && m.why.trim() !== "") lines.push(`可能影响：${oneLine(m.why)}`);
      break;
    case "unjudged":
      lines.push(`${oneLine(m.label)} · ${NEWS_UNJUDGED}`, oneLine(m.title));
      break;
  }
  lines.push(sourcesLine(m.sources, now, m.age), m.price);
  if ((m.kind === "push" || m.kind === "update") && typeof m.briefWord === "string") lines.push(m.briefWord);
  return lines.join("\n");
}

/**
 * The catch-up after quiet hours: `静默时段的新闻 · <n> 条`, then `<time> <label> · <line>` a story, oldest first, at most
 * {@link CATCH_UP_LINES}, then `另有 <k> 条，见 Desk` past them, then `opts.tail` when given. A time `Date` cannot read
 * sorts first.
 * @param held - the stories held, each at the time it was held.
 * @param now - the time the catch-up goes.
 * @param opts - `tail`, a last line.
 */
export function catchUpText(held: readonly { t: string; label: string; line: string }[], now: number, opts?: { tail?: string }): string {
  const ms = (t: string): number => {
    const x = Date.parse(t);
    return Number.isNaN(x) ? Number.NEGATIVE_INFINITY : x;
  };
  const oldest = [...held].sort((a, b) => (ms(a.t) === ms(b.t) ? 0 : ms(a.t) - ms(b.t)));
  const lines = [
    `静默时段的新闻 · ${held.length} 条`,
    ...oldest.slice(0, CATCH_UP_LINES).map((h) => `${newsTime(h.t, now)} ${oneLine(h.label)} · ${oneLine(h.line)}`),
  ];
  if (held.length > CATCH_UP_LINES) lines.push(`另有 ${held.length - CATCH_UP_LINES} 条，见 Desk`);
  if (opts?.tail !== undefined) lines.push(opts.tail);
  return lines.join("\n");
}

/**
 * The cap's line: `另有 <n> 条新闻，见 Desk`.
 * @param n - the news alerts the cap held.
 */
export function newsBatchLine(n: number): string {
  return `另有 ${n} 条新闻，见 Desk`;
}

/** `n` grouped as en-US writes it: `5,012,000`. */
const grouped = (n: number): string => n.toLocaleString("en-US");

/** The keyed news sources (spec §5.2, "Keys"): the name the phone gives each, and the names its key is set under in
 * `.env.news` (market/src/live/news-keys.ts `NEWS_ENV_FILE` and `NEWS_KEY_NAMES`, tied by tests/news-step.test.ts). */
export const KEYED_NEWS_SOURCES: Readonly<Record<"benzinga" | "finnhub", { name: string; keys: string }>> = {
  benzinga: { name: "Benzinga（Alpaca）", keys: "NEWS_ALPACA_KEY_ID 和 NEWS_ALPACA_SECRET_KEY" },
  finnhub: { name: "Finnhub", keys: "NEWS_FINNHUB_KEY" },
};
export type KeyedNewsSource = keyof typeof KEYED_NEWS_SOURCES;

/** The news step's own phone lines (plan 2's decision 12), each one line cut at 500 characters; the step says each outside
 * the quiet window (src/news-step.ts, THE STEP'S OWN LINES). */
export const NEWS_LINES: {
  busDown(reason: string): string;
  judgeFailing(reason: string): string;
  budgetSpent(used: number, cap: number): string;
  ledgerUnreadable(path: string, code: string): string;
  keyRefused(source: KeyedNewsSource, status?: number): string;
} = {
  /** The Market's news bus has not answered. */
  busDown: (reason) => cut(`新闻总线不可用：${reason}`),
  /** Three judgments in a row failed. */
  judgeFailing: (reason) => cut(`新闻判断连续 3 次失败：${reason}。恢复之前，含硬消息词的标题不经判断直接推送，大盘消息不推`),
  /** The day's news tokens are spent. */
  budgetSpent: (used, cap) =>
    cut(`今天的新闻判断额度已用完：${grouped(used)} / ${grouped(cap)} tokens（00:00 ET 起）。到 00:00 ET 前，含硬消息词的标题不经判断直接推送，大盘消息不推；额度在 standing.yml 的 budget.newsTokens`),
  /** `news.jsonl` cannot be read. */
  ledgerUnreadable: (path, code) => cut(`新闻记录 ${path} 读不了（${code}），读得到之前新闻一律不判断`),
  /** A keyed source's key refused (spec §5.15): the Market holds it until 00:00 ET or its restart. Only the face's words
   * and a status the step read as a number: never the source's own text. */
  keyRefused: (source, status) => {
    const s = KEYED_NEWS_SOURCES[source];
    /* a space after a Latin name, none after a full-width bracket */
    const gap = /[A-Za-z0-9]$/.test(s.name) ? " " : "";
    const code = status === undefined ? "" : `（HTTP ${status}）`;
    return cut(`新闻源 ${s.name}${gap}的密钥被拒${code}，它在 00:00 ET 前不再读取：改好 .env.news 里的 ${s.keys}，再重启 Market`);
  },
};
