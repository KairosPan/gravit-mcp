// face/src/news-ledger.ts
/**
 * The news step's ledger (spec 2026-12-04-followed-company-news-design.md §5.5, §5.12): `news.jsonl` in the desk's
 * directory and its four kinds of record, `news.cursor` beside it, the stories read back from the one, and the memory
 * the step keeps of what it has seen, built from the same records.
 *
 * THE RECORDS. An `item` is one bus item the step recorded - it matched a name or passed the market-wide prefilter - with
 * its decision and, as the decision has them, the story it went to (`story`), the first item a `dup` copies (`of`) and
 * the fact an update adds (`fact`); a `story` is one story opened, by a judgment or by a push without one
 * (`judged: false`); a `catch-up` and a `news-batch` are the quiet hours' catch-up and the capped alerts' batch, sent or
 * dropped under OFF or MUTE. {@link isNewsRecord} checks each by its `t` (a time), its `kind` and every field it
 * declares, each word against its list.
 *
 * THE STORIES ({@link storiesOf}). A story is its record, every item that names it as a source, oldest first by the
 * item's own `time` (the ledger's order between two of one time), and the facts its items added, in the ledger's order.
 * An item names a story by its `story`, or - a `dup` recorded without one - through its `of`, the first item it copies.
 * {@link storiesWithSourceIdsOf} gives each story with its sources' item ids, from that same one sort.
 *
 * THE MEMORY ({@link newsMemoryOf}). The bus can hand an item again under a new `seq` - after a Market restart, or after
 * its cap dropped an item its source still lists - so what the face has seen is this ledger's to say, from the file alone
 * after a restart as from the records in memory during a run: the ids recorded within {@link NEWS_ID_WINDOW_MS}, each
 * title key first seen within {@link NEWS_DUP_WINDOW_MS} (a later sighting does not extend it: the same headline a day
 * later may be a new event, and is judged again; a `dup` or an `unjudged` item is no key's first sight), the stories
 * opened within {@link NEWS_STORY_WINDOW_MS}, and each
 * such story's last line sent - a push, an update, or one held by the quiet hours and delivered in a catch-up that went
 * ({@link lastSentByAbout} gives the same by name, over any window). A record is within a window when `now` less its
 * `t` is at most the window's length,
 * so one stamped after `now` - a clock set back since - is within every window. No function here reads the clock: every
 * `now` is the caller's.
 *
 * ROTATION. The reads take the current `news.jsonl` only (src/desk.ts `readRecords`). Past `LEDGER_ROTATE_BYTES` the
 * next append moves the file aside to `news.<t>.jsonl` and starts a fresh one, which no read here takes, so a restart
 * after a rotation forgets the ids, title keys and stories the moved file held - but for what the news alerts the watch
 * keeps name: src/news-step.ts writes back the story of each kept push alert, and holds the ids of each kept alert's
 * items for 48 hours from the alert.
 *
 * MODULE WEIGHT. Light: node built-ins, the atomic writer, src/desk.ts and src/news-wire.ts, and types.
 * @module
 */
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "@deepseek-ai/dsh-atomic-write";
import type { DeliverResult } from "./desk-conversation.ts";
import { deskDir, readRecords } from "./desk.ts";
import type { NewsMatch } from "./news-match.ts";
import { NEWS_SOURCE_IDS, type NewsSourceId } from "./news-wire.ts";

/** The news ledger, in the desk's directory. */
export const NEWS_FILE = "news.jsonl";
/** The bus cursor, in the desk's directory beside it. */
export const NEWS_CURSOR_FILE = "news.cursor";

/** How long an item's id is remembered: one the bus hands again within it is skipped (§5.12). */
export const NEWS_ID_WINDOW_MS = 172_800_000; // 48 h
/** How long a title key is held, from its first sight: an item whose key was first seen within it is a `dup` (§5.5). */
export const NEWS_DUP_WINDOW_MS = 86_400_000; // 24 h
/** How long a story is open: the judge is given the stories opened within it (§5.5). */
export const NEWS_STORY_WINDOW_MS = 259_200_000; // 72 h

/** What the step decided of an item. */
export type NewsDecision = "seeded" | "dup" | "skip" | "same" | "push" | "update" | "held" | "unjudged" | "stale";
/** A story's category, as the judge names it. */
export type NewsCategory = "监管与诉讼" | "财报与指引" | "高管变动" | "政策" | "并购与重大交易" | "停牌与交易异常" | "其他重大" | "大盘";
/** How certain a story is, as the judge names it. */
export type NewsCertainty = "公司公告" | "媒体报道" | "传闻";

/* Each list is the keys of a record over its union, so a word added to the type and not here fails to compile instead
 * of making every record that uses it read back as skipped (src/desk.ts `KINDS` does the same). */
const DECISION_WORDS = {
  seeded: true, dup: true, skip: true, same: true, push: true, update: true, held: true, unjudged: true, stale: true,
} as const satisfies Record<NewsDecision, true>;
const CATEGORY_WORDS = {
  监管与诉讼: true, 财报与指引: true, 高管变动: true, 政策: true, 并购与重大交易: true, 停牌与交易异常: true, 其他重大: true, 大盘: true,
} as const satisfies Record<NewsCategory, true>;
const CERTAINTY_WORDS = { 公司公告: true, 媒体报道: true, 传闻: true } as const satisfies Record<NewsCertainty, true>;

/** Every decision, in the spec's order (§5.12). */
export const NEWS_DECISIONS: readonly NewsDecision[] = Object.keys(DECISION_WORDS) as NewsDecision[];
/** Every category, in the spec's order. */
export const NEWS_CATEGORIES: readonly NewsCategory[] = Object.keys(CATEGORY_WORDS) as NewsCategory[];
/** Every certainty, in the spec's order. */
export const NEWS_CERTAINTIES: readonly NewsCertainty[] = Object.keys(CERTAINTY_WORDS) as NewsCertainty[];

/** One story, as the judge, the message and the Desk read it. */
export interface NewsStory {
  id: string;
  t: string;
  about: string; // a NewsName key, or "market"
  label: string;
  category: NewsCategory;
  certainty: NewsCertainty;
  line: string;
  firstItem: string;
  sources: { outlet: string; time: string; title: string; url: string | null }[];
  updates: { t: string; fact: string }[];
  /** Opened by a push without a judgment. Absent otherwise. */
  judged?: false;
}

/** One item the step recorded. */
export interface NewsItemRecord {
  t: string;
  kind: "item";
  id: string;
  source: NewsSourceId;
  outlet: string;
  time: string;
  seenAt: string;
  title: string;
  url: string | null;
  titleKey: string;
  matches: NewsMatch[];
  decision: NewsDecision;
  story?: string;
  reason?: string;
  /** A `dup`'s first item. */
  of?: string;
  /** The fact an update adds. */
  fact?: string;
}
/** One story opened. */
export interface NewsStoryRecord {
  t: string;
  kind: "story";
  id: string;
  about: string;
  label: string;
  category: NewsCategory;
  certainty: NewsCertainty;
  line: string;
  firstItem: string;
  judged?: false;
}
/** One catch-up after quiet hours: the alerts and stories it carried, sent or dropped. */
export interface NewsCatchUpRecord {
  t: string;
  kind: "catch-up";
  id: string;
  alerts: string[];
  stories: string[];
  delivery?: DeliverResult;
  dropped?: "off" | "muted";
}
/** One batch of capped news alerts, sent or dropped. */
export interface NewsBatchRecord {
  t: string;
  kind: "news-batch";
  id: string;
  alerts: string[];
  delivery?: DeliverResult;
  dropped?: "off" | "muted";
}
/** A line of `news.jsonl`. */
export type NewsRecord = NewsItemRecord | NewsStoryRecord | NewsCatchUpRecord | NewsBatchRecord;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const isTexts = (x: unknown): x is string[] => Array.isArray(x) && x.every(isText);
/** A string `Date.parse` reads, so a window can place it. */
const isTime = (x: unknown): x is string => typeof x === "string" && Number.isFinite(Date.parse(x));
const isOneOf = <T extends string>(list: readonly T[], x: unknown): x is T => typeof x === "string" && (list as readonly string[]).includes(x);
/** `x` absent, or what `is` accepts. */
const absentOr = (x: unknown, is: (v: unknown) => boolean): boolean => x === undefined || is(x);
const isMatch = (x: unknown): x is NewsMatch => isObject(x) && isText(x.key) && (x.how === "tag" || x.how === "name" || x.how === "ticker") && isText(x.via);
const isDropped = (x: unknown): boolean => x === "off" || x === "muted";

/** Whether `x` is one of the four records: a time `t`, a string `id`, a known `kind`, and every field that kind declares
 * of its type - each word one of its list's, an optional field absent or of its type. */
export function isNewsRecord(x: unknown): x is NewsRecord {
  if (!isObject(x) || !isTime(x.t) || !isText(x.id)) return false;
  switch (x.kind) {
    case "item":
      return isOneOf(NEWS_SOURCE_IDS, x.source) && isText(x.outlet) && isTime(x.time) && isTime(x.seenAt) && isText(x.title)
        && (x.url === null || isText(x.url)) && isText(x.titleKey) && Array.isArray(x.matches) && x.matches.every(isMatch)
        && isOneOf(NEWS_DECISIONS, x.decision) && absentOr(x.story, isText) && absentOr(x.reason, isText) && absentOr(x.of, isText) && absentOr(x.fact, isText);
    case "story":
      return isText(x.about) && isText(x.label) && isOneOf(NEWS_CATEGORIES, x.category) && isOneOf(NEWS_CERTAINTIES, x.certainty) && isText(x.line)
        && isText(x.firstItem) && (x.judged === undefined || x.judged === false);
    case "catch-up":
      return isTexts(x.alerts) && isTexts(x.stories) && absentOr(x.delivery, isObject) && absentOr(x.dropped, isDropped);
    case "news-batch":
      return isTexts(x.alerts) && absentOr(x.delivery, isObject) && absentOr(x.dropped, isDropped);
    default:
      return false;
  }
}

/* ---------- the stories ---------- */

/** The records as the stories and the memory read them: the item records in the ledger's order, each story's record
 * (the first of its id) in the ledger's order, the story an item names, and when a catch-up that went last named each
 * story. */
interface Index {
  items: NewsItemRecord[];
  stories: NewsStoryRecord[];
  /** The story an item names: by its `story`, or a `dup` without one through the first item it copies. */
  storyOf(item: NewsItemRecord): string | undefined;
  /** By story id, the latest `t` (ms since the epoch) of a `catch-up` record that went - its `delivery` not
   * `undelivered`, and not dropped - naming that story. */
  caughtUp: Map<string, number>;
}

function indexOf(records: readonly NewsRecord[]): Index {
  const items: NewsItemRecord[] = [];
  const stories: NewsStoryRecord[] = [];
  const opened = new Set<string>();
  const caughtUp = new Map<string, number>();
  /* each item's story, the first one named: by a story record's first item, or by an item record's own `story` */
  const itemStory = new Map<string, string>();
  for (const r of records) {
    if (r.kind === "item") {
      items.push(r);
      if (r.story !== undefined && !itemStory.has(r.id)) itemStory.set(r.id, r.story);
    } else if (r.kind === "story" && !opened.has(r.id)) {
      opened.add(r.id);
      stories.push(r);
      if (!itemStory.has(r.firstItem)) itemStory.set(r.firstItem, r.id);
    } else if (r.kind === "catch-up" && r.dropped === undefined && r.delivery !== undefined && !("undelivered" in r.delivery)) {
      const at = Date.parse(r.t);
      for (const id of r.stories) caughtUp.set(id, Math.max(at, caughtUp.get(id) ?? at));
    }
  }
  return { items, stories, caughtUp, storyOf: (item) => item.story ?? (item.of === undefined ? undefined : itemStory.get(item.of)) };
}

/** Whether a record stamped `t` is within `windowMs` of `now`: `now` less `t` at most the window, one stamped after `now`
 * included. */
const within = (t: string, windowMs: number, now: number): boolean => now - Date.parse(t) <= windowMs;

/** A story with `sourceIds`, the item id of each of its sources at that source's index: both from the one sort of its
 * items, so the two can never disagree. */
export interface NewsStoryWithIds { story: NewsStory; sourceIds: string[] }

/** The stories of `index` opened within `sinceMs` of `now`, oldest first, each with its sources' item ids. */
function storiesIn(index: Index, sinceMs: number, now: number): NewsStoryWithIds[] {
  const open = index.stories.filter((r) => within(r.t, sinceMs, now)).sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const named = new Map<string, NewsItemRecord[]>(open.map((r) => [r.id, []]));
  for (const item of index.items) {
    const id = index.storyOf(item);
    if (id !== undefined) named.get(id)?.push(item);
  }
  return open.map((r) => {
    const items = named.get(r.id) ?? [];
    /* a stable sort: two of one time keep the ledger's order */
    const sorted = [...items].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    const story: NewsStory = {
      id: r.id,
      t: r.t,
      about: r.about,
      label: r.label,
      category: r.category,
      certainty: r.certainty,
      line: r.line,
      firstItem: r.firstItem,
      sources: sorted.map((i) => ({ outlet: i.outlet, time: i.time, title: i.title, url: i.url })),
      updates: items.flatMap((i) => (i.fact === undefined ? [] : [{ t: i.t, fact: i.fact }])),
      ...(r.judged === false ? { judged: false as const } : {}),
    };
    return { story, sourceIds: sorted.map((i) => i.id) };
  });
}

/**
 * The stories `records` hold that were opened within `sinceMs` of `now`, oldest first.
 * @param records - `news.jsonl`'s records, in the ledger's order.
 * @param sinceMs - the window's length, counted back from `now` (72 h is {@link NEWS_STORY_WINDOW_MS}).
 * @param now - the time of the read, ms since the epoch.
 * @returns each story: its record's fields; `sources`, every item record that names it (`dup` ones too), oldest first by
 * the item's `time`; `updates`, every item that names it with a `fact`, in the ledger's order; `judged: false` when its
 * record says so, left out otherwise.
 */
export function storiesOf(records: readonly NewsRecord[], sinceMs: number, now: number): NewsStory[] {
  return storiesIn(indexOf(records), sinceMs, now).map((s) => s.story);
}

/**
 * {@link storiesOf}, each story with `sourceIds`: the item id of each of its sources, in `sources`' order - from the one
 * sort that orders the sources, so a source's item is found by its index (the news brief pairs a summary with its source
 * so, src/news-brief.ts).
 * @param records - `news.jsonl`'s records, in the ledger's order.
 * @param sinceMs - the window's length, counted back from `now`.
 * @param now - the time of the read, ms since the epoch.
 */
export function storiesWithSourceIdsOf(records: readonly NewsRecord[], sinceMs: number, now: number): NewsStoryWithIds[] {
  return storiesIn(indexOf(records), sinceMs, now);
}

/**
 * The stories in `news.jsonl` opened within `sinceMs` of `now`, oldest first: {@link storiesOf} over the file's records.
 * No file is no story; a file that cannot be read rejects (src/desk.ts `readRecords`), so an unreadable ledger never reads
 * as an empty one.
 * @param home - the harness home.
 * @param sinceMs - the window's length, counted back from `now`.
 * @param now - the time of the read, ms since the epoch.
 */
export async function readStories(home: string, sinceMs: number, now: number): Promise<NewsStory[]> {
  const { records } = await readRecords(home, NEWS_FILE, isNewsRecord);
  return storiesOf(records, sinceMs, now);
}

/* ---------- the memory ---------- */

/** What the step has seen, as of the `now` it was built at. */
export interface NewsMemory {
  /** The ids recorded within {@link NEWS_ID_WINDOW_MS}. */
  ids: Set<string>;
  /** Each title key first seen within {@link NEWS_DUP_WINDOW_MS}: its first item, that item's story, and the item's
   * time, ms since the epoch. A later sighting does not move it: a key is held for the window from its first sight, a
   * `dup` or an `unjudged` item is never a first (one failed judgment holds no title for a day), and once the key has
   * aged out the next item with it that is neither is its first again. */
  titleKeys: Map<string, { item: string; story?: string; t: number }>;
  /** The stories opened within {@link NEWS_STORY_WINDOW_MS}, oldest first. */
  stories: Map<string, NewsStory>;
  /** Each of those stories' last line sent ({@link sentByStory}): a push or an update, or one held by the quiet hours
   * and delivered in a catch-up that went - its item record's `t` and the line, the story's `line` for the opening
   * item, the `fact` for an update. An item held for any other reason, or not yet caught up, was never sent. */
  lastSent: Map<string, { t: string; line: string }>;
}

/**
 * The memory `records` leave as of `now`: what a run keeps of the records it has written, and what a restart rebuilds
 * from the file alone.
 * @param records - `news.jsonl`'s records, in the ledger's order: the whole ledger, or any slice of it that reaches back
 * {@link NEWS_STORY_WINDOW_MS} or more from `now`, which gives the same memory, since a `dup` or an `unjudged` record is
 * never a key's first sight and so no key's hold rests on a record before the slice.
 * @param now - the time the memory is built at, ms since the epoch.
 */
export function newsMemoryOf(records: readonly NewsRecord[], now: number): NewsMemory {
  const index = indexOf(records);
  const ids = new Set<string>();
  /* each key's first sight, replayed in the ledger's order as a run keeps it: a `dup` was held when it was recorded, so
   * it is a copy and never a first; an `unjudged` item was never judged, so it holds its id and never its key, and the
   * next copy of its title is judged; another sighting within the window of the key's first moves nothing; one past it
   * is the key's first again */
  const firsts = new Map<string, { item: string; story?: string; t: number }>();
  for (const r of index.items) {
    if (within(r.t, NEWS_ID_WINDOW_MS, now)) ids.add(r.id);
    if (r.decision === "dup" || r.decision === "unjudged") continue;
    const at = Date.parse(r.t);
    const held = firsts.get(r.titleKey);
    if (held !== undefined && at - held.t <= NEWS_DUP_WINDOW_MS) continue;
    const story = index.storyOf(r);
    firsts.set(r.titleKey, { item: r.id, ...(story === undefined ? {} : { story }), t: at });
  }
  const titleKeys = new Map([...firsts].filter(([, first]) => now - first.t <= NEWS_DUP_WINDOW_MS));
  const stories = new Map(storiesIn(index, NEWS_STORY_WINDOW_MS, now).map(({ story }) => [story.id, story]));
  return { ids, titleKeys, stories, lastSent: sentByStory(index, stories) };
}

/** The hold the quiet hours put on a send, as the step records it in an item's `reason` (src/news-step.ts `holdOf`):
 * the one hold a catch-up later delivers. */
const QUIET_HOLD = "quiet";

/**
 * The one reading of "the last line sent" ({@link NewsMemory.lastSent}, {@link lastSentByAbout}): each of `stories`'
 * last item, in the ledger's order, whose line reached the phone - a `push` or an `update`, or one `held` by the quiet
 * hours that a catch-up which went named at or after the item's own `t` -, with that item's `t` and its line: the
 * story's `line` for the opening item, the `fact` for an update. A `held` item of any other reason (the cap, MUTE, OFF,
 * past the day's updates), or with no catch-up that went after it, was never sent.
 * @param index - the records, indexed.
 * @param stories - the stories looked at, by id: the window's.
 */
function sentByStory(index: Index, stories: ReadonlyMap<string, NewsStory>): Map<string, { t: string; line: string }> {
  const sent = new Map<string, { t: string; line: string }>();
  for (const r of index.items) {
    const id = index.storyOf(r);
    const story = id === undefined ? undefined : stories.get(id);
    if (story === undefined) continue;
    const caughtUp = r.decision === "held" && r.reason === QUIET_HOLD && (index.caughtUp.get(story.id) ?? -Infinity) >= Date.parse(r.t);
    if (r.decision !== "push" && r.decision !== "update" && !caughtUp) continue;
    sent.set(story.id, { t: r.t, line: r.decision === "push" || r.fact === undefined ? story.line : r.fact });
  }
  return sent;
}

/**
 * The last line sent about each name, over the stories `records` hold that were opened within `sinceMs` of `now`: of
 * each story's last line sent (the reading {@link newsMemoryOf} keeps as `lastSent`: a push, an update, or one held by
 * the quiet hours and delivered in a catch-up that went), the latest by its `t` among the stories of one `about` - of
 * two at one time, the story whose first line sent comes later in the ledger. What the news status rows and the
 * follows' read show as a name's `last`, each over its own window.
 * @param records - `news.jsonl`'s records, in the ledger's order.
 * @param sinceMs - the window's length, counted back from `now`.
 * @param now - the time of the read, ms since the epoch.
 * @returns by a story's `about` (a name's key, or "market"): its time and the line sent.
 */
export function lastSentByAbout(records: readonly NewsRecord[], sinceMs: number, now: number): Map<string, { t: string; line: string }> {
  const index = indexOf(records);
  const stories = new Map(storiesIn(index, sinceMs, now).map(({ story }) => [story.id, story]));
  const last = new Map<string, { t: string; line: string }>();
  for (const [id, sent] of sentByStory(index, stories)) {
    const about = stories.get(id)?.about;
    if (about === undefined) continue;
    const had = last.get(about);
    if (had === undefined || Date.parse(sent.t) >= Date.parse(had.t)) last.set(about, sent);
  }
  return last;
}

/* ---------- the cursor ---------- */

/** Where the step reads the bus from: the Market's epoch and the next `seq`. */
export interface NewsCursor {
  epoch: string;
  next: number;
}

/** A cursor file's text as a cursor - JSON with a non-empty string `epoch` and a `next` that is a safe integer, at least
 * 0; other keys dropped - or `undefined` when it is anything else. */
function cursorOf(text: string): NewsCursor | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(parsed)) return undefined;
  const { epoch, next } = parsed;
  if (typeof epoch !== "string" || epoch === "" || !Number.isSafeInteger(next) || (next as number) < 0) return undefined;
  return { epoch, next: next as number };
}

/**
 * The cursor in `news.cursor`.
 * @param home - the harness home.
 * @returns the cursor; `undefined` when there is no file (or a non-directory stands where `face/` or `face/desk/` should
 * be, so none can exist); `{ torn: "not a cursor" }` when the file holds anything but one cursor. Rejects on any other
 * read failure, so an unreadable cursor never reads as none.
 */
export async function readCursor(home: string): Promise<NewsCursor | undefined | { torn: string }> {
  let text: string;
  try {
    text = await readFile(join(deskDir(home), NEWS_CURSOR_FILE), "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw err;
  }
  return cursorOf(text) ?? { torn: "not a cursor" };
}

/**
 * Write `news.cursor`: one JSON line, `{ epoch, next }`, replacing the file in one step (`writeFileAtomic`: a sibling
 * written `0600` and renamed over it, the desk's directory made `0700` when it is not there), so a reader finds the old
 * cursor or the new, never part of one. Rejects when it cannot be written.
 * @param home - the harness home.
 * @param cursor - the cursor.
 */
export async function writeCursor(home: string, cursor: NewsCursor): Promise<void> {
  const text = `${JSON.stringify({ epoch: cursor.epoch, next: cursor.next })}\n`;
  await writeFileAtomic(join(deskDir(home), NEWS_CURSOR_FILE), text, { mode: 0o600, dirMode: 0o700 });
}

/* ---------- ids ---------- */

const hex12 = (): string => randomBytes(6).toString("hex");
/** A fresh story id: `s-` and 12 lowercase hex characters. */
export const storyId = (): string => `s-${hex12()}`;
/** A fresh catch-up id: `c-` and 12 lowercase hex characters. */
export const catchUpId = (): string => `c-${hex12()}`;
/** A fresh news batch id: `n-` and 12 lowercase hex characters. */
export const newsBatchId = (): string => `n-${hex12()}`;
