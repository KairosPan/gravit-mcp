// face/tests/follow-wire.test.ts
/** The server's real answers through the page's views (plan 3's final review, "the wire"): the real `follow_propose`
 * result over a real store, lifted by the page (host/kinds.js `followLift`) and read against the real follows read
 * (src/follow-routes.ts `followsStatus`) by host/follow-view.js `followCardOf` - two cards for one name, the first
 * confirmed and the second Replaced (I1) -; the real news status (src/news-step.ts `newsStatusOf` over
 * src/news-names.ts `buildNewsNames`) and the same read through `followingViewOf`; and the real Feed (src/desk-feed.ts
 * `buildFeed`) of a story held for quiet hours and brought by the catch-up, through host/desk-feed-view.js `cardOf` (I3).
 * The views' own tests hand them fixtures; this one hands them the server's shapes. The harness home sits INSIDE the
 * repository, under tests/tmp/follow-wire-<pid>/. Nothing here reaches a Market, an Account, a model or a memory home. */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFeed } from "../src/desk-feed.ts";
import type { DeskToolDefinition } from "../src/desk-tools.ts";
import { followsStatus } from "../src/follow-routes.ts";
import { followToolDefinitions } from "../src/follow-tools.ts";
import { followOps, IMPLIED_NEWS_RULE } from "../src/follows.ts";
import { buildNewsNames } from "../src/news-names.ts";
import { newsStatusOf } from "../src/news-step.ts";
import { followLift } from "../client/js/host/kinds.js";
import { followCardOf, followCountOf, followingViewOf } from "../client/js/host/follow-view.js";
import { cardOf } from "../client/js/host/desk-feed-view.js";

const TEST_DIR = join(dirname(fileURLToPath(import.meta.url)), "tmp", `follow-wire-${process.pid}`);
before(async () => {
  await rm(TEST_DIR, { recursive: true, force: true });
  await mkdir(TEST_DIR, { recursive: true });
});
after(() => rm(TEST_DIR, { recursive: true, force: true }));

const NOW = Date.parse("2026-12-06T12:00:00.000Z");
const exec = { signal: new AbortController().signal };
/** A Market that lists 腾讯控股 on Hong Kong's list, as the tool asks it. */
const HK = { venue: "hk", symbol: "00700", market: { name: "腾讯控股", price: 512.5 } };
const listing = {
  explore: async () => ({ status: 404, body: "not found" }),
  quotes: async (query: string) => (query === "pairs=hk%7C00700" ? { status: 200, body: JSON.stringify({ ok: true, quotes: [HK] }) } : { status: 404, body: "not found" }),
};

test("the real proposal, the real read and the real status, through the page's views", async () => {
  const home = join(TEST_DIR, "1");
  const ops = followOps({ home, now: () => NOW, log: () => {} });
  const tools = followToolDefinitions({ propose: (input) => ops.propose(input) }, { home, operatorTurn: () => true, hasSecret: () => false, listing, now: () => NOW });
  const propose = tools.find((d) => d.name === "follow_propose") as DeskToolDefinition;
  /* the tool's answer, as the model is given it: its JSON text (src/follow-tools.ts `asJson`) */
  const run = async (args: Record<string, unknown>): Promise<Record<string, unknown>> => (await propose.execute(args, exec)) as Record<string, unknown>;
  const lifted = (answer: Record<string, unknown>, callId: string) => followLift("follow_propose", {}, JSON.stringify(answer), false, callId)!;
  const readNow = async () => ({ ok: true, ...(await followsStatus(home, NOW)) });

  const openai = await run({ name: "OpenAI", kind: "company", listing: "unlisted", names: ["OpenAI", "奥特曼"] });
  const again = await run({ name: "OpenAI", kind: "company", listing: "unlisted", names: ["OpenAI", "ChatGPT"] });
  const tencent = await run({ name: "腾讯", kind: "company", listing: "HK", symbol: "700", names: ["腾讯", "Tencent"] });
  const cards = [lifted(openai, "c1"), lifted(again, "c2"), lifted(tencent, "c3")];
  let read = await readNow();
  const pending = cards.map((c) => followCardOf(c, read));
  assert.deepEqual(pending.map((c) => [c.chip, c.keys, c.kindLine]), [["new", true, "company · unlisted"], ["new", true, "company · unlisted"], ["new", true, "company · HK 00700"]]);
  assert.deepEqual(pending[2]!.names, ["腾讯", "Tencent", "腾讯控股"], "the Market's name joined, as stored");

  /* the first card for OpenAI confirmed: the second reads Replaced, keys gone; Tencent confirmed too */
  await ops.confirm(openai.proposal as string);
  await ops.confirm(tencent.proposal as string);
  read = await readNow();
  assert.deepEqual(cards.map((c) => [followCardOf(c, read).chip, followCardOf(c, read).keys]), [["followed", false], ["replaced", false], ["followed", false]]);
  assert.equal(followCountOf(read), 2);

  /* the step's real status over the store's follows, through the Following list */
  const names = buildNewsNames({ rule: IMPLIED_NEWS_RULE, book: { holdings: [], levels: [] }, follows: read.follows, accountSymbols: [], marketNames: {} });
  const status = newsStatusOf({ rule: IMPLIED_NEWS_RULE, names, last: new Map(), bus: "ok", sources: [{ id: "cls", state: "ok" }, { id: "benzinga", state: "off", reason: "no key" }] });
  const view = followingViewOf(read, { ...status, follows: "ok", holdings: "ok" }, {}, new Date(NOW).toISOString())!;
  assert.deepEqual(view.rows.map((r: { label: string; kind: string; names: string[]; stop: boolean }) => [r.label, r.kind, r.names.join(" · "), r.stop]), [
    ["OpenAI", "unlisted", "OpenAI · 奥特曼", true],
    ["腾讯", "HK", "腾讯 · Tencent · 腾讯控股 · 00700.HK · 0700.HK", true],
  ]);
  assert.equal(view.sources?.line, "1 ok · 1 off");
  assert.deepEqual(view.market, { on: false, last: null });
});

test("the real Feed of a story held for quiet hours and brought by the catch-up, through the page's card", () => {
  const t = "2026-12-05T03:05:00.000Z";
  const push = {
    t, kind: "alert", id: "nh-1", pass: "nh-p", date: "2026-12-04", key: "news:s-hk", market: "us", symbol: "腾讯", label: "news",
    trigger: { type: "news", story: "s-hk", items: ["futu:1"], category: "财报与指引", certainty: "公司公告", about: "f_0a1b2c3d", decision: "push", judged: true, label: "腾讯", line: "腾讯发布季度财报", text: "腾讯 · 财报与指引 · 公司公告\n腾讯发布季度财报" },
    quote: null, holding: null, plan: null, source: { file: "desk/rules.yml", index: 0 }, decision: "suppressed", suppressed: "quiet", annotate: false,
  };
  const catchUp = { t: "2026-12-05T12:30:00.000Z", kind: "catch-up", id: "c-1", alerts: ["nh-1"], stories: ["s-hk"], delivery: { sent: ["imessage:m-c"] } };
  /* the news card's delivery words, from the real item */
  const went = (news: unknown[]): unknown => {
    const card = cardOf(buildFeed({ records: [push], fetches: [], news, now: Date.parse("2026-12-05T13:00:00.000Z") })[0]!);
    return "went" in card ? card.went : undefined;
  };
  assert.deepEqual(went([catchUp]), [{ text: "Sent in the catch-up", tone: "dim" }]);
  assert.deepEqual(went([]), [{ text: "Held back: quiet hours", tone: "held" }], "before the catch-up");
});
