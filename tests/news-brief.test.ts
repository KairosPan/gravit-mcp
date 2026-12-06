// face/tests/news-brief.test.ts
/** The news brief's words, its day of twelve and its note lines (src/news-brief.ts, spec §5.8, §5.8b): the word a push
 * ends with, the ET day's count of the briefs promised, read back from alerts.jsonl's lines, the names a brief's 和你有关
 * part lists, the note's lines beside a headline or a brief, and the full analysis's four parts. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  NEWS_ANALYSIS, NEWS_BRIEF_FOLLOWS, NEWS_BRIEF_FULL, NEWS_BRIEF_INVITE, NEWS_BRIEF_LISTED_MAX, NEWS_BRIEF_MAX, NEWS_BRIEF_SOURCE,
  NEWS_BRIEF_TOKENS_DEFAULT, NEWS_BRIEFS_PER_DAY, briefsToday, namesListed, newsBriefWord, newsNoteLines,
} from "../src/news-brief.ts";
import type { NewsStory } from "../src/news-ledger.ts";
import type { NewsStepDeps } from "../src/news-step.ts";
import type { AlertDelivered, AlertHit } from "../src/watch-eval.ts";

const STORY: NewsStory = {
  id: "s-0123456789ab",
  t: "2026-12-04T02:14:00.000Z",
  about: "NVDA",
  label: "NVDA",
  category: "其他重大",
  certainty: "媒体报道",
  line: "据华尔街日报报道，OpenAI 营收低于内部目标",
  firstItem: "nasdaq:1",
  sources: [{ outlet: "WSJ", time: "2026-12-04T02:12:00.000Z", title: "OpenAI misses internal revenue targets", url: "https://a.example/1" }],
  updates: [],
};

/** What {@link newsBriefWord} reads of a push: a judged push about NVDA, unheld, its fields `over` it. */
type WordPush = Parameters<typeof newsBriefWord>[0];
const push = (over: Partial<WordPush> = {}): WordPush => ({ decision: "push", judged: true, story: { about: "NVDA" }, ...over });
const ON = { on: true, today: 0 };

test("the brief's values are the spec's", () => {
  assert.equal(NEWS_BRIEFS_PER_DAY, 12);
  assert.equal(NEWS_BRIEF_MAX, 900);
  assert.equal(NEWS_BRIEF_INVITE, "回一句，我出完整分析（持仓 / 中下游 / 竞争对手）");
  assert.equal(NEWS_BRIEF_TOKENS_DEFAULT, 3_000_000);
  assert.equal(NEWS_BRIEF_SOURCE, "news-brief");
  assert.equal(NEWS_BRIEF_FOLLOWS, "简报随后");
  assert.equal(NEWS_BRIEF_FULL, "今日简报已满");
  assert.equal(NEWS_BRIEF_LISTED_MAX, 6);
});

test("a judged push about a name, unheld, briefs on, gets 简报随后 until twelve", () => {
  assert.equal(newsBriefWord(push(), { on: true, today: 0 }), "简报随后");
  assert.equal(newsBriefWord(push(), { on: true, today: 11 }), "简报随后");
  assert.equal(newsBriefWord(push(), { on: true, today: 12 }), "今日简报已满");
  assert.equal(newsBriefWord(push(), { on: true, today: 13 }), "今日简报已满");
  /* a follow's push alike - an unlisted company, a person (decision 3) */
  assert.equal(newsBriefWord(push({ story: { about: "f_0123456789" } }), ON), "简报随后");
  /* a push as the step builds one, whole; and the function fits the step's `briefWord` seam (the compiler checks it) */
  const whole = { story: STORY, decision: "push" as const, judged: true, summaries: [] };
  assert.equal(newsBriefWord(whole, ON), "简报随后");
  void (((p) => newsBriefWord(p, ON)) satisfies NonNullable<NewsStepDeps["briefWord"]>);
});

test("no word for an update, a market-wide push, a push without a judgment, a held push, or briefs off", () => {
  assert.equal(newsBriefWord(push({ decision: "update" }), ON), null);
  assert.equal(newsBriefWord(push({ story: { about: "market" } }), ON), null);
  assert.equal(newsBriefWord(push({ judged: false }), ON), null);
  for (const held of ["quiet", "cap", "muted", "off"] as const) assert.equal(newsBriefWord(push({ held }), ON), null, held);
  assert.equal(newsBriefWord(push(), { on: false, today: 0 }), null);
  /* past twelve, none of them says the day is full either */
  assert.equal(newsBriefWord(push(), { on: false, today: 12 }), null);
  assert.equal(newsBriefWord(push({ decision: "update" }), { on: true, today: 12 }), null);
  assert.equal(newsBriefWord(push({ story: { about: "market" } }), { on: true, today: 12 }), null);
});

/** A news alert as the step records one: `id`, its time `t`, a push or an update, and the message as sent. */
const newsAlert = (id: string, t: string, decision: "push" | "update", text: string): AlertHit => ({
  t, kind: "alert", id, pass: "p-1", date: "2026-12-03", key: "news:s-0123456789ab", market: "us", symbol: "NVDA", label: "news",
  trigger: {
    type: "news", story: "s-0123456789ab", items: ["nasdaq:1"], category: "其他重大", certainty: "媒体报道", about: "NVDA", decision, judged: true,
    label: "NVDA", line: STORY.line, text,
  },
  gap: false, quote: null, holding: null, plan: null, source: { file: "rules.yml", index: 0 }, decision: "send", annotate: false,
});
const HEAD = "NVDA · 其他重大 · 媒体报道\n据华尔街日报报道，OpenAI 营收低于内部目标";

test("briefsToday counts the ET day's promised pushes only", () => {
  const now = Date.parse("2026-12-04T02:20:00.000Z"); // 21:20 ET, 12-03
  const price: AlertHit = {
    ...newsAlert("a-price", "2026-12-04T02:15:00.000Z", "push", ""),
    key: "rule:move3:NVDA", label: "move3", trigger: { type: "move", rule: "move3", pct: 3 },
  };
  const records: unknown[] = [
    newsAlert("a-1", "2026-12-04T02:00:00.000Z", "push", `${HEAD}\nNVDA 180 0.00% · NASDAQ 21:00 ET\n简报随后`), // 21:00 ET
    newsAlert("a-2", "2026-12-04T01:00:00.000Z", "push", "OpenAI · 其他重大 · 媒体报道\nOpenAI 营收低于内部目标\n未上市 · 简报随后"), // 20:00 ET
    newsAlert("a-3", "2026-12-04T02:10:00.000Z", "push", `${HEAD}\nNVDA 180 0.00% · NASDAQ 21:10 ET\n今日简报已满`),
    newsAlert("a-4", "2026-12-03T04:59:00.000Z", "push", `${HEAD}\nNVDA 181 0.00% · NASDAQ 23:59 ET\n简报随后`), // 12-02 23:59 ET
    newsAlert("a-5", "2026-12-04T02:05:00.000Z", "update", `${HEAD}\nNVDA 180 0.00% · NASDAQ 21:05 ET\n简报随后`),
    price,
    null,
    { kind: "alert" },
  ];
  assert.equal(briefsToday(records, now), 2);
});

test("briefsToday reads the ET date, not the UTC one, across both daylight-saving changes", () => {
  const promised = (id: string, t: string): AlertHit => newsAlert(id, t, "push", `${HEAD}\n简报随后`);
  /* 08:00 ET on 12-03 is on 12-03 in New York, whose 21:20 is 12-04 in UTC */
  assert.equal(briefsToday([promised("a-1", "2026-12-03T13:00:00.000Z")], Date.parse("2026-12-04T02:20:00.000Z")), 1);
  /* 2026-11-01 falls back, 25 hours from 00:00 EDT to 00:00 EST */
  const fall = [
    promised("a-1", "2026-11-01T03:59:00.000Z"), // 23:59 EDT on 10-31
    promised("a-2", "2026-11-01T04:00:00.000Z"), // 00:00 EDT on 11-01
    promised("a-3", "2026-11-02T04:59:00.000Z"), // 23:59 EST on 11-01
    promised("a-4", "2026-11-02T05:00:00.000Z"), // 00:00 EST on 11-02
  ];
  assert.equal(briefsToday(fall, Date.parse("2026-11-02T04:30:00.000Z")), 2); // 23:30 EST on 11-01
  assert.equal(briefsToday(fall, Date.parse("2026-11-01T04:00:00.000Z")), 2); // 00:00 EDT on 11-01
  /* 2026-03-08 springs forward, 23 hours from 00:00 EST to 00:00 EDT */
  const spring = [
    promised("a-1", "2026-03-08T04:59:00.000Z"), // 23:59 EST on 03-07
    promised("a-2", "2026-03-08T05:00:00.000Z"), // 00:00 EST on 03-08
    promised("a-3", "2026-03-09T03:59:00.000Z"), // 23:59 EDT on 03-08
    promised("a-4", "2026-03-09T04:00:00.000Z"), // 00:00 EDT on 03-09
  ];
  assert.equal(briefsToday(spring, Date.parse("2026-03-08T12:00:00.000Z")), 2); // 08:00 EDT on 03-08
  assert.equal(briefsToday(spring, Date.parse("2026-03-09T03:59:00.000Z")), 2); // 23:59 EDT on 03-08
});

test("briefsToday: a push lost to a restart counts for nothing, one whose send failed still counts", () => {
  const now = Date.parse("2026-12-04T02:20:00.000Z");
  const delivered = (id: string, delivery: AlertDelivered["delivery"]): AlertDelivered => ({
    t: "2026-12-04T02:19:00.000Z", kind: "delivered", id, delivery, latency: { tradeMs: null, receivedMs: null },
  });
  const records: unknown[] = [
    newsAlert("a-lost", "2026-12-04T01:00:00.000Z", "push", `${HEAD}\n简报随后`),
    newsAlert("a-failed", "2026-12-04T01:30:00.000Z", "push", `${HEAD}\n简报随后`),
    newsAlert("a-sent", "2026-12-04T02:00:00.000Z", "push", `${HEAD}\n简报随后`),
    delivered("a-failed", { undelivered: "send failed: ETIMEDOUT" }),
    delivered("a-sent", { sent: ["telegram:1"] }),
    delivered("a-lost", { undelivered: "lost to a restart" }),
  ];
  assert.equal(briefsToday(records, now), 2);
});

test("briefsToday: a torn or odd line counts nothing and never throws", () => {
  const now = Date.parse("2026-12-04T02:20:00.000Z");
  const promisedTrigger = { type: "news", decision: "push", text: "简报随后" };
  const odd: unknown[] = [
    undefined, 42, "简报随后", [], [{ kind: "alert" }],
    { kind: "alert", t: "2026-12-04T02:00:00.000Z", trigger: null },
    { kind: "alert", t: "2026-12-04T02:00:00.000Z", trigger: "news" },
    { kind: "alert", t: "2026-12-04T02:00:00.000Z", trigger: [promisedTrigger] },
    { kind: "alert", t: "not a time", trigger: promisedTrigger },
    { kind: "alert", t: Date.parse("2026-12-04T02:00:00.000Z"), trigger: promisedTrigger },
    { kind: "alert", t: "2026-12-04T02:00:00.000Z", trigger: { ...promisedTrigger, text: 42 } },
    { kind: "alert", t: "2026-12-04T02:00:00.000Z", trigger: { type: "news", decision: "push" } },
    { kind: "alert", t: "2026-12-04T02:00:00.000Z", trigger: { ...promisedTrigger, type: "move" } },
    { kind: "delivered", t: "2026-12-04T02:00:00.000Z", trigger: promisedTrigger },
    { kind: "delivered", id: 7, delivery: { undelivered: "lost to a restart" } },
    { kind: "delivered", id: "a-1", delivery: null },
  ];
  assert.equal(briefsToday(odd, now), 0);
  /* and the one well-formed line among them still counts */
  assert.equal(briefsToday([...odd, { kind: "alert", t: "2026-12-04T02:00:00.000Z", trigger: promisedTrigger }], now), 1);
  assert.equal(briefsToday([], now), 0);
});

test("namesListed reads the 和你有关 part", () => {
  const text = "发生了什么：据华尔街日报报道，OpenAI 营收低于内部目标。\n和你有关：CRWV（算力供应商）；微软（大股东）；ONTO 不受影响\n市场反应：NVDA 180.00 −1.20%\n来源：WSJ 21:12 ET";
  assert.deepEqual(namesListed(text, ["CRWV", "微软", "ON", "NVDA", "MSFT"]), ["CRWV", "微软"]);
  /* what comes before the part is not in it either */
  assert.deepEqual(namesListed(text, ["OpenAI", "CRWV"]), ["CRWV"]);
  /* no 和你有关 line: the whole text */
  assert.deepEqual(namesListed("发生了什么：英伟达据报获得新订单。\n市场反应：NVDA 180.00 +1.20%", ["MSFT", "NVDA"]), ["NVDA"]);
  /* eight names in the part: the first six in the given order */
  const given = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOG", "META", "TSLA", "AMD"];
  const eight = `发生了什么：某事。\n和你有关：${[...given].reverse().join("；")}\n市场反应：休市`;
  assert.deepEqual(namesListed(eight, given), ["AAPL", "MSFT", "NVDA", "AMZN", "GOOG", "META"]);
});

test("namesListed: the part's bounds, each name once, and a name's sides", () => {
  /* no 市场反应 line after the part: to the end */
  assert.deepEqual(namesListed("和你有关：微软（大股东）\n来源：NVDA 公告", ["NVDA", "微软"]), ["NVDA", "微软"]);
  /* a 市场反应 line before the part does not end it; the first 和你有关 line begins it */
  assert.deepEqual(namesListed("市场反应：AAPL\n和你有关：MSFT\n和你有关：NVDA\n市场反应：TSLA", ["AAPL", "MSFT", "NVDA", "TSLA"]), ["MSFT", "NVDA"]);
  /* each once, case-sensitive, an empty name never */
  assert.deepEqual(namesListed("和你有关：CRWV（算力供应商）", ["CRWV", "CRWV", "crwv", "", " "]), ["CRWV"]);
  /* an ideograph or punctuation beside a ticker is a boundary; a Latin letter or a digit is not */
  assert.deepEqual(namesListed("和你有关：持有CRWV的仓位，ON半导体", ["CRWV", "ON"]), ["CRWV", "ON"]);
  assert.deepEqual(namesListed("和你有关：CRWV2、XON、ONé", ["CRWV", "ON"]), []);
  /* a name is read as text, never as a pattern */
  assert.deepEqual(namesListed("和你有关：BRKXB", ["BRK.B"]), []);
  assert.deepEqual(namesListed("和你有关：BRK.B（持仓）", ["BRK.B"]), ["BRK.B"]);
  /* a Chinese name by substring, even inside a longer word */
  assert.deepEqual(namesListed("和你有关：微软公司（大股东）", ["微软"]), ["微软"]);
});

test("newsNoteLines", () => {
  const story = {
    id: "s-0123456789ab",
    sources: [
      { outlet: "WSJ", time: "2026-12-04T02:12:00.000Z", title: "a", url: "https://a.example/1" },
      { outlet: "财联社", time: "2026-12-04T02:13:00.000Z", title: "b", url: null },
      { outlet: "Reuters", time: "2026-12-04T02:14:00.000Z", title: "c", url: "https://a.example/1" },
      { outlet: "Benzinga", time: "2026-12-04T02:15:00.000Z", title: "d", url: "https://b.example/2" },
    ],
  };
  assert.equal(newsNoteLines(story), "news story: s-0123456789ab\nsources: https://a.example/1 https://b.example/2");
  assert.equal(newsNoteLines(story, ["CRWV", "MSFT"]), "news story: s-0123456789ab\nsources: https://a.example/1 https://b.example/2\nnames in the brief: CRWV, MSFT");
  assert.equal(newsNoteLines(story, []), "news story: s-0123456789ab\nsources: https://a.example/1 https://b.example/2\nnames in the brief: none");
  const unlinked = { id: "s-0123456789ab", sources: [{ outlet: "财联社", time: "2026-12-04T02:13:00.000Z", title: "b", url: null }] };
  assert.equal(newsNoteLines(unlinked), "news story: s-0123456789ab\nsources: none with a link");
  /* a story read whole from the ledger takes the same call */
  assert.equal(newsNoteLines(STORY), "news story: s-0123456789ab\nsources: https://a.example/1");
  /* only an https link is one; torn sources are none */
  assert.equal(newsNoteLines({ id: "s-1", sources: [{ outlet: "x", time: "", title: "", url: "http://c.example/3" }] }), "news story: s-1\nsources: none with a link");
  assert.equal(newsNoteLines({ id: "s-1", sources: null } as unknown as Pick<NewsStory, "id" | "sources">), "news story: s-1\nsources: none with a link");
  assert.equal(newsNoteLines({ id: "s-1", sources: [null, 3, { url: 4 }] } as unknown as Pick<NewsStory, "id" | "sources">), "news story: s-1\nsources: none with a link");
});

test("NEWS_ANALYSIS names the four parts in order", () => {
  const at = ["holdings and followed names", "the chain", "the competitors", "confirm or deny"].map((part) => NEWS_ANALYSIS.indexOf(part));
  assert.ok(at.every((i) => i >= 0), `each part is named: ${at.join(", ")}`);
  for (let i = 1; i < at.length; i++) assert.ok(at[i]! > at[i - 1]!, `part ${i + 1} after part ${i}`);
  assert.ok(NEWS_ANALYSIS.includes("no order"));
});
