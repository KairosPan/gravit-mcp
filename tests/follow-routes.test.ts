// face/tests/follow-routes.test.ts
/** The follows' routes (src/follow-routes.ts): the read - each follow with its key and its last story sent within 30
 * days of news.jsonl (one held for the night counted once a catch-up that went delivered it), the proposals newest
 * first, a pending one past seven days shown expired, a waiting change's or removal's follow named -, the card's two
 * answers (a stop's included) and the list's Stop with their ledger lines, one card confirmed in
 * two windows while a proposal races them, every refusal by its status without echoing what was sent, the fence on
 * every route, and a store cut short that the read reports and every act answers 503, the file left as it was. Ids are
 * the store's own answers, never typed. Each case's harness home sits INSIDE the repository, under
 * tests/tmp/follow-routes-<pid>/, and is removed afterwards. Nothing here reaches a Market, an Account, a model or a
 * memory home. */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { withFileLock } from "@deepseek-ai/dsh-atomic-write";
import { deskDir, readRecords } from "../src/desk.ts";
import { followsStatus, registerFollowRoutes, type FollowProposalView, type FollowView } from "../src/follow-routes.ts";
import {
  FollowError, followOps, FOLLOWS_FILE, FOLLOWS_LEDGER, FOLLOWS_MAX, isFollowId, isFollowProposalId, loadFollows,
  type Follow, type FollowOps, type FollowProposal, type FollowVersion,
} from "../src/follows.ts";
import { NEWS_FILE, type NewsDecision, type NewsRecord } from "../src/news-ledger.ts";
import type { Origin } from "../src/routines.ts";
import { recorder, type RouteCall, type RouteRecorder } from "./route-recorder.ts";

/* ---------- fixtures, inside the repository ---------- */

const TEST_DIR = join(dirname(fileURLToPath(import.meta.url)), "tmp", `follow-routes-${process.pid}`);
before(async () => {
  await rm(TEST_DIR, { recursive: true, force: true });
  await mkdir(TEST_DIR, { recursive: true });
});
after(() => rm(TEST_DIR, { recursive: true, force: true }));

let made = 0;
/** A fresh harness home, with no desk directory yet. */
const freshHome = (): string => join(TEST_DIR, String(++made));

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-05T15:00:00.000Z");
const WEB: Origin = { kind: "web" };
const iso = (ms: number): string => new Date(ms).toISOString();
const quiet = (): void => {};
const PATHS = ["/data/desk/follows", "/data/desk/follows/confirm", "/data/desk/follows/dismiss", "/data/desk/follows/remove"];
const [READ, CONFIRM, DISMISS, REMOVE] = PATHS as [string, string, string, string];

const OPENAI: FollowVersion = { name: "OpenAI", kind: "company", listing: "unlisted", names: ["OpenAI", "奥特曼", "Sam Altman", "ChatGPT"] };
const NVDA: FollowVersion = { name: "NVIDIA", kind: "share", listing: "US", symbol: "NVDA", names: ["英伟达", "Nvidia"] };
const TENCENT: FollowVersion = { name: "Tencent", kind: "share", listing: "HK", symbol: "00700", names: ["腾讯", "Tencent"] };
const ANTHROPIC: FollowVersion = { name: "Anthropic", kind: "company", listing: "unlisted", names: ["Anthropic", "Claude"] };

/** A clock one minute later at every read: each act of the store is timed apart. */
function ticking(start: number): () => number {
  let at = start;
  return () => (at += 60_000);
}

/** The store's acts in `home` on the clock `now`. */
const opsAt = (home: string, now: () => number): FollowOps => followOps({ home, now, log: quiet });

/** `version` proposed and confirmed in `ops`: the follow it made and its proposal, as the store answered them. */
async function follow(ops: FollowOps, version: FollowVersion): Promise<{ follow: Follow; proposal: FollowProposal }> {
  const p = await ops.propose({ ...version, origin: WEB });
  return ops.confirm(p.id);
}

/** The store's path in `home`. */
const storePath = (home: string): string => join(deskDir(home), FOLLOWS_FILE);

/** The store, which must load. */
async function store(home: string) {
  const load = await loadFollows(home);
  assert.ok(load.ok, load.ok ? "" : load.error);
  return load.store;
}

/** The ledger's lines in order, each without its time. */
async function ledger(home: string): Promise<Record<string, unknown>[]> {
  const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
  return (await readRecords(home, FOLLOWS_LEDGER, isObject)).records.map(({ t: _t, ...rest }) => rest);
}

/** The store file's bytes and the ledger's lines: what a refused act must leave as they were. */
const snapshot = async (home: string): Promise<{ file: string; lines: Record<string, unknown>[] }> =>
  ({ file: await readFile(storePath(home), "utf8"), lines: await ledger(home) });

type Answer = { status: number; body: Record<string, unknown> };
/** One request through `rec`: a POST of `json` when there is one, else a GET; `options` on top. */
const call = async (rec: RouteRecorder, path: string, json?: unknown, options: RouteCall = {}): Promise<Answer> =>
  JSON.parse(await rec.call(path, { ...(json === undefined ? {} : { method: "POST", json }), ...options })) as Answer;

/** The routes over `ops` in `home`, read at `now`. */
function routes(ops: FollowOps, home: string, now: () => number = () => T0): RouteRecorder {
  const rec = recorder();
  registerFollowRoutes(rec, { ops, home, now });
  return rec;
}

/**
 * Starts `acts` while the test itself holds the store's file lock, checks that none has settled - each is in flight and
 * waits on the lock -, then lets them race for it, and answers how each settled (tests/follows.test.ts' `atOnce`).
 */
async function atOnce(home: string, acts: () => Promise<unknown>[]): Promise<PromiseSettledResult<unknown>[]> {
  await mkdir(deskDir(home), { recursive: true });
  let finished = 0;
  const held = await withFileLock(storePath(home), async () => {
    const all = Promise.allSettled(acts().map((p) => p.finally(() => { finished += 1; })));
    await sleep(150);
    assert.equal(finished, 0, "every act waits on the lock the test holds");
    return { all }; // wrapped, so the lock is released before the acts are awaited
  });
  return held.all;
}

/** A settled act's value, which must have been fulfilled. */
function valueOf<T>(settled: PromiseSettledResult<unknown> | undefined): T {
  assert.ok(settled !== undefined && settled.status === "fulfilled", settled?.status === "rejected" ? String(settled.reason) : "no act");
  return settled.value as T;
}

/* news.jsonl's records, as the news step writes them */
const storyRecord = (id: string, t: string, about: string, line: string): NewsRecord => ({
  t, kind: "story", id, about, label: about, category: "其他重大", certainty: "媒体报道", line, firstItem: `${id}-1`,
});
const itemRecord = (id: string, t: string, decision: NewsDecision, more: { story?: string; of?: string; fact?: string; reason?: string } = {}): NewsRecord => ({
  t, kind: "item", id, source: "cls", outlet: "财联社", time: t, seenAt: t, title: `headline ${id}`, url: null, titleKey: `key ${id}`,
  matches: [], decision, ...more,
});
const catchUpRecord = (id: string, t: string, stories: string[], more: { delivery?: { sent: string[] } | { undelivered: string }; dropped?: "off" | "muted" }): NewsRecord => ({
  t, kind: "catch-up", id, alerts: [`a-${id}`], stories, ...more,
});
/** `records` written as `news.jsonl` in `home`. */
async function writeNews(home: string, records: readonly NewsRecord[]): Promise<void> {
  await mkdir(deskDir(home), { recursive: true });
  await writeFile(join(deskDir(home), NEWS_FILE), records.map((r) => `${JSON.stringify(r)}\n`).join(""));
}

/* ---------- the fence ---------- */

test("registers the read and the three acts, each behind the fence", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0));
  const { follow: f } = await follow(ops, NVDA);
  const waiting = await ops.propose({ ...OPENAI, origin: WEB });
  const rec = routes(ops, home);
  assert.deepEqual(rec.paths(), PATHS);
  const before = await snapshot(home);

  const forbidden = { status: 403, body: { ok: false, error: "forbidden" } };
  const outside: [string, RouteCall][] = [
    ["a Host not this face's", { host: "evil.example.com" }],
    ["an empty Host", { host: "" }],
    ["a cross-site page", { headers: { "sec-fetch-site": "cross-site" } }],
    ["another origin", { headers: { origin: "http://evil.example.com" } }],
    ["an origin on another port", { headers: { origin: "http://127.0.0.1:4000" } }],
  ];
  const bodies: Record<string, Record<string, unknown>> = { [CONFIRM]: { proposal: waiting.id }, [DISMISS]: { proposal: waiting.id }, [REMOVE]: { id: f.id } };
  for (const [why, options] of outside) {
    assert.deepEqual(await call(rec, READ, undefined, options), forbidden, `the read, ${why}`);
    for (const path of [CONFIRM, DISMISS, REMOVE]) assert.deepEqual(await call(rec, path, bodies[path], options), forbidden, `${path}, ${why}`);
  }
  for (const path of [CONFIRM, DISMISS, REMOVE]) {
    const body = JSON.stringify(bodies[path]);
    assert.deepEqual(await call(rec, path, undefined, { method: "GET" }), { status: 405, body: { ok: false, error: "POST only" } }, `${path}, a GET`);
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"]) {
      assert.deepEqual(await call(rec, path, undefined, { method: "POST", body, headers: { "content-type": type } }),
        { status: 415, body: { ok: false, error: "application/json only" } }, `${path}, ${type}`);
    }
    assert.deepEqual(await call(rec, path, undefined, { method: "POST", body }), { status: 415, body: { ok: false, error: "application/json only" } }, `${path}, no type`);
  }
  assert.deepEqual(await snapshot(home), before, "no refused request wrote the store or its ledger");
  assert.equal((await store(home)).proposals.find((p) => p.id === waiting.id)?.state, "pending");

  /* the page's own request passes: its origin is the face's */
  const page = { headers: { origin: "http://127.0.0.1:3090", "sec-fetch-site": "same-origin" } };
  assert.equal((await call(rec, READ, undefined, page)).status, 200);
  const confirmed = await call(rec, CONFIRM, { proposal: waiting.id }, page);
  assert.equal(confirmed.status, 200);
  assert.equal((confirmed.body.follow as Follow).name, "OpenAI");
});

/* ---------- the read ---------- */

test("the read: each follow with its key and its last pushed story; proposals newest first", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - 2 * DAY));
  const openai = await follow(ops, OPENAI);
  const nvda = await follow(ops, NVDA);
  const tencent = await follow(ops, TENCENT);
  const waiting = await ops.propose({ ...ANTHROPIC, origin: WEB });

  const OPENAI_AT = "2026-12-04T02:14:00.000Z"; // 12-03 21:14 ET
  const NVDA_AT = "2026-11-20T19:02:00.000Z"; // 11-20 14:02 ET
  const NVDA_UPDATE_AT = "2026-11-20T20:30:00.000Z";
  const OLD_AT = iso(T0 - 31 * DAY);
  await writeNews(home, [
    storyRecord("s-old", OLD_AT, tencent.follow.id, "三十一天前的消息"),
    itemRecord("s-old-1", OLD_AT, "push", { story: "s-old" }),
    storyRecord("s-nvda", NVDA_AT, "NVDA", "SEC 调查聚焦会计处理"),
    itemRecord("s-nvda-1", NVDA_AT, "push", { story: "s-nvda" }),
    itemRecord("s-nvda-2", NVDA_UPDATE_AT, "update", { story: "s-nvda", fact: "公司回应：配合调查" }),
    /* an update held and never sent says nothing */
    itemRecord("s-nvda-3", "2026-11-21T15:00:00.000Z", "held", { story: "s-nvda", fact: "未发出的更新", reason: "quiet" }),
    storyRecord("s-openai", OPENAI_AT, openai.follow.id, "营收低于内部目标"),
    itemRecord("s-openai-1", OPENAI_AT, "push", { story: "s-openai" }),
    itemRecord("s-openai-2", "2026-12-04T02:20:00.000Z", "dup", { of: "s-openai-1" }),
    /* a newer story held and never sent: the follow's last is still the one pushed */
    storyRecord("s-held", iso(T0 - 3_600_000), openai.follow.id, "被静默时段扣下的消息"),
    itemRecord("s-held-1", iso(T0 - 3_600_000), "held", { story: "s-held", reason: "quiet" }),
    /* the market's story is no follow's */
    storyRecord("s-market", iso(T0 - DAY), "market", "大盘下跌"),
    itemRecord("s-market-1", iso(T0 - DAY), "push", { story: "s-market" }),
  ]);

  const read = await call(routes(ops, home), READ);
  assert.equal(read.status, 200);
  const held = await store(home);
  assert.deepEqual(read.body, {
    ok: true,
    load: { ok: true },
    follows: [
      { ...held.follows[0], key: openai.follow.id, last: { t: OPENAI_AT, line: "营收低于内部目标" } },
      { ...held.follows[1], key: "NVDA", last: { t: NVDA_UPDATE_AT, line: "公司回应：配合调查" } },
      { ...held.follows[2], key: tencent.follow.id },
    ],
    proposals: [...held.proposals].reverse(),
  });
  const follows = read.body.follows as { id: string; key: string }[];
  assert.deepEqual(follows.map((f) => f.id), [openai.follow.id, nvda.follow.id, tencent.follow.id], "in the store's order");
  assert.ok(isFollowId(follows[0]!.key) && isFollowId(follows[2]!.key), "an unlisted and a Hong Kong follow are keyed by their ids");
  assert.equal(Object.hasOwn(follows[2]!, "last"), false, "a story of 31 days ago gives no last, absent");
  assert.deepEqual((read.body.proposals as { id: string }[]).map((p) => p.id), [waiting.id, tencent.proposal.id, nvda.proposal.id, openai.proposal.id]);

  /* the window's edge: a story exactly 30 days old still counts */
  const atEdge = await followsStatus(home, Date.parse(OLD_AT) + 30 * DAY);
  assert.deepEqual(atEdge.follows[2]!.last, { t: OLD_AT, line: "三十一天前的消息" });

  /* two proposals of one instant: the later in the store first */
  const same = freshHome();
  const still = opsAt(same, () => T0);
  const first = await still.propose({ ...OPENAI, origin: WEB });
  const second = await still.propose({ ...ANTHROPIC, origin: WEB });
  assert.deepEqual(((await call(routes(still, same), READ)).body.proposals as { id: string }[]).map((p) => p.id), [second.id, first.id]);
});

test("a follow whose only story was held for the night and caught up shows it as last; one whose catch-up did not go shows none", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - 2 * DAY));
  const tencent = await follow(ops, TENCENT);
  const openai = await follow(ops, OPENAI);
  /* 22:05 ET, Hong Kong's morning: held by the quiet hours, then delivered in the 07:30 ET catch-up */
  const NIGHT = "2026-12-05T03:05:00.000Z";
  const MORNING = "2026-12-05T12:30:00.000Z";
  await writeNews(home, [
    storyRecord("s-hk", NIGHT, tencent.follow.id, "腾讯发布季度财报"),
    itemRecord("s-hk-1", NIGHT, "held", { story: "s-hk", reason: "quiet" }),
    storyRecord("s-us", NIGHT, openai.follow.id, "夜里的 OpenAI 消息"),
    itemRecord("s-us-1", NIGHT, "held", { story: "s-us", reason: "quiet" }),
    catchUpRecord("c-went", MORNING, ["s-hk"], { delivery: { sent: ["telegram:7"] } }),
    catchUpRecord("c-failed", MORNING, ["s-us"], { delivery: { undelivered: "send failed: timeout" } }),
  ]);
  const follows = (await call(routes(ops, home), READ)).body.follows as FollowView[];
  assert.deepEqual(follows.map((f) => [f.id, f.last]), [
    [tencent.follow.id, { t: NIGHT, line: "腾讯发布季度财报" }],
    [openai.follow.id, undefined],
  ]);
  assert.equal(Object.hasOwn(follows[1]!, "last"), false);
});

test("an unreadable news.jsonl leaves every last out, and the read still answers; an empty home reads empty", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - DAY));
  const { follow: f } = await follow(ops, OPENAI);
  await mkdir(join(deskDir(home), NEWS_FILE), { recursive: true }); // a directory where the ledger should be: EISDIR
  const read = await call(routes(ops, home), READ);
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.load, { ok: true });
  assert.deepEqual(read.body.follows, [{ ...f, key: f.id }]);

  const bare = freshHome();
  assert.deepEqual(await call(routes(opsAt(bare, () => T0), bare), READ), { status: 200, body: { ok: true, load: { ok: true }, follows: [], proposals: [] } });
});

test("news.jsonl is parsed again only when its size or mtime moved: an unchanged file is read once, an append is seen, an unreadable one as before", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - 2 * DAY));
  const { follow: f } = await follow(ops, OPENAI);
  const path = join(deskDir(home), NEWS_FILE);
  const FIRST = "2026-12-04T02:14:00.000Z";
  await writeNews(home, [storyRecord("s-a", FIRST, f.id, "第一条消息"), itemRecord("s-a-1", FIRST, "push", { story: "s-a" })]);
  const mtime = 1_764_000_000;
  await utimes(path, mtime, mtime);
  const lastOf = async (): Promise<FollowView["last"]> => ((await call(routes(ops, home), READ)).body.follows as FollowView[])[0]!.last;
  assert.deepEqual(await lastOf(), { t: FIRST, line: "第一条消息" });

  /* another line of the same length, the mtime put back: the file is not parsed again, the last read stands */
  const text = await readFile(path, "utf8");
  const swapped = text.replace("第一条消息", "改过的消息");
  assert.equal(Buffer.byteLength(swapped), Buffer.byteLength(text), "the same size");
  await writeFile(path, swapped);
  await utimes(path, mtime, mtime);
  assert.deepEqual(await lastOf(), { t: FIRST, line: "第一条消息" }, "an unchanged size and mtime: no second parse");

  /* an append moves the size: it is read */
  const SECOND = "2026-12-05T02:00:00.000Z";
  await writeFile(path, [storyRecord("s-b", SECOND, f.id, "第二条消息"), itemRecord("s-b-1", SECOND, "push", { story: "s-b" })].map((r) => `${JSON.stringify(r)}\n`).join(""), { flag: "a" });
  assert.deepEqual(await lastOf(), { t: SECOND, line: "第二条消息" }, "an append is seen");

  /* unreadable: every last left out, the read still answering, as before the cache */
  await rm(path);
  await mkdir(path);
  const read = await call(routes(ops, home), READ);
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.follows, [{ ...f, key: f.id }]);
  /* readable again: read afresh */
  await rm(path, { recursive: true });
  await writeNews(home, [storyRecord("s-c", SECOND, f.id, "第三条消息"), itemRecord("s-c-1", SECOND, "push", { story: "s-c" })]);
  assert.deepEqual(await lastOf(), { t: SECOND, line: "第三条消息" });
});

test("the fold of news.jsonl is kept with its parse for a minute: a story leaving the 30 days drops off within it, an append is seen at once", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - 2 * DAY));
  const { follow: f } = await follow(ops, OPENAI);
  const EDGE = iso(T0 - 30 * DAY); // exactly 30 days old at T0
  await writeNews(home, [storyRecord("s-a", EDGE, f.id, "第一条消息"), itemRecord("s-a-1", EDGE, "push", { story: "s-a" })]);
  const lastAt = async (now: number): Promise<FollowView["last"]> => (await followsStatus(home, now)).follows[0]!.last;
  assert.deepEqual(await lastAt(T0), { t: EDGE, line: "第一条消息" });
  /* 30 s on, the story is past the 30 days, but the file has not moved: the fold made at T0 still answers */
  assert.deepEqual(await lastAt(T0 + 30_000), { t: EDGE, line: "第一条消息" }, "folded once for that parse within the minute");
  /* a minute after the fold, folded again: the story is gone */
  assert.equal(await lastAt(T0 + 60_000), undefined);
  /* an append is a new parse, folded at once */
  const NEW = iso(T0);
  await writeFile(join(deskDir(home), NEWS_FILE), [storyRecord("s-b", NEW, f.id, "第二条消息"), itemRecord("s-b-1", NEW, "push", { story: "s-b" })].map((r) => `${JSON.stringify(r)}\n`).join(""), { flag: "a" });
  assert.deepEqual(await lastAt(T0 + 61_000), { t: NEW, line: "第二条消息" });
});

test("a pending proposal past 7 days reads expired", async () => {
  const home = freshHome();
  const ops = opsAt(home, () => T0);
  const p = await ops.propose({ ...OPENAI, origin: WEB });
  const before = await snapshot(home);
  for (const [at, state] of [[T0 + 7 * DAY, "pending"], [T0 + 7 * DAY + 1, "expired"]] as const) {
    const read = await call(routes(ops, home, () => at), READ);
    assert.deepEqual(read.body.proposals, [{ ...p, state }], `at ${iso(at)}`);
  }
  assert.deepEqual(await snapshot(home), before, "the read writes nothing: the store still holds it pending");

  /* an act at that time sweeps first and refuses it as expired, writing nothing */
  const later = routes(opsAt(home, () => T0 + 8 * DAY), home, () => T0 + 8 * DAY);
  assert.deepEqual(await call(later, CONFIRM, { proposal: p.id }), { status: 400, body: { ok: false, error: `Proposal ${p.id} has expired.` } });
  assert.deepEqual(await snapshot(home), before);
  assert.deepEqual(((await call(later, READ)).body.proposals as FollowProposal[]).map((x) => x.state), ["expired"]);
});

test("a waiting removal names the follow it stops", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - DAY));
  const { follow: f, proposal: made } = await follow(ops, OPENAI);
  const change = await ops.propose({ ...OPENAI, name: "OpenAI Inc", replaces: f.id, origin: WEB });
  const removal = await ops.propose({ replaces: f.id, remove: true, origin: WEB });
  const rec = routes(ops, home);

  const waiting = (await call(rec, READ)).body.proposals as FollowProposal[];
  assert.deepEqual(waiting, [
    { ...removal, replacesName: "OpenAI" },
    { ...change, replacesName: "OpenAI" },
    made,
  ]);

  /* settled, neither names it: the change confirmed, the removal superseded by it */
  assert.equal((await call(rec, CONFIRM, { proposal: change.id })).status, 200);
  const settled = (await call(rec, READ)).body.proposals as (FollowProposal & { replacesName?: string })[];
  assert.deepEqual(settled.map((p) => [p.id, p.state, p.replacesName]), [
    [removal.id, "superseded", undefined],
    [change.id, "confirmed", undefined],
    [made.id, "confirmed", undefined],
  ]);
  assert.ok(settled.every((p) => !Object.hasOwn(p, "replacesName")), "absent, never undefined");
});

/* ---------- the card's two answers and the list's Stop ---------- */

test("confirm adds the follow and answers it with its proposal; a second confirm answers the same", async () => {
  const home = freshHome();
  const ops = opsAt(home, () => T0);
  const p = await ops.propose({ ...OPENAI, origin: WEB });
  const one = routes(ops, home);
  const two = routes(opsAt(home, () => T0 + 1_000), home);

  /* Review Focus 1: the card confirmed in two windows at once while gravit proposes another */
  const settled = await atOnce(home, () => [
    call(one, CONFIRM, { proposal: p.id }),
    call(two, CONFIRM, { proposal: p.id }),
    ops.propose({ ...ANTHROPIC, origin: WEB }),
  ]);
  const a = valueOf<Answer>(settled[0]);
  const b = valueOf<Answer>(settled[1]);
  const racing = valueOf<FollowProposal>(settled[2]);
  assert.equal(a.status, 200);
  assert.deepEqual(b, a, "the second window's answer is the first's");
  assert.deepEqual(Object.keys(a.body).sort(), ["follow", "ok", "proposal"]);
  const { follow: f, proposal } = a.body as { follow: Follow; proposal: FollowProposal };
  assert.ok(isFollowId(f.id), f.id);
  assert.deepEqual([f.name, f.listing, f.proposal], ["OpenAI", "unlisted", p.id]);
  assert.deepEqual([proposal.id, proposal.state, proposal.follow], [p.id, "confirmed", f.id]);

  const held = await store(home);
  assert.deepEqual(held.follows, [f], "one follow, the store whole");
  assert.deepEqual(held.proposals.map((x) => [x.id, x.state]), [[p.id, "confirmed"], [racing.id, "pending"]]);
  assert.equal((await ledger(home)).filter((l) => l.kind === "confirmed").length, 1, "one confirmed line");
  assert.deepEqual(await call(one, CONFIRM, { proposal: p.id }), a, "and a third, later, answers the same");
  assert.deepEqual((await call(two, READ)).body.follows, [{ ...f, key: f.id }]);
});

test("a stop confirmed on its card answers the follow it stopped; a second confirm answers the same; the read holds neither", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - DAY));
  const { follow: f } = await follow(ops, OPENAI);
  const stop = await ops.propose({ replaces: f.id, remove: true, origin: WEB });
  const rec = routes(ops, home);

  const confirmed = await call(rec, CONFIRM, { proposal: stop.id });
  assert.equal(confirmed.status, 200);
  const { follow: stopped, proposal } = confirmed.body as { follow: Follow; proposal: FollowProposal };
  assert.equal(typeof proposal.settledAt, "string");
  assert.deepEqual(proposal, { ...stop, state: "confirmed", settledAt: proposal.settledAt, follow: f.id });
  assert.equal(proposal.remove, true);
  assert.deepEqual(stopped, { ...f, proposal: stop.id, origin: stop.origin, confirmedAt: proposal.settledAt }, "its own id, the stop's proposal and time");
  assert.deepEqual(await call(rec, CONFIRM, { proposal: stop.id }), confirmed, "a second confirm, which finds it gone, answers the same");
  assert.deepEqual((await ledger(home)).filter((l) => l.kind === "confirmed").at(-1), { kind: "confirmed", proposal: stop.id, follow: f.id, sha256: f.sha256, remove: true });

  const read = (await call(rec, READ)).body;
  assert.deepEqual(read.follows, []);
  const shown = (read.proposals as FollowProposalView[]).find((p) => p.id === stop.id);
  assert.deepEqual(shown, proposal);
  assert.equal(Object.hasOwn(shown!, "replacesName"), false, "the follow it stopped is no longer held");
});

test("dismiss, then remove: each answers and writes its line", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - DAY));
  const { follow: f } = await follow(ops, NVDA);
  const p = await ops.propose({ ...OPENAI, origin: WEB });
  const rec = routes(ops, home);

  const dismissed = await call(rec, DISMISS, { proposal: p.id });
  assert.equal(dismissed.status, 200);
  assert.deepEqual(Object.keys(dismissed.body).sort(), ["ok", "proposal"]);
  const answered = dismissed.body.proposal as FollowProposal;
  assert.equal(typeof answered.settledAt, "string");
  assert.deepEqual(answered, { ...p, state: "dismissed", settledAt: answered.settledAt });
  assert.deepEqual(await call(rec, DISMISS, { proposal: p.id }), dismissed, "a second dismiss answers the same");
  assert.deepEqual((await ledger(home)).at(-1), { kind: "dismissed", proposal: p.id });
  assert.deepEqual((await store(home)).follows, [f], "a dismissal adds nothing");

  const removed = await call(rec, REMOVE, { id: f.id });
  assert.deepEqual(removed, { status: 200, body: { ok: true, follow: f } });
  assert.deepEqual((await store(home)).follows, []);
  assert.deepEqual((await ledger(home)).at(-1), { kind: "removed", follow: f.id });
  assert.deepEqual(await call(rec, REMOVE, { id: f.id }), { status: 404, body: { ok: false, error: `No follow ${f.id}.` } });
  assert.deepEqual((await call(rec, READ)).body.follows, []);
});

test("remove supersedes a waiting card", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - DAY));
  const { follow: f, proposal: made } = await follow(ops, OPENAI);
  const change = await ops.propose({ ...OPENAI, names: ["OpenAI", "ChatGPT"], replaces: f.id, origin: WEB });
  const removal = await ops.propose({ replaces: f.id, remove: true, origin: WEB });
  const other = await ops.propose({ ...ANTHROPIC, origin: WEB });
  const rec = routes(ops, home);

  assert.deepEqual(await call(rec, REMOVE, { id: f.id }), { status: 200, body: { ok: true, follow: f } });
  const read = (await call(rec, READ)).body.proposals as (FollowProposal & { replacesName?: string })[];
  assert.deepEqual(read.map((p) => [p.id, p.state, p.replacesName]), [
    [other.id, "pending", undefined],
    [removal.id, "superseded", undefined],
    [change.id, "superseded", undefined],
    [made.id, "confirmed", undefined],
  ]);
  assert.deepEqual((await ledger(home)).slice(-3), [
    { kind: "removed", follow: f.id },
    { kind: "superseded", proposal: change.id },
    { kind: "superseded", proposal: removal.id },
  ]);
  assert.deepEqual(await call(rec, CONFIRM, { proposal: change.id }),
    { status: 400, body: { ok: false, error: `Proposal ${change.id} is superseded, not pending.` } });
  assert.deepEqual((await store(home)).follows, [], "the superseded change brings nothing back");
});

test("two cards for one name: the first confirmed supersedes the second, whose answers are 400 in the store's words (the final review's I1)", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - DAY));
  const a = await ops.propose({ ...OPENAI, origin: WEB });
  const b = await ops.propose({ ...OPENAI, names: ["OpenAI", "ChatGPT"], origin: WEB });
  const rec = routes(ops, home);
  assert.equal((await call(rec, CONFIRM, { proposal: a.id })).status, 200);
  const read = (await call(rec, READ)).body.proposals as FollowProposal[];
  assert.deepEqual(read.map((p) => [p.id, p.state]), [[b.id, "superseded"], [a.id, "confirmed"]], "the second card reads Replaced at the next read");
  const words = { status: 400, body: { ok: false, error: `Proposal ${b.id} is superseded, not pending.` } };
  assert.deepEqual(await call(rec, CONFIRM, { proposal: b.id }), words);
  assert.deepEqual(await call(rec, DISMISS, { proposal: b.id }), words);
  assert.equal((await store(home)).follows.length, 1);
});

/* ---------- refusals ---------- */

test("refusals: a bad id or proposal 400 without echoing it, unknown 404, the forty-first 409 limit, an expired one 400, an unreadable store 503 and the file left as it was", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - DAY));
  const { follow: f } = await follow(ops, OPENAI);
  const p = await ops.propose({ ...ANTHROPIC, origin: WEB });
  /* ids of another store's: real, and unknown in this one */
  const elsewhere = freshHome();
  const stranger = await follow(opsAt(elsewhere, ticking(T0 - DAY)), NVDA);
  const rec = routes(ops, home);
  const before = await snapshot(home);

  /* a value that is not an id: a fixed 400 that never echoes it */
  const notProposals = [
    {}, { proposal: 7 }, { proposal: null }, { proposal: "" }, { proposal: p.id.toUpperCase() }, { proposal: `${p.id}0` },
    { proposal: p.id.slice(0, -1) }, { proposal: ` ${p.id}` }, { proposal: `${p.id}/../x` }, { proposal: f.id }, { proposal: [p.id] }, { id: p.id },
  ];
  for (const path of [CONFIRM, DISMISS]) {
    for (const body of notProposals) {
      assert.deepEqual(await call(rec, path, body), { status: 400, body: { ok: false, error: "proposal must be a follow proposal's id" } }, `${path} ${JSON.stringify(body)}`);
    }
  }
  const notFollows = [
    {}, { id: 7 }, { id: null }, { id: "" }, { id: f.id.toUpperCase() }, { id: `${f.id}0` }, { id: f.id.slice(0, -1) },
    { id: `${f.id}\n` }, { id: "../../etc/passwd" }, { id: p.id }, { follow: f.id },
  ];
  for (const body of notFollows) {
    assert.deepEqual(await call(rec, REMOVE, body), { status: 400, body: { ok: false, error: "id must be a follow's id" } }, JSON.stringify(body));
  }

  /* an id of the right shape that this store does not hold: 404, its message the store's */
  assert.deepEqual(await call(rec, CONFIRM, { proposal: stranger.proposal.id }), { status: 404, body: { ok: false, error: `No proposal ${stranger.proposal.id}.` } });
  assert.deepEqual(await call(rec, DISMISS, { proposal: stranger.proposal.id }), { status: 404, body: { ok: false, error: `No proposal ${stranger.proposal.id}.` } });
  assert.deepEqual(await call(rec, REMOVE, { id: stranger.follow.id }), { status: 404, body: { ok: false, error: `No follow ${stranger.follow.id}.` } });
  assert.deepEqual(await snapshot(home), before, "nothing refused wrote the store or its ledger");

  /* a pending proposal older than seven days: 400 at either answer, the store's sentence */
  const later = routes(opsAt(home, () => T0 + 8 * DAY), home, () => T0 + 8 * DAY);
  for (const path of [CONFIRM, DISMISS]) {
    assert.deepEqual(await call(later, path, { proposal: p.id }), { status: 400, body: { ok: false, error: `Proposal ${p.id} has expired.` } }, path);
  }
  assert.deepEqual(await snapshot(home), before);

  /* the forty-first follow at confirm: 409, `limit` alone (the card words it), its proposal still pending */
  const full = freshHome();
  const fill = opsAt(full, ticking(T0 - DAY));
  for (let i = 0; i < FOLLOWS_MAX; i++) await follow(fill, { name: `Company ${i}`, kind: "company", listing: "unlisted", names: [`Company ${i}`] });
  const extra = await fill.propose({ name: `Company ${FOLLOWS_MAX}`, kind: "company", listing: "unlisted", names: [`Company ${FOLLOWS_MAX}`], origin: WEB });
  const brim = await snapshot(full);
  assert.deepEqual(await call(routes(fill, full), CONFIRM, { proposal: extra.id }), { status: 409, body: { ok: false, error: "limit" } });
  assert.deepEqual(await snapshot(full), brim);
  const atCap = await store(full);
  assert.equal(atCap.follows.length, 40);
  assert.equal(atCap.proposals.find((x) => x.id === extra.id)?.state, "pending");

  /* a store cut short: the read says so - no follows, no proposals -, every act answers 503, the file is left as it was */
  const cut = before.file.slice(0, 40);
  await writeFile(storePath(home), cut);
  const load = await loadFollows(home);
  assert.ok(!load.ok);
  assert.deepEqual(await call(rec, READ), { status: 200, body: { ok: true, load: { ok: false, error: load.error }, follows: [], proposals: [] } });
  for (const [path, body] of [[CONFIRM, { proposal: p.id }], [DISMISS, { proposal: p.id }], [REMOVE, { id: f.id }]] as const) {
    assert.deepEqual(await call(rec, path, body), { status: 503, body: { ok: false, error: load.error } }, path);
  }
  assert.equal(await readFile(storePath(home), "utf8"), cut, "the operator's file is never written over");
  assert.deepEqual(await ledger(home), before.lines);
});

test("each of the store's refusals answers by its code, and any other throw is a 500 with a fixed message", async () => {
  const home = freshHome();
  const ops = opsAt(home, ticking(T0 - DAY));
  const { follow: f } = await follow(ops, OPENAI);
  const p = await ops.propose({ ...ANTHROPIC, origin: WEB });
  assert.ok(isFollowProposalId(p.id));
  const failing = (err: Error): FollowOps => ({
    propose: async () => { throw err; }, confirm: async () => { throw err; }, dismiss: async () => { throw err; },
    remove: async () => { throw err; }, sweep: async () => {},
  });
  const cases: [Error, number, string][] = [
    [new FollowError("invalid", "bad"), 400, "bad"],
    [new FollowError("state", "wrong state"), 400, "wrong state"],
    [new FollowError("unknown", "no such follow"), 404, "no such follow"],
    [new FollowError("limit", "too many"), 409, "too many"],
    [new FollowError("unreadable", "cut short"), 503, "cut short"],
    [new Error("lock timed out at /secret/path"), 500, "request failed"],
  ];
  for (const [err, status, error] of cases) {
    const rec = routes(failing(err), home);
    const atConfirm = err instanceof FollowError && err.code === "limit" ? "limit" : error;
    assert.deepEqual(await call(rec, CONFIRM, { proposal: p.id }), { status, body: { ok: false, error: atConfirm } }, `confirm ${error}`);
    assert.deepEqual(await call(rec, DISMISS, { proposal: p.id }), { status, body: { ok: false, error } }, `dismiss ${error}`);
    assert.deepEqual(await call(rec, REMOVE, { id: f.id }), { status, body: { ok: false, error } }, `remove ${error}`);
  }
});
