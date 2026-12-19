// face/tests/desk-feed.test.ts
import test, { after as afterAll } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ANNOTATED_TEXT_MAX, NO_CHECK } from "../src/annotator.ts";
import { ALERTS_FILE, deskDir, EVENTS_FILE } from "../src/desk.ts";
import { readThroughPatches } from "../src/readthrough.ts";
import { RECORD_FILE } from "../plugins/readthrough/lib/record.mjs";
import { splitSources } from "../src/desk-sources.ts";
import { HttpError } from "../src/http.ts";
import { recorder } from "./route-recorder.ts";
import { buildFeed, deskFeed, DIRECTIONS_FILE, FEED_BAD_QUERY, FEED_LIMIT_DEFAULT, FEED_LIMIT_MAX, isAlertsLine, NEWS_LATE_MS, pageOf, parseFeedQuery, READ_THROUGH_DIR, registerDeskFeedRoute, type DirectionLine, type FeedAlertItem, type FeedReportItem, type FeedAlertRow, type FeedItem, type FeedNews, type FeedSource, type PictureLookup } from "../src/desk-feed.ts";
import { NEWS_BRIEF_FOLLOWS, NEWS_BRIEF_INVITE, NEWS_BRIEF_SOURCE } from "../src/news-brief.ts";
import { NEWS_FILE } from "../src/news-ledger.ts";
import { NEWS_MARKET_LABEL } from "../src/news-text.ts";

/** 15:00 New York on Friday 2026-11-13. */
const FRIDAY = Date.parse("2026-11-13T20:00:00.000Z");

let seq = 0;
/** One `alert` line: a US move on `symbol` at `t`, sent (News's helper). */
const alert = (symbol: string, t: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  t, kind: "alert", id: `a${++seq}`, pass: `p${seq}`, date: t.slice(0, 10), key: `${symbol}:move`, market: "us", symbol, label: `watch-${symbol.toLowerCase()}`,
  trigger: { type: "move", rule: `watch-${symbol.toLowerCase()}`, pct: 5 }, gap: false,
  quote: { market: "us", price: 10, asOf: t, feed: "f", status: "ok", prevClose: 11, chgPct: -8.1, receivedAt: t },
  holding: null, plan: null, source: { file: "desk/rules.yml", index: 0 }, decision: "send", annotate: true, ...more,
});
const delivered = (id: string, delivery: object, more: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ t: "2026-11-13T19:00:00.000Z", kind: "delivered", id, delivery, latency: { tradeMs: null, receivedMs: null }, ...more });
const annotation = (pass: string, ids: string[], t: string, result = "opened"): Record<string, unknown> =>
  ({ t, kind: "annotation", pass, alerts: ids, result, ...(result === "opened" ? { sessionId: `s-${pass}` } : { reason: "busy" }) });
const annotated = (pass: string, t: string, text: string, more: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ t, kind: "annotated", pass, sessionId: `s-${pass}`, outcome: "ended", sent: [], text, ...more });

const NVDA_REPLY = "NVDA 盘中 -5.1% · AI 交易整体降杠杆，拖累芯片股\n媒体解读 · 公司没发公告\n· 整个板块：QQQ -2.2%，SMH -3.4%\n来源：CNBC 10:20 ET · Reuters 10:22 ET";

const MULTI = [
  "两个标的一起看，共同的推动因素是 CoreWeave 11/10 盘后财报。",
  "",
  "CRWV 盘中 +27.1% · Q3 营收超预期并上调全年指引",
  "公司公布",
  "· Q3 营收 36.61 亿美元，同比 +168%",
  "来源：Yonhap Infomax 11/11 08:45 首尔 · Motley Fool 17:14 ET",
  "",
  "INTC 盘中 +7.8% · 公司无消息，随芯片板块反弹",
  "媒体解读 · 公司没发公告",
  "· 收盘 60.20，较前收 55.83 +7.83%",
  "来源：Motley Fool 17:44 ET",
].join("\n");

const alerts = (items: FeedItem[]): FeedAlertItem[] => items.filter((i): i is FeedAlertItem => i.kind === "alert");
const byId = (items: FeedItem[], id: string): FeedAlertItem => {
  const found = alerts(items).find((i) => i.id === id);
  assert.ok(found !== undefined, `an item ${id}`);
  return found;
};
const rowOf = (items: FeedItem[], id: string): FeedAlertRow => {
  for (const i of alerts(items)) for (const r of i.alerts) if (r.id === id) return r;
  assert.fail(`no row ${id}`);
};
const at = (ms: number): string => new Date(ms).toISOString();

/** One answered NVDA card at 14:00Z on Friday, pass `pa`. */
const answeredEarlier = (): Record<string, unknown>[] => [
  alert("NVDA", "2026-11-13T14:00:00.000Z", { id: "n-early", pass: "pa" }),
  delivered("n-early", { sent: ["imessage:m-0"] }),
  annotation("pa", ["n-early"], "2026-11-13T14:00:10.000Z"),
  annotated("pa", "2026-11-13T14:02:00.000Z", NVDA_REPLY),
];

test("a pass with its reply is one card: the pass's id, its alert a row, t the alert, updatedAt the reply", () => {
  const t = "2026-11-13T15:24:00.000Z";
  const records = [
    alert("NVDA", t, {
      id: "nv-1", pass: "p-1", phase: "regular",
      quote: { market: "us", price: 138.52, asOf: t, feed: "f", status: "ok", prevClose: 146, chgPct: -5.1103, receivedAt: t },
      trigger: { type: "move", rule: "watch-nvda", pct: 5 },
    }),
    delivered("nv-1", { sent: ["imessage:spc-msg-1"] }),
    annotation("p-1", ["nv-1"], "2026-11-13T15:24:10.000Z"),
    annotated("p-1", "2026-11-13T15:26:00.000Z", NVDA_REPLY),
  ];
  const items = buildFeed({ records, fetches: [{ sessionId: "s-p-1" }, { sessionId: "s-p-1" }, { sessionId: "s-other" }], now: FRIDAY });
  assert.equal(items.length, 1);
  const item = items[0] as FeedAlertItem;
  assert.equal(item.kind, "alert");
  assert.equal(item.id, "p-1");
  assert.equal(item.t, t);
  assert.equal(item.updatedAt, "2026-11-13T15:26:00.000Z");
  assert.equal(item.pending, false);
  assert.ok(!("direction" in item));
  assert.ok(!("folded" in item));
  assert.deepEqual(item.alerts, [{
    id: "nv-1", t, symbol: "NVDA", market: "us", kind: "move", movePct: -5.1103, price: 138.52, session: null, nth: 1,
    delivery: "sent", network: "imessage", label: "watch-nvda", threshold: 5,
  }]);
  const reason = item.reason!;
  assert.equal(reason.headline, "AI 交易整体降杠杆，拖累芯片股");
  assert.equal(reason.basis, "媒体解读 · 公司没发公告");
  assert.equal(reason.sessionId, "s-p-1");
  assert.equal(reason.pages, 2);
  assert.equal(reason.outcome, "ended");
  assert.equal(reason.cut, false);
  assert.deepEqual(reason.sources, [{ outlet: "CNBC", time: "10:20 ET" }, { outlet: "Reuters", time: "10:22 ET" }]);
});

test("an alert waiting for its post is pending under its own pass, and keeps that id when the check opens and answers", () => {
  const t = at(FRIDAY - 10_000);
  const fresh = alert("NVDA", t, { id: "nv-2", pass: "p-2" });
  const sent = delivered("nv-2", { sent: ["imessage:m-2"] });
  const base = [...answeredEarlier(), fresh, sent];

  const waiting = buildFeed({ records: base, fetches: [], now: FRIDAY });
  assert.deepEqual(alerts(waiting).map((i) => i.id), ["p-2", "pa"]);
  const w = byId(waiting, "p-2");
  assert.equal(w.pending, true);
  assert.ok(!("reason" in w));
  assert.ok(!("folded" in byId(waiting, "pa")), "the new alert is not folded into the earlier card");

  const opened = buildFeed({ records: [...base, annotation("p-2", ["nv-2"], at(FRIDAY - 1_000))], fetches: [], now: FRIDAY });
  assert.deepEqual(alerts(opened).map((i) => [i.id, i.pending]), [["p-2", true], ["pa", false]]);

  const answered = buildFeed({
    records: [...base, annotation("p-2", ["nv-2"], at(FRIDAY - 1_000)), annotated("p-2", at(FRIDAY), NVDA_REPLY)],
    fetches: [], now: FRIDAY,
  });
  const a = byId(answered, "p-2");
  assert.equal(a.pending, false);
  assert.ok(a.reason !== undefined);

  /* with no earlier card, each of these is a lone card under its own alert id */
  const lone = (rec: Record<string, unknown>, ...more: Record<string, unknown>[]): FeedAlertItem => {
    const items = buildFeed({ records: [rec, ...more], fetches: [], now: FRIDAY });
    assert.equal(items.length, 1);
    return items[0] as FeedAlertItem;
  };
  const cases: [string, Record<string, unknown>, Record<string, unknown>[]][] = [
    ["held", alert("NVDA", t, { id: "h-1", pass: "ph-1", decision: "suppressed", suppressed: "cooldown" }), []],
    ["undelivered", alert("NVDA", t, { id: "h-2", pass: "ph-2" }), [delivered("h-2", { undelivered: "outlet down" })]],
    ["annotate false", alert("NVDA", t, { id: "h-3", pass: "ph-3", annotate: false }), [delivered("h-3", { sent: ["imessage:x"] })]],
    ["replayed", alert("NVDA", t, { id: "h-4", pass: "ph-4" }), [delivered("h-4", { sent: ["imessage:y"] }, { replayed: true })]],
    ["level, no plan", alert("NVDA", t, { id: "h-5", pass: "ph-5", trigger: { type: "level", kind: "stop", price: 170, when: "cross_down" }, label: "stop" }), [delivered("h-5", { sent: ["imessage:z"] })]],
  ];
  for (const [name, rec, more] of cases) {
    const item = lone(rec, ...more);
    assert.equal(item.id, rec.id, name);
    assert.equal(item.pending, false, name);
  }
  const planned = lone(alert("NVDA", t, { id: "h-6", pass: "ph-6", trigger: { type: "level", kind: "stop", price: 170, when: "cross_down" }, label: "stop", plan: "sell half" }), delivered("h-6", { sent: ["imessage:w"] }));
  assert.equal(planned.id, "ph-6");
  assert.equal(planned.pending, true);
});

test("a check a restart cut off is pending for 30 minutes from its alert, then ends without a reason", () => {
  const t = "2026-11-13T18:00:00.000Z";
  const ms = Date.parse(t);
  const cut = [
    alert("NVDA", t, { id: "r-1", pass: "pr" }),
    delivered("r-1", { sent: ["imessage:r"] }),
    annotation("pr", ["r-1"], "2026-11-13T18:00:10.000Z"),
  ];
  const at29 = buildFeed({ records: cut, fetches: [], now: ms + 29 * 60_000 });
  assert.deepEqual(alerts(at29).map((i) => [i.id, i.pending]), [["pr", true]]);
  const at31 = buildFeed({ records: cut, fetches: [], now: ms + 31 * 60_000 });
  assert.equal(at31.length, 1);
  const ended = byId(at31, "pr");
  assert.equal(ended.pending, false);
  assert.ok(!("reason" in ended));

  const withEarlier = [...answeredEarlier(), ...cut];
  const folded = buildFeed({ records: withEarlier, fetches: [], now: ms + 31 * 60_000 });
  assert.deepEqual(alerts(folded).map((i) => i.id), ["pa"]);
  assert.equal(byId(folded, "pa").folded?.count, 1);
  const own = buildFeed({ records: withEarlier, fetches: [], now: ms + 29 * 60_000 });
  assert.deepEqual(alerts(own).map((i) => [i.id, i.pending]), [["pr", true], ["pa", false]]);
});

test("a check the watch closed as cut by a restart is answered at once with outcome restart; one closed with no annotation line joins its pass", () => {
  const t = "2026-11-13T18:00:00.000Z";
  const line = "a restart cut the desk's reason for NVDA watch-nvda 13:00 ET; reply to the alert to ask again";
  const records = [
    alert("NVDA", t, { id: "r-1", pass: "pr" }), delivered("r-1", { sent: ["imessage:r"] }), annotation("pr", ["r-1"], "2026-11-13T18:00:10.000Z"),
    annotated("pr", "2026-11-13T18:04:00.000Z", line, { outcome: "restart" }),
    alert("AMD", t, { id: "q-1", pass: "pq" }), delivered("q-1", { sent: ["imessage:q"] }, { note: "why" }),
    annotated("pq", "2026-11-13T18:04:00.000Z", line, { outcome: "restart", sessionId: "" }),
  ];
  const items = buildFeed({ records, fetches: [], now: Date.parse(t) + 5 * 60_000 });
  for (const [id, alertId, sessionId] of [["pr", "r-1", "s-pr"], ["pq", "q-1", ""]]) {
    const card = byId(items, id);
    assert.deepEqual([card.pending, card.alerts.map((r) => r.id), card.reason?.outcome, card.reason?.sessionId], [false, [alertId], "restart", sessionId], id);
  }
});

test("later alerts of a symbol with nothing of their own fold into that day's latest card; a pending one never folds", () => {
  const now = Date.parse("2026-11-13T16:15:00.000Z");
  const records = [
    ...answeredEarlier().map((r) => (r.kind === "alert" ? { ...r, t: "2026-11-13T14:00:00.000Z" } : r)),
    alert("NVDA", "2026-11-13T14:30:00.000Z", { id: "f-held", decision: "suppressed", suppressed: "cooldown" }),
    alert("NVDA", "2026-11-13T15:00:00.000Z", { id: "f-undel" }),
    delivered("f-undel", { undelivered: "outlet down" }),
    alert("AMD", "2026-11-13T15:05:00.000Z", { id: "f-amd", decision: "suppressed", suppressed: "cap" }),
    alert("NVDA", "2026-11-13T15:30:00.000Z", { id: "f-refused", pass: "pf" }),
    delivered("f-refused", { sent: ["imessage:f"] }),
    annotation("pf", ["f-refused"], "2026-11-13T15:30:10.000Z", "refused"),
    alert("NVDA", "2026-11-13T16:00:00.000Z", { id: "f-pending", pass: "pp" }),
    delivered("f-pending", { sent: ["imessage:g"] }),
    alert("NVDA", "2026-11-13T16:10:00.000Z", { id: "f-late", decision: "suppressed", suppressed: "cooldown" }),
  ];
  const items = buildFeed({ records, fetches: [], now });
  assert.deepEqual(alerts(items).map((i) => i.id), ["pp", "f-amd", "pa"]);
  const pa = byId(items, "pa");
  assert.deepEqual(pa.folded, { count: 3, lastT: "2026-11-13T15:30:00.000Z", lastPrice: 10 });
  assert.equal(pa.updatedAt, "2026-11-13T15:30:00.000Z");
  const pending = byId(items, "pp");
  assert.equal(pending.pending, true);
  assert.equal(pending.folded?.count, 1);
  assert.equal(pending.alerts[0]!.nth, 5);
  assert.equal(byId(items, "f-amd").alerts[0]!.id, "f-amd");

  const nextDay = buildFeed({
    records: [...records, alert("NVDA", "2026-11-14T15:00:00.000Z", { id: "f-sat", decision: "suppressed", suppressed: "cooldown" })],
    fetches: [], now,
  });
  assert.deepEqual(alerts(nextDay).map((i) => i.id), ["f-sat", "pp", "f-amd", "pa"]);
  assert.ok(!("folded" in byId(nextDay, "f-sat")));
});

test("a pass with several alerts: a row each, its ticker's line as cause, the shared cause as headline", () => {
  const t = "2026-11-13T15:00:00.000Z";
  const records = [
    alert("CRWV", t, { id: "m-1", pass: "pm" }),
    alert("INTC", t, { id: "m-2", pass: "pm" }),
    delivered("m-1", { sent: ["telegram:1"] }),
    delivered("m-2", { sent: ["telegram:2"] }),
    annotation("pm", ["m-1", "m-2"], "2026-11-13T15:00:10.000Z"),
    annotated("pm", "2026-11-13T15:03:00.000Z", MULTI),
  ];
  const items = buildFeed({ records, fetches: [], now: FRIDAY });
  assert.equal(items.length, 1);
  const item = byId(items, "pm");
  assert.deepEqual(item.alerts.map((r) => [r.symbol, r.cause]), [
    ["CRWV", "CRWV 盘中 +27.1% · Q3 营收超预期并上调全年指引"],
    ["INTC", "INTC 盘中 +7.8% · 公司无消息，随芯片板块反弹"],
  ]);
  assert.equal(item.reason!.headline, "两个标的一起看，共同的推动因素是 CoreWeave 11/10 盘后财报。");
  assert.equal(item.reason!.basis, null);

  /* a card of one row has no cause */
  const one = buildFeed({ records: answeredEarlier(), fetches: [], now: FRIDAY });
  assert.ok(!("cause" in byId(one, "pa").alerts[0]!));
});

test("an alert its pass's annotation does not name stays its own card, before and after the reply; an older record with no annotation line joins its pass", () => {
  const t = "2026-11-13T15:00:00.000Z";
  const tick = [
    alert("NVDA", t, { id: "u-1", pass: "p" }),
    alert("AMD", t, { id: "u-2", pass: "p", decision: "suppressed", suppressed: "cap" }),
    delivered("u-1", { sent: ["imessage:u"] }),
    annotation("p", ["u-1"], "2026-11-13T15:00:10.000Z"),
  ];
  const now = Date.parse("2026-11-13T15:05:00.000Z");
  const shape = (items: FeedItem[]) => alerts(items).map((i) => [i.id, i.pending, i.alerts.map((r) => r.id)]);
  assert.deepEqual(shape(buildFeed({ records: tick, fetches: [], now })), [["p", true, ["u-1"]], ["u-2", false, ["u-2"]]]);
  const answered = buildFeed({ records: [...tick, annotated("p", "2026-11-13T15:02:00.000Z", NVDA_REPLY)], fetches: [], now });
  assert.deepEqual(shape(answered), [["p", false, ["u-1"]], ["u-2", false, ["u-2"]]]);
  assert.ok(!("cause" in byId(answered, "p").alerts[0]!));

  /* with an earlier AMD card that day, the held AMD folds into it, before and after the reply */
  const earlierAmd = alert("AMD", "2026-11-13T14:00:00.000Z", { id: "u-0", decision: "suppressed", suppressed: "cooldown" });
  for (const more of [[], [annotated("p", "2026-11-13T15:02:00.000Z", NVDA_REPLY)]]) {
    const items = buildFeed({ records: [earlierAmd, ...tick, ...more], fetches: [], now });
    assert.deepEqual(alerts(items).map((i) => [i.id, i.alerts.map((r) => r.id), i.folded?.count]), [["p", ["u-1"], undefined], ["u-0", ["u-0"], 1]]);
  }

  /* an older record: an annotated line and an alert of its pass, no annotation line at all */
  const older = buildFeed({
    records: [alert("NVDA", t, { id: "o-1", pass: "po" }), delivered("o-1", { sent: [7] }), annotated("po", "2026-11-13T15:02:00.000Z", NVDA_REPLY)],
    fetches: [], now: FRIDAY,
  });
  assert.deepEqual(shape(older), [["po", false, ["o-1"]]]);
  assert.ok(byId(older, "po").reason !== undefined);
});

test("a row follows its alert: session, price, move, threshold, delivery, held word and network", () => {
  const t = "2026-11-13T15:00:00.000Z";
  const records = [
    alert("A", t, { id: "s-pre", phase: "pre" }),
    alert("B", t, { id: "s-after", phase: "after" }),
    alert("C", t, { id: "s-regular", phase: "regular" }),
    alert("D", t, { id: "s-none" }),
    alert("600519", t, { id: "s-cn", market: "cn", phase: "pre" }),
    alert("E", t, { id: "lvl", trigger: { type: "level", kind: "stop", price: 170, when: "cross_down" }, label: "stop" }),
    alert("F", t, { id: "fil", trigger: { type: "filing", form: "8-K" }, label: "8-K", quote: null }),
    alert("G", t, { id: "held", decision: "suppressed", suppressed: "cooldown" }),
    alert("H", t, { id: "queued" }), delivered("queued", { queued: true }),
    alert("I", t, { id: "undel" }), delivered("undel", { undelivered: "outlet down" }),
    alert("J", t, { id: "tg" }), delivered("tg", { sent: ["telegram:9"] }),
    alert("K", t, { id: "tg-old" }), delivered("tg-old", { sent: [100] }),
    alert("L", t, { id: "sl" }), delivered("sl", { sent: ["slack:C1.2"] }),
    alert("M", t, { id: "fax" }), delivered("fax", { sent: ["fax:1"] }),
  ];
  const items = buildFeed({ records, fetches: [], now: FRIDAY });
  assert.equal(rowOf(items, "s-pre").session, "pre");
  assert.equal(rowOf(items, "s-after").session, "post");
  assert.equal(rowOf(items, "s-regular").session, null);
  assert.equal(rowOf(items, "s-none").session, null);
  assert.equal(rowOf(items, "s-cn").session, null);
  assert.equal(rowOf(items, "s-none").price, 10);
  assert.equal(rowOf(items, "s-none").movePct, -8.1);
  assert.equal(rowOf(items, "s-none").threshold, 5);
  const lvl = rowOf(items, "lvl");
  assert.equal(lvl.kind, "level");
  assert.equal(lvl.movePct, null);
  assert.equal(lvl.threshold, 170);
  assert.equal(lvl.label, "stop");
  const fil = rowOf(items, "fil");
  assert.equal(fil.price, null);
  assert.equal(fil.threshold, null);
  assert.equal(fil.movePct, null);
  const held = rowOf(items, "held");
  assert.equal(held.delivery, "held");
  assert.equal(held.held, "cooldown");
  assert.equal(held.network, null);
  assert.equal(rowOf(items, "queued").delivery, "queued");
  assert.equal(rowOf(items, "queued").network, null);
  assert.equal(rowOf(items, "undel").delivery, "undelivered");
  assert.ok(!("held" in rowOf(items, "undel")));
  assert.equal(rowOf(items, "s-none").delivery, "pending");
  assert.equal(rowOf(items, "tg").network, "telegram");
  assert.equal(rowOf(items, "tg-old").network, "telegram");
  assert.equal(rowOf(items, "sl").network, "slack");
  assert.equal(rowOf(items, "fax").network, null);
  assert.equal(rowOf(items, "fax").delivery, "sent");
});

/** The reason of one answered NVDA card whose `annotated` line is `annotated("px", …, text, more)`. */
const reasonOf = (text: string, more: Record<string, unknown> = {}, pictures?: PictureLookup) => {
  const records = [
    alert("NVDA", "2026-11-13T15:00:00.000Z", { id: "x-1", pass: "px" }),
    delivered("x-1", { sent: ["imessage:x"] }),
    annotation("px", ["x-1"], "2026-11-13T15:00:10.000Z"),
    annotated("px", "2026-11-13T15:02:00.000Z", text, more),
  ];
  const items = buildFeed({ records, fetches: [], ...(pictures === undefined ? {} : { pictures }), now: FRIDAY });
  return byId(items, "px").reason!;
};

test("outcomes pass through; an ended check with no text is no-text; cut from the record or the stored length", () => {
  assert.equal(reasonOf("timed out after 4 min; a card or a long tool was pending", { outcome: "timed-out" }).outcome, "timed-out");
  assert.equal(reasonOf("the desk could not annotate this alert: x", { outcome: "failed" }).outcome, "failed");
  assert.equal(reasonOf(NO_CHECK).outcome, "no-text");
  assert.equal(reasonOf(NO_CHECK, { outcome: "timed-out" }).outcome, "timed-out");
  assert.equal(reasonOf(NVDA_REPLY).outcome, "ended");
  assert.equal(reasonOf(NVDA_REPLY, { cut: true }).cut, true);
  assert.equal(ANNOTATED_TEXT_MAX, 2_000);
  assert.equal(reasonOf("x".repeat(2_000)).cut, true);
  assert.equal(reasonOf("x".repeat(1_999)).cut, false);
});

test("sources: the record's when kept, else the reply's; a link only when http(s), its host, and the store's picture, title and outlet only where gravit wrote none", () => {
  const looked: string[] = [];
  const enqueued: unknown[] = [];
  const store = {
    lookup(url: string) {
      looked.push(url);
      if (url === "https://www.cnbc.com/2026/11/17/a.html") return { id: "pic-1", title: "Store title" };
      if (url === "https://www.fool.com/b/") return { id: "pic-2", title: "The Fool's title", site: "The Motley Fool" };
      return undefined;
    },
    enqueue(urls: readonly string[]) { enqueued.push(urls); },
  };
  const sources = [
    { outlet: "CNBC", time: "11-17 10:04 ET", title: "Nvidia sold a quarter of its Intel stake", url: "https://www.cnbc.com/2026/11/17/a.html" },
    { outlet: "", url: "https://www.fool.com/b/" },
    { outlet: "Blog", url: "javascript:alert(1)" },
    { outlet: "desk_quotes NASDAQ 10:54 ET" },
  ];
  const reason = reasonOf(NVDA_REPLY, { sources }, store);
  assert.deepEqual(reason.sources, [
    { outlet: "CNBC", time: "11-17 10:04 ET", title: "Nvidia sold a quarter of its Intel stake", url: "https://www.cnbc.com/2026/11/17/a.html", host: "cnbc.com", picture: "pic-1" },
    { outlet: "The Motley Fool", title: "The Fool's title", url: "https://www.fool.com/b/", host: "fool.com", picture: "pic-2" },
    { outlet: "Blog" },
    { outlet: "desk_quotes NASDAQ 10:54 ET" },
  ]);
  assert.ok(!looked.includes("javascript:alert(1)"), "a javascript: link is never looked up");
  assert.deepEqual(looked, ["https://www.cnbc.com/2026/11/17/a.html", "https://www.fool.com/b/"]);
  assert.deepEqual(enqueued, [], "the feed never enqueues");

  /* an older record without sources: its 来源 line's outlets, and its text holds no 来源 */
  const older = reasonOf(NVDA_REPLY);
  assert.deepEqual(older.sources.map((s) => s.outlet), ["CNBC", "Reuters"]);
  assert.ok(!older.text.includes("来源"));

  const fifteen = Array.from({ length: 15 }, (_, i) => ({ outlet: `Outlet ${i}` }));
  assert.equal(reasonOf(NVDA_REPLY, { sources: fifteen }).sources.length, 12);
});

test("a reason's text comes back byte for byte", () => {
  const reason = reasonOf("<b>bold</b> & co\n\n<script>x</script> & more");
  assert.equal(reason.headline, "<b>bold</b> & co");
  assert.equal(reason.text, "<script>x</script> & more");
});

test("lines the guards refuse are skipped", () => {
  const good = alert("NVDA", "2026-11-13T15:00:00.000Z", { id: "g-1" });
  const items = buildFeed({ records: [null, "null", { ...alert("NVDA", "2026-11-13T15:01:00.000Z"), symbol: 7 }, '{"t":"2026-11', good], fetches: [], now: FRIDAY });
  assert.equal(items.length, 1);
  assert.equal(byId(items, "g-1").alerts.length, 1);
});

/* ---------- plan 4, task 10: the news card ---------- */

/** The NVDA SEC story's line, as the judge wrote it. */
const NVDA_LINE = "据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理";
/** The story's push as the phone got it, its last line the price: no brief promised. */
const NVDA_PUSHED = `NVDA · 监管与诉讼 · 媒体报道\n${NVDA_LINE}\n来源：Benzinga 14:02 · 财联社 14:03 · 富途 14:04 (ET)\nNVDA 132.61 −1.20%`;
/** The same push with a brief promised. */
const NVDA_PROMISED = `${NVDA_PUSHED}\n${NEWS_BRIEF_FOLLOWS}`;
/** The push's time: 14:05 New York on Friday 2026-11-13. */
const PUSH_T = "2026-11-13T19:05:00.000Z";

/** One news `alert` line as the news step records it (src/news-step.ts `finish`; src/watch-eval.ts `NewsTrigger`, its
 * eleven fields): a push of `story` about NVDA at `t`, sent, no brief promised. `more` overrides the line's fields, and
 * under `trigger` the trigger's. */
const newsAlert = (story: string, t: string, more: Record<string, unknown> = {}): Record<string, unknown> => {
  const { trigger, ...rest } = more as { trigger?: Record<string, unknown> };
  const n = ++seq;
  return {
    t, kind: "alert", id: `na${n}`, pass: `np${n}`, date: t.slice(0, 10), key: `news:${story}`, market: "us", symbol: "NVDA", label: "news",
    trigger: {
      type: "news", story, items: [`benzinga:${n}`], category: "监管与诉讼", certainty: "媒体报道", about: "NVDA", decision: "push", judged: true,
      label: "NVDA", line: NVDA_LINE, text: NVDA_PUSHED, ...trigger,
    },
    gap: false, quote: { market: "us", price: 132.61, asOf: t, feed: "f", status: "ok", prevClose: 134.22, chgPct: -1.2, receivedAt: t },
    holding: null, plan: null, source: { file: "desk/rules.yml", index: 0 }, decision: "send", annotate: false, ...rest,
  };
};
/** A news brief's `annotation` line on `pass`, naming the push `id` (src/watch.ts `noteAnnotation`). */
const briefAnnotation = (pass: string, id: string, t: string): Record<string, unknown> => ({ ...annotation(pass, [id], t), post: NEWS_BRIEF_SOURCE });
/** A news brief as the agent wrote it, the face's invitation last. */
const NVDA_BRIEF = [
  "发生了什么：据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理。",
  "和你有关：NVDA（你持有）",
  "市场反应：NVDA 盘中 -1.2%，SMH -0.8%",
  "来源：Reuters 14:01 ET · Benzinga 14:02 ET",
  NEWS_BRIEF_INVITE,
].join("\n");

/** One `item` line of `news.jsonl` naming `story`, seen at 14:04:30 New York (src/news-ledger.ts `NewsItemRecord`). */
const newsItem = (id: string, story: string, outlet: string, time: string, title: string, url: string | null, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  t: PUSH_T, kind: "item", id, source: id.slice(0, id.indexOf(":")), outlet, time, seenAt: "2026-11-13T19:04:30.000Z", title, url,
  titleKey: title.toLowerCase(), matches: [{ key: "NVDA", how: "ticker", via: "NVDA" }], decision: "same", story, ...more,
});
/** One `story` line of `news.jsonl` about NVDA. */
const newsStory = (id: string, firstItem: string, more: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ t: PUSH_T, kind: "story", id, about: "NVDA", label: "NVDA", category: "监管与诉讼", certainty: "媒体报道", line: NVDA_LINE, firstItem, ...more });
/** The NVDA SEC story `s-a` in `news.jsonl`: its record, its pushed item and two more sources, ledger order unlike time order. */
const storyA = (): Record<string, unknown>[] => [
  newsStory("s-a", "benzinga:1"),
  newsItem("cls:1", "s-a", "财联社", "2026-11-13T19:03:00.000Z", "英伟达遭美国 SEC 调查", null),
  newsItem("benzinga:1", "s-a", "Benzinga", "2026-11-13T19:02:00.000Z", "Nvidia faces SEC probe over accounting, Reuters says", "https://www.benzinga.com/news/26/11/nvidia-sec", { decision: "push" }),
  newsItem("futu:1", "s-a", "富途", "2026-11-13T19:04:00.000Z", "SEC 调查英伟达会计处理", "https://news.futunn.com/flash/1", { decision: "dup", of: "benzinga:1" }),
];
/** `storyA`'s sources as the card draws them: oldest first, each through `feedSourceOf`. */
const STORY_A_SOURCES: FeedSource[] = [
  { outlet: "Benzinga", time: "2026-11-13T19:02:00.000Z", title: "Nvidia faces SEC probe over accounting, Reuters says", url: "https://www.benzinga.com/news/26/11/nvidia-sec", host: "benzinga.com" },
  { outlet: "财联社", time: "2026-11-13T19:03:00.000Z", title: "英伟达遭美国 SEC 调查" },
  { outlet: "富途", time: "2026-11-13T19:04:00.000Z", title: "SEC 调查英伟达会计处理", url: "https://news.futunn.com/flash/1", host: "news.futunn.com" },
];

test("a news push is a card of its own beside the price cards", () => {
  const push = newsAlert("s-a", PUSH_T, { id: "na-a", pass: "np-a" });
  const sent = delivered("na-a", { sent: ["imessage:m-a"] });
  const items = buildFeed({ records: [...answeredEarlier(), push, sent], fetches: [], news: storyA(), now: FRIDAY });
  assert.deepEqual(items.map((i) => [i.kind, i.id]), [["alert", "news:s-a"], ["alert", "pa"]]);

  /* the price card as before: its alert its symbol's first that day, nothing folded into it */
  const pa = byId(items, "pa");
  assert.deepEqual(pa.alerts.map((r) => [r.id, r.nth]), [["n-early", 1]]);
  assert.equal(pa.reason?.headline, "AI 交易整体降杠杆，拖累芯片股");
  assert.ok(!("folded" in pa));
  assert.ok(!("news" in pa));

  const card = byId(items, "news:s-a");
  assert.equal(card.t, PUSH_T);
  assert.equal(card.updatedAt, PUSH_T);
  assert.equal(card.pending, false);
  for (const key of ["reason", "direction", "folded"]) assert.ok(!(key in card), key);
  assert.deepEqual(card.alerts, [{
    id: "na-a", t: PUSH_T, symbol: "NVDA", market: "us", kind: "news", movePct: null, price: 132.61, session: null, nth: 1,
    delivery: "sent", network: "imessage", label: "news", threshold: null,
  }]);
  assert.deepEqual(card.news, {
    story: "s-a", about: "NVDA", label: "NVDA", category: "监管与诉讼", certainty: "媒体报道", line: NVDA_LINE, judged: true,
    sources: STORY_A_SOURCES, updates: [],
  });

  /* a story news.jsonl does not hold: the card from its trigger, no source */
  const bare = byId(buildFeed({ records: [push, sent], fetches: [], now: FRIDAY }), "news:s-a");
  assert.deepEqual(bare.news!.sources, []);
  assert.equal(bare.news!.line, NVDA_LINE);
});

test("the brief is the card's reason once written; pending while promised and young; the headline alone past 30 minutes or when none was promised", () => {
  const ms = Date.parse(PUSH_T);
  const push = (more: Record<string, unknown> = {}): Record<string, unknown> =>
    newsAlert("s-b", PUSH_T, { id: "nb-1", pass: "pb", trigger: { text: NVDA_PROMISED }, ...more });
  const sent = delivered("nb-1", { sent: ["imessage:m-b"] });
  const opened = briefAnnotation("pb", "nb-1", "2026-11-13T19:05:10.000Z");
  const written = (more: Record<string, unknown> = {}): Record<string, unknown> =>
    annotated("pb", "2026-11-13T19:08:00.000Z", NVDA_BRIEF, { post: NEWS_BRIEF_SOURCE, sent: ["imessage:m-brief"], ...more });
  const card = (records: Record<string, unknown>[], now: number): FeedAlertItem => byId(buildFeed({ records, fetches: [], now }), "news:s-b");
  const HEADLINE = "发生了什么：据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理。";

  /* written: the annotated line of the brief's pass, read as a reason under the card's label */
  const answered = card([push(), sent, opened, written()], ms + 5 * 60_000);
  assert.equal(answered.pending, false);
  assert.equal(answered.reason!.headline, HEADLINE);
  assert.equal(answered.reason!.basis, null);
  assert.equal(answered.reason!.sessionId, "s-pb");
  assert.equal(answered.reason!.outcome, "ended");
  assert.deepEqual(answered.reason!.sources, [{ outlet: "Reuters", time: "14:01 ET" }, { outlet: "Benzinga", time: "14:02 ET" }]);
  assert.ok(answered.reason!.text.endsWith(NEWS_BRIEF_INVITE));
  assert.equal(answered.updatedAt, "2026-11-13T19:08:00.000Z");
  assert.deepEqual(answered.alerts.map((r) => r.id), ["nb-1"]);
  /* a brief written past the cut, its invitation gone, is a reason all the same */
  assert.equal(card([push(), sent, opened, written({ text: NVDA_BRIEF.slice(0, 40), cut: true })], ms + 5 * 60_000).reason!.cut, true);
  /* the window caught it: the Account held it (sent none), and it is on the Desk */
  assert.equal(card([push(), sent, opened, written({ sent: [] })], ms + 5 * 60_000).reason!.headline, HEADLINE);
  /* the pass the last annotation naming the push names, when it is not the push's own */
  const other = card([push(), sent, briefAnnotation("pz", "nb-1", "2026-11-13T19:05:10.000Z"), annotated("pz", "2026-11-13T19:09:00.000Z", NVDA_BRIEF, { post: NEWS_BRIEF_SOURCE })], ms + 5 * 60_000);
  assert.equal(other.reason!.sessionId, "s-pz");
  /* a brief's records carry the mark, both of them: an unmarked annotation naming the push, or an unmarked reply, is
   * no brief */
  const unmarkedAnnotation = card([push(), sent, annotation("pz", ["nb-1"], "2026-11-13T19:05:10.000Z"), annotated("pz", "2026-11-13T19:09:00.000Z", NVDA_BRIEF, { post: NEWS_BRIEF_SOURCE })], ms + 5 * 60_000);
  assert.ok(!("reason" in unmarkedAnnotation));
  assert.equal(unmarkedAnnotation.pending, true);
  const unmarkedReply = card([push(), sent, opened, annotated("pb", "2026-11-13T19:08:00.000Z", NVDA_BRIEF)], ms + 5 * 60_000);
  assert.ok(!("reason" in unmarkedReply));
  assert.equal(unmarkedReply.pending, true);
  assert.ok(!("reason" in card([push(), sent, annotated("pb", "2026-11-13T19:08:00.000Z", NVDA_BRIEF)], ms + 5 * 60_000)), "on the push's own pass too");

  /* not yet written: pending while promised, sent and young */
  assert.equal(card([push(), sent, opened], ms + 5 * 60_000).pending, true);
  assert.equal(card([push(), sent], ms + 5 * 60_000).pending, true, "before the brief's annotation too");
  assert.equal(card([push()], ms + 30_000).pending, true, "while its send is under way");
  const old = card([push(), sent, opened], ms + 31 * 60_000);
  assert.equal(old.pending, false);
  assert.ok(!("reason" in old));
  assert.equal(card([push(), sent, opened], ms + 30 * 60_000).pending, false, "30 minutes is past");

  /* none promised: the push ends in its price line */
  assert.equal(card([push({ trigger: { text: NVDA_PUSHED } }), sent], ms + 5 * 60_000).pending, false);
  /* promised, but no brief will come: not delivered, queued, replayed, lost to a restart, sent as a number (an older
   * record's Telegram id, which the step hands no brief) */
  const never: [string, Record<string, unknown>][] = [
    ["undelivered", delivered("nb-1", { undelivered: "send failed: outlet down" })],
    ["queued", delivered("nb-1", { queued: true })],
    ["replayed", delivered("nb-1", { sent: ["imessage:m-b"] }, { replayed: true })],
    ["lost", delivered("nb-1", { undelivered: "lost to a restart" })],
    ["a number's id", delivered("nb-1", { sent: [100] })],
  ];
  for (const [name, d] of never) assert.equal(card([push(), d], ms + 5 * 60_000).pending, false, name);

  /* the push row says the push promised a brief (its text ends 简报随后, as briefsToday reads it); none when it did not */
  assert.equal(answered.alerts[0]!.promised, true);
  assert.equal(old.alerts[0]!.promised, true, "promised, past pending, no brief: the page says it did not come");
  assert.ok(!("promised" in card([push({ trigger: { text: NVDA_PUSHED } }), sent], ms + 5 * 60_000).alerts[0]!));
  /* a push a crash left unsent is replayed at the next boot without its promise (src/alert-text.ts withoutPromise), though
   * its recorded text keeps it: the phone was never promised a brief */
  assert.equal(readFileSync(new URL("../src/alert-text.ts", import.meta.url), "utf8").includes('hit.trigger.type === "news" ? withoutPromise(text) : text'), true);
  for (const d of [delivered("nb-1", { sent: ["imessage:m-b"] }, { replayed: true }), delivered("nb-1", { undelivered: "send failed: outlet down" }, { replayed: true })]) {
    const replayed = card([push(), d], ms + 31 * 60_000);
    assert.ok(!("promised" in replayed.alerts[0]!), "replayed: no promise");
    assert.equal(replayed.pending, false);
  }
  assert.equal(card([push(), delivered("nb-1", { sent: ["imessage:m-b"] }, { replayed: false })], ms + 31 * 60_000).alerts[0]!.promised, true, "only replayed: true");
});

test("a brief that ended with no text, the lane's line and the invitation after it, is no brief: its outcome is no-text", () => {
  const ms = Date.parse(PUSH_T);
  const records = (text: string): Record<string, unknown>[] => [
    newsAlert("s-n", PUSH_T, { id: "nn-1", pass: "pn", trigger: { text: NVDA_PROMISED } }), delivered("nn-1", { sent: ["imessage:m-n"] }),
    briefAnnotation("pn", "nn-1", "2026-11-13T19:05:10.000Z"),
    annotated("pn", "2026-11-13T19:08:00.000Z", text, { post: NEWS_BRIEF_SOURCE }),
  ];
  const reason = (text: string) => byId(buildFeed({ records: records(text), fetches: [], now: ms + 5 * 60_000 }), "news:s-n").reason!;
  /* the lane's tail follows the no-text line (src/annotator.ts): the first line is what tells */
  assert.equal(reason(`${NO_CHECK}\n${NEWS_BRIEF_INVITE}`).outcome, "no-text");
  assert.equal(reason(NO_CHECK).outcome, "no-text");
  assert.equal(reason(NVDA_BRIEF).outcome, "ended");
  assert.equal(reason(`${NVDA_BRIEF}\n${NO_CHECK}`).outcome, "ended", "only a first line that is the lane's own");
});

test("a news brief's reason carries its sources part's head as the brief wrote it; no other reason does", () => {
  /* the head the Feed finds is the one src/desk-sources.ts reads a sources part by */
  assert.ok(readFileSync(new URL("../src/desk-sources.ts", import.meta.url), "utf8").includes(String.raw`const HEAD = /^[ \t]*(?:\*\*)?来源(?:\*\*)?[:：](?:\*\*)?(.*)$/;`));
  const ms = Date.parse(PUSH_T);
  const brief = (sourcesPart: string[]): string =>
    ["发生了什么：据路透报道，美国 SEC 对英伟达的调查聚焦其会计处理。", "和你有关：NVDA（你持有）", "市场反应：NVDA 盘中 -1.2%", ...sourcesPart, NEWS_BRIEF_INVITE].join("\n");
  const reasonOf = (text: string) => byId(buildFeed({
    records: [
      newsAlert("s-h", PUSH_T, { id: "nh-1", pass: "ph", trigger: { text: NVDA_PROMISED } }), delivered("nh-1", { sent: ["imessage:m-h"] }),
      briefAnnotation("ph", "nh-1", "2026-11-13T19:05:10.000Z"), annotated("ph", "2026-11-13T19:08:00.000Z", text, { post: NEWS_BRIEF_SOURCE }),
    ],
    fetches: [], now: ms + 5 * 60_000,
  }), "news:s-h").reason!;
  /* the shape the brief is told to write: its head on its own line, a source a line */
  const block = reasonOf(brief(["来源：", "- Reuters 14:01 ET · SEC probes Nvidia's accounting · https://www.reuters.com/a", "- Benzinga 14:02 ET · Nvidia faces SEC probe · https://www.benzinga.com/b", "- desk_quotes"]));
  assert.equal(block.sourcesHead, "来源：");
  assert.deepEqual(block.sources, [
    { outlet: "Reuters", time: "14:01 ET", title: "SEC probes Nvidia's accounting", url: "https://www.reuters.com/a", host: "reuters.com" },
    { outlet: "Benzinga", time: "14:02 ET", title: "Nvidia faces SEC probe", url: "https://www.benzinga.com/b", host: "benzinga.com" },
    { outlet: "desk_quotes" },
  ]);
  assert.equal(block.text, `和你有关：NVDA（你持有）\n市场反应：NVDA 盘中 -1.2%\n${NEWS_BRIEF_INVITE}`, "the sources part leaves the text");
  /* written otherwise, the head as written: bold, indented, the one-line form's head without its sources */
  assert.equal(reasonOf(brief(["**来源**：", "- Reuters 14:01 ET"])).sourcesHead, "**来源**：");
  assert.equal(reasonOf(brief(["  来源:", "- Reuters 14:01 ET"])).sourcesHead, "来源:");
  assert.equal(reasonOf(brief(["来源：Reuters 14:01 ET · Benzinga 14:02 ET"])).sourcesHead, "来源：");
  /* none written: no head */
  assert.ok(!("sourcesHead" in reasonOf(brief([]))));
  /* a price card's reason never carries one, though its reply has a sources part */
  const pa = byId(buildFeed({ records: answeredEarlier(), fetches: [], now: FRIDAY }), "pa").reason!;
  assert.ok(pa.sources.length > 0);
  assert.ok(!("sourcesHead" in pa));
});

test("an answer of the Account's quiet hours holds a news push or update for the catch-up; any other undelivered answer stays undelivered", () => {
  /* the gate's words, pinned: a push the Account answered so waits for the catch-up (src/news-gate.ts heldForCatchUp) */
  assert.ok(readFileSync(new URL("../src/news-gate.ts", import.meta.url), "utf8").includes(`d.undelivered === "quiet hours"`));
  const ms = Date.parse(PUSH_T);
  const update = newsAlert("s-k", "2026-11-13T19:31:00.000Z", { id: "nk-2", trigger: { decision: "update", line: "U", text: "NVDA · 更新\nU" } });
  const records = [
    newsAlert("s-k", PUSH_T, { id: "nk-1", trigger: { text: NVDA_PROMISED } }), delivered("nk-1", { undelivered: "quiet hours" }),
    update, delivered("nk-2", { undelivered: "quiet hours" }),
  ];
  const card = byId(buildFeed({ records, fetches: [], now: ms + 5 * 60_000 }), "news:s-k");
  assert.deepEqual([card.alerts[0]!.delivery, card.alerts[0]!.held, card.alerts[0]!.network], ["held", "quiet", null]);
  assert.equal(card.pending, false, "held: no brief to wait for");
  assert.deepEqual(card.news!.updates, [{ id: "nk-2", t: "2026-11-13T19:31:00.000Z", line: "U", delivery: "held", held: "quiet" }], "held: no network");
  for (const why of ["lost to a restart", "send failed: outlet down", "paused"]) {
    const other = byId(buildFeed({ records: [records[0]!, delivered("nk-1", { undelivered: why })], fetches: [], now: ms + 5 * 60_000 }), "news:s-k");
    assert.deepEqual([other.alerts[0]!.delivery, other.alerts[0]!.held], ["undelivered", undefined], why);
  }
  /* a price alert the Account answered so is undelivered, as before: no catch-up brings it */
  const price = byId(buildFeed({ records: [alert("NVDA", PUSH_T, { id: "pq-1" }), delivered("pq-1", { undelivered: "quiet hours" })], fetches: [], now: ms + 5 * 60_000 }), "pq-1");
  assert.deepEqual([price.alerts[0]!.delivery, "held" in price.alerts[0]!], ["undelivered", false]);
});

/** A `catch-up` line of `news.jsonl` at 07:30 New York the next morning (src/news-ledger.ts `NewsCatchUpRecord`). */
const catchUp = (id: string, alerts: string[], stories: string[], more: Record<string, unknown>): Record<string, unknown> =>
  ({ t: "2026-11-14T12:30:00.000Z", kind: "catch-up", id, alerts, stories, ...more });

test("a news push or update held for quiet hours and brought by a catch-up that went is caughtUp; one not yet caught up, dropped, undelivered or held otherwise is not (the final review's I3)", () => {
  const now = Date.parse("2026-11-14T13:00:00.000Z");
  const update = (id: string, more: Record<string, unknown>): Record<string, unknown> =>
    newsAlert("s-w", "2026-11-13T19:31:00.000Z", { id, ...more, trigger: { decision: "update", line: id, text: `NVDA · 更新\n${id}` } });
  const records = [
    /* held by the step's own window, a push and an update */
    newsAlert("s-w", PUSH_T, { id: "nw-1", decision: "suppressed", suppressed: "quiet" }),
    update("nw-2", { decision: "suppressed", suppressed: "quiet" }),
    /* an update held by the hour's cap: a catch-up never brings one */
    update("nw-3", { decision: "suppressed", suppressed: "cap" }),
    /* a send the Account held for its quiet hours */
    newsAlert("s-v", PUSH_T, { id: "nv-1" }), delivered("nv-1", { undelivered: "quiet hours" }),
  ];
  const went = catchUp("c-went", ["nw-1", "nw-2", "nw-3", "nv-1"], ["s-w", "s-v"], { delivery: { sent: ["imessage:m-c"] } });
  const items = buildFeed({ records, fetches: [], news: [went], now });
  const w = byId(items, "news:s-w");
  assert.deepEqual(w.alerts[0], { ...w.alerts[0], delivery: "held", held: "quiet", network: null, caughtUp: true });
  assert.deepEqual(w.news!.updates, [
    { id: "nw-2", t: "2026-11-13T19:31:00.000Z", line: "nw-2", delivery: "held", held: "quiet", caughtUp: true },
    { id: "nw-3", t: "2026-11-13T19:31:00.000Z", line: "nw-3", delivery: "held", held: "cap" },
  ]);
  assert.equal(byId(items, "news:s-v").alerts[0]!.caughtUp, true, "the Account's own hold, brought by the catch-up");

  /* not yet caught up, dropped under MUTE, or tried and undelivered: held, and no word of a catch-up */
  for (const [what, news] of [
    ["no catch-up yet", []],
    ["dropped", [catchUp("c-muted", ["nw-1", "nw-2", "nv-1"], ["s-w", "s-v"], { dropped: "muted" })]],
    ["undelivered", [catchUp("c-failed", ["nw-1", "nw-2", "nv-1"], ["s-w", "s-v"], { delivery: { undelivered: "send failed: timeout" } })]],
    ["another alert's", [catchUp("c-other", ["nx-9"], ["s-x"], { delivery: { sent: ["imessage:m-x"] } })]],
  ] as const) {
    const built = buildFeed({ records, fetches: [], news: [...news], now });
    const card = byId(built, "news:s-w");
    assert.deepEqual([card.alerts[0]!.delivery, card.alerts[0]!.held, "caughtUp" in card.alerts[0]!], ["held", "quiet", false], what);
    assert.ok(card.news!.updates.every((u) => !("caughtUp" in u)), what);
    assert.ok(!("caughtUp" in byId(built, "news:s-v").alerts[0]!), what);
  }
  /* a price alert is never caught up */
  const price = byId(buildFeed({ records: [alert("NVDA", PUSH_T, { id: "pq-2", decision: "suppressed", suppressed: "quiet" })], fetches: [], news: [catchUp("c-p", ["pq-2"], [], { delivery: { sent: ["imessage:m-p"] } })], now }), "pq-2");
  assert.ok(!("caughtUp" in price.alerts[0]!));
});

test("an update folds into its story's card with its own delivery word; price and news cards never fold into each other", () => {
  const UPDATE_1 = "英伟达回应：尚未收到 SEC 的正式通知（公司声明）";
  const UPDATE_2 = "SEC 发言人：不评论个案";
  const update = (id: string, t: string, line: string, more: Record<string, unknown> = {}): Record<string, unknown> =>
    newsAlert("s-c", t, { id, ...more, trigger: { decision: "update", items: [`cls:${id}`], line, text: `NVDA · 更新 · 监管与诉讼\n${line}\n上一条 14:05：${NVDA_LINE}` } });
  const records = [
    newsAlert("s-c", PUSH_T, { id: "nc-0" }), delivered("nc-0", { sent: ["imessage:m-c"] }),
    update("nc-1", "2026-11-13T19:31:00.000Z", UPDATE_1, { decision: "suppressed", suppressed: "cap" }),
    alert("NVDA", "2026-11-13T19:40:00.000Z", { id: "pr-1", decision: "suppressed", suppressed: "cooldown" }),
    update("nc-2", "2026-11-13T19:45:00.000Z", UPDATE_2), delivered("nc-2", { sent: ["imessage:m-c2"] }),
  ];
  /* the update item's fact differs from what the phone showed: the row is the alert's line */
  const news = [
    newsStory("s-c", "benzinga:c"),
    newsItem("benzinga:c", "s-c", "Benzinga", "2026-11-13T19:02:00.000Z", "Nvidia faces SEC probe", null, { decision: "push" }),
    newsItem("cls:nc-1", "s-c", "财联社", "2026-11-13T19:30:00.000Z", "英伟达回应", null, { decision: "held", reason: "cap", fact: "公司称未收到通知" }),
  ];
  const items = buildFeed({ records, fetches: [], news, now: FRIDAY });
  assert.deepEqual(items.map((i) => i.id), ["pr-1", "news:s-c"]);

  const price = byId(items, "pr-1");
  assert.deepEqual(price.alerts.map((r) => [r.id, r.nth]), [["pr-1", 1]], "a news alert is no price alert's earlier one");
  assert.ok(!("folded" in price));
  assert.ok(!("news" in price));

  const card = byId(items, "news:s-c");
  assert.deepEqual(card.alerts.map((r) => r.id), ["nc-0"], "one row: the push");
  assert.ok(!("folded" in card));
  assert.equal(card.updatedAt, "2026-11-13T19:45:00.000Z");
  /* the cap-held update's item record (`held`, a fact) has its alert: one row, the alert's, never a second; a sent update
   * says its network, as the push row does; a held one went nowhere and has none */
  assert.deepEqual(card.news!.updates, [
    { id: "nc-1", t: "2026-11-13T19:31:00.000Z", line: UPDATE_1, delivery: "held", held: "cap" },
    { id: "nc-2", t: "2026-11-13T19:45:00.000Z", line: UPDATE_2, delivery: "sent", network: "imessage" },
  ]);
  /* not sent, not held: null, as the push row says it */
  const failed = byId(buildFeed({ records: [...records.slice(0, 2), update("nc-3", "2026-11-13T19:50:00.000Z", "U3"), delivered("nc-3", { undelivered: "send failed" })], fetches: [], now: FRIDAY }), "news:s-c");
  assert.deepEqual(failed.news!.updates, [{ id: "nc-3", t: "2026-11-13T19:50:00.000Z", line: "U3", delivery: "undelivered", network: null }]);
  assert.deepEqual(card.news!.sources.map((s) => s.outlet), ["Benzinga", "财联社"]);

  /* an earlier price card that day: a lone price alert after the push folds into it, never into the news card */
  const withEarlier = buildFeed({ records: [...answeredEarlier(), ...records], fetches: [], news, now: FRIDAY });
  assert.deepEqual(withEarlier.map((i) => i.id), ["news:s-c", "pa"]);
  assert.deepEqual(byId(withEarlier, "pa").folded, { count: 1, lastT: "2026-11-13T19:40:00.000Z", lastPrice: 10 });
  assert.deepEqual(byId(withEarlier, "news:s-c").news!.updates.map((u) => u.id), ["nc-1", "nc-2"]);

  /* an update recorded before its push in time order: the push is still the push */
  const early = buildFeed({ records: [update("nc-x", "2026-11-13T19:00:00.000Z", UPDATE_1), newsAlert("s-c", PUSH_T, { id: "nc-y" })], fetches: [], now: FRIDAY });
  const c = byId(early, "news:s-c");
  assert.equal(c.t, PUSH_T);
  assert.deepEqual(c.alerts.map((r) => r.id), ["nc-y"]);
  assert.deepEqual(c.news!.updates.map((u) => u.id), ["nc-x"]);
});

/** The hold the news step records on an update past its story's three of the day (src/news-step.ts `PAST_UPDATES`). */
const PAST_UPDATES = "past 3 updates today";

test("an update past the day's three, recorded without an alert, is a held row of the card at its record's time - the judging poll's, as an alert's is - in time order with the others", () => {
  /* the step's words, pinned: the Feed reads the same reason */
  assert.ok(readFileSync(new URL("../src/news-step.ts", import.meta.url), "utf8").includes(`const PAST_UPDATES = ${JSON.stringify(PAST_UPDATES)};`));
  const update = (id: string, t: string, line: string): Record<string, unknown> =>
    newsAlert("s-d", t, { id, trigger: { decision: "update", items: [`cls:${id}`], line, text: `NVDA · 更新 · 监管与诉讼\n${line}` } });
  const records = [
    newsAlert("s-d", PUSH_T, { id: "nd-0", trigger: { items: ["benzinga:d"] } }), delivered("nd-0", { sent: ["imessage:m-d"] }),
    update("nd-1", "2026-11-13T19:10:00.000Z", "U1"), delivered("nd-1", { sent: ["imessage:m-d1"] }),
    update("nd-2", "2026-11-13T19:20:00.000Z", "U2"), delivered("nd-2", { sent: ["imessage:m-d2"] }),
    update("nd-3", "2026-11-13T19:30:00.000Z", "U3"), delivered("nd-3", { sent: ["imessage:m-d3"] }),
  ];
  const fourth = newsItem("cls:nd-4", "s-d", "财联社", "2026-11-13T19:39:00.000Z", "英伟达再回应", null,
    { t: "2026-11-13T19:41:00.000Z", seenAt: "2026-11-13T19:40:10.000Z", decision: "held", reason: PAST_UPDATES, fact: "F4" });
  const news = [
    newsStory("s-d", "benzinga:d"),
    newsItem("benzinga:d", "s-d", "Benzinga", "2026-11-13T19:02:00.000Z", "Nvidia faces SEC probe", null, { decision: "push" }),
    ...[1, 2, 3].map((n) => newsItem(`cls:nd-${n}`, "s-d", "财联社", `2026-11-13T19:${n}0:00.000Z`, `回应 ${n}`, null, { decision: "update", fact: `F${n}` })),
    fourth,
  ];
  const card = byId(buildFeed({ records, fetches: [], news, now: FRIDAY }), "news:s-d");
  /* a held row the step recorded with no alert went nowhere: no network */
  assert.deepEqual(card.news!.updates, [
    { id: "nd-1", t: "2026-11-13T19:10:00.000Z", line: "U1", delivery: "sent", network: "imessage" },
    { id: "nd-2", t: "2026-11-13T19:20:00.000Z", line: "U2", delivery: "sent", network: "imessage" },
    { id: "nd-3", t: "2026-11-13T19:30:00.000Z", line: "U3", delivery: "sent", network: "imessage" },
    { id: "cls:nd-4", t: "2026-11-13T19:41:00.000Z", line: "F4", delivery: "held", held: "updates" },
  ]);
  assert.deepEqual(card.alerts.map((r) => r.id), ["nd-0"]);
  assert.equal(card.updatedAt, "2026-11-13T19:41:00.000Z", "the held row is the card's latest part, at the poll that judged it, not its item's first sight");

  /* the next New York day's update comes after it: alert-backed and held rows in one time order */
  const nextDay = byId(buildFeed({ records: [...records, update("nd-5", "2026-11-14T15:00:00.000Z", "U5")], fetches: [], news, now: FRIDAY }), "news:s-d");
  assert.deepEqual(nextDay.news!.updates.map((u) => u.id), ["nd-1", "nd-2", "nd-3", "cls:nd-4", "nd-5"]);

  /* another story's held update, and a held item with no fact, are none of this card's */
  const others = byId(buildFeed({
    records, fetches: [], now: FRIDAY,
    news: [...news, { ...fourth, id: "cls:nd-6", story: "s-other" }, { ...fourth, id: "cls:nd-7", fact: undefined }],
  }), "news:s-d");
  assert.deepEqual(others.news!.updates.map((u) => u.id), ["nd-1", "nd-2", "nd-3", "cls:nd-4"]);

  /* a push held for quiet hours: its item (the story's first, held) is no update */
  const quiet = [
    newsAlert("s-e", PUSH_T, { id: "ne-0", decision: "suppressed", suppressed: "quiet", trigger: { items: ["benzinga:e"] } }),
  ];
  const quietNews = [
    newsStory("s-e", "benzinga:e"),
    newsItem("benzinga:e", "s-e", "Benzinga", "2026-11-13T19:02:00.000Z", "Nvidia faces SEC probe", null, { decision: "held", reason: "quiet" }),
  ];
  assert.deepEqual(byId(buildFeed({ records: quiet, fetches: [], news: quietNews, now: FRIDAY }), "news:s-e").news!.updates, []);
  /* not even when it carries a fact and its alert does not name it */
  const named = [{ ...quietNews[0]! }, { ...quietNews[1]!, fact: "F" }];
  const bare = [newsAlert("s-e", PUSH_T, { id: "ne-1", decision: "suppressed", suppressed: "quiet", trigger: { items: ["futu:e"] } })];
  assert.deepEqual(byId(buildFeed({ records: bare, fetches: [], news: named, now: FRIDAY }), "news:s-e").news!.updates, []);
});

test("a market-wide story is a card under 大盘", () => {
  const t = "2026-11-13T20:21:00.000Z";
  const line = "伊朗方面称，伊斯兰革命卫队打击了巴林境内的美军基地";
  const records = [
    newsAlert("s-m", t, {
      id: "nm-1", symbol: "大盘", quote: null,
      trigger: { about: "market", label: "大盘", category: "大盘", line, text: `大盘 · 媒体报道\n${line}\n来源：财联社 15:21 · 东方财富 15:21 (ET)\nSPY 590.12 −0.80% · QQQ 510.40 −1.10%` },
    }),
    delivered("nm-1", { sent: ["imessage:m-m"] }),
  ];
  const card = byId(buildFeed({ records, fetches: [], now: Date.parse(t) + 60_000 }), "news:s-m");
  assert.deepEqual(card.alerts.map((r) => [r.symbol, r.kind, r.price, r.label]), [["大盘", "news", null, "news"]]);
  assert.equal(card.news!.about, "market");
  assert.equal(card.news!.label, "大盘");
  assert.equal(card.news!.category, "大盘");
  assert.equal(card.news!.certainty, "媒体报道");
  assert.equal(card.pending, false);
  /* the Feed's copy is the phone's label (src/news-text.ts, heavy), whatever the trigger's label says */
  assert.equal(card.news!.label, NEWS_MARKET_LABEL);
  const relabelled = newsAlert("s-m2", t, { symbol: "大盘", quote: null, trigger: { about: "market", label: "market", category: "大盘", line } });
  assert.equal(byId(buildFeed({ records: [relabelled], fetches: [], now: Date.parse(t) + 60_000 }), "news:s-m2").news!.label, NEWS_MARKET_LABEL);
});

test("held for quiet hours, a push without a judgment and a late push say so", () => {
  const ms = Date.parse(PUSH_T);
  const now = ms + 60 * 60_000;
  const quiet = byId(buildFeed({ records: [newsAlert("s-q", PUSH_T, { id: "nq-1", decision: "suppressed", suppressed: "quiet" })], fetches: [], now }), "news:s-q");
  assert.equal(quiet.alerts[0]!.delivery, "held");
  assert.equal(quiet.alerts[0]!.held, "quiet");
  assert.equal(quiet.alerts[0]!.network, null);
  assert.equal(quiet.pending, false);

  const title = "Nvidia faces SEC probe over accounting, Reuters says";
  const unjudged = newsAlert("s-u", PUSH_T, { id: "nu-1", trigger: { judged: false, category: "其他重大", line: title, text: `NVDA\n${title}\nNVDA 132.61 −1.20%` } });
  const u = byId(buildFeed({ records: [unjudged, delivered("nu-1", { sent: ["imessage:m-u"] })], fetches: [], now }), "news:s-u");
  assert.equal(u.news!.judged, false);
  assert.equal(u.news!.line, title);
  assert.equal(byId(buildFeed({ records: [newsAlert("s-j", PUSH_T, { trigger: { judged: "yes" } })], fetches: [], now }), "news:s-j").news!.judged, true, "true unless false");

  /* late: the pushed item's age at first sight (its seenAt less its time), as the phone's 发布于 says, past 10 minutes -
   * never the push's own time, three minutes after the sight here */
  assert.equal(NEWS_LATE_MS, 600_000);
  const SEEN = Date.parse("2026-11-13T19:04:30.000Z");
  const lateOf = (ageMs: number): FeedAlertItem => {
    const news = [newsStory("s-l", "benzinga:l"), newsItem("benzinga:l", "s-l", "Benzinga", at(SEEN - ageMs), title, null, { decision: "push" })];
    return byId(buildFeed({ records: [newsAlert("s-l", at(SEEN + 3 * 60_000), { id: "nl-1" })], fetches: [], news, now }), "news:s-l");
  };
  assert.equal(lateOf(14 * 60_000).news!.late, 14);
  assert.equal(lateOf(11 * 60_000).news!.late, 11);
  assert.ok(!("late" in lateOf(10 * 60_000).news!), "10 minutes is not past 10, though the push came 13 minutes after the source");
  assert.ok(!("late" in lateOf(10 * 60_000 + 59_000).news!), "whole minutes");
  assert.ok(!("late" in lateOf(2 * 60_000).news!));
  /* no item record of the story's first item: nothing to say */
  const noItem = byId(buildFeed({ records: [newsAlert("s-l", PUSH_T)], fetches: [], news: [newsStory("s-l", "benzinga:l")], now }), "news:s-l");
  assert.ok(!("late" in noItem.news!));
  /* a push held back: the phone showed no 发布于, nor does the card, however old its item */
  const heldNews = [newsStory("s-h", "benzinga:h"), newsItem("benzinga:h", "s-h", "Benzinga", at(SEEN - 11 * 60_000), title, null, { decision: "held", reason: "quiet" })];
  const heldPush = byId(buildFeed({ records: [newsAlert("s-h", PUSH_T, { decision: "suppressed", suppressed: "quiet" })], fetches: [], news: heldNews, now }), "news:s-h");
  assert.ok(!("late" in heldPush.news!));
  /* the final review's M1: only a push that went, or is still going, says how late - one lost to a restart, one the
   * outlet refused and one the Account held for its quiet hours say nothing of it, though their item says push */
  const oldNews = [newsStory("s-o", "benzinga:o"), newsItem("benzinga:o", "s-o", "Benzinga", at(SEEN - 14 * 60_000), title, null, { decision: "push" })];
  const lateWith = (d?: object): FeedNews => byId(buildFeed({
    records: [newsAlert("s-o", PUSH_T, { id: "no-1" }), ...(d === undefined ? [] : [delivered("no-1", d)])], fetches: [], news: oldNews, now,
  }), "news:s-o").news!;
  assert.equal(lateWith().late, 14, "still sending");
  assert.equal(lateWith({ sent: ["imessage:m-o"] }).late, 14);
  assert.equal(lateWith({ queued: true }).late, 14);
  for (const why of ["lost to a restart", "send failed: outlet down", "quiet hours"]) assert.ok(!("late" in lateWith({ undelivered: why })), why);
});

test("a push lost to a restart is a card saying it was not delivered, from its trigger alone", () => {
  const ms = Date.parse(PUSH_T);
  const records = [newsAlert("s-lost", PUSH_T, { id: "nx-1", trigger: { text: NVDA_PROMISED } }), delivered("nx-1", { undelivered: "lost to a restart" })];
  const card = byId(buildFeed({ records, fetches: [], news: storyA(), now: ms + 5 * 60_000 }), "news:s-lost");
  assert.equal(card.alerts[0]!.delivery, "undelivered");
  assert.equal(card.alerts[0]!.network, null);
  assert.equal(card.pending, false);
  assert.equal(card.news!.line, NVDA_LINE);
  assert.deepEqual(card.news!.sources, []);
});

test("the guards keep a news alert and a news brief's lines", () => {
  const push = newsAlert("s-g", PUSH_T, { id: "ng-1" });
  assert.equal(isAlertsLine(push), true);
  assert.equal(isAlertsLine(briefAnnotation("png", "ng-1", PUSH_T)), true);
  assert.equal(isAlertsLine(annotated("png", PUSH_T, NVDA_BRIEF, { post: NEWS_BRIEF_SOURCE })), true);
  /* a news trigger without what the card reads is refused */
  const trigger = push.trigger as Record<string, unknown>;
  for (const key of ["story", "about", "label", "category", "certainty", "line", "text"]) {
    const { [key]: _gone, ...rest } = trigger;
    assert.equal(isAlertsLine({ ...push, trigger: rest }), false, key);
  }
  assert.equal(isAlertsLine({ ...push, trigger: { ...trigger, decision: "held" } }), false);
  assert.equal(isAlertsLine({ ...push, trigger: { ...trigger, story: "" } }), false);
  assert.equal(isAlertsLine({ ...push, trigger: { ...trigger, type: "rumour" } }), false);
});

/* ---------- plan 2, task 3: report cards and the read-through ---------- */

const report = (routine: string, t: string, headline: string, more: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ t, kind: "report", key: `${routine}:${t}`, routine, name: routine === "r-a" ? "Movers" : "Other", headline, body: `body of ${headline}`, ...more });
const reports = (items: FeedItem[]): FeedReportItem[] => items.filter((i): i is FeedReportItem => i.kind === "report");

test("a report card per routine per New York day: t the first run, updatedAt the last, the latest's headline and name, earlier runs newest first", () => {
  const items = buildFeed({
    records: [], fetches: [], now: FRIDAY,
    reports: [
      report("r-a", "2026-11-12T14:00:00.000Z", "thu"),
      report("r-a", "2026-11-13T14:00:00.000Z", "fri-1"),
      report("r-a", "2026-11-13T17:00:00.000Z", "fri-2"),
      report("r-a", "2026-11-13T20:30:00.000Z", "fri-3"),
      report("r-a", "2026-11-14T02:00:00.000Z", "fri-4", { name: "Movers (renamed)" }),
      report("r-b", "2026-11-13T15:00:00.000Z", "b-fri"),
      report("r-a", "not a time", "skipped"),
    ],
  });
  assert.deepEqual(items.map((i) => i.id), ["report:r-b:2026-11-13", "report:r-a:2026-11-13", "report:r-a:2026-11-12"]);
  const fri = reports(items).find((i) => i.id === "report:r-a:2026-11-13")!;
  assert.equal(fri.t, "2026-11-13T14:00:00.000Z");
  assert.equal(fri.updatedAt, "2026-11-14T02:00:00.000Z");
  assert.deepEqual(fri.routine, { id: "r-a", name: "Movers (renamed)" });
  assert.equal(fri.headline, "fri-4");
  assert.deepEqual(fri.earlier.map((e) => e.t), ["2026-11-13T20:30:00.000Z", "2026-11-13T17:00:00.000Z", "2026-11-13T14:00:00.000Z"]);
  assert.deepEqual(fri.earlier.map((e) => e.headline), ["fri-3", "fri-2", "fri-1"]);
});

// the Feed drill (2026-11-26): a report stored with a bold headline drew its ** on the card
test("a stored report's headline and its earlier runs' lose markdown's bold markers", () => {
  const items = buildFeed({
    records: [], fetches: [], now: FRIDAY,
    reports: [report("r-a", "2026-11-13T14:00:00.000Z", "**fri-1**"), report("r-a", "2026-11-13T17:00:00.000Z", "**4 candidates: none actio…")],
  });
  const card = reports(items)[0]!;
  assert.equal(card.headline, "4 candidates: none actio…");
  assert.deepEqual(card.earlier.map((e) => e.headline), ["fri-1"]);
});

test("a report's sources: the record's, else its body's 来源 block, which leaves the body", () => {
  const body = "**bold** text\n来源：Reuters 10:22 ET · CNBC 10:20 ET";
  const items = buildFeed({
    records: [], fetches: [], now: FRIDAY,
    reports: [
      report("r-a", "2026-11-13T14:00:00.000Z", "new", { body, sources: [{ outlet: "Reuters", time: "10:22 ET", title: "T", url: "https://www.reuters.com/x" }] }),
      report("r-b", "2026-11-13T14:00:00.000Z", "old", { body }),
    ],
  });
  const a = reports(items).find((i) => i.routine.id === "r-a")!;
  assert.deepEqual(a.sources, [{ outlet: "Reuters", time: "10:22 ET", title: "T", url: "https://www.reuters.com/x", host: "reuters.com" }]);
  assert.ok(!a.body.includes("来源"));
  assert.ok(a.body.includes("**bold**"));
  const b = reports(items).find((i) => i.routine.id === "r-b")!;
  assert.deepEqual(b.sources, splitSources(body).sources.map((s) => ({ outlet: s.outlet, ...(s.time === undefined ? {} : { time: s.time }) })));
  assert.ok(b.sources.length > 0);
  assert.ok(!b.body.includes("来源"));
  assert.ok(b.body.includes("**bold**"));
});

test("alerts and reports in one stream, newest first by t, ties by id", () => {
  const items = buildFeed({
    records: [alert("NVDA", "2026-11-13T15:00:00.000Z", { id: "n1", pass: "" })], fetches: [], now: FRIDAY,
    reports: [report("r-a", "2026-11-13T15:00:00.000Z", "x"), report("r-b", "2026-11-13T16:00:00.000Z", "y")],
  });
  assert.deepEqual(items.map((i) => i.id), ["report:r-b:2026-11-13", "n1", "report:r-a:2026-11-13"]);
});

const INTC_TEXT = [
  "INTC 盘中 -5.0% · 英伟达13F减持25%英特尔持股＋新一轮股东集体诉讼",
  "媒体报道",
  "· 英伟达13F：英特尔持股由2.148亿股降到1.611亿股，减约25% — Barron's 2026-11-17",
  "来源：Barron's 2026-11-17 · 格隆汇 2026-11-17 10:04 ET",
  "",
  "读数：INTC 报 52.695 美元，较前收 55.47 跌 5.00%。",
  "",
  "推演：没有方向 —— PC需求下滑与元件紧缺属行业共同叙事，是板块传染而非份额转移，故不指认对手",
].join("\n");
const NO_DIR = "PC需求下滑与元件紧缺属行业共同叙事，是板块传染而非份额转移，故不指认对手";
const LOGIC = "PC需求与渠道库存的披露争议直指英特尔自身经营，但基板与内存紧缺是行业共同约束";
const dirLine = (id: string, more: Partial<DirectionLine> = {}): DirectionLine =>
  ({ kind: "direction", id, logic: LOGIC, peers: [], noDirection: NO_DIR, ...more });
const intcRecords = (text: string, directions: unknown): Record<string, unknown>[] => [
  alert("INTC", "2026-11-17T15:00:00.000Z", { id: "i-1", pass: "pi" }),
  delivered("i-1", { sent: ["imessage:m"] }),
  annotation("pi", ["i-1"], "2026-11-17T15:00:10.000Z"),
  annotated("pi", "2026-11-17T15:03:00.000Z", text, { directions }),
];

test("the read-through comes from directions.jsonl: no direction, or the peers with their reasons", () => {
  const none = buildFeed({ records: intcRecords(INTC_TEXT, ["rt-20261117-b94b8474"]), fetches: [], now: FRIDAY, directions: new Map([["rt-20261117-b94b8474", dirLine("rt-20261117-b94b8474")]]) });
  const item = byId(none, "pi");
  assert.deepEqual(item.direction, { peers: [], verdict: NO_DIR, logic: LOGIC });
  assert.ok(!item.reason!.text.includes("推演："));

  const peers = dirLine("rt-20261117-aaaaaaaa", { noDirection: null, peers: [
    { symbol: "AMD", reason: "数据中心 GPU 的直接替代" }, { symbol: "AVGO", reason: "云厂商自研芯片的设计伙伴" },
  ] });
  const some = buildFeed({ records: intcRecords(INTC_TEXT, ["rt-20261117-aaaaaaaa"]), fetches: [], now: FRIDAY, directions: new Map([[peers.id, peers]]) });
  assert.deepEqual(byId(some, "pi").direction!.peers, ["AMD", "AVGO"]);
  assert.equal(byId(some, "pi").direction!.verdict, "AMD（数据中心 GPU 的直接替代）；AVGO（云厂商自研芯片的设计伙伴）");
});

test("a reply cut before its read-through still carries its direction", () => {
  const long = "INTC 盘中 -5.0% · 标题\n" + "字".repeat(2000);
  const d = dirLine("rt-20261117-b94b8474");
  const items = buildFeed({ records: intcRecords(long, ["rt-20261117-b94b8474"]), fetches: [], now: FRIDAY, directions: new Map([[d.id, d]]) });
  const item = byId(items, "pi");
  assert.ok(item.direction !== undefined);
  assert.equal(item.reason!.cut, true);
});

test("a direction the record lacks: no chip, and the block stays in the text", () => {
  const items = buildFeed({ records: intcRecords(INTC_TEXT, ["rt-20990101-00000000"]), fetches: [], now: FRIDAY, directions: new Map() });
  const item = byId(items, "pi");
  assert.ok(!("direction" in item));
  assert.ok(item.reason!.text.includes("推演：没有方向"));
});

test("several directions: the first the record holds", () => {
  const a = dirLine("rt-a", { logic: "A" });
  const b = dirLine("rt-b", { logic: "B" });
  const items = buildFeed({ records: intcRecords(INTC_TEXT, ["rt-missing", "rt-b", "rt-a"]), fetches: [], now: FRIDAY, directions: new Map([["rt-a", a], ["rt-b", b]]) });
  assert.equal(byId(items, "pi").direction!.logic, "B");
});

/* ---------- the query and the paging ---------- */

test("parseFeedQuery takes before and limit once each, in their shapes; anything else is a 400", () => {
  const T = "2026-11-13T20:00:00.000Z";
  assert.deepEqual(parseFeedQuery("/data/desk/feed"), {});
  assert.deepEqual(parseFeedQuery("/data/desk/feed?limit=1"), { limit: 1 });
  assert.deepEqual(parseFeedQuery("/data/desk/feed?limit=100"), { limit: 100 });
  assert.deepEqual(parseFeedQuery(`/data/desk/feed?before=${T}&limit=5`), { before: Date.parse(T), limit: 5 });
  assert.deepEqual(parseFeedQuery(`/data/desk/feed?before=${encodeURIComponent(T)}`), { before: Date.parse(T) });
  const bad = [
    "?limit=0", "?limit=101", "?limit=040", "?limit=1.5", "?limit=", "?limit=1&limit=2",
    "?before=2026-11-13T20:00:00Z", "?before=2026-02-30T00:00:00.000Z", "?before=2026-11-13T24:00:00.000Z", "?before=yesterday",
    "?after=x", "?before=%zz", `?limit=${"1".repeat(1100)}`,
  ];
  for (const q of bad) {
    assert.throws(() => parseFeedQuery(`/data/desk/feed${q}`), (e: unknown) => e instanceof HttpError && e.status === 400 && e.message === FEED_BAD_QUERY, q.slice(0, 40));
  }
  assert.equal(FEED_LIMIT_DEFAULT, 40);
  assert.equal(FEED_LIMIT_MAX, 100);
});

const stub = (id: string, t: string): FeedItem => ({ id, t } as unknown as FeedItem);

test("pageOf: newest first, before excludes, at most limit, hasMore while older items remain", () => {
  const items = [1, 2, 3, 4, 5].map((n) => stub(`i${n}`, `2026-11-13T10:0${6 - n}:00.000Z`));
  const ids = (a: { items: FeedItem[] }) => a.items.map((i) => i.id);
  const far = Date.parse("2030-01-01T00:00:00.000Z");
  const p1 = pageOf(items, far, 2);
  assert.deepEqual(ids(p1), ["i1", "i2"]);
  assert.equal(p1.hasMore, true);
  const p2 = pageOf(items, Date.parse(items[1].t), 2);
  assert.deepEqual(ids(p2), ["i3", "i4"]);
  assert.equal(p2.hasMore, true);
  const p3 = pageOf(items, Date.parse(items[3].t), 2);
  assert.deepEqual(ids(p3), ["i5"]);
  assert.equal(p3.hasMore, false);
  assert.deepEqual(pageOf(items, Date.parse(items[4].t), 2), { items: [], hasMore: false });
});

test("a page never splits items that share a t", () => {
  const at = (m: string) => `2026-11-13T10:${m}:00.000Z`;
  const items = [stub("x3", at("03")), stub("x2", at("02")), stub("a", at("01")), stub("b", at("01")), stub("c", at("01")), stub("x0", at("00"))];
  const ids = (a: { items: FeedItem[] }) => a.items.map((i) => i.id);
  const far = Date.parse("2030-01-01T00:00:00.000Z");
  const p1 = pageOf(items, far, 3);
  assert.deepEqual(ids(p1), ["x3", "x2"]);
  assert.equal(p1.hasMore, true);
  const p2 = pageOf(items, Date.parse(at("02")), 3);
  assert.deepEqual(ids(p2), ["a", "b", "c"]);
  assert.equal(p2.hasMore, true);
  const p3 = pageOf(items, Date.parse(at("01")), 3);
  assert.deepEqual(ids(p3), ["x0"]);
  assert.equal(p3.hasMore, false);
  assert.deepEqual(ids(pageOf(items, Date.parse(at("02")), 2)), ["a", "b", "c"]);
  assert.deepEqual([...ids(p1), ...ids(p2), ...ids(p3)].sort(), items.map((i) => i.id).sort());
});

/* ---------- the route ---------- */

const homes: string[] = [];
afterAll(() => Promise.all(homes.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))));
const home = async (): Promise<string> => {
  const made = await mkdtemp(join(tmpdir(), "face-desk-feed-"));
  homes.push(made);
  return made;
};
const jsonl = (lines: object[]): string => lines.map((l) => JSON.stringify(l) + "\n").join("");
const DIRECTIONS_PATH = (h: string): string => join(h, ...READ_THROUGH_DIR, DIRECTIONS_FILE);

/** A home with one answered pass naming `rt-1`, one routine report and one desk-fetch; no direction yet. */
async function feedHome(): Promise<string> {
  const h = await home();
  await mkdir(deskDir(h), { recursive: true });
  const a = alert("INTC", "2026-11-13T14:00:00.000Z", { id: "n1", pass: "pn" });
  await writeFile(join(deskDir(h), ALERTS_FILE), jsonl([
    a, delivered("n1", { sent: ["imessage:m-0"] }), annotation("pn", ["n1"], "2026-11-13T14:00:10.000Z"),
    annotated("pn", "2026-11-13T14:02:00.000Z", INTC_TEXT, { directions: ["rt-1"] }),
  ]));
  await writeFile(join(deskDir(h), "routines.jsonl"), jsonl([
    { t: "2026-11-13T15:00:00.000Z", kind: "report", key: "k1", routine: "r-aaaaaaaa", name: "Morning", headline: "H", body: "B" },
  ]));
  await writeFile(join(deskDir(h), EVENTS_FILE), jsonl([{ t: "2026-11-13T14:01:00.000Z", kind: "desk-fetch", sessionId: "s-pn", url: "https://a.example" }]));
  await mkdir(join(h, ...READ_THROUGH_DIR), { recursive: true });
  await writeFile(DIRECTIONS_PATH(h), jsonl([dirLine("rt-1")]));
  return h;
}

test("deskFeed reads the four ledgers; directions.jsonl is read again only when its size or mtime moved", async () => {
  const h = await feedHome();
  const feed = (): Promise<FeedItem[]> => deskFeed({ home: h, now: () => FRIDAY }).then((a) => a.items);
  const first = await feed();
  assert.deepEqual(first.map((i) => i.kind), ["report", "alert"]);
  const card = alerts(first)[0]!;
  assert.deepEqual(card.direction, { peers: [], verdict: NO_DIR, logic: LOGIC });
  assert.equal(card.reason!.pages, 1);

  /* the same length, peers in place of the verdict, the mtime put back: the cached direction stands */
  const mtime = 1_763_000_000;
  await utimes(DIRECTIONS_PATH(h), mtime, mtime);
  await feed();
  const swapped = dirLine("rt-1", { logic: "x".repeat(LOGIC.length), noDirection: null, peers: [{ symbol: "AMD", reason: "r".repeat(NO_DIR.length - 8) }] });
  const sameLength = JSON.stringify(swapped) + "\n";
  const before = jsonl([dirLine("rt-1")]);
  await writeFile(DIRECTIONS_PATH(h), sameLength.length === before.length ? sameLength : before);
  await utimes(DIRECTIONS_PATH(h), mtime, mtime);
  if (sameLength.length === before.length) assert.deepEqual(alerts(await feed())[0]!.direction!.peers, [], "directions.jsonl is not read again while its size and mtime hold");

  await writeFile(DIRECTIONS_PATH(h), jsonl([dirLine("rt-1", { noDirection: null, peers: [{ symbol: "AMD", reason: "r" }] })]), { flag: "a" });
  assert.deepEqual(alerts(await feed())[0]!.direction!.peers, ["AMD"], "an append is read; the last line of an id wins");

  await writeFile(join(deskDir(h), ALERTS_FILE), jsonl([alert("QQQ", "2026-11-13T16:00:00.000Z", { id: "q1", pass: "pq" })]), { flag: "a" });
  assert.equal(alerts(await feed()).length, 2, "an alert appended to alerts.jsonl is read too");
});

test("an absent or unreadable directions.jsonl is no direction, never a failed feed", async () => {
  const h = await feedHome();
  await rm(DIRECTIONS_PATH(h));
  await mkdir(DIRECTIONS_PATH(h));
  const items = (await deskFeed({ home: h, now: () => FRIDAY })).items;
  const card = alerts(items)[0]!;
  assert.ok(!("direction" in card));
  assert.ok(card.reason!.text.includes("推演：没有方向"));
  const none = await home();
  await mkdir(deskDir(none), { recursive: true });
  assert.deepEqual(await deskFeed({ home: none, now: () => FRIDAY }), { items: [], hasMore: false });
});

test("the read-through record's path is the row's", () => {
  const row = readThroughPatches("/h")[0]!.insert!.find((r) => r.id === "read-through-service")!;
  assert.equal(join("/h", ...READ_THROUGH_DIR, DIRECTIONS_FILE), join((row.config as { recordDir: string }).recordDir, RECORD_FILE));
});

test("GET /data/desk/feed is fenced, pages by its query, and answers a bad query 400", async () => {
  const h = await feedHome();
  const rec = recorder();
  registerDeskFeedRoute(rec, { home: h, now: () => FRIDAY });
  assert.deepEqual(rec.paths(), ["/data/desk/feed"]);
  const call = async (path: string, host?: string): Promise<{ status: number; body: { ok: boolean; items?: unknown[]; hasMore?: boolean; error?: string } }> =>
    JSON.parse(await rec.call(path, host === undefined ? {} : { host }));
  const all = await call("/data/desk/feed");
  assert.equal(all.status, 200);
  assert.equal(all.body.ok, true);
  assert.equal(all.body.items!.length, 2);
  assert.equal(all.body.hasMore, false);
  const one = await call("/data/desk/feed?limit=1");
  assert.equal(one.body.items!.length, 1);
  assert.equal(one.body.hasMore, true);
  assert.deepEqual(await call("/data/desk/feed?limit=0"), { status: 400, body: { ok: false, error: FEED_BAD_QUERY } });
  assert.deepEqual(await call("/data/desk/feed?limit=0", "evil.example.com"), { status: 403, body: { ok: false, error: "forbidden" } });
});

/* ---------- final review I2: the built list is kept while its inputs hold ---------- */

test("deskFeed builds again only when a ledger, the pictures or a pending card's turn moved", async () => {
  const h = await feedHome();
  const t = "2026-11-13T18:00:00.000Z";
  const ms = Date.parse(t);
  /* a pending pass: its card turns at its alert's PENDING_MAX_MS */
  await writeFile(join(deskDir(h), ALERTS_FILE), jsonl([
    alert("AMD", t, { id: "pd-1", pass: "pd" }), delivered("pd-1", { sent: ["imessage:p"] }), annotation("pd", ["pd-1"], "2026-11-13T18:00:10.000Z"),
  ]), { flag: "a" });
  let version = 0;
  let clock = ms + 10 * 60_000;
  const pictures: PictureLookup = { lookup: () => undefined, version: () => version };
  const feed = (): Promise<FeedItem[]> => deskFeed({ home: h, now: () => clock, pictures }).then((a) => a.items);
  const first = await feed();
  assert.equal(byId(first, "pd").pending, true);
  const same = await feed();
  assert.deepEqual(same.map((i) => i.id), first.map((i) => i.id));
  same.forEach((item, i) => assert.equal(item, first[i], "unchanged inputs: the same items, not built again"));
  clock = ms + 29 * 60_000;
  assert.equal((await feed())[0], first[0], "a later poll before the pending card turns builds nothing");

  version = 1;
  const pictured = await feed();
  assert.notEqual(pictured[0], first[0], "a new picture builds again");
  assert.equal((await feed())[0], pictured[0]);

  clock = ms + 30 * 60_000;
  const turned = await feed();
  assert.notEqual(turned[0], pictured[0], "the pending card's turn builds again");
  assert.equal(byId(turned, "pd").pending, false);
  assert.equal((await feed())[0], turned[0]);

  await writeFile(join(deskDir(h), ALERTS_FILE), jsonl([alert("QQQ", "2026-11-13T18:20:00.000Z", { id: "q1", pass: "pq" })]), { flag: "a" });
  const appended = await feed();
  assert.notEqual(appended[0], turned[0], "a changed ledger builds again");
  assert.ok(alerts(appended).some((i) => i.alerts.some((r) => r.id === "q1")));

  await writeFile(join(deskDir(h), "routines.jsonl"), jsonl([
    { t: "2026-11-13T18:25:00.000Z", kind: "report", key: "k2", routine: "r-bbbbbbbb", name: "Noon", headline: "H2", body: "B2" },
  ]), { flag: "a" });
  assert.equal((await feed()).filter((i) => i.kind === "report").length, 2, "a changed routines ledger builds again");

  /* a lookup with no version cannot say it held: every read builds */
  const bare: PictureLookup = { lookup: () => undefined };
  const a = (await deskFeed({ home: h, now: () => clock, pictures: bare })).items;
  const b = (await deskFeed({ home: h, now: () => clock, pictures: bare })).items;
  assert.notEqual(a[0], b[0]);
});

test("an absent directions.jsonl keeps the built list too", async () => {
  const h = await feedHome();
  await rm(DIRECTIONS_PATH(h));
  const a = (await deskFeed({ home: h, now: () => FRIDAY })).items;
  const b = (await deskFeed({ home: h, now: () => FRIDAY })).items;
  assert.equal(a[0], b[0]);
});

/* ---------- plan 4, task 10: news.jsonl through the route's read ---------- */

test("an absent or unreadable news.jsonl leaves the cards without sources, never a failed feed", async () => {
  const h = await home();
  await mkdir(deskDir(h), { recursive: true });
  await writeFile(join(deskDir(h), ALERTS_FILE), jsonl([newsAlert("s-a", PUSH_T, { id: "na-r" }), delivered("na-r", { sent: ["imessage:m-r"] })]));
  const NEWS_PATH = join(deskDir(h), NEWS_FILE);
  await writeFile(NEWS_PATH, jsonl(storyA()));
  const read = async (): Promise<FeedAlertItem> => byId((await deskFeed({ home: h, now: () => FRIDAY })).items, "news:s-a");

  const first = await read();
  assert.deepEqual(first.news!.sources, STORY_A_SOURCES);
  assert.equal(await read(), first, "unchanged ledgers: the build is kept");

  await writeFile(NEWS_PATH, jsonl([newsItem("ths:1", "s-a", "同花顺", "2026-11-13T19:04:20.000Z", "英伟达被查", null)]), { flag: "a" });
  assert.deepEqual((await read()).news!.sources.map((s) => s.outlet), ["Benzinga", "财联社", "富途", "同花顺"], "an append to news.jsonl builds again");

  await rm(NEWS_PATH);
  const absent = await read();
  assert.deepEqual(absent.news!.sources, []);
  assert.equal(await read(), absent, "an absent news.jsonl keeps the build");

  await mkdir(NEWS_PATH);
  const unreadable = await read();
  assert.deepEqual(unreadable.news!.sources, []);
  assert.equal(unreadable.news!.line, NVDA_LINE);
  assert.equal(await read(), unreadable, "an unreadable news.jsonl keeps the build");
});

test("a torn line and a javascript: link in news.jsonl: the line is skipped, the link dropped, the card still builds", async () => {
  const h = await home();
  await mkdir(deskDir(h), { recursive: true });
  await writeFile(join(deskDir(h), ALERTS_FILE), jsonl([newsAlert("s-a", PUSH_T, { id: "na-j" }), delivered("na-j", { sent: ["imessage:m-j"] })]));
  const script = newsItem("em:1", "s-a", "东方财富", "2026-11-13T19:04:10.000Z", "英伟达<script>", "javascript:alert(1)");
  await writeFile(join(deskDir(h), NEWS_FILE), `${jsonl(storyA())}{"t":"2026-11-13T19:05:00.000Z","kind":"item","id":"sina:1","sto\n${jsonl([script])}`);
  const card = byId((await deskFeed({ home: h, now: () => FRIDAY })).items, "news:s-a");
  assert.deepEqual(card.news!.sources, [...STORY_A_SOURCES, { outlet: "东方财富", time: "2026-11-13T19:04:10.000Z", title: "英伟达<script>" }]);
  assert.equal(card.alerts[0]!.delivery, "sent");
});

test("a promised brief's card turns at 30 minutes through the kept build", async () => {
  const h = await home();
  await mkdir(deskDir(h), { recursive: true });
  await writeFile(join(deskDir(h), ALERTS_FILE), jsonl([
    newsAlert("s-t", PUSH_T, { id: "nt-1", trigger: { text: NVDA_PROMISED } }), delivered("nt-1", { sent: ["imessage:m-t"] }),
  ]));
  const ms = Date.parse(PUSH_T);
  let clock = ms + 10 * 60_000;
  const read = async (): Promise<FeedAlertItem> => byId((await deskFeed({ home: h, now: () => clock })).items, "news:s-t");
  const young = await read();
  assert.equal(young.pending, true);
  clock = ms + 29 * 60_000;
  assert.equal(await read(), young, "before the turn: nothing built");
  clock = ms + 30 * 60_000;
  const turned = await read();
  assert.notEqual(turned, young);
  assert.equal(turned.pending, false);
});
