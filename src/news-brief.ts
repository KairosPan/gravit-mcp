// face/src/news-brief.ts
/**
 * The news brief's words (spec 2026-12-04-followed-company-news-design.md §5.8, §5.8b; plan 4): a news brief is the
 * short write-up a desk agent makes of a story the news step pushed about a followed or watched name - on a lane and a
 * token cap of its own (`standing.yml` `budget.newsBriefTokens`), within minutes of the push - sent to the phone as a
 * reply under the headline and ended by the face's invitation line, {@link NEWS_BRIEF_INVITE}. It is not the pre-close
 * brief of src/brief.ts (`builtin:brief`, the Account's `brief` message kind): in code, records and ledgers this one is
 * `news-brief` ({@link NEWS_BRIEF_SOURCE}); only the news rule's key is the bare word `brief`.
 *
 * THE WORD ({@link newsBriefWord}) a push ends with: {@link NEWS_BRIEF_FOLLOWS} when a brief is promised, or
 * {@link NEWS_BRIEF_FULL} once the ET day's {@link NEWS_BRIEFS_PER_DAY} are promised. Only a judged push about a name - a
 * share, a company, an index or a person alike (plan 4 decision 3) - that the phone gets now, with the rule's briefs on:
 * never an update, a market-wide push, the fallback push made without a judgment, or one held by quiet hours, the cap,
 * MUTE or OFF.
 *
 * THE DAY ({@link briefsToday}). The day's twelve count the words given (decision 1): at a restart the count is read
 * back from `alerts.jsonl`, the ET day's news pushes whose message ends with {@link NEWS_BRIEF_FOLLOWS}, delivered or
 * not - but an alert the watch found lost to a restart, never sent, which counts for nothing anywhere.
 *
 * THE NAMES ({@link namesListed}) a brief lists, for its note: the given names found in its 和你有关 part (decision 8),
 * at most {@link NEWS_BRIEF_LISTED_MAX}.
 *
 * THE NOTE ({@link newsNoteLines}) beside a headline or a brief in gravit's conversation (§5.8b, decision 9): the story's
 * id, its links and, for a brief, the names it listed, so the analysis after a reply starts from them.
 *
 * THE ANALYSIS ({@link NEWS_ANALYSIS}): what "the full analysis after a news brief" is, in one paragraph.
 *
 * Every function is pure: no clock (every `now` is the caller's) and no file. Each is total on what a ledger can hold:
 * a torn or odd line counts nothing and never throws.
 *
 * MODULE WEIGHT. Light, for src/desk.ts to import: src/et.ts, and types only from the heavy news modules; never
 * src/desk.ts (tests/desk-weight.test.ts).
 * @module
 */
import { etDate } from "./et.ts";
import type { NewsStory } from "./news-ledger.ts";
import type { NewsPush } from "./news-step.ts";

/** The most briefs promised an ET day (§5.8). */
export const NEWS_BRIEFS_PER_DAY = 12;
/** The most characters of a brief, told to the agent and never cut by the face (decision 5). */
export const NEWS_BRIEF_MAX = 900;
/** The face's last line under a brief (§5.8). */
export const NEWS_BRIEF_INVITE = "回一句，我出完整分析（持仓 / 中下游 / 竞争对手）";
/** The brief's own daily token cap when `standing.yml` names none. */
export const NEWS_BRIEF_TOKENS_DEFAULT = 3_000_000; // standing.yml budget.newsBriefTokens
/** The news brief's mark: its turns' source, its records' `post`, its message source's `kind`. */
export const NEWS_BRIEF_SOURCE = "news-brief";
/** A push's last line when a brief follows it. */
export const NEWS_BRIEF_FOLLOWS = "简报随后";
/** A push's last line in its place once the day's briefs are promised. */
export const NEWS_BRIEF_FULL = "今日简报已满";
/** The most names a brief's note lists. */
export const NEWS_BRIEF_LISTED_MAX = 6;

/** The word a push ends with about its brief. */
export type NewsBriefWord = typeof NEWS_BRIEF_FOLLOWS | typeof NEWS_BRIEF_FULL;

/** What a market-wide story is about. */
const MARKET_WIDE = "market";
/** What src/watch.ts records as the delivery of an alert its first read found lost: never sent. */
const LOST_TO_A_RESTART = "lost to a restart";
/** The head of a brief's part that names the operator's names, and of the part after it (§5.8). */
const LISTED_HEAD = "和你有关",
  NEXT_HEAD = "市场反应";
/** A link, as a note lists one. */
const LINK_SCHEME = "https://";
/** A CJK ideograph: a name holding one is found as a substring. */
const IDEOGRAPH = /\p{Script=Han}/u;
/** A Latin-script letter or a digit: what may not touch any other name. An ideograph beside one is a boundary, as
 * src/news-match.ts reads a name - a brief in Chinese writes `持有CRWV的` with no space. */
const LETTER_OR_DIGIT = "[\\p{Script=Latin}\\p{N}]";

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** `text` with every character a pattern reads as syntax escaped. */
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The word a push ends with about its brief: `null` unless it is a judged `push` (never an update), not held, about a
 * name (not the market) and briefs are `on`; then {@link NEWS_BRIEF_FOLLOWS} while `today` is below
 * {@link NEWS_BRIEFS_PER_DAY}, else {@link NEWS_BRIEF_FULL}.
 * @param push - the push, as the news step hands its `briefWord` one.
 * @param state - whether the rule in force says `brief`, and how many briefs the ET day has promised.
 */
export function newsBriefWord(
  push: Pick<NewsPush, "decision" | "judged" | "held"> & { story: Pick<NewsStory, "about"> },
  state: { on: boolean; today: number },
): NewsBriefWord | null {
  if (push.decision !== "push" || push.judged !== true || push.held !== undefined || push.story.about === MARKET_WIDE || !state.on) return null;
  return state.today < NEWS_BRIEFS_PER_DAY ? NEWS_BRIEF_FOLLOWS : NEWS_BRIEF_FULL;
}

/**
 * How many briefs the ET day of `now` has promised: the `alert` lines of `records` whose trigger is a news `push` with a
 * message (`trigger.text`) ending {@link NEWS_BRIEF_FOLLOWS} - a listed name's last line, or `未上市 · 简报随后` - and
 * whose `t` falls on that date in New York. An alert whose `delivered` line says it was lost to a restart counts
 * nothing; so does every other line, a torn one included.
 * @param records - `alerts.jsonl`'s lines as read.
 * @param now - the instant whose ET date is counted, in ms since the epoch.
 */
export function briefsToday(records: readonly unknown[], now: number): number {
  const lost = new Set<string>();
  for (const r of records) {
    if (isRecord(r) && r.kind === "delivered" && typeof r.id === "string" && isRecord(r.delivery) && r.delivery.undelivered === LOST_TO_A_RESTART) lost.add(r.id);
  }
  const today = etDate(new Date(now));
  let n = 0;
  for (const r of records) {
    if (!isRecord(r) || r.kind !== "alert" || typeof r.t !== "string" || !isRecord(r.trigger)) continue;
    const { type, decision, text } = r.trigger;
    if (type !== "news" || decision !== "push" || typeof text !== "string" || !text.endsWith(NEWS_BRIEF_FOLLOWS)) continue;
    if (typeof r.id === "string" && lost.has(r.id)) continue;
    const at = Date.parse(r.t);
    if (Number.isFinite(at) && etDate(new Date(at)) === today) n++;
  }
  return n;
}

/** The part of a brief that names the operator's names: from its first line that starts {@link LISTED_HEAD} up to the
 * next line that starts {@link NEXT_HEAD}, or to the end; the whole text when no line starts {@link LISTED_HEAD}. */
function listedPart(text: string): string {
  const lines = text.split("\n");
  const from = lines.findIndex((line) => line.startsWith(LISTED_HEAD));
  if (from === -1) return text;
  const next = lines.findIndex((line, i) => i > from && line.startsWith(NEXT_HEAD));
  return lines.slice(from, next === -1 ? lines.length : next).join("\n");
}

/**
 * The names a brief lists: each of `given`, in its order and once, found in the brief's 和你有关 part ({@link listedPart})
 * - a name that holds a CJK ideograph as a substring, any other case-sensitive with no Latin-script letter and no digit
 * on either side ({@link LETTER_OR_DIGIT}: `ON` is not the `ON` of `ONTO`) - at most {@link NEWS_BRIEF_LISTED_MAX}. An
 * empty name is never found.
 * @param text - the brief as the agent wrote it.
 * @param given - the names the brief was given: the holdings, then the other followed and watched names.
 */
export function namesListed(text: string, given: readonly string[]): string[] {
  const part = listedPart(text);
  const listed: string[] = [];
  for (const name of given) {
    if (listed.length >= NEWS_BRIEF_LISTED_MAX) break;
    if (name.trim() === "" || listed.includes(name)) continue;
    const found = IDEOGRAPH.test(name)
      ? part.includes(name)
      : part.includes(name) && new RegExp(`(?<!${LETTER_OR_DIGIT})${escaped(name)}(?!${LETTER_OR_DIGIT})`, "u").test(part);
    if (found) listed.push(name);
  }
  return listed;
}

/**
 * The note's lines about a story, beside a headline or a brief in gravit's conversation: `news story: <id>`; then
 * `sources: ` and the story's `https://` links in its order, each once, a space between, or `sources: none with a
 * link`; then, when `listed` is given, `names in the brief: ` and the names, a comma and a space between, or `names in
 * the brief: none`. A story whose sources are torn has none with a link.
 * @param story - the story with its sources (a `NewsStory`, not its ledger record).
 * @param listed - the names its brief listed ({@link namesListed}); absent for a headline's note.
 */
export function newsNoteLines(story: Pick<NewsStory, "id" | "sources">, listed?: readonly string[]): string {
  const sources: readonly unknown[] = Array.isArray(story.sources) ? story.sources : [];
  const links = new Set<string>();
  for (const source of sources) {
    const url = isRecord(source) ? source.url : undefined;
    if (typeof url === "string" && url.startsWith(LINK_SCHEME)) links.add(url);
  }
  const lines = [`news story: ${story.id}`, `sources: ${links.size === 0 ? "none with a link" : [...links].join(" ")}`];
  if (listed !== undefined) lines.push(`names in the brief: ${listed.length === 0 ? "none" : listed.join(", ")}`);
  return lines.join("\n");
}

/** The full analysis after a news brief (§5.8b): `news_stories`' description holds it and its answer repeats it, and
 * gravit puts it into the task's brief. */
export const NEWS_ANALYSIS: string =
  "The full analysis after a news brief, in four parts: 1. the operator's holdings and followed names, one by one: the exposure, what changes and what does not; 2. the chain: who sells to the company, who buys from it, who finances it, and which listed names carry that; 3. the competitors, and who gains; 4. what would confirm or deny the story, and when the next fact is due. Sources throughout, a report said as a report, and no order. Split it across workers when it is large; read_through and the event analogs are yours to use.";
