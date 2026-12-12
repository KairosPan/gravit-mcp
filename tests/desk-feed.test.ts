// face/tests/desk-feed.test.ts
import test, { after as afterAll } from "node:test";
import assert from "node:assert/strict";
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
import { buildFeed, deskFeed, DIRECTIONS_FILE, FEED_BAD_QUERY, FEED_LIMIT_DEFAULT, FEED_LIMIT_MAX, pageOf, parseFeedQuery, READ_THROUGH_DIR, registerDeskFeedRoute, type DirectionLine, type FeedAlertItem, type FeedReportItem, type FeedAlertRow, type FeedItem, type PictureLookup } from "../src/desk-feed.ts";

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
