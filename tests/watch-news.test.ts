// face/tests/watch-news.test.ts
/** The watch runs the news step (src/watch.ts over src/news-step.ts): a watch over a temp root and home, as
 * tests/watch-rules-status.test.ts makes one, with fake news reads - a bus that scripts its items and a names read, each
 * ask kept - a judge that pushes every candidate, a WallClock, a fake XNYS calendar (2026-11-30 14:30Z-21:00Z) and a
 * deliver that records each text and answers `telegram:<100 + n>`; fixtures under face/tests/tmp/watch-news-<pid>/.
 * Offline: no Market, no Account, no model. Times are Monday 2026-11-30, 10:20:45 ET at the start. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DeskLine } from "../src/conversation.ts";
import { ALERTS_FILE, deskDir } from "../src/desk.ts";
import type { DeliverOpts } from "../src/desk-conversation.ts";
import { etDate } from "../src/et.ts";
import type { MarketQuoteSource } from "../src/market-quotes.ts";
import type { NewsJudgeCall } from "../src/news-judge.ts";
import { NEWS_CURSOR_FILE, NEWS_FILE, writeCursor } from "../src/news-ledger.ts";
import { titleKey } from "../src/news-match.ts";
import type { NewsBusRead, NewsNamesRead } from "../src/news-read.ts";
import type { BusItem, NewsSourceId } from "../src/news-wire.ts";
import { rebuildDay } from "../src/watch-eval.ts";
import { installWatch, NEWS_SEAM_MS, type WatchDeps, type WatchHandle } from "../src/watch.ts";
import { fakeCalendar, WallClock } from "./desk-fakes.ts";

const TMP = join(dirname(fileURLToPath(import.meta.url)), "tmp", `watch-news-${process.pid}`);
after(async () => { await rm(TMP, { recursive: true, force: true }); });

const START = "2026-11-30T15:20:45Z";
const US_1130 = { date: "2026-11-30", open: "2026-11-30T14:30:00Z", close: "2026-11-30T21:00:00Z", early: false };
const NEWS_RULE = "- id: news\n  kind: news\n  symbols: [NVDA]\n";
const NVDA_STOP = "- symbol: NVDA\n  kind: stop\n  price: 170\n  when: cross_down\n  plan: trim\n  expires: 2027-12-31\n";

/* ---------- the fakes ---------- */

/** The Market's news reads, scripted: the bus's items (each given the next `seq`), its epoch, and the names of NVDA.
 * Every ask is kept. */
class FakeNews {
  readonly items: BusItem[] = [];
  readonly asks: { after: number; symbols: string[] }[] = [];
  readonly namesAsked: string[][] = [];

  /** An item of 财联社's on the bus, its first sight at the Market its own time. */
  add(id: string, title: string, time: string): void {
    const source = id.split(":")[0] as NewsSourceId;
    this.items.push({ seq: this.items.length + 1, id, source, outlet: "财联社", time, seenAt: time, title, summary: "", url: null, symbols: [], lang: "zh", importance: null });
  }

  readonly bus: NewsBusRead = async (after, symbols) => {
    this.asks.push({ after, symbols: [...symbols] });
    return { epoch: "e1", next: this.items.at(-1)?.seq ?? 0, items: this.items.filter((i) => i.seq > after), sources: [] };
  };

  readonly names: NewsNamesRead = async (symbols) => {
    this.namesAsked.push([...symbols]);
    return { NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] } };
  };

  get read(): NonNullable<WatchDeps["newsRead"]> {
    return { bus: this.bus, names: this.names };
  }
}

/** A judge that pushes every candidate it reads, about NVDA, 监管与诉讼, 媒体报道, its line `L`. */
const pushJudge: NewsJudgeCall = async ({ user }) => {
  const ids = [...user.matchAll(/^candidate (\S+) · /gm)].map((m) => m[1]!);
  const answer = ids.map((id) => ({ id, about: "NVDA", decision: "push", story: "new", category: "监管与诉讼", certainty: "媒体报道", line: "L", why: "", fact: "" }));
  return { outcome: "answered", text: JSON.stringify(answer), tokens: 1_000, model: "fake/judge" };
};

/** A judge that answers every candidate an update of the first story its input gives, its line `U`, its fact `F`. */
const updateJudge: NewsJudgeCall = async ({ user }) => {
  const ids = [...user.matchAll(/^candidate (\S+) · /gm)].map((m) => m[1]!);
  const story = /^- (s-[0-9a-f]{12}) · /m.exec(user)?.[1] ?? "none";
  const answer = ids.map((id) => ({ id, about: "NVDA", decision: "update", story, category: "监管与诉讼", certainty: "公司公告", line: "U", why: "", fact: "F" }));
  return { outcome: "answered", text: JSON.stringify(answer), tokens: 1_000, model: "fake/judge" };
};

/** A story about NVDA as news.jsonl records it, opened at `t` on the item cls:9, and that item's push record. */
function storyLines(id: string, t: string): Record<string, unknown>[] {
  const title = "英伟达遭SEC调查";
  return [
    { t, kind: "story", id, about: "NVDA", label: "NVDA", category: "监管与诉讼", certainty: "媒体报道", line: "L", firstItem: "cls:9" },
    {
      t, kind: "item", id: "cls:9", source: "cls", outlet: "财联社", time: t, seenAt: t, title, url: null, titleKey: titleKey(title),
      matches: [{ key: "NVDA", how: "name", via: "英伟达" }], decision: "push", story: id,
    },
  ];
}

/** One source pricing every US share it is asked for at `price`, as of `asOf`. */
function priced(price: number, asOf: string): MarketQuoteSource {
  return {
    snapshot: async (assets) => ({
      ok: true, generated_at: asOf, providers: [],
      quotes: assets.map((a) => ({
        ...a, price, prev_close: 174.05, change: null, change_pct: null, volume: null, as_of: asOf, received_at: asOf, volume_as_of: null,
        source: "market", feed: "robinhood", basis: "previous_close" as const, quote_status: "live", market_status: "unknown", message: "",
      })),
    }),
  };
}

/** The message a news alert in the ledger was sent as. */
const NEWS_TEXT = "NVDA · 监管与诉讼 · 媒体报道\nL";

/** A news alert as the news step records it: key news:<story>, label news, symbol the message's label. */
function newsAlert(id: string, t: string, story: string, gate: Record<string, unknown> = { decision: "send" }): Record<string, unknown> {
  return {
    t, kind: "alert", id, pass: "p-000000000002", date: etDate(new Date(t)), key: `news:${story}`, market: "us", symbol: "NVDA", label: "news",
    gap: false, quote: null, holding: null, plan: null, source: { file: "desk/rules.yml", index: 0 }, ...gate, annotate: false,
    trigger: {
      type: "news", story, items: ["cls:9"], category: "监管与诉讼", certainty: "媒体报道", about: "NVDA", decision: "push", judged: true, label: "NVDA", line: "L",
      text: NEWS_TEXT,
    },
  };
}
const deliveredLine = (id: string, t: string, sent: string): Record<string, unknown> =>
  ({ t, kind: "delivered", id, delivery: { sent: [sent] }, latency: { tradeMs: null, receivedMs: null } });

/* ---------- the rig ---------- */

let cases = 0;
interface Rig {
  wall: WallClock;
  watch: WatchHandle;
  home: string;
  root: string;
  sent: { text: string; opts: DeliverOpts }[];
  notes: DeskLine[];
  logs: string[];
  alertRecords: () => Promise<Record<string, unknown>[]>;
  /** Whether the step's poll wrote its cursor: its last job. */
  cursor: () => boolean;
}
interface RigOpts {
  files?: Record<string, string>;
  /** The alert ledger's lines before the watch starts. */
  ledger?: Record<string, unknown>[];
  /** news.jsonl's lines before the watch starts. */
  newsLedger?: Record<string, unknown>[];
  /** A news cursor at the bus's start, so the first poll judges (none: it seeds). */
  cursor?: true;
  /** The news reads; `false` for none. */
  news: NonNullable<WatchDeps["newsRead"]> | false;
  quotes?: MarketQuoteSource;
  more?: Partial<WatchDeps>;
}

async function rig(o: RigOpts): Promise<Rig> {
  const base = join(TMP, `case-${++cases}`);
  const root = join(base, "repo");
  const home = join(base, "home");
  await mkdir(root, { recursive: true });
  for (const [file, text] of Object.entries(o.files ?? {})) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  await mkdir(deskDir(home), { recursive: true });
  if (o.ledger !== undefined) await writeFile(join(deskDir(home), ALERTS_FILE), o.ledger.map((l) => `${JSON.stringify(l)}\n`).join(""));
  if (o.newsLedger !== undefined) await writeFile(join(deskDir(home), NEWS_FILE), o.newsLedger.map((l) => `${JSON.stringify(l)}\n`).join(""));
  if (o.cursor === true) await writeCursor(home, { epoch: "e1", next: 0 });
  const wall = new WallClock(START);
  const sent: Rig["sent"] = [];
  const notes: DeskLine[] = [];
  const logs: string[] = [];
  const watch = installWatch({
    home, root, clock: wall,
    ...(o.quotes === undefined ? {} : { quotes: o.quotes }),
    calendars: { us: fakeCalendar({ "2026-11-30": US_1130 }), cn: fakeCalendar({}) },
    deliver: async (text, opts) => {
      sent.push({ text, opts });
      return { sent: [`telegram:${100 + sent.length}`] };
    },
    note: (line) => { notes.push(line); },
    post: async () => ({ opened: true, sessionId: "s" }),
    budget: async () => ({ used: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, total: 0 }, spent: false }),
    ...(o.news === false ? {} : { newsRead: o.news }),
    pid: 4242, alive: (p) => p === 4242, log: (line) => { logs.push(line); },
    ...o.more,
  });
  return {
    wall, watch, home, root, sent, notes, logs,
    alertRecords: async () => {
      try {
        return (await readFile(join(deskDir(home), ALERTS_FILE), "utf8")).split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Record<string, unknown>);
      } catch {
        return [];
      }
    },
    cursor: () => existsSync(join(deskDir(home), NEWS_CURSOR_FILE)),
  };
}

async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 5_000): Promise<void> {
  const limit = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > limit) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 5));
  }
}

/* ---------- the tests ---------- */

test("a book holding only a news rule watches, and the step is ticked each tick", async () => {
  const news = new FakeNews();
  const r = await rig({ files: { "desk/rules.yml": NEWS_RULE }, news: news.read });
  await r.wall.advance(0);
  await until("the first poll", () => news.asks.length === 1);
  assert.equal(r.watch.status().state, "watching");
  assert.deepEqual(news.asks[0], { after: 0, symbols: ["NVDA"] });
  assert.deepEqual(news.namesAsked, [["NVDA"]]);
  await until("the first poll's cursor", r.cursor);
  await r.wall.advance(30_000);
  await until("the second poll", () => news.asks.length === 2);

  /* the rule removed: idle, and the bus asked no more */
  await rm(join(r.root, "desk", "rules.yml"));
  await r.wall.advance(5_000);
  assert.equal(r.watch.status().state, "idle");
  const asked = news.asks.length;
  await r.wall.advance(60_000);
  assert.equal(news.asks.length, asked);
  assert.deepEqual(r.sent, []);
  await r.watch.dispose();
});

test("with no news rule nothing is read: no rule at all is idle, a level alone watches prices and asks no news", async () => {
  const news = new FakeNews();
  const empty = await rig({ news: news.read });
  await empty.wall.advance(0);
  await empty.wall.advance(60_000);
  assert.equal(empty.watch.status().state, "idle");
  assert.equal(empty.watch.newsStatus(), undefined, "no step is made for an idle watch");
  await empty.watch.dispose();

  const level = await rig({ files: { "desk/levels.yml": NVDA_STOP }, news: news.read });
  await level.wall.advance(0);
  await until("the ledger's first read", () => level.watch.newsStatus() !== undefined);
  await level.wall.advance(60_000);
  assert.equal(level.watch.status().state, "watching");
  assert.deepEqual([news.asks, news.namesAsked], [[], []], "the bus and the names never asked");
  assert.deepEqual(level.watch.newsStatus(), {
    rule: false, marketWide: false, brief: false, names: [], bus: "not read yet", sources: [], perSymbolLeftOut: 0, queued: { names: 0, market: 0 },
  }, "no rule, and no bus read claimed");
  assert.deepEqual(level.sent, []);
  await level.watch.dispose();
});

test("news alerts stay out of the price cap", async () => {
  /* six news sends of the last hour, each delivered: the news step's cap is full, the price watch's is not */
  const ledger = Array.from({ length: 6 }, (_, i) => {
    const t = `2026-11-30T15:0${i}:00.000Z`;
    return [newsAlert(`a-news-${i}`, t, `s-00000000000${i}`), deliveredLine(`a-news-${i}`, t, `telegram:${90 + i}`)];
  }).flat();
  const news = new FakeNews();
  const r = await rig({
    files: { "desk/rules.yml": NEWS_RULE, "desk/levels.yml": NVDA_STOP }, ledger, news: news.read, quotes: priced(169, "2026-11-30T15:20:44Z"),
  });
  await r.wall.advance(0);
  await until("NVDA's alert", async () => (await r.alertRecords()).some((x) => x.kind === "alert" && x.symbol === "NVDA" && x.label === "stop"));
  const stop = (await r.alertRecords()).find((x) => x.kind === "alert" && x.label === "stop");
  assert.deepEqual([stop?.decision, stop?.suppressed], ["send", undefined], "a US price crossing is sent, not capped");
  await until("the alert's delivery", () => r.sent.length === 1);
  assert.ok(r.sent[0]!.text.startsWith("NVDA 169"), r.sent[0]!.text);
  assert.equal(r.watch.status().markets.us.today.sent, 1, "the news alerts are no market's count");
  assert.equal(r.watch.status().pending, 0);

  /* the rebuilt day the price gate and filingCooldowns read holds no news key and none of the news sends */
  const day = rebuildDay(ledger, Date.parse(START));
  assert.deepEqual([[...day.keys.keys()].filter((k) => k.startsWith("news:")), day.sends, day.pending], [[], [], []]);
  await r.watch.dispose();
});

test("a phone reply to a news push gets the push's text as its context", async () => {
  const news = new FakeNews();
  const r = await rig({ files: { "desk/rules.yml": NEWS_RULE }, news: news.read, more: { judge: pushJudge } });
  await r.wall.advance(0);
  await until("the seeding poll's cursor", r.cursor);
  news.add("cls:1", "英伟达遭SEC调查", "2026-11-30T15:21:00Z");
  await r.wall.advance(35_000);
  await until("the push", () => r.sent.length === 1);
  const text = r.sent[0]!.text;
  assert.deepEqual(r.sent[0]!.opts, { kind: "alert" });
  assert.equal(r.watch.contextFor("telegram:101"), text);

  /* the step's records went through the watch: the alert and its delivery in alerts.jsonl, the note in the conversation */
  await until("the delivery record", async () => (await r.alertRecords()).some((x) => x.kind === "delivered"));
  const lines = await r.alertRecords();
  const alert = lines.find((x) => x.kind === "alert")!;
  assert.match(String(alert.key), /^news:s-[0-9a-f]{12}$/);
  assert.deepEqual([alert.label, alert.symbol, alert.decision, (alert.trigger as { text: string }).text], ["news", "NVDA", "send", text]);
  assert.deepEqual(lines.find((x) => x.kind === "delivered")?.delivery, { sent: ["telegram:101"] });
  assert.deepEqual(r.notes, [{ kind: "alert", alert: alert.id, symbol: "NVDA", label: "news", text }]);
  assert.deepEqual(r.watch.status().recent.map((x) => [x.id, x.label, x.outcome]), [[alert.id, "news", "sent"]]);
  await r.watch.dispose();
});

test("a news send a restart orphaned is sent late with its text, once, and the step learns of it: an update replies to the late message", async () => {
  const raised = "2026-11-30T15:15:45.000Z";
  const news = new FakeNews();
  news.add("futu:21", "英伟达回应SEC调查", "2026-11-30T15:20:00Z");
  const r = await rig({
    files: { "desk/rules.yml": NEWS_RULE }, ledger: [newsAlert("a-news", raised, "s-000000000001")], newsLedger: storyLines("s-000000000001", raised), cursor: true,
    news: news.read, more: { judge: updateJudge },
  });
  await r.wall.advance(0);
  await until("the replay and the update", () => r.sent.length === 2);
  assert.equal(r.sent[0]!.text, `late: the face restarted before this alert was sent (raised 10:15 ET)\n${NEWS_TEXT}`);
  assert.deepEqual(r.sent[0]!.opts, { kind: "alert" }, "no reply-to, as any late alert");
  assert.deepEqual(r.sent[1]!.opts, { kind: "alert", replyTo: "telegram:101" }, "the update replies to the late message");
  assert.match(r.sent[1]!.text, /^NVDA · 更新 · 监管与诉讼\nU\n/);
  await until("the records", async () => (await r.alertRecords()).filter((x) => x.kind === "delivered").length === 2);
  const lines = await r.alertRecords();
  assert.deepEqual(lines.filter((x) => x.kind === "delivered" && x.id === "a-news").map((d) => [d.delivery, d.replayed]), [[{ sent: ["telegram:101"] }, true]]);
  assert.deepEqual(lines.filter((x) => x.kind === "alert").map((x) => [x.id === "a-news", (x.trigger as { decision: string }).decision]), [[true, "push"], [false, "update"]],
    "the replay made no alert of its own: the price gate never saw it");

  /* the next ticks replay nothing */
  await r.wall.advance(5_000);
  await r.wall.advance(30_000);
  await until("a later poll", () => news.asks.length >= 2);
  assert.equal(r.sent.filter((s) => s.text.startsWith("late:")).length, 1);
  assert.equal(r.sent.length, 2);
  await r.watch.dispose();
});

test("a story's first push 60 hours old still takes its update as a reply after a restart", async () => {
  const pushed = "2026-11-28T03:20:45.000Z";
  const news = new FakeNews();
  news.add("futu:21", "英伟达回应SEC调查", "2026-11-30T15:20:00Z");
  const r = await rig({
    files: { "desk/rules.yml": NEWS_RULE },
    ledger: [newsAlert("a-old", pushed, "s-00000000000a"), deliveredLine("a-old", pushed, "telegram:77")],
    newsLedger: storyLines("s-00000000000a", pushed), cursor: true, news: news.read, more: { judge: updateJudge },
  });
  await r.wall.advance(0);
  await until("the update", () => r.sent.length === 1);
  assert.deepEqual(r.sent[0]!.opts, { kind: "alert", replyTo: "telegram:77" });
  assert.match(r.sent[0]!.text, /^NVDA · 更新 · 监管与诉讼\nU\n/);
  await r.watch.dispose();
});

test("a news send lost to a restart takes no slot of the news cap", async () => {
  /* raised 30 minutes before the start, never delivered: lost, not replayed */
  const news = new FakeNews();
  const titles = ["英伟达遭SEC调查", "英伟达CEO辞职", "英伟达下调全年指引", "英伟达宣布收购一家公司", "英伟达股票停牌", "英伟达被处以罚款"];
  titles.forEach((title, n) => { news.add(`cls:${n + 1}`, title, "2026-11-30T15:20:00Z"); });
  const r = await rig({
    files: { "desk/rules.yml": NEWS_RULE }, ledger: [newsAlert("a-lost", "2026-11-30T14:50:45.000Z", "s-00000000000b")], cursor: true,
    news: news.read, more: { judge: pushJudge },
  });
  await r.wall.advance(0);
  await until("six pushes recorded", async () => (await r.alertRecords()).filter((x) => x.kind === "alert" && x.id !== "a-lost").length === 6);
  const pushes = (await r.alertRecords()).filter((x) => x.kind === "alert" && x.id !== "a-lost");
  assert.deepEqual(pushes.map((x) => [x.decision, x.suppressed]), Array(6).fill(["send", undefined]), "six an hour, the lost one none of them");
  await until("the lost line and the six", () => r.sent.length === 7);
  assert.match(r.sent[0]!.text, /^1 alert raised before a restart was never sent: NVDA news /);
  await r.watch.dispose();
});

test("the status's news is the step's, and none without a bus read", async () => {
  const news = new FakeNews();
  const r = await rig({ files: { "desk/rules.yml": NEWS_RULE }, news: news.read });
  assert.equal(r.watch.newsStatus(), undefined, "none before the step is made");
  await r.wall.advance(0);
  await until("the first poll's cursor", r.cursor);
  const s = r.watch.newsStatus();
  assert.deepEqual(
    [s?.rule, s?.marketWide, s?.brief, s?.bus, s?.lastPollAt, s?.names.map((n) => n.key), s?.queued],
    [true, false, true, "ok", "2026-11-30T15:20:45.000Z", ["NVDA"], { names: 0, market: 0 }],
  );
  await r.watch.dispose();

  /* no bus read: no news step, so the news rule alone is nothing to watch */
  const none = await rig({ files: { "desk/rules.yml": NEWS_RULE }, news: false });
  await none.wall.advance(0);
  await none.wall.advance(30_000);
  assert.equal(none.watch.newsStatus(), undefined);
  assert.equal(none.watch.status().state, "idle");
  await none.watch.dispose();
});

test("a window, a budget and a hook that never answer each hold the step 10 s on the watch's clock, then answer for themselves", async () => {
  assert.equal(NEWS_SEAM_MS, 10_000);
  const news = new FakeNews();
  const asked = { budget: 0, quiet: 0, follows: 0 };
  const never = <T>(): Promise<T> => new Promise<T>(() => {});
  const r = await rig({
    files: { "desk/rules.yml": NEWS_RULE }, news: news.read,
    more: {
      judge: pushJudge,
      newsBudget: () => { asked.budget += 1; return never(); },
      quiet: () => { asked.quiet += 1; return never(); },
      newsHooks: { follows: () => { asked.follows += 1; return never(); } },
    },
  });
  await r.wall.advance(0);
  await until("the first poll's follows", () => asked.follows === 1);
  assert.equal(news.asks.length, 0, "the poll waits for the hook");
  await r.wall.advance(10_000);
  await until("the seeding poll's cursor", r.cursor);
  assert.ok(r.logs.includes("gravit-face: desk: watch news follows: it did not answer in 10 s"), r.logs.join("\n"));

  news.add("cls:1", "英伟达遭SEC调查", "2026-11-30T15:21:00Z");
  await r.wall.advance(20_000);
  await until("the second poll's follows", () => asked.follows === 2);
  await r.wall.advance(10_000);
  await until("the budget's read", () => asked.budget === 1);
  await r.wall.advance(10_000);
  await until("the window's read", () => asked.quiet === 1);
  assert.deepEqual(r.watch.newsStatus()?.budget, { newsTokens: 5_000_000, used: 0, narrowed: false, spent: false, error: "the news budget did not answer in 10 s" },
    "the budget unknown: never spent, and why");
  assert.equal(r.sent.length, 0, "the push waits for the window");
  await r.wall.advance(10_000);
  await until("the push, the window unknown", () => r.sent.length === 1);
  assert.match(r.sent[0]!.text, /监管与诉讼/);
  await r.watch.dispose();
});
