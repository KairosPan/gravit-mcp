// face/tests/news-ledger.test.ts
/** The news ledger (src/news-ledger.ts, spec §5.5, §5.12): the word lists in the spec's order; `news.jsonl`'s four kinds
 * and nothing else, a torn line skipped; a story read back as its record, every item that names it as a source (a dup
 * through its first item), oldest first, and its updates; only a window's stories, oldest first; a push without a
 * judgment `judged: false`; the memory the step keeps - the ids of 48 h, each title key's first item held 24 h from its
 * first sight (a copy never moves it, and neither a copy nor an unjudged item is ever a first), the stories of 72 h, each story's last sent line - the same
 * from the records in memory and from the file after a restart, under a wall clock set years back, and the same title
 * keys from the last 72 h as from the whole ledger; the last line sent - a push, an update, or one held for the night
 * that a catch-up which went delivered after it - by story and by about, over the caller's window;
 * `news.cursor` round-tripped at 0600, none `undefined`, a torn one said so; an unreadable `news.jsonl` rejecting. Offline;
 * the homes sit under tests/tmp/news-ledger-<pid>/ and are removed afterwards. */
import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { appendChain, deskDir, readRecords } from "../src/desk.ts";
import {
  NEWS_CATEGORIES, NEWS_CERTAINTIES, NEWS_CURSOR_FILE, NEWS_DECISIONS, NEWS_DUP_WINDOW_MS, NEWS_FILE, NEWS_ID_WINDOW_MS, NEWS_STORY_WINDOW_MS,
  catchUpId, isNewsRecord, lastSentByAbout, newsBatchId, newsMemoryOf, readCursor, readStories, storiesOf, storiesWithSourceIdsOf, storyId, writeCursor,
  type NewsBatchRecord, type NewsCatchUpRecord, type NewsItemRecord, type NewsRecord, type NewsStory, type NewsStoryRecord,
} from "../src/news-ledger.ts";
import { titleKey } from "../src/news-match.ts";
import type { NewsSourceId } from "../src/news-wire.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEST_DIR = join(HERE, "tmp", `news-ledger-${process.pid}`);
after(() => rm(TEST_DIR, { recursive: true, force: true }));

let made = 0;
/** A fresh harness home with nothing in it; its path. */
async function freshHome(): Promise<string> {
  made += 1;
  const home = join(TEST_DIR, `home-${made}`);
  await mkdir(home, { recursive: true });
  return home;
}

/** `records` appended to `news.jsonl` one by one, through the chain the step will write with. */
async function write(home: string, records: readonly NewsRecord[]): Promise<void> {
  const chain = appendChain(home, NEWS_FILE);
  for (const record of records) chain.append(record);
  await chain.settled();
}

/** The time the reads are made at: 2026-12-04 16:00 UTC. */
const NOW = Date.parse("2026-12-04T16:00:00.000Z");
/** A time on 2026-12-04, `hh:mm` or `hh:mm:ss` UTC, as the wire writes one. */
const at = (time: string): string => new Date(`2026-12-04T${time.length === 5 ? `${time}:00` : time}.000Z`).toISOString();
/** The time `ms` before {@link NOW}. */
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const MINUTE = 60_000;
const HOUR = 3_600_000;

/** An item record: its source from its id, its time and first sight its `t` unless given, its title key its title's. */
function item(over: Partial<NewsItemRecord> & Pick<NewsItemRecord, "id" | "t" | "decision">): NewsItemRecord {
  const title = over.title ?? "英伟达遭美国司法部调查";
  return {
    kind: "item",
    source: over.id.split(":")[0] as NewsSourceId,
    outlet: "财联社",
    time: over.t,
    seenAt: over.t,
    title,
    url: null,
    titleKey: titleKey(title),
    matches: [{ key: "NVDA", how: "name", via: "英伟达" }],
    ...over,
  };
}

/** A story record about NVDA, judged. */
function story(over: Partial<NewsStoryRecord> & Pick<NewsStoryRecord, "id" | "t" | "firstItem">): NewsStoryRecord {
  return { kind: "story", about: "NVDA", label: "NVDA", category: "监管与诉讼", certainty: "媒体报道", line: "L", ...over };
}

test("the names, the windows and the ids are the spec's", () => {
  assert.equal(NEWS_FILE, "news.jsonl");
  assert.equal(NEWS_CURSOR_FILE, "news.cursor");
  assert.equal(NEWS_ID_WINDOW_MS, 172_800_000);
  assert.equal(NEWS_DUP_WINDOW_MS, 86_400_000);
  assert.equal(NEWS_STORY_WINDOW_MS, 259_200_000);
  assert.match(storyId(), /^s-[0-9a-f]{12}$/);
  assert.match(catchUpId(), /^c-[0-9a-f]{12}$/);
  assert.match(newsBatchId(), /^n-[0-9a-f]{12}$/);
  assert.notEqual(storyId(), storyId());
});

test("the word lists are the spec's, in its order", () => {
  assert.deepEqual(NEWS_DECISIONS, ["seeded", "dup", "skip", "same", "push", "update", "held", "unjudged", "stale"]);
  assert.deepEqual(NEWS_CATEGORIES, ["监管与诉讼", "财报与指引", "高管变动", "政策", "并购与重大交易", "停牌与交易异常", "其他重大", "大盘"]);
  assert.deepEqual(NEWS_CERTAINTIES, ["公司公告", "媒体报道", "传闻"]);
});

test("the four kinds and nothing else; a torn line is skipped", async () => {
  const home = await freshHome();
  const itemRecord = item({ id: "cls:1", t: at("14:02"), decision: "push", story: "s-a", url: "https://www.cls.cn/detail/1" });
  const storyRecord = story({ id: "s-a", t: at("14:02"), firstItem: "cls:1" });
  const catchUp: NewsCatchUpRecord = { t: at("15:00"), kind: "catch-up", id: "c-0123456789ab", alerts: ["a-1"], stories: ["s-a"], delivery: { sent: ["telegram:9"] } };
  const batch: NewsBatchRecord = { t: at("15:01"), kind: "news-batch", id: "n-0123456789ab", alerts: ["a-2", "a-3"], dropped: "muted" };
  const lines = [
    JSON.stringify(itemRecord),
    JSON.stringify(storyRecord),
    JSON.stringify(catchUp),
    JSON.stringify(batch),
    JSON.stringify(itemRecord).slice(0, 40),
    '{"kind":"alert"}',
  ];
  await mkdir(deskDir(home), { recursive: true });
  await writeFile(join(deskDir(home), NEWS_FILE), `${lines.join("\n")}\n`);
  const read = await readRecords(home, NEWS_FILE, isNewsRecord);
  assert.deepEqual(read, { records: [itemRecord, storyRecord, catchUp, batch], skipped: 2 });

  /* what the readers rely on is checked: a word outside its list, a field of the wrong kind, a time that is none */
  for (const bad of [
    { ...itemRecord, decision: "sent" },
    { ...itemRecord, source: "reuters" },
    { ...itemRecord, url: 7 },
    { ...itemRecord, time: "soon" },
    { ...itemRecord, t: "later" },
    { ...itemRecord, matches: [{ key: "NVDA", how: "guess", via: "x" }] },
    { ...itemRecord, fact: 3 },
    { ...storyRecord, category: "其他" },
    { ...storyRecord, certainty: "确认" },
    { ...storyRecord, judged: true },
    { ...catchUp, stories: "s-a" },
    { ...batch, dropped: "paused" },
    { ...batch, kind: "batch" },
  ]) {
    assert.equal(isNewsRecord(bad), false, JSON.stringify(bad));
  }
});

test("a story is its record, its sources oldest first and its updates", async () => {
  const home = await freshHome();
  /* in the ledger's order, which is not the items' own: 东方财富's copy was published before 财联社's */
  await write(home, [
    story({ id: "s-a", t: at("14:02"), firstItem: "cls:1" }),
    item({ id: "cls:1", t: at("14:02"), time: at("14:01"), decision: "push", story: "s-a", url: "https://www.cls.cn/detail/1" }),
    item({ id: "em:2", t: at("14:03"), time: at("14:00:30"), decision: "dup", of: "cls:1", outlet: "东方财富", title: "【英伟达遭美国司法部调查】" }),
    item({ id: "futu:3", t: at("14:04"), time: at("14:03"), decision: "same", story: "s-a", outlet: "富途", title: "英伟达被司法部调查" }),
    item({ id: "ths:5", t: at("14:10"), decision: "seeded", outlet: "同花顺", title: "苹果发布新品" }),
    item({ id: "sina:6", t: at("14:11"), decision: "dup", of: "ths:5", outlet: "新浪", title: "苹果 发布新品" }),
    item({ id: "futu:4", t: at("15:31"), time: at("15:30"), decision: "update", story: "s-a", fact: "F", outlet: "富途", title: "英伟达回应司法部调查" }),
  ]);
  const expected: NewsStory = {
    id: "s-a",
    t: at("14:02"),
    about: "NVDA",
    label: "NVDA",
    category: "监管与诉讼",
    certainty: "媒体报道",
    line: "L",
    firstItem: "cls:1",
    sources: [
      { outlet: "东方财富", time: at("14:00:30"), title: "【英伟达遭美国司法部调查】", url: null },
      { outlet: "财联社", time: at("14:01"), title: "英伟达遭美国司法部调查", url: "https://www.cls.cn/detail/1" },
      { outlet: "富途", time: at("14:03"), title: "英伟达被司法部调查", url: null },
      { outlet: "富途", time: at("15:30"), title: "英伟达回应司法部调查", url: null },
    ],
    updates: [{ t: at("15:31"), fact: "F" }],
  };
  assert.deepEqual(await readStories(home, NEWS_STORY_WINDOW_MS, NOW), [expected]);
});

test("each story with its sources' item ids, from the one sort: by time, two of one time in the ledger's order", () => {
  const records: NewsRecord[] = [
    /* a copy recorded before its first item, of the same time: the ledger's order keeps it first */
    item({ id: "em:2", t: at("14:02"), time: at("14:01"), decision: "dup", of: "cls:1", outlet: "东方财富" }),
    story({ id: "s-a", t: at("14:02"), firstItem: "cls:1" }),
    item({ id: "cls:1", t: at("14:02"), time: at("14:01"), decision: "push", story: "s-a" }),
    item({ id: "futu:3", t: at("14:04"), time: at("14:00"), decision: "same", story: "s-a", outlet: "富途" }),
    story({ id: "s-b", t: at("14:10"), firstItem: "ths:5" }),
    item({ id: "ths:5", t: at("14:10"), decision: "push", story: "s-b", outlet: "同花顺" }),
  ];
  const withIds = storiesWithSourceIdsOf(records, NEWS_STORY_WINDOW_MS, NOW);
  assert.deepEqual(withIds.map((s) => s.story), storiesOf(records, NEWS_STORY_WINDOW_MS, NOW), "the stories storiesOf reads");
  assert.deepEqual(withIds.map((s) => s.sourceIds), [["futu:3", "em:2", "cls:1"], ["ths:5"]]);
  assert.deepEqual(withIds[0]!.story.sources.map((s) => s.outlet), ["富途", "东方财富", "财联社"], "each id at its source's index");
  assert.deepEqual(storiesWithSourceIdsOf([], NEWS_STORY_WINDOW_MS, NOW), []);
});

test("only the window's stories, oldest first", async () => {
  const home = await freshHome();
  const records = [
    story({ id: "s-hour", t: ago(HOUR), firstItem: "cls:1" }),
    story({ id: "s-73h", t: ago(73 * HOUR), firstItem: "cls:2" }),
    story({ id: "s-72h", t: ago(72 * HOUR), firstItem: "cls:3" }),
    story({ id: "s-71h", t: ago(71 * HOUR), firstItem: "cls:4" }),
    /* stamped after the read: a clock set back since, still inside the window */
    story({ id: "s-ahead", t: ago(-5 * MINUTE), firstItem: "cls:5" }),
  ];
  await write(home, records);
  const ids = (stories: readonly NewsStory[]): string[] => stories.map((s) => s.id);
  assert.deepEqual(ids(await readStories(home, NEWS_STORY_WINDOW_MS, NOW)), ["s-72h", "s-71h", "s-hour", "s-ahead"]);
  assert.deepEqual(ids(storiesOf(records, 24 * HOUR, NOW)), ["s-hour", "s-ahead"]);
  /* an hour on, 72 h is the boundary s-71h now sits on, and s-72h is past it */
  assert.deepEqual(ids(storiesOf(records, NEWS_STORY_WINDOW_MS, NOW + HOUR)), ["s-71h", "s-hour", "s-ahead"]);
  assert.deepEqual(storiesOf([], NEWS_STORY_WINDOW_MS, NOW), []);
});

test("a push without a judgment is judged: false", async () => {
  const home = await freshHome();
  await write(home, [
    story({ id: "s-hard", t: at("14:02"), firstItem: "cls:1", category: "其他重大", certainty: "媒体报道", line: "英伟达遭美国司法部调查", judged: false }),
    item({ id: "cls:1", t: at("14:02"), decision: "push", story: "s-hard", reason: "no judgment: 司法部" }),
    story({ id: "s-judged", t: at("14:30"), firstItem: "futu:2" }),
    item({ id: "futu:2", t: at("14:30"), decision: "push", story: "s-judged", title: "英伟达发布财报" }),
  ]);
  const [hard, judged] = await readStories(home, NEWS_STORY_WINDOW_MS, NOW);
  assert.equal(hard.id, "s-hard");
  assert.equal(hard.judged, false);
  assert.equal(hard.category, "其他重大");
  assert.equal(judged.id, "s-judged");
  assert.equal("judged" in judged, false, "a judged story leaves the field out");
});

test("the memory: ids of 48 h, each title key's first item of 24 h, each story's last sent line", async () => {
  const records: NewsRecord[] = [
    story({ id: "s-old", t: ago(73 * HOUR), firstItem: "cls:old", line: "Lold" }),
    item({ id: "cls:old", t: ago(73 * HOUR), decision: "push", story: "s-old", title: "旧闻" }),
    item({ id: "cls:49h", t: ago(49 * HOUR), decision: "seeded", title: "四十九小时前" }),
    item({ id: "cls:47h", t: ago(47 * HOUR), decision: "seeded", title: "四十七小时前" }),
    story({ id: "s-b", t: ago(30 * HOUR), firstItem: "em:b", line: "Lb" }),
    item({ id: "em:b", t: ago(30 * HOUR), decision: "push", story: "s-b", title: "三十小时前的新闻" }),
    /* a key first seen 25 h ago and copied 20 h ago is held no more: 24 h run from its first sight */
    item({ id: "ths:6", t: ago(25 * HOUR), decision: "skip", title: "二十五小时前" }),
    item({ id: "sina:7", t: ago(20 * HOUR), decision: "dup", of: "ths:6", title: "【二十五小时前】" }),
    story({ id: "s-a", t: ago(3 * HOUR), firstItem: "cls:1" }),
    item({ id: "cls:1", t: ago(3 * HOUR), decision: "push", story: "s-a" }),
    item({ id: "em:2", t: ago(2 * HOUR), decision: "dup", of: "cls:1", title: "英伟达 遭美国司法部调查" }),
    item({ id: "futu:4", t: ago(HOUR), decision: "update", story: "s-a", fact: "F", title: "英伟达回应调查" }),
    /* a fourth update of the day is held: recorded, never sent */
    item({ id: "futu:5", t: ago(30 * MINUTE), decision: "held", story: "s-a", fact: "G", reason: "past 3 updates today", title: "英伟达再回应" }),
  ];
  const expectIds = ["cls:47h", "em:b", "ths:6", "sina:7", "cls:1", "em:2", "futu:4", "futu:5"];
  /* em:2's copy 2 h ago does not move cls:1's first sight */
  const expectKeys = new Map([
    [titleKey("英伟达遭美国司法部调查"), { item: "cls:1", story: "s-a", t: NOW - 3 * HOUR }],
    [titleKey("英伟达回应调查"), { item: "futu:4", story: "s-a", t: NOW - HOUR }],
    [titleKey("英伟达再回应"), { item: "futu:5", story: "s-a", t: NOW - 30 * MINUTE }],
  ]);
  const expectSent = new Map([
    ["s-b", { t: ago(30 * HOUR), line: "Lb" }],
    ["s-a", { t: ago(HOUR), line: "F" }],
  ]);
  const check = (memory: ReturnType<typeof newsMemoryOf>, label: string): void => {
    assert.deepEqual(memory.ids, new Set(expectIds), `${label}: the ids`);
    assert.deepEqual(memory.titleKeys, expectKeys, `${label}: the title keys`);
    assert.deepEqual([...memory.stories.keys()], ["s-b", "s-a"], `${label}: the stories`);
    assert.deepEqual(memory.stories.get("s-a")?.updates, [{ t: ago(HOUR), fact: "F" }, { t: ago(30 * MINUTE), fact: "G" }], `${label}: the held update is listed`);
    assert.deepEqual(memory.lastSent, expectSent, `${label}: the last sent lines`);
  };

  /* a wall clock set years back: nothing here reads it, so nothing changes */
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2001-01-01T00:00:00.000Z") });
  try {
    check(newsMemoryOf(records, NOW), "during a run");
  } finally {
    mock.timers.reset();
  }

  /* after a restart: a fresh index from the file alone */
  const home = await freshHome();
  await write(home, records);
  const { records: read, skipped } = await readRecords(home, NEWS_FILE, isNewsRecord);
  assert.equal(skipped, 0);
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2001-01-01T00:00:00.000Z") });
  try {
    check(newsMemoryOf(read, NOW), "after a restart");
    /* 50 h later the same file holds no id and no title key to skip by, and one story */
    const later = newsMemoryOf(read, NOW + 50 * HOUR);
    assert.deepEqual(later.ids, new Set(), "the ids have aged out");
    assert.deepEqual(later.titleKeys, new Map(), "the title keys have aged out");
    assert.deepEqual([...later.stories.keys()], ["s-a"], "s-a stays 72 h from its opening");
    assert.deepEqual(later.lastSent, new Map([["s-a", { t: ago(HOUR), line: "F" }]]));
  } finally {
    mock.timers.reset();
  }
  assert.deepEqual(newsMemoryOf([], NOW), { ids: new Set(), titleKeys: new Map(), stories: new Map(), lastSent: new Map() });
});

test("the last line sent: a push, an update, or one held for the night that a catch-up which went delivered after it", () => {
  type Sent = { t: string; line: string };
  /* a story opened at night and held by the window, as the step records it */
  const night: NewsRecord[] = [
    story({ id: "s-n", t: ago(10 * HOUR), firstItem: "cls:n", line: "夜里的消息" }),
    item({ id: "cls:n", t: ago(10 * HOUR), decision: "held", story: "s-n", reason: "quiet", title: "夜里" }),
  ];
  const catchUp = (t: string, stories: string[], more: Partial<NewsCatchUpRecord> = { delivery: { sent: ["telegram:9"] } }): NewsCatchUpRecord =>
    ({ t, kind: "catch-up", id: catchUpId(), alerts: ["a-1"], stories, ...more });
  const caughtUp = { t: ago(10 * HOUR), line: "夜里的消息" };
  /* each case: its records, then each story's last line sent (newsMemoryOf, 72 h) and each about's (lastSentByAbout) */
  const cases: [string, NewsRecord[], [string, Sent][], [string, Sent][]][] = [
    ["caught up by a catch-up that went: the held item's own time and the story's line",
      [...night, catchUp(ago(2 * HOUR), ["s-n"])], [["s-n", caughtUp]], [["NVDA", caughtUp]]],
    ["a queued delivery went too", [...night, catchUp(ago(2 * HOUR), ["s-n"], { delivery: { queued: true } })], [["s-n", caughtUp]], [["NVDA", caughtUp]]],
    ["a catch-up at the item's own time counts", [...night, catchUp(ago(10 * HOUR), ["s-n"])], [["s-n", caughtUp]], [["NVDA", caughtUp]]],
    ["the catch-up answered undelivered", [...night, catchUp(ago(2 * HOUR), ["s-n"], { delivery: { undelivered: "send failed: timeout" } })], [], []],
    ["the catch-up dropped under MUTE", [...night, catchUp(ago(2 * HOUR), ["s-n"], { dropped: "muted" })], [], []],
    ["the catch-up dropped under OFF", [...night, catchUp(ago(2 * HOUR), ["s-n"], { dropped: "off" })], [], []],
    ["a catch-up before the item", [...night, catchUp(ago(11 * HOUR), ["s-n"])], [], []],
    ["a catch-up of another story", [...night, catchUp(ago(2 * HOUR), ["s-x"])], [], []],
    ["no catch-up yet", night, [], []],
    ...(["cap", "muted", "off", "past 3 updates today"] as const).map((reason): [string, NewsRecord[], [string, Sent][], [string, Sent][]] => [
      `held for ${reason}, even with a catch-up that went naming its story`,
      [story({ id: "s-n", t: ago(10 * HOUR), firstItem: "cls:n", line: "夜里的消息" }),
        item({ id: "cls:n", t: ago(10 * HOUR), decision: "held", story: "s-n", reason, title: "夜里" }), catchUp(ago(2 * HOUR), ["s-n"])],
      [], []]),
    ["an update held for the night and caught up: its fact, at its own time",
      [story({ id: "s-a", t: ago(20 * HOUR), firstItem: "cls:1", line: "白天的消息" }),
        item({ id: "cls:1", t: ago(20 * HOUR), decision: "push", story: "s-a" }),
        item({ id: "futu:2", t: ago(9 * HOUR), decision: "held", story: "s-a", fact: "夜里的更新", reason: "quiet", title: "夜里的更新" }),
        catchUp(ago(2 * HOUR), ["s-a"])],
      [["s-a", { t: ago(9 * HOUR), line: "夜里的更新" }]], [["NVDA", { t: ago(9 * HOUR), line: "夜里的更新" }]]],
    ["a later ordinary push of another story still wins by time",
      [...night, catchUp(ago(2 * HOUR), ["s-n"]),
        story({ id: "s-m", t: ago(HOUR), firstItem: "futu:m", line: "早上的消息" }),
        item({ id: "futu:m", t: ago(HOUR), decision: "push", story: "s-m", title: "早上" })],
      [["s-n", caughtUp], ["s-m", { t: ago(HOUR), line: "早上的消息" }]], [["NVDA", { t: ago(HOUR), line: "早上的消息" }]]],
    ["an earlier push of another story loses to the caught-up one",
      [story({ id: "s-e", t: ago(20 * HOUR), firstItem: "futu:e", line: "昨天的消息" }),
        item({ id: "futu:e", t: ago(20 * HOUR), decision: "push", story: "s-e", title: "昨天" }),
        ...night, catchUp(ago(2 * HOUR), ["s-n"])],
      [["s-e", { t: ago(20 * HOUR), line: "昨天的消息" }], ["s-n", caughtUp]], [["NVDA", caughtUp]]],
    ["each about keeps its own",
      [...night, catchUp(ago(2 * HOUR), ["s-n"]),
        story({ id: "s-o", t: ago(HOUR), firstItem: "futu:o", about: "f_openai", label: "OpenAI", line: "营收低于内部目标" }),
        item({ id: "futu:o", t: ago(HOUR), decision: "push", story: "s-o", title: "OpenAI" })],
      [["s-n", caughtUp], ["s-o", { t: ago(HOUR), line: "营收低于内部目标" }]],
      [["NVDA", caughtUp], ["f_openai", { t: ago(HOUR), line: "营收低于内部目标" }]]],
  ];
  for (const [label, records, byStory, byAbout] of cases) {
    assert.deepEqual(newsMemoryOf(records, NOW).lastSent, new Map(byStory), `${label}: newsMemoryOf's lastSent`);
    assert.deepEqual(lastSentByAbout(records, NEWS_STORY_WINDOW_MS, NOW), new Map(byAbout), `${label}: lastSentByAbout`);
  }

  /* the window is the caller's: a story opened 31 days ago counts over 31 days, not over 30 or the memory's 72 h */
  const DAY = 24 * HOUR;
  const old: NewsRecord[] = [
    story({ id: "s-old", t: ago(31 * DAY), firstItem: "cls:old", line: "旧闻" }),
    item({ id: "cls:old", t: ago(31 * DAY), decision: "push", story: "s-old", title: "旧闻" }),
  ];
  assert.deepEqual(lastSentByAbout(old, 31 * DAY, NOW), new Map([["NVDA", { t: ago(31 * DAY), line: "旧闻" }]]));
  assert.deepEqual(lastSentByAbout(old, 30 * DAY, NOW), new Map());
  assert.deepEqual(newsMemoryOf(old, NOW).lastSent, new Map());
  assert.deepEqual(lastSentByAbout([], NEWS_STORY_WINDOW_MS, NOW), new Map());
});

test("a title key is held 24 h from its first sight; seen after that, its item is the first again", async () => {
  /* "英伟达股价大跌" two days running are two events: a copy does not keep the key held */
  const key = titleKey("英伟达股价大跌");
  const firstDay: NewsRecord[] = [
    story({ id: "s-k", t: ago(23 * HOUR), firstItem: "cls:k1", category: "其他重大", line: "英伟达股价大跌" }),
    item({ id: "cls:k1", t: ago(23 * HOUR), decision: "push", story: "s-k", title: "英伟达股价大跌" }),
    item({ id: "em:k2", t: ago(HOUR), decision: "dup", of: "cls:k1", title: "【英伟达股价大跌】" }),
  ];
  /* 2 h on: the key's first sight is 25 h old, its last 3 h; the next item with the key is judged, a new event */
  const nextDay: NewsRecord[] = [
    ...firstDay,
    story({ id: "s-k2", t: ago(-2 * HOUR), firstItem: "futu:k3", category: "其他重大", line: "英伟达股价再度大跌" }),
    item({ id: "futu:k3", t: ago(-2 * HOUR), decision: "push", story: "s-k2", title: "英伟达股价大跌" }),
    item({ id: "sina:k4", t: ago(-3 * HOUR), decision: "dup", of: "futu:k3", title: "英伟达 股价大跌" }),
  ];
  const check = (first: readonly NewsRecord[], next: readonly NewsRecord[], label: string): void => {
    assert.deepEqual(newsMemoryOf(first, NOW).titleKeys, new Map([[key, { item: "cls:k1", story: "s-k", t: NOW - 23 * HOUR }]]), `${label}: held now`);
    assert.equal(newsMemoryOf(first, NOW + 2 * HOUR).titleKeys.has(key), false, `${label}: held no more 25 h after its first sight`);
    assert.deepEqual(
      newsMemoryOf(next, NOW + 3 * HOUR).titleKeys,
      new Map([[key, { item: "futu:k3", story: "s-k2", t: NOW + 2 * HOUR }]]),
      `${label}: the next item is the key's first, and its copy does not move it`,
    );
  };
  check(firstDay, nextDay, "during a run");

  /* after a restart: the same answers from the file alone */
  const firstHome = await freshHome();
  await write(firstHome, firstDay);
  const nextHome = await freshHome();
  await write(nextHome, nextDay);
  const [first, next] = await Promise.all([firstHome, nextHome].map(async (home) => (await readRecords(home, NEWS_FILE, isNewsRecord)).records));
  check(first, next, "after a restart");
});

test("the title keys are the same from the last 72 h as from the whole ledger: a dup or an unjudged record is never a key's first sight", () => {
  const key = titleKey("英伟达股价大跌");
  const START = NOW - 120 * HOUR;
  /** The ledger the step writes for a key seen every 20 h for five days: each sighting a `dup` of the key's first item
   * when the memory built from `slice` of the records so far holds the key, else `fresh(k)` - judged (`skip`), or left
   * without a judgment (`unjudged`). */
  const ledger = (
    slice: (records: readonly NewsRecord[], at: number) => readonly NewsRecord[], fresh: (k: number) => "skip" | "unjudged" = () => "skip",
  ): NewsItemRecord[] => {
    const records: NewsItemRecord[] = [];
    for (let k = 0; k * 20 <= 120; k++) {
      const at = START + k * 20 * HOUR;
      const held = newsMemoryOf(slice(records, at), at).titleKeys.get(key);
      records.push(item({
        id: `cls:k${k}`,
        t: new Date(at).toISOString(),
        title: k % 2 === 0 ? "英伟达股价大跌" : "【英伟达股价大跌】",
        decision: held === undefined ? fresh(k) : "dup",
        ...(held === undefined ? {} : { of: held.item }),
      }));
    }
    return records;
  };
  /** The records of the last 72 h at `at`, as the step reads them. */
  const last72h = (records: readonly NewsRecord[], at: number): NewsRecord[] => records.filter((r) => at - Date.parse(r.t) <= NEWS_STORY_WINDOW_MS);
  /** Every 4 h over the five days and the day after, the last 72 h's title keys are the whole ledger's. */
  const sameKeys = (whole: readonly NewsItemRecord[], label: string): void => {
    for (let at = START; at <= NOW + 24 * HOUR; at += 4 * HOUR) {
      const sofar = whole.filter((r) => Date.parse(r.t) <= at);
      assert.deepEqual(newsMemoryOf(last72h(sofar, at), at).titleKeys, newsMemoryOf(sofar, at).titleKeys, `${label}: ${new Date(at).toISOString()}`);
    }
  };

  const whole = ledger((records) => records);
  /* a sighting more than 24 h after its key's first is judged again: the key never stays dup */
  assert.deepEqual(whole.map((r) => r.decision), ["skip", "dup", "skip", "dup", "skip", "dup", "skip"]);
  assert.deepEqual(whole.map((r) => r.of), [undefined, "cls:k0", undefined, "cls:k2", undefined, "cls:k4", undefined]);
  /* the step's way, the memory rebuilt from the last 72 h at each sighting, writes the same ledger */
  assert.deepEqual(ledger(last72h), whole);
  sameKeys(whole, "judged");

  /* every third sighting the key's holder did not hold is left without a judgment: it holds no key, so the next
   * sighting, 20 h later, is judged, not a copy of it */
  const third = (k: number): "skip" | "unjudged" => (k % 3 === 0 ? "unjudged" : "skip");
  const mixed = ledger((records) => records, third);
  assert.deepEqual(mixed.map((r) => r.decision), ["unjudged", "skip", "dup", "unjudged", "skip", "dup", "unjudged"]);
  assert.deepEqual(mixed.map((r) => r.of), [undefined, undefined, "cls:k1", undefined, undefined, "cls:k4", undefined]);
  assert.deepEqual(ledger(last72h, third), mixed);
  sameKeys(mixed, "unjudged among them");
});

test("an unjudged record holds its id, never its title key", () => {
  const memory = newsMemoryOf([item({ id: "cls:u", t: ago(10 * MINUTE), decision: "unjudged", reason: "the call timed out" })], NOW);
  assert.deepEqual(memory.ids, new Set(["cls:u"]), "the item itself is never judged twice");
  assert.deepEqual(memory.titleKeys, new Map(), "another source's copy of its title is judged");
});

test("a slice that begins with a dup whose first lies before it: the dup does not hold the key", () => {
  const slice = [item({ id: "em:2", t: ago(2 * HOUR), decision: "dup", of: "cls:1", title: "【英伟达遭美国司法部调查】" })];
  const memory = newsMemoryOf(slice, NOW);
  assert.deepEqual(memory.titleKeys, new Map(), "a copy holds nothing");
  assert.deepEqual(memory.ids, new Set(["em:2"]), "its id is remembered");
});

test("the cursor round-trips at 0600; none is undefined; a torn one says so", async () => {
  const home = await freshHome();
  assert.equal(await readCursor(home), undefined, "no desk directory, no cursor");

  await writeCursor(home, { epoch: "e-20261204", next: 42 });
  const path = join(deskDir(home), NEWS_CURSOR_FILE);
  assert.deepEqual(await readCursor(home), { epoch: "e-20261204", next: 42 });
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal(await readFile(path, "utf8"), '{"epoch":"e-20261204","next":42}\n', "one JSON line");

  await writeCursor(home, { epoch: "e-20261205", next: 0 });
  assert.deepEqual(await readCursor(home), { epoch: "e-20261205", next: 0 });

  for (const text of ["{", "", "[]", "null", '"e"', '{"epoch":"","next":1}', '{"epoch":"e","next":-1}', '{"epoch":"e","next":1.5}', '{"epoch":"e"}', '{"epoch":"e","next":1}\n{"epoch":"e","next":2}\n']) {
    await writeFile(path, text);
    assert.deepEqual(await readCursor(home), { torn: "not a cursor" }, JSON.stringify(text));
  }

  /* any other read failure rejects: a cursor that is a directory */
  const other = await freshHome();
  await mkdir(join(deskDir(other), NEWS_CURSOR_FILE), { recursive: true });
  await assert.rejects(readCursor(other), { code: "EISDIR" });
});

test("a news.jsonl that cannot be read rejects", async () => {
  const home = await freshHome();
  assert.deepEqual(await readStories(home, NEWS_STORY_WINDOW_MS, NOW), [], "no file is no story");
  await mkdir(join(deskDir(home), NEWS_FILE), { recursive: true });
  await assert.rejects(readStories(home, NEWS_STORY_WINDOW_MS, NOW), { code: "EISDIR" });
});
