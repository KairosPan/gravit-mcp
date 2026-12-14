// face/tests/follows.test.ts
/** The follow store (src/follows.ts) and its pure shapes (src/follow-shape.ts, re-exported by the store): each
 * listing's symbol in the Market's form, the version check word for word (a name kept in the matcher's NFKC form, an
 * invisible filler and the judge's dots refused, no follow named 大盘), a proposal confirmed into a follow - once,
 * however often and from however many windows it is confirmed, every other card for its name superseded -, the caps, a
 * name or key followed twice, a change that
 * keeps its follow's id, a removal and the list's Stop superseding the cards still waiting on that follow, the sweep's
 * two clocks run by every act, an unreadable store that refuses every act and is never written over, real interleavings
 * under the file lock (the test holds it while the acts queue), the key, the implied news rule, the phone line, and the
 * leaf's weight. Each case's harness home sits INSIDE the repository, under tests/tmp/follows-<pid>/, and is removed
 * afterwards. Nothing here reaches a Market, an Account, a model or a memory home. */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { withFileLock } from "@deepseek-ai/dsh-atomic-write";
import { deskDir, readRecords } from "../src/desk.ts";
import * as shape from "../src/follow-shape.ts";
import {
  checkFollowVersion, FOLLOW_KINDS, FOLLOW_LAST_WINDOW_MS, FOLLOW_LISTINGS, FOLLOW_MATCH_MAX, FOLLOW_MATCH_MIN, FOLLOW_NAME_MAX, FOLLOW_NAMES_MAX,
  FOLLOW_NOTE_MAX, FOLLOW_PROPOSALS_MAX, FollowError, followKey, followNames, followOps, FOLLOWS_FILE, FOLLOWS_LEDGER, FOLLOWS_MAX, followSha,
  followsUnreadableLine, IMPLIED_NEWS_RULE, isFollowId, isFollowProposalId, listingSymbol, loadFollows,
  type Follow, type FollowInput, type FollowOps, type FollowVersion,
} from "../src/follows.ts";
import { NEWS_MARKET_LABEL } from "../src/news-text.ts";
import type { Origin } from "../src/routines.ts";

/* ---------- fixtures, inside the repository ---------- */

const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_DIR = join(FACE, "tests", "tmp", `follows-${process.pid}`);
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

/** The brief's follow: an unlisted company and the names it is matched by. */
const OPENAI: FollowVersion = { name: "OpenAI", kind: "company", listing: "unlisted", names: ["OpenAI", "奥特曼", "Sam Altman", "ChatGPT"] };
const ANTHROPIC: FollowVersion = { name: "Anthropic", kind: "company", listing: "unlisted", names: ["Anthropic", "Claude"] };
const NVDA: FollowVersion = { name: "NVIDIA", kind: "share", listing: "US", symbol: "NVDA", names: ["英伟达", "Nvidia"] };

/** A clock the test moves by hand. */
function clock(start = T0): { now: () => number; advance: (ms: number) => void } {
  let at = start;
  return { now: () => at, advance: (ms) => { at += ms; } };
}

/** A proposal's input: OpenAI, `over` replacing its fields, from the page. */
const input = (over: FollowInput = {}): FollowInput & { origin: Origin } => ({ ...OPENAI, origin: WEB, ...over });

/** The store's path in `home`. */
const storePath = (home: string): string => join(deskDir(home), FOLLOWS_FILE);

/** The ledger's lines in order, each without its time. */
async function lines(home: string): Promise<Record<string, unknown>[]> {
  const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
  return (await readRecords(home, FOLLOWS_LEDGER, isObject)).records.map(({ t: _t, ...rest }) => rest);
}

/** The store, which must load. */
async function store(home: string) {
  const load = await loadFollows(home);
  assert.ok(load.ok, load.ok ? "" : load.error);
  return load.store;
}

/** Asserts `p` rejects with a FollowError of `code`, its message `message` exactly or matching it. */
async function refuses(p: Promise<unknown>, code: FollowError["code"], message?: string | RegExp): Promise<void> {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof FollowError, String(err));
    assert.equal(err.code, code, err.message);
    if (typeof message === "string") assert.equal(err.message, message);
    else if (message !== undefined) assert.match(err.message, message);
    return true;
  });
}

/** `version` proposed and confirmed in `ops`: the follow it made. */
async function follow(ops: FollowOps, version: FollowVersion): Promise<Follow> {
  const p = await ops.propose({ ...version, origin: WEB });
  return (await ops.confirm(p.id)).follow;
}

/**
 * Starts `acts` while the test itself holds the store's file lock, checks that none has settled - each is in flight and
 * waits on the lock, none has read the store - then lets them race for it, and answers how each settled.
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

/* ---------- the spec's values and the shapes ---------- */

test("the spec's values, the ids' forms, and the store's names", () => {
  assert.deepEqual(
    [FOLLOWS_MAX, FOLLOW_PROPOSALS_MAX, FOLLOW_NAME_MAX, FOLLOW_NAMES_MAX, FOLLOW_MATCH_MIN, FOLLOW_MATCH_MAX, FOLLOW_NOTE_MAX, FOLLOW_LAST_WINDOW_MS],
    [40, 10, 60, 10, 2, 40, 200, 30 * DAY],
  );
  assert.deepEqual(FOLLOW_KINDS, ["company", "share", "index", "person"]);
  assert.deepEqual(FOLLOW_LISTINGS, ["US", "HK", "KR", "TW", "CN", "index", "unlisted"]);
  assert.deepEqual([FOLLOWS_FILE, FOLLOWS_LEDGER], ["follows.json", "follows.jsonl"]);
  assert.equal(isFollowId("f_0a1b2c3d"), true);
  for (const bad of ["f_0A1B2C3D", "f_openai", "f_0a1b2c3", "fp_0a1b2c3d", "r-0a1b2c3d", 7]) assert.equal(isFollowId(bad), false, String(bad));
  assert.equal(isFollowProposalId("fp_0a1b2c3d"), true);
  for (const bad of ["fp_0a1b2c3", "f_0a1b2c3d", "p-0a1b2c3d", null]) assert.equal(isFollowProposalId(bad), false, String(bad));
});

test("an absent file loads as an empty store", async () => {
  assert.deepEqual(await loadFollows(freshHome()), { ok: true, store: { version: 1, follows: [], proposals: [] } });
  assert.deepEqual(await followNames(freshHome()), []);
});

test("each listing's shape, normalized", () => {
  assert.equal(listingSymbol("US", "nvda"), "NVDA");
  assert.equal(listingSymbol("US", " brk.b "), "BRK.B");
  assert.equal(listingSymbol("US", "600519"), null);
  assert.equal(listingSymbol("HK", "700"), "00700");
  assert.equal(listingSymbol("HK", "00700"), "00700");
  assert.equal(listingSymbol("HK", "123456"), null);
  assert.equal(listingSymbol("KR", "005930"), "005930");
  assert.equal(listingSymbol("KR", "0126z0"), "0126Z0");
  assert.equal(listingSymbol("KR", "5930"), null);
  assert.equal(listingSymbol("TW", "2330"), "2330");
  assert.equal(listingSymbol("TW", "2881a"), "2881A");
  assert.equal(listingSymbol("TW", "233"), null);
  assert.equal(listingSymbol("CN", "600519"), "600519");
  assert.equal(listingSymbol("CN", "60051"), null);
  assert.equal(listingSymbol("index", "JP:N225"), "jp:n225");
  assert.equal(listingSymbol("index", "us:spx"), "us:spx");
  assert.equal(listingSymbol("index", "mars:x1"), null);
  assert.equal(listingSymbol("index", "jp:n"), null, "an id of one character");
  assert.equal(listingSymbol("index", "jp:abcdefghijklm"), null, "an id of thirteen");
  /* no other script's letter folds into a symbol's */
  assert.equal(listingSymbol("US", "ß"), null);
  assert.equal(listingSymbol("index", "jp:n225" + String.fromCodePoint(0x130)), null);
  /* a key of no listing is no shape */
  assert.equal(listingSymbol("toString" as never, "NVDA"), null);
});

test("followKey is the US symbol of a US follow, else the id", () => {
  assert.equal(followKey({ id: "f_0000000a", listing: "US", symbol: "NVDA" }), "NVDA");
  assert.equal(followKey({ id: "f_0000000b", listing: "HK", symbol: "00700" }), "f_0000000b");
  assert.equal(followKey({ id: "f_0000000c", listing: "index", symbol: "jp:n225" }), "f_0000000c");
  assert.equal(followKey({ id: "f_0000000d", listing: "unlisted" }), "f_0000000d");
  assert.equal(followKey({ id: "f_0000000e", listing: null }), "f_0000000e");
  assert.equal(followKey({ id: "f_0000000f", listing: "US", symbol: "600519" }), "f_0000000f", "a US follow whose symbol is no US ticker");
});

test("IMPLIED_NEWS_RULE is the spec's rule", () => {
  assert.deepEqual(IMPLIED_NEWS_RULE, {
    file: "follows.json", index: 0, id: "follows", kind: "news", symbols: { holdings: false, levels: false, symbols: [] },
    annotate: false, urgent: false, market: false, aliases: {}, brief: true,
  });
  for (const part of [IMPLIED_NEWS_RULE, IMPLIED_NEWS_RULE.symbols, IMPLIED_NEWS_RULE.symbols.symbols, IMPLIED_NEWS_RULE.aliases]) {
    assert.ok(Object.isFrozen(part), "frozen to its leaves");
  }
  assert.throws(() => { IMPLIED_NEWS_RULE.symbols.symbols.push("NVDA"); }, TypeError);
});

test("followsUnreadableLine, word for word: with no follow held none is judged; with some, they go on", () => {
  assert.equal(
    followsUnreadableLine("follows.json is not JSON: x", 0),
    "关注列表 follows.json 读不了（follows.json is not JSON: x），读得到之前不判断任何关注的名字；规则里的名字照常",
  );
  assert.equal(
    followsUnreadableLine("follows.json is not JSON: x", 3),
    "关注列表 follows.json 读不了（follows.json is not JSON: x），读得到之前沿用此前读到的 3 个关注；规则里的名字照常",
  );
  assert.equal(followsUnreadableLine("a\nb", 0), "关注列表 follows.json 读不了（a b），读得到之前不判断任何关注的名字；规则里的名字照常", "one line");
  assert.equal(followsUnreadableLine("a\nb", 1), "关注列表 follows.json 读不了（a b），读得到之前沿用此前读到的 1 个关注；规则里的名字照常", "one line");
  for (const held of [0, 2]) {
    const long = followsUnreadableLine("e".repeat(1_000), held);
    assert.equal(Array.from(long).length, 500);
    assert.ok(long.startsWith("关注列表 follows.json 读不了（eee") && long.endsWith("e…"), long.slice(-5));
  }
});

test("follows.ts re-exports the leaf's shapes, the same values", () => {
  assert.equal(listingSymbol, shape.listingSymbol);
  assert.equal(followKey, shape.followKey);
  assert.equal(checkFollowVersion, shape.checkFollowVersion);
  assert.equal(followSha, shape.followSha);
  assert.equal(FollowError, shape.FollowError);
  assert.equal(IMPLIED_NEWS_RULE, shape.IMPLIED_NEWS_RULE);
  assert.equal(followsUnreadableLine, shape.followsUnreadableLine);
});

/* ---------- the version check ---------- */

const NAME_REFUSAL = "A follow's name is 1 to 60 characters.";
const NAMES_REFUSAL = "A follow is matched by 1 to 10 names, each 2 to 40 characters on one line.";
const SAM: FollowInput = { name: "Sam Altman", kind: "person", names: ["Sam Altman", "奥特曼"], note: "OpenAI's chief executive: bears on OpenAI and Microsoft" };

/** One bad input for each refusal, in the check's order, and the refusal's words. */
const BAD: readonly [string, FollowInput, string][] = [
  ["a 61-character name", { ...OPENAI, name: "x".repeat(61) }, NAME_REFUSAL],
  ["a blank name", { ...OPENAI, name: "   " }, NAME_REFUSAL],
  ["a name that is no string", { ...OPENAI, name: 7 }, NAME_REFUSAL],
  ["kind theme", { ...OPENAI, kind: "theme" }, "kind must be company, share, index or person."],
  ["a person on US", { ...SAM, listing: "US" }, "A person has no listing."],
  ["listing NYSE", { ...OPENAI, listing: "NYSE" }, "listing must be US, HK, KR, TW, CN, index or unlisted."],
  ["a company with no listing", { ...OPENAI, listing: null }, "listing must be US, HK, KR, TW, CN, index or unlisted."],
  ["a company on index", { ...OPENAI, listing: "index", symbol: "us:spx" }, "A company is listed on US, HK, KR, TW or CN, or unlisted."],
  ["a share unlisted", { ...OPENAI, kind: "share" }, "A share is listed on US, HK, KR, TW or CN."],
  ["a share on index", { ...NVDA, listing: "index", symbol: "us:spx" }, "A share is listed on US, HK, KR, TW or CN."],
  ["an index on HK", { name: "Hang Seng", kind: "index", listing: "HK", symbol: "hk:hsi", names: ["恒生指数"] }, "An index's listing is index."],
  ["unlisted with a symbol", { ...OPENAI, symbol: "OPAI" }, "An unlisted follow names no symbol."],
  ["a person with a symbol", { ...SAM, symbol: "SAMA" }, "An unlisted follow names no symbol."],
  ["US with none", { name: "NVIDIA", kind: "company", listing: "US", names: ["英伟达"] }, "A listed follow names its symbol."],
  ["US with a blank one", { name: "NVIDIA", kind: "company", listing: "US", symbol: "  ", names: ["英伟达"] }, "A listed follow names its symbol."],
  ["HK ABC", { name: "Tencent", kind: "company", listing: "HK", symbol: "ABC", names: ["腾讯"] }, "ABC is not a HK symbol."],
  ["a long symbol, cut to 12", { name: "Tencent", kind: "company", listing: "HK", symbol: "ABCDEFGHIJKLMNOP", names: ["腾讯"] }, "ABCDEFGHIJKL is not a HK symbol."],
  ["an index's symbol off the list's shape", { name: "Mars", kind: "index", listing: "index", symbol: "mars:x1", names: ["Mars index"] }, "mars:x1 is not a index symbol."],
  ["eleven names", { ...OPENAI, names: Array.from({ length: 11 }, (_, i) => `Name ${i}`) }, NAMES_REFUSAL],
  ["no names", { ...OPENAI, names: [] }, NAMES_REFUSAL],
  ["names that are no list", { ...OPENAI, names: "OpenAI" }, NAMES_REFUSAL],
  ["a one-character name", { ...OPENAI, names: ["OpenAI", "X"] }, NAMES_REFUSAL],
  ["a 41-character name", { ...OPENAI, names: ["n".repeat(41)] }, NAMES_REFUSAL],
  ["a name with a line break", { ...OPENAI, names: ["Open\nAI"] }, NAMES_REFUSAL],
  ["a name with a line separator", { ...OPENAI, names: [`Open${String.fromCodePoint(0x2028)}AI`] }, NAMES_REFUSAL],
  ["a 201-character note", { ...OPENAI, note: "n".repeat(201) }, "A follow's note is at most 200 characters."],
  ["a note that is no string", { ...OPENAI, note: 7 }, "A follow's note is at most 200 characters."],
  ["a person with no note", { ...SAM, note: undefined }, "A person's follow needs a note naming the companies it bears on."],
  ["a person with a blank note", { ...SAM, note: "  " }, "A person's follow needs a note naming the companies it bears on."],
];

test("the version check, word for word", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  for (const [what, bad, refusal] of BAD) {
    assert.deepEqual(checkFollowVersion(bad), { ok: false, error: refusal }, what);
    await refuses(ops.propose({ ...bad, origin: WEB }), "invalid", refusal);
  }
  assert.deepEqual(await lines(home), [], "a refusal writes no line");
  await assert.rejects(access(storePath(home)), "and no store");

  /* what passes, in its one form */
  assert.deepEqual(checkFollowVersion({ name: "腾讯控股", kind: "company", listing: "HK", symbol: "700", names: ["腾讯", "Tencent"] }), {
    ok: true, version: { name: "腾讯控股", kind: "company", listing: "HK", symbol: "00700", names: ["腾讯", "Tencent"] },
  });
  assert.deepEqual(checkFollowVersion({ ...OPENAI, names: ["OpenAI", "openai", " 奥特曼 "] }), {
    ok: true, version: { name: "OpenAI", kind: "company", listing: "unlisted", names: ["OpenAI", "奥特曼"] },
  });
  assert.deepEqual(checkFollowVersion({ ...OPENAI, name: "  OpenAI \n", note: "  \n " }), { ok: true, version: OPENAI }, "trimmed; a blank note absent");
  assert.deepEqual(checkFollowVersion({ ...SAM, listing: null, note: "  OpenAI and Microsoft  " }), {
    ok: true, version: { name: "Sam Altman", kind: "person", listing: null, names: ["Sam Altman", "奥特曼"], note: "OpenAI and Microsoft" },
  });
  assert.deepEqual(checkFollowVersion(SAM), { ok: true, version: { ...SAM, listing: null } as FollowVersion }, "a person's listing absent is null");
  assert.deepEqual(checkFollowVersion({ name: "Nikkei 225", kind: "index", listing: "index", symbol: "JP:N225", names: ["日经225", "Nikkei"] }), {
    ok: true, version: { name: "Nikkei 225", kind: "index", listing: "index", symbol: "jp:n225", names: ["日经225", "Nikkei"] },
  });
  assert.deepEqual(checkFollowVersion({ ...OPENAI, symbol: null, note: null }), { ok: true, version: OPENAI }, "null is absent");
  assert.deepEqual(checkFollowVersion({ ...OPENAI, symbol: " " }), { ok: true, version: OPENAI }, "a blank symbol is absent");

  /* the store keeps the normalized form */
  const p = await ops.propose({ name: "腾讯控股", kind: "company", listing: "HK", symbol: "700", names: ["腾讯", "Tencent", "tencent"], origin: WEB });
  assert.equal(p.symbol, "00700");
  assert.deepEqual(p.names, ["腾讯", "Tencent"]);
  assert.deepEqual((await store(home)).proposals, [p]);
});

test("limits count characters by code point", async () => {
  const ops = followOps({ home: freshHome(), now: clock().now });
  const p = await ops.propose(input({ name: "字".repeat(FOLLOW_NAME_MAX), names: ["字".repeat(FOLLOW_MATCH_MAX), "字字"], note: "注".repeat(FOLLOW_NOTE_MAX) }));
  assert.equal(Array.from(p.name).length, 60);
  await refuses(ops.propose(input({ name: "字".repeat(FOLLOW_NAME_MAX + 1) })), "invalid", NAME_REFUSAL);
  assert.equal(checkFollowVersion({ ...OPENAI, name: "📈".repeat(60) }).ok, true, "60 astral characters, 120 UTF-16 units");
  assert.equal(checkFollowVersion({ ...OPENAI, names: ["📈".repeat(40)] }).ok, true);
  assert.equal(checkFollowVersion({ ...OPENAI, names: ["📈".repeat(41)] }).ok, false);
  assert.equal(checkFollowVersion({ ...OPENAI, names: ["📈"] }).ok, false, "one astral character is one");
  assert.equal(checkFollowVersion({ ...OPENAI, note: "📈".repeat(200) }).ok, true);
  assert.equal(checkFollowVersion({ ...OPENAI, note: "📈".repeat(201) }).ok, false);
});

test("a name, a matched name or a note holding a control or format character is refused", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const NAME_PLAIN = "A follow's name holds no control, format or invisible character and no line break.";
  const NOTE_PLAIN = "A follow's note holds no control, format or invisible character and no line break.";
  /* each built by its code point: a tab, a zero-width space, a right-to-left override, a line separator; and the
   * invisible fillers a name could hide in (the final review's M2): the Hangul filler, its halfwidth form, a combining
   * grapheme joiner, a variation selector */
  const odd: readonly [string, number][] = [
    ["a tab", 0x9], ["a zero-width space", 0x200b], ["a right-to-left override", 0x202e], ["a line separator", 0x2028],
    ["a Hangul filler", 0x3164], ["a halfwidth Hangul filler", 0xffa0], ["a combining grapheme joiner", 0x34f], ["a variation selector", 0xfe0f],
    /* and three that draw blank though Unicode does not call them ignorable (the re-review's follow-up) */
    ["a braille pattern blank", 0x2800], ["a musical null notehead", 0x1d159], ["an object replacement character", 0xfffc],
  ];
  for (const [what, cp] of odd) {
    const text = `Open${String.fromCodePoint(cp)}AI`;
    await refuses(ops.propose(input({ name: text })), "invalid", NAME_PLAIN);
    await refuses(ops.propose(input({ names: ["OpenAI", text] })), "invalid", NAMES_REFUSAL);
    assert.deepEqual(checkFollowVersion({ ...OPENAI, name: text }), { ok: false, error: NAME_PLAIN }, `${what} in the name`);
  }
  for (const cp of [0xa, 0x202e, 0x3164]) {
    await refuses(ops.propose(input({ note: `the maker of${String.fromCodePoint(cp)}ChatGPT` })), "invalid", NOTE_PLAIN);
  }
  /* a name of fillers or blanks alone, which drew as an empty slot; and a blank beside a middle dot, which forged a part
   * of the phone's first line */
  const dot = String.fromCodePoint(0xb7);
  for (const cp of [0x3164, 0x2800, 0x1d159, 0xfffc]) {
    const blank = String.fromCodePoint(cp);
    await refuses(ops.propose(input({ names: ["OpenAI", blank.repeat(2)] })), "invalid", NAMES_REFUSAL);
    await refuses(ops.propose(input({ name: blank.repeat(2) })), "invalid", NAME_PLAIN);
    await refuses(ops.propose(input({ name: `OpenAI${blank}${dot}${blank}Inc` })), "invalid", NAME_PLAIN);
    await refuses(ops.propose(input({ names: ["OpenAI", `OpenAI${blank}${dot}${blank}Inc`] })), "invalid", NAMES_REFUSAL);
  }
  assert.deepEqual(await lines(home), [], "nothing was proposed");

  /* ordinary names in other scripts still pass, a decomposed accent kept in its composed form, and a note may hold a
   * middle dot */
  const composed = "Société Générale";
  for (const name of ["腾讯控股", "삼성전자", composed, `Socie${String.fromCodePoint(0x301)}te${String.fromCodePoint(0x301)} Ge${String.fromCodePoint(0x301)}ne${String.fromCodePoint(0x301)}rale`]) {
    const p = await ops.propose(input({ name, names: [name], note: "OpenAI · Microsoft" }));
    assert.equal(p.name, name.normalize("NFKC"));
    assert.deepEqual(p.names, [name.normalize("NFKC")]);
    assert.equal(p.note, "OpenAI · Microsoft");
  }
  assert.equal(composed.normalize("NFKC"), composed);
});

test("a name and its matched names are kept in the form the matcher reads (NFKC): the card shows what is matched", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  /* each built by its code points: circled a and i, the mathematical bold F e d, a full-width OpenAI, the ligature fi */
  const circled = String.fromCodePoint(0x24d0, 0x24d8);
  const boldFed = String.fromCodePoint(0x1d405, 0x1d41e, 0x1d41d);
  const wide = [..."OpenAI"].map((ch) => String.fromCodePoint(ch.codePointAt(0)! + 0xfee0)).join("");
  const p = await ops.propose(input({ name: wide, names: [wide, circled, boldFed, `${String.fromCodePoint(0xfb01)}nance`, "OpenAI"] }));
  assert.equal(p.name, "OpenAI");
  assert.deepEqual(p.names, ["OpenAI", "ai", "Fed", "finance"], "the full-width and plain OpenAI are one name, the first kept");
  assert.deepEqual((await store(home)).proposals[0]?.names, p.names, "stored as the card shows it");
  assert.equal(p.sha256, followSha({ ...OPENAI, names: p.names }));
  /* a note is not matched: it keeps its own punctuation (a full-width comma is no ASCII one) */
  const sam = checkFollowVersion({ ...SAM, note: "OpenAI 的 CEO，关联 MSFT" });
  assert.equal(sam.ok ? sam.version.note : undefined, "OpenAI 的 CEO，关联 MSFT");
});

test("a follow is not named 大盘 or market: the market-wide story goes by those", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const MARKET_NAME = "A follow is not named 大盘 or market: the market-wide news goes by those.";
  const wideMarket = [..."MARKET"].map((ch) => String.fromCodePoint(ch.codePointAt(0)! + 0xfee0)).join("");
  for (const name of ["大盘", " 大盘 ", "market", "Market", wideMarket]) {
    assert.deepEqual(checkFollowVersion({ ...OPENAI, name }), { ok: false, error: MARKET_NAME }, name);
    await refuses(ops.propose(input({ name })), "invalid", MARKET_NAME);
  }
  /* copied from src/news-text.ts, which is heavy: pinned here */
  assert.equal(NEWS_MARKET_LABEL, "大盘");
  assert.equal(checkFollowVersion({ ...OPENAI, name: "大盘股基金" }).ok, true, "a name holding the word is a name");
  assert.equal(checkFollowVersion({ ...OPENAI, names: ["OpenAI", "大盘"] }).ok, true, "a matched name is the operator's choice");
});

/** The judge's dots, read from src/news-judge.ts as text: the code points its `SEPARATOR_DOTS_RE` is built from. */
const JUDGE_DOTS: readonly number[] = await (async () => {
  const text = await readFile(join(FACE, "src", "news-judge.ts"), "utf8");
  const list = /const SEPARATOR_DOTS_RE = new RegExp\(\s*`\[\$\{\[([^\]]+)\]/.exec(text)?.[1];
  assert.ok(list !== undefined, "news-judge.ts builds SEPARATOR_DOTS_RE from a list of code points");
  return list.split(",").map((s) => Number(s.trim()));
})();

test("a middle dot joining two parts passes in a name and a matched name; one a space touches, or at either end, is refused", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const dot = String.fromCodePoint(0xb7);
  const NAME_DOT = `A follow's name must not hold " ${dot} " (a middle dot or a dot like it, with a space beside it or at either end).`;
  const NAMES_DOT = `A name a follow is matched by must not hold " ${dot} " (a middle dot or a dot like it, with a space beside it or at either end).`;

  /* the dotted Chinese form of a foreign name, as headlines write it */
  const altman = `萨姆${dot}奥尔特曼`;
  const p = await ops.propose({ ...SAM, name: altman, names: [altman, "Sam Altman", `Jean${dot}Paul`], origin: WEB });
  assert.equal(p.name, altman);
  assert.deepEqual(p.names, [altman, "Sam Altman", `Jean${dot}Paul`]);

  /* the shape of the phone's and the judge's own separator */
  for (const text of [`OpenAI ${dot} 奥特曼`, `OpenAI${dot} 奥特曼`, `OpenAI ${dot}奥特曼`, `OpenAI${dot}${String.fromCodePoint(0x3000)}奥特曼`, `${dot}OpenAI`, `OpenAI${dot}`, `  ${dot}OpenAI `]) {
    await refuses(ops.propose(input({ name: text })), "invalid", NAME_DOT);
    await refuses(ops.propose(input({ names: ["OpenAI", text] })), "invalid", NAMES_DOT);
  }
  /* the final review's M2: every dot the judge's field() makes a space is a separator here too - the Greek ano teleia,
   * the bullet, the hyphenation point, the bullet operator, the dot operator, the katakana middle dot and its halfwidth
   * form, each built from its code point - and one joining two parts with no space stays */
  for (const cp of JUDGE_DOTS) {
    const other = String.fromCodePoint(cp);
    await refuses(ops.propose(input({ name: `Open ${other} AI` })), "invalid", NAME_DOT);
    await refuses(ops.propose(input({ names: ["OpenAI", `${other}OpenAI`] })), "invalid", NAMES_DOT);
    assert.equal(checkFollowVersion({ ...OPENAI, name: `Open${other}AI` }).ok, true, `U+${cp.toString(16)} joining two parts`);
  }
  assert.equal((await store(home)).proposals.length, 1, "only the joining dot was proposed");
});

test("the store's dots are the judge's: one list, read from both", () => {
  assert.deepEqual([...shape.SEPARATOR_DOT_CODE_POINTS], JUDGE_DOTS);
  assert.ok(JUDGE_DOTS.includes(0xb7) && JUDGE_DOTS.includes(0x387) && JUDGE_DOTS.length === 8);
});

/* ---------- propose and confirm ---------- */

test("propose then confirm: one follow f_ with its proposal's sha256, and two ledger lines", async () => {
  const home = freshHome();
  const c = clock();
  const ops = followOps({ home, now: c.now });
  const p = await ops.propose(input());
  assert.ok(isFollowProposalId(p.id), p.id);
  const sha256 = createHash("sha256")
    .update(JSON.stringify({ name: "OpenAI", kind: "company", listing: "unlisted", symbol: null, names: OPENAI.names, note: null }))
    .digest("hex");
  assert.equal(followSha(OPENAI), sha256);
  assert.deepEqual(p, { id: p.id, ...OPENAI, sha256, origin: WEB, proposedAt: iso(T0), state: "pending" });

  c.advance(60_000);
  const { follow: f, proposal } = await ops.confirm(p.id);
  assert.ok(isFollowId(f.id), f.id);
  assert.deepEqual(f, { id: f.id, ...OPENAI, sha256, proposal: p.id, origin: WEB, confirmedAt: iso(T0 + 60_000) });
  assert.equal("symbol" in f || "note" in f, false, "no symbol or note key");
  assert.deepEqual(proposal, { ...p, state: "confirmed", settledAt: iso(T0 + 60_000), follow: f.id });

  assert.deepEqual(await store(home), { version: 1, follows: [f], proposals: [proposal] });
  assert.deepEqual(await followNames(home), [f]);
  assert.deepEqual(await lines(home), [
    { kind: "proposed", proposal: p.id, sha256 },
    { kind: "confirmed", proposal: p.id, follow: f.id, sha256 },
  ]);
});

test("a confirm of a confirmed proposal answers the same and writes nothing", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const p = await ops.propose({ ...NVDA, symbol: "nvda", origin: { kind: "phone", network: "telegram" } });
  const first = await ops.confirm(p.id);
  assert.equal(first.follow.symbol, "NVDA");
  assert.deepEqual(first.follow.origin, { kind: "phone", network: "telegram" });
  const bytes = await readFile(storePath(home), "utf8");
  assert.deepEqual(await ops.confirm(p.id), first);
  assert.equal(await readFile(storePath(home), "utf8"), bytes);
  assert.equal((await lines(home)).length, 2);
  /* once its follow is gone, the old card is told so */
  await ops.remove(first.follow.id);
  await refuses(ops.confirm(p.id), "state", `Proposal ${p.id} was confirmed; its follow has since been removed.`);
});

test("dismiss settles a pending proposal with one line, and a second answers itself", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const p = await ops.propose(input());
  const d = await ops.dismiss(p.id);
  assert.deepEqual(d, { ...p, state: "dismissed", settledAt: iso(T0) });
  const bytes = await readFile(storePath(home), "utf8");
  assert.deepEqual(await ops.dismiss(p.id), d);
  assert.equal(await readFile(storePath(home), "utf8"), bytes);
  assert.deepEqual((await lines(home)).at(-1), { kind: "dismissed", proposal: p.id });
  assert.equal((await lines(home)).length, 2);
  await refuses(ops.confirm(p.id), "state", `Proposal ${p.id} is dismissed, not pending.`);
  const q = await ops.propose(input());
  await ops.confirm(q.id);
  await refuses(ops.dismiss(q.id), "state", `Proposal ${q.id} is confirmed, not pending.`);
});

test("an unknown id is refused as unknown, and a removal needs the follow it stops", async () => {
  const ops = followOps({ home: freshHome(), now: clock().now });
  await refuses(ops.confirm("fp_00000000"), "unknown", "No proposal fp_00000000.");
  await refuses(ops.dismiss("fp_00000000"), "unknown", "No proposal fp_00000000.");
  await refuses(ops.remove("f_00000000"), "unknown", "No follow f_00000000.");
  await refuses(ops.propose(input({ replaces: "f_00000000" })), "unknown", "No follow f_00000000 to replace.");
  await refuses(ops.propose({ remove: true, origin: WEB }), "invalid", "remove needs replaces: the follow to stop.");
  await refuses(ops.propose({ remove: true, replaces: "f_00000000", origin: WEB }), "unknown", "No follow f_00000000 to replace.");
  await refuses(ops.propose({ ...input(), origin: { kind: "fax" } as never }), "invalid", "origin must be web or a phone network.");
});

test("an eleventh pending proposal is refused as limit", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  for (let i = 1; i <= FOLLOW_PROPOSALS_MAX; i++) await ops.propose(input({ name: `Company ${i}`, names: [`Company ${i}`] }));
  await refuses(ops.propose(input({ name: "Company 11", names: ["Company 11"] })), "limit", "At most 10 proposals wait for confirmation at once.");
  assert.equal((await store(home)).proposals.length, FOLLOW_PROPOSALS_MAX);
});

test("the forty-first follow is refused at confirm as limit and its proposal stays pending", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const kept: Follow[] = [];
  for (let i = 1; i <= FOLLOWS_MAX; i++) kept.push(await follow(ops, { ...OPENAI, name: `Company ${i}`, names: [`Company ${i}`] }));
  const p = await ops.propose(input({ name: "Company 41", names: ["Company 41"] }));
  await refuses(ops.confirm(p.id), "limit", "At most 40 follows are kept; stop following one first.");
  let s = await store(home);
  assert.equal(s.follows.length, FOLLOWS_MAX);
  assert.equal(s.proposals.find((x) => x.id === p.id)?.state, "pending");
  /* a change adds none, so it still confirms at the cap */
  const edit = await ops.propose(input({ name: "Company 1", names: ["Company 1", "Company One"], replaces: kept[0]?.id }));
  await ops.confirm(edit.id);
  s = await store(home);
  assert.equal(s.follows.length, FOLLOWS_MAX);
  assert.deepEqual(s.follows[0]?.names, ["Company 1", "Company One"]);
});

test("a name or key already followed is refused at propose and at confirm", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const openai = await follow(ops, OPENAI);
  const twice = `OpenAI is already followed (${openai.id}); change it with replaces`;
  await refuses(ops.propose(input()), "state", twice);
  await refuses(ops.propose(input({ name: "openai", names: ["OpenAI LP"] })), "state", twice);

  const nvda = await follow(ops, NVDA);
  await refuses(ops.propose({ name: "Nvidia Corp", kind: "company", listing: "US", symbol: "nvda", names: ["Nvidia"], origin: WEB }),
    "state", `NVIDIA is already followed (${nvda.id}); change it with replaces`);
  const tencent = await follow(ops, { name: "腾讯控股", kind: "company", listing: "HK", symbol: "00700", names: ["腾讯"] });
  await refuses(ops.propose({ name: "Tencent", kind: "company", listing: "HK", symbol: "700", names: ["Tencent"], origin: WEB }),
    "state", `腾讯控股 is already followed (${tencent.id}); change it with replaces`);
  /* one code on another listing is another key */
  await ops.propose({ name: "Some Taiwan share", kind: "share", listing: "TW", symbol: "00700", names: ["Some Taiwan share"], origin: WEB });
  /* a change keeps its own name and key; it may not take another follow's */
  await ops.propose(input({ names: ["OpenAI", "Sora"], replaces: openai.id }));
  await refuses(ops.propose({ ...NVDA, name: "OpenAI", replaces: nvda.id, origin: WEB }), "state", twice);

  /* two cards for one name: the first confirmed supersedes the second (the final review's I1), whose confirm is refused */
  const other = freshHome();
  const ops2 = followOps({ home: other, now: clock().now });
  const a = await ops2.propose(input());
  const b = await ops2.propose(input({ names: ["OpenAI"] }));
  await ops2.confirm(a.id);
  await refuses(ops2.confirm(b.id), "state", `Proposal ${b.id} is superseded, not pending.`);
  const s = await store(other);
  assert.equal(s.follows.length, 1);
  assert.equal(s.proposals.find((x) => x.id === b.id)?.state, "superseded");
});

test("a new follow confirmed supersedes every other card waiting to follow its name or key; a change, a stop and another name's card wait on", async () => {
  const home = freshHome();
  const c = clock();
  const ops = followOps({ home, now: c.now });
  const nvda = await follow(ops, NVDA);
  const a = await ops.propose(input());
  const b = await ops.propose(input({ names: ["OpenAI", "ChatGPT"] }));
  const lower = await ops.propose(input({ name: "openai", names: ["OpenAI LP"] }));
  const other = await ops.propose({ ...ANTHROPIC, origin: WEB });
  /* a change that would rename another follow to the name: it has its own follow, and its confirm says why it cannot */
  const change = await ops.propose({ ...NVDA, name: "OpenAI", replaces: nvda.id, origin: WEB });
  const stop = await ops.propose({ replaces: nvda.id, remove: true, origin: WEB });
  const hk = await ops.propose({ name: "腾讯控股", kind: "company", listing: "HK", symbol: "00700", names: ["腾讯"], origin: WEB });
  const hkTwin = await ops.propose({ name: "Tencent", kind: "company", listing: "HK", symbol: "700", names: ["Tencent"], origin: WEB });
  const before = (await lines(home)).length;

  c.advance(60_000);
  const { follow: made } = await ops.confirm(a.id);
  let s = await store(home);
  const stateOf = (id: string): string | undefined => s.proposals.find((p) => p.id === id)?.state;
  assert.deepEqual([a, b, lower, other, change, stop].map((p) => stateOf(p.id)), ["confirmed", "superseded", "superseded", "pending", "pending", "pending"]);
  assert.equal(s.proposals.find((p) => p.id === b.id)?.settledAt, iso(T0 + 60_000));
  assert.deepEqual((await lines(home)).slice(before), [
    { kind: "confirmed", proposal: a.id, follow: made.id, sha256: a.sha256 },
    { kind: "superseded", proposal: b.id },
    { kind: "superseded", proposal: lower.id },
  ]);
  await refuses(ops.confirm(b.id), "state", `Proposal ${b.id} is superseded, not pending.`);

  /* by key: one HK code under two names */
  await ops.confirm(hkTwin.id);
  s = await store(home);
  assert.deepEqual([stateOf(hkTwin.id), stateOf(hk.id)], ["confirmed", "superseded"]);
  assert.equal(s.follows.length, 3);
});

test("two cards for one name confirmed at once: one follow, the other card superseded and refused as state", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const a = await ops.propose(input());
  const b = await ops.propose(input({ names: ["OpenAI", "ChatGPT"] }));
  const settled = await atOnce(home, () => [ops.confirm(a.id), ops.confirm(b.id)]);
  const won = settled.findIndex((x) => x.status === "fulfilled");
  assert.ok(won >= 0 && settled.filter((x) => x.status === "fulfilled").length === 1, "one confirm made the follow");
  const [winner, loser] = won === 0 ? [a, b] : [b, a];
  const lost = settled[1 - won];
  assert.ok(lost?.status === "rejected" && lost.reason instanceof FollowError && lost.reason.code === "state");
  assert.equal((lost.reason as Error).message, `Proposal ${loser.id} is superseded, not pending.`);
  const s = await store(home);
  assert.deepEqual(s.follows.map((f) => f.proposal), [winner.id]);
  assert.deepEqual(s.proposals.map((p) => [p.id, p.state]), [[a.id, won === 0 ? "confirmed" : "superseded"], [b.id, won === 0 ? "superseded" : "confirmed"]]);
  assert.deepEqual((await lines(home)).filter((l) => l.kind !== "proposed").map((l) => [l.kind, l.proposal]), [["confirmed", winner.id], ["superseded", loser.id]]);
});

test("a change whose new name was followed after it was proposed is refused at confirm and stays pending", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const openai = await follow(ops, OPENAI);
  const rename = await ops.propose(input({ name: "Anthropic", names: ["Anthropic"], replaces: openai.id }));
  const anthropic = await follow(ops, ANTHROPIC);
  await refuses(ops.confirm(rename.id), "state", `Anthropic is already followed (${anthropic.id}); change it with replaces`);
  const s = await store(home);
  assert.deepEqual(s.follows, [openai, anthropic], "neither follow changed");
  assert.equal(s.proposals.find((x) => x.id === rename.id)?.state, "pending");
});

test("already followed is answered before a cap when both hold: the 40 follows at confirm, the 10 cards at propose", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const kept: Follow[] = [];
  for (let i = 1; i < FOLLOWS_MAX; i++) kept.push(await follow(ops, { ...OPENAI, name: `Company ${i}`, names: [`Company ${i}`] }));
  /* a new card waits while a change renames a follow to its name: a change supersedes no card of another follow */
  const b = await ops.propose(input({ names: ["OpenAI"] }));
  const rename = await ops.propose(input({ replaces: kept[0]?.id }));
  const { follow: openai } = await ops.confirm(rename.id);
  await follow(ops, ANTHROPIC);
  assert.equal((await store(home)).follows.length, FOLLOWS_MAX);
  const twice = `OpenAI is already followed (${openai.id}); change it with replaces`;
  await refuses(ops.confirm(b.id), "state", twice);

  for (let i = 1; i < FOLLOW_PROPOSALS_MAX; i++) await ops.propose(input({ name: `Card ${i}`, names: [`Card ${i}`] }));
  assert.equal((await store(home)).proposals.filter((p) => p.state === "pending").length, FOLLOW_PROPOSALS_MAX);
  await refuses(ops.propose(input()), "state", twice);
});

/* ---------- change, removal, the list's Stop ---------- */

test("a replace keeps the id and supersedes a sibling; a removal deletes the follow and supersedes the rest", async () => {
  const home = freshHome();
  const c = clock();
  const ops = followOps({ home, now: c.now });
  const first = await follow(ops, OPENAI);
  const edit = await ops.propose(input({ names: ["OpenAI", "ChatGPT", "Sora"], note: "the maker of ChatGPT", replaces: first.id }));
  const sibling = await ops.propose(input({ names: ["OpenAI"], replaces: first.id }));
  const unrelated = await ops.propose({ ...ANTHROPIC, origin: WEB });
  assert.equal(edit.replaces, first.id);
  assert.equal("remove" in edit, false);

  c.advance(1_000);
  const changed = await ops.confirm(edit.id);
  const version: FollowVersion = { ...OPENAI, names: ["OpenAI", "ChatGPT", "Sora"], note: "the maker of ChatGPT" };
  assert.deepEqual(changed.follow, { id: first.id, ...version, sha256: edit.sha256, proposal: edit.id, origin: WEB, confirmedAt: iso(T0 + 1_000) });
  assert.equal(changed.follow.sha256, followSha(version));
  let s = await store(home);
  assert.deepEqual(s.follows, [changed.follow]);
  assert.deepEqual(s.proposals.find((x) => x.id === sibling.id), { ...sibling, state: "superseded", settledAt: iso(T0 + 1_000) });
  assert.equal(s.proposals.find((x) => x.id === unrelated.id)?.state, "pending");
  assert.deepEqual((await lines(home)).slice(-2), [
    { kind: "confirmed", proposal: edit.id, follow: first.id, sha256: edit.sha256 },
    { kind: "superseded", proposal: sibling.id },
  ]);

  /* a removal copies the follow's version and sha256 */
  const stop = await ops.propose({ replaces: first.id, remove: true, name: "ignored", origin: WEB });
  assert.deepEqual(stop, {
    id: stop.id, ...version, sha256: changed.follow.sha256, replaces: first.id, remove: true, origin: WEB, proposedAt: iso(T0 + 1_000), state: "pending",
  });
  const otherStop = await ops.propose({ replaces: first.id, remove: true, origin: WEB });
  const otherEdit = await ops.propose(input({ names: ["OpenAI"], replaces: first.id }));
  c.advance(1_000);
  const removed = await ops.confirm(stop.id);
  assert.deepEqual(removed.follow, { id: first.id, ...version, sha256: changed.follow.sha256, proposal: stop.id, origin: WEB, confirmedAt: iso(T0 + 2_000) },
    "the follow it stopped, as the removal recorded it");
  assert.deepEqual(removed.proposal, { ...stop, state: "confirmed", settledAt: iso(T0 + 2_000), follow: first.id });
  s = await store(home);
  assert.deepEqual(s.follows, []);
  assert.equal(s.proposals.find((x) => x.id === otherStop.id)?.state, "superseded");
  assert.equal(s.proposals.find((x) => x.id === otherEdit.id)?.state, "superseded");
  assert.equal(s.proposals.find((x) => x.id === unrelated.id)?.state, "pending");
  assert.deepEqual((await lines(home)).slice(-6), [
    { kind: "proposed", proposal: stop.id, sha256: stop.sha256, remove: true },
    { kind: "proposed", proposal: otherStop.id, sha256: stop.sha256, remove: true },
    { kind: "proposed", proposal: otherEdit.id, sha256: otherEdit.sha256 },
    { kind: "confirmed", proposal: stop.id, follow: first.id, sha256: stop.sha256, remove: true },
    { kind: "superseded", proposal: otherStop.id },
    { kind: "superseded", proposal: otherEdit.id },
  ]);
  /* a second confirm answers the same */
  assert.deepEqual(await ops.confirm(stop.id), removed);
  await refuses(ops.confirm(otherEdit.id), "state", `Proposal ${otherEdit.id} is superseded, not pending.`);
});

test("remove(id) deletes the follow and supersedes the cards still waiting on it", async () => {
  const home = freshHome();
  const c = clock();
  const ops = followOps({ home, now: c.now });
  const f = await follow(ops, OPENAI);
  const kept = await follow(ops, ANTHROPIC);
  const change = await ops.propose(input({ names: ["OpenAI", "Sora"], replaces: f.id }));
  const stop = await ops.propose({ replaces: f.id, remove: true, origin: WEB });
  const other = await ops.propose(input({ ...ANTHROPIC, names: ["Anthropic"], replaces: kept.id }));
  c.advance(1_000);
  assert.deepEqual(await ops.remove(f.id), f, "answers the follow it removed");

  const s = await store(home);
  assert.deepEqual(s.follows, [kept]);
  assert.deepEqual(s.proposals.find((x) => x.id === change.id), { ...change, state: "superseded", settledAt: iso(T0 + 1_000) });
  assert.deepEqual(s.proposals.find((x) => x.id === stop.id), { ...stop, state: "superseded", settledAt: iso(T0 + 1_000) });
  assert.equal(s.proposals.find((x) => x.id === other.id)?.state, "pending");
  assert.deepEqual((await lines(home)).slice(-3), [
    { kind: "removed", follow: f.id },
    { kind: "superseded", proposal: change.id },
    { kind: "superseded", proposal: stop.id },
  ]);

  /* neither waiting card can confirm onto the removed follow */
  const bytes = await readFile(storePath(home), "utf8");
  await refuses(ops.confirm(change.id), "state", `Proposal ${change.id} is superseded, not pending.`);
  await refuses(ops.confirm(stop.id), "state", `Proposal ${stop.id} is superseded, not pending.`);
  await refuses(ops.remove(f.id), "unknown", `No follow ${f.id}.`);
  assert.equal(await readFile(storePath(home), "utf8"), bytes);
});

test("a confirm whose follow is gone without a word is refused as unknown and stays pending", async () => {
  const home = freshHome();
  await mkdir(deskDir(home), { recursive: true });
  const card = {
    id: "fp_0000000b", ...OPENAI, sha256: followSha(OPENAI), replaces: "f_0000000a", origin: WEB, proposedAt: iso(T0), state: "pending",
  };
  await writeFile(storePath(home), JSON.stringify({ version: 1, follows: [], proposals: [card] }));
  const ops = followOps({ home, now: clock().now });
  await refuses(ops.confirm(card.id), "unknown", `Follow f_0000000a, which proposal ${card.id} replaces, has been removed.`);
  assert.equal((await store(home)).proposals[0]?.state, "pending");
});

/* ---------- the sweep, run by every act ---------- */

test("a proposal past its 7 days is refused as expired though nothing swept; the next act expires it", async () => {
  const home = freshHome();
  const c = clock();
  const ops = followOps({ home, now: c.now });
  const p = await ops.propose(input());
  c.advance(7 * DAY); // exactly 7 days: not yet
  await ops.sweep();
  assert.equal((await store(home)).proposals[0]?.state, "pending");

  c.advance(1);
  const bytes = await readFile(storePath(home), "utf8");
  const before = (await lines(home)).length;
  await refuses(ops.confirm(p.id), "state", `Proposal ${p.id} has expired.`);
  await refuses(ops.dismiss(p.id), "state", `Proposal ${p.id} has expired.`);
  assert.equal(await readFile(storePath(home), "utf8"), bytes, "a refusal writes nothing, its sweep included");
  assert.equal((await lines(home)).length, before);
  assert.deepEqual((await store(home)).follows, []);

  const q = await ops.propose({ ...ANTHROPIC, origin: WEB });
  const s = await store(home);
  assert.deepEqual(s.proposals.find((x) => x.id === p.id), { ...p, state: "expired", settledAt: iso(c.now()) });
  assert.equal(s.proposals.find((x) => x.id === q.id)?.state, "pending");
  assert.deepEqual((await lines(home)).slice(before), [
    { kind: "expired", proposal: p.id },
    { kind: "proposed", proposal: q.id, sha256: q.sha256 },
  ]);
  await refuses(ops.confirm(p.id), "state", `Proposal ${p.id} has expired.`);
});

test("a settled proposal is pruned after 30 days", async () => {
  const home = freshHome();
  const c = clock();
  const ops = followOps({ home, now: c.now });
  const p = await ops.propose(input());
  await ops.dismiss(p.id);
  const q = await ops.propose({ ...ANTHROPIC, origin: WEB });
  const { follow: f } = await ops.confirm(q.id);
  c.advance(30 * DAY);
  await ops.sweep();
  assert.equal((await store(home)).proposals.length, 2, "settled exactly 30 days ago: kept");

  c.advance(1);
  const before = (await lines(home)).length;
  await ops.sweep();
  const s = await store(home);
  assert.deepEqual(s.proposals, []);
  assert.deepEqual(s.follows, [f], "the follow stays");
  assert.equal((await lines(home)).length, before, "a prune writes no line");
});

/* ---------- an unreadable store ---------- */

test("a store cut mid-JSON loads unreadable, every act refuses as unreadable, and the file is never written over", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const f = await follow(ops, OPENAI);
  const p = await ops.propose({ ...ANTHROPIC, origin: WEB });
  const whole = await readFile(storePath(home), "utf8");
  const cut = whole.slice(0, Math.floor(whole.length / 2));
  await writeFile(storePath(home), cut);
  const before = (await lines(home)).length;

  const load = await loadFollows(home);
  assert.equal(load.ok, false);
  const error = load.ok ? "" : load.error;
  assert.match(error, /^follows\.json is not JSON: /);
  const acts: [string, () => Promise<unknown>][] = [
    ["propose", () => ops.propose(input({ name: "Mistral", names: ["Mistral"] }))],
    ["confirm", () => ops.confirm(p.id)],
    ["dismiss", () => ops.dismiss(p.id)],
    ["remove", () => ops.remove(f.id)],
    ["sweep", () => ops.sweep()],
  ];
  for (const [what, act] of acts) {
    await refuses(act(), "unreadable", error);
    assert.equal(await readFile(storePath(home), "utf8"), cut, `${what} wrote nothing over it`);
  }
  assert.equal((await lines(home)).length, before);
  await assert.rejects(followNames(home), (err: unknown) => {
    assert.ok(err instanceof Error);
    assert.equal(err.message, error);
    return true;
  });
  await assert.rejects(access(`${storePath(home)}.lock`), "no lock left behind");
});

test("each unreadable store says why in its own words; a store edited by hand loads with its own sha256", async () => {
  const home = freshHome();
  const ops = followOps({ home, now: clock().now });
  const f = await follow(ops, OPENAI);
  await ops.propose({ ...ANTHROPIC, origin: WEB });
  const good = JSON.parse(await readFile(storePath(home), "utf8"));
  const write = (raw: unknown) => writeFile(storePath(home), JSON.stringify(raw));
  const says = async (raw: unknown, error: string) => {
    await write(raw);
    assert.deepEqual(await loadFollows(home), { ok: false, error });
  };

  await says({ ...good, version: 2 }, "follows.json is not a version 1 store.");
  await says([], "follows.json is not a version 1 store.");
  await says({ ...good, follows: {} }, "follows.json is not a version 1 store.");
  /* the sentence names the record and the check it failed, the version check's own words among them (the re-review's
   * follow-up: a hand edit that fails for a character no one can see can be found) */
  await says({ ...good, follows: [{ ...good.follows[0], kind: "theme" }] }, "follows.json: follow 1 fails its check: kind must be company, share, index or person.");
  await says({ ...good, follows: [{ ...good.follows[0], id: "f_openai" }] }, "follows.json: follow 1 fails its check: its id is not f_ and eight lowercase hex digits.");
  await says({ ...good, follows: [{ ...good.follows[0], confirmedAt: "soon" }] }, "follows.json: follow 1 fails its check: its confirmedAt is not a time.");
  await says({ ...good, follows: [{ ...good.follows[0], proposal: "p1" }] }, "follows.json: follow 1 fails its check: its proposal is not fp_ and eight lowercase hex digits.");
  await says({ ...good, follows: [{ ...good.follows[0], origin: { kind: "fax" } }] }, "follows.json: follow 1 fails its check: its origin is not web or a phone network.");
  await says({ ...good, follows: ["OpenAI"] }, "follows.json: follow 1 fails its check: it is not an object.");
  await says({ ...good, follows: [{ ...good.follows[0], name: `Open${String.fromCodePoint(0x2800)}AI` }] },
    "follows.json: follow 1 fails its check: A follow's name holds no control, format or invisible character and no line break.");
  await says({ ...good, proposals: [{ ...good.proposals[0], state: "maybe" }] }, "follows.json: proposal 1 fails its check: its state is not pending, confirmed, dismissed, superseded or expired.");
  await says({ ...good, proposals: [good.proposals[0], { ...good.proposals[1], settledAt: iso(T0) }] }, "follows.json: proposal 2 fails its check: a pending proposal has no settledAt, a settled one has one.");
  await says({ ...good, proposals: [{ ...good.proposals[0], settledAt: undefined }] }, "follows.json: proposal 1 fails its check: a pending proposal has no settledAt, a settled one has one.");
  await says({ ...good, proposals: [{ ...good.proposals[0], remove: true }] }, "follows.json: proposal 1 fails its check: a stop names the follow it stops in replaces.");
  await says({ ...good, proposals: [{ ...good.proposals[0], names: [] }] }, `follows.json: proposal 1 fails its check: ${NAMES_REFUSAL}`);
  await says({ ...good, proposals: [{ ...good.proposals[0], id: "x" }] }, "follows.json: proposal 1 fails its check: its id is not fp_ and eight lowercase hex digits.");
  await says({ ...good, proposals: [{ ...good.proposals[0], proposedAt: "soon" }] }, "follows.json: proposal 1 fails its check: its proposedAt is not a time.");
  await says({ ...good, proposals: [{ ...good.proposals[0], replaces: "f_openai" }] }, "follows.json: proposal 1 fails its check: its replaces is not a follow's id.");
  await says({ ...good, proposals: [{ ...good.proposals[0], remove: "yes" }] }, "follows.json: proposal 1 fails its check: its remove is not true or false.");
  await says({ ...good, proposals: [{ ...good.proposals[0], follow: "f_openai" }] }, "follows.json: proposal 1 fails its check: its follow is not a follow's id.");
  /* a symbol of the record's own text in the sentence is folded to one line and cut, never a second line or a hidden mark */
  await says({ ...good, follows: [{ ...good.follows[0], listing: "HK", symbol: `ab\n${String.fromCodePoint(0x200b)}cdefghijklmnopq` }] },
    "follows.json: follow 1 fails its check: ab cdefghijk is not a HK symbol.");
  assert.deepEqual(checkFollowVersion({ ...OPENAI, listing: "HK", symbol: String.fromCodePoint(0x200b, 0x2800) }), { ok: false, error: "That is not a HK symbol." }, "nothing to show: no empty slot");
  await says({ ...good, follows: [good.follows[0], { ...good.follows[0], name: "Other", names: ["Other"] }] }, "follows.json holds one id twice.");

  await rm(storePath(home));
  await mkdir(storePath(home));
  assert.deepEqual(await loadFollows(home), { ok: false, error: "follows.json could not be read: EISDIR" });
  await rm(storePath(home), { recursive: true });

  /* by hand: a name changed, a short Hong Kong code - loaded in its one form and hashed from it */
  await write({ ...good, follows: [{ ...good.follows[0], name: "OpenAI Inc ", sha256: "0".repeat(64) }] });
  const [edited] = (await store(home)).follows;
  assert.equal(edited?.name, "OpenAI Inc");
  assert.equal(edited?.sha256, followSha({ ...OPENAI, name: "OpenAI Inc" }));
  assert.notEqual(edited?.sha256, f.sha256);
});

/* ---------- Review Focus 1: real interleavings under the lock ---------- */

test("two confirms at once make one follow and one confirmed line", async () => {
  const home = freshHome();
  const c = clock();
  const p = await followOps({ home, now: c.now }).propose(input());
  /* two windows, each its own ops over the one store */
  const left = followOps({ home, now: c.now });
  const right = followOps({ home, now: c.now });
  const [a, b] = await atOnce(home, () => [left.confirm(p.id), right.confirm(p.id)]);
  const first = valueOf<{ follow: Follow }>(a);
  assert.deepEqual(valueOf(b), first, "both windows answered the same");
  const s = await store(home);
  assert.deepEqual(s.follows, [first.follow]);
  assert.deepEqual((await lines(home)).map((l) => l.kind), ["proposed", "confirmed"]);
});

test("a removal confirmed in two windows at once stops the follow once and answers both the same", async () => {
  const home = freshHome();
  const c = clock();
  const ops = followOps({ home, now: c.now });
  const f = await follow(ops, OPENAI);
  const stop = await ops.propose({ replaces: f.id, remove: true, origin: WEB });
  const [a, b] = await atOnce(home, () => [followOps({ home, now: c.now }).confirm(stop.id), followOps({ home, now: c.now }).confirm(stop.id)]);
  assert.deepEqual(valueOf(b), valueOf(a));
  assert.deepEqual((await store(home)).follows, []);
  assert.deepEqual((await lines(home)).map((l) => l.kind), ["proposed", "confirmed", "proposed", "confirmed"]);
});

test("a confirm and a propose at once both land", async () => {
  const home = freshHome();
  const c = clock();
  const p = await followOps({ home, now: c.now }).propose(input());
  const [a, b] = await atOnce(home, () => [
    followOps({ home, now: c.now }).confirm(p.id),
    followOps({ home, now: c.now }).propose({ ...ANTHROPIC, origin: WEB }),
  ]);
  const { follow: f } = valueOf<{ follow: Follow }>(a);
  const q = valueOf<{ id: string }>(b);
  const s = await store(home);
  assert.deepEqual(s.follows.map((x) => x.id), [f.id]);
  assert.deepEqual(s.proposals.map((x) => [x.id, x.state]), [[p.id, "confirmed"], [q.id, "pending"]]);
  assert.deepEqual((await lines(home)).map((l) => l.kind).sort(), ["confirmed", "proposed", "proposed"]);
});

test("a dismiss and a confirm of one card at once: one answers, the other is refused as state, and the store is whole", async () => {
  const home = freshHome();
  const c = clock();
  const p = await followOps({ home, now: c.now }).propose(input());
  const [a, b] = await atOnce(home, () => [followOps({ home, now: c.now }).confirm(p.id), followOps({ home, now: c.now }).dismiss(p.id)]);
  assert.equal([a, b].filter((x) => x?.status === "fulfilled").length, 1);
  const refused = [a, b].find((x) => x?.status === "rejected");
  assert.ok(refused?.status === "rejected" && refused.reason instanceof FollowError && refused.reason.code === "state", String(refused));
  const s = await store(home);
  const state = s.proposals[0]?.state;
  assert.ok(state === "confirmed" || state === "dismissed", String(state));
  assert.equal(s.follows.length, state === "confirmed" ? 1 : 0);
});

test("the list's Stop racing a waiting change's confirm: one of the two orders, the store whole, never a change onto the removed follow", async () => {
  for (let round = 1; round <= 4; round++) {
    const home = freshHome();
    const c = clock();
    const ops = followOps({ home, now: c.now });
    const f = await follow(ops, OPENAI);
    const change = await ops.propose(input({ names: ["OpenAI", "Sora"], replaces: f.id }));
    const [stopped, confirmed] = await atOnce(home, () => [
      followOps({ home, now: c.now }).remove(f.id),
      followOps({ home, now: c.now }).confirm(change.id),
    ]);
    const removed = valueOf<Follow>(stopped); // the Stop lands either way
    const s = await store(home);
    assert.deepEqual(s.follows, [], "the follow is gone either way");
    const card = s.proposals.find((x) => x.id === change.id);
    const after = (await lines(home)).slice(3).map((l) => l.kind); // past proposed, confirmed, proposed
    if (confirmed?.status === "fulfilled") {
      /* the change first, onto the follow while it stood; the Stop then removed the changed follow */
      assert.deepEqual(removed, valueOf<{ follow: Follow }>(confirmed).follow);
      assert.equal(card?.state, "confirmed");
      assert.deepEqual(after, ["confirmed", "removed"]);
    } else {
      /* the Stop first: the waiting card superseded, its confirm refused */
      assert.ok(confirmed?.status === "rejected" && confirmed.reason instanceof FollowError, String(confirmed));
      assert.equal(confirmed.reason.code, "state");
      assert.equal(confirmed.reason.message, `Proposal ${change.id} is superseded, not pending.`);
      assert.deepEqual(removed, f);
      assert.equal(card?.state, "superseded");
      assert.deepEqual(after, ["removed", "superseded"]);
    }
  }
});

/* ---------- the leaf's weight ---------- */

/** Every URL a fresh node resolves while it imports `file` (a path under face/), as tests/desk-weight.test.ts probes. */
async function resolvedBy(file: string): Promise<string[]> {
  const code = [
    'import { registerHooks } from "node:module";',
    'import { pathToFileURL } from "node:url";',
    "const seen = [];",
    "registerHooks({ resolve(specifier, context, next) { const resolved = next(specifier, context); seen.push(resolved.url); return resolved; } });",
    `await import(pathToFileURL(${JSON.stringify(`${FACE}/${file}`)}).href);`,
    'process.stdout.write(seen.join("\\n"));',
  ].join("\n");
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { cwd: FACE, timeout: 60_000 });
  return stdout.split("\n").filter((line) => line !== "");
}

test("follow-shape.ts is a leaf: alone it loads no desk.ts and no follows.ts, nothing of src/ but symbols.ts", async () => {
  const src = `${pathToFileURL(join(FACE, "src")).href}/`;
  const urls = await resolvedBy("src/follow-shape.ts");
  const ours = [...new Set(urls.filter((url) => url.startsWith(src)).map((url) => url.slice(src.length)))].sort();
  assert.deepEqual(ours, ["follow-shape.ts", "symbols.ts"]);
  /* the store itself stays light: no js-yaml, no book */
  const store = await resolvedBy("src/follows.ts");
  assert.ok(store.some((url) => url.endsWith("/src/follows.ts")), "the probe saw the store load");
  assert.deepEqual(store.filter((url) => url.includes("/node_modules/js-yaml/") || url.endsWith("/src/desk-book.ts")), []);
});
