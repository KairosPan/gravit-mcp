// face/tests/follow-tools.test.ts
/** The conversation's two follow tools (src/follow-tools.ts) over the real store (src/follows.ts) and a fake Market:
 * the tools and their descriptions, the operator-turn guard, the secret check, an unlisted follow proposed without the
 * Market, a listed one checked against it - refused when the Market lists no such symbol or cannot be asked (plan 3's
 * Review Focus 3) -, a new Hong Kong follow taking the Market's symbol and name, a change and a stop, the list of
 * follows and waiting cards - a card past the store's proposal lifetime left out -, and that no tool confirms,
 * dismisses or removes a follow. The Market's two reads are fakes answering by query and recording each query asked; a
 * query they were not given is a 404 with no JSON. The tools are handed the store's `propose` alone, as their type
 * asks: a tool that reached any other act would fail its case. Each case's harness home sits INSIDE the repository,
 * under tests/tmp/follow-tools-<pid>/, and is removed afterwards. Every secret here is made up. Offline. */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertSupportedJsonSchema, validateJsonSchemaValue } from "@deepseek-ai/dsh-tools";
import type { TaskOrigin } from "../src/conversation.ts";
import { deskDir } from "../src/desk.ts";
import type { DeskToolDefinition } from "../src/desk-tools.ts";
import type { ListingReads } from "../src/follow-listing.ts";
import { FOLLOW_CARRIES_SECRET, FOLLOW_NO_MARKET, followToolDefinitions } from "../src/follow-tools.ts";
import { followOps, loadFollows } from "../src/follows.ts";
import { OPERATOR_ONLY } from "../src/task-tools.ts";
import type { UpstreamAnswer } from "../src/upstream-proxy.ts";

const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_DIR = join(FACE, "tests", "tmp", `follow-tools-${process.pid}`);
before(async () => {
  await rm(TEST_DIR, { recursive: true, force: true });
  await mkdir(TEST_DIR, { recursive: true });
});
after(() => rm(TEST_DIR, { recursive: true, force: true }));

let made = 0;
/** A fresh harness home, with no desk directory yet. */
const freshHome = (): string => join(TEST_DIR, String(++made));

/** The secret check: a text holding `sk-` carries one. */
const hasSecret = (text: string): boolean => text.includes("sk-");
/** A made-up key the check takes. */
const KEY = "sk-Qx7v9JfK2mWp4Ld8Zt";

const exec = { signal: new AbortController().signal };
const byName = (defs: DeskToolDefinition[], name: string): DeskToolDefinition => defs.find((d) => d.name === name)!;
const WEB = { kind: "web" } as const;

/* ---------- the Market ---------- */

/** A 200 answer with `{ ok: true, ...body }`. */
const ok = (body: Record<string, unknown>): UpstreamAnswer => ({ status: 200, body: JSON.stringify({ ok: true, ...body }) });
/** A `quotes` answer of one row. */
const rows = (...quotes: Record<string, unknown>[]): UpstreamAnswer => ok({ quotes });

/** The Market these cases ask: NVDA on its US list and ZZZZ not; Tencent on Hong Kong's and 99999 refused there; Korea,
 * Taiwan and China each naming a share by a name no follow can be matched by. */
const ANSWERS: { explore: Record<string, UpstreamAnswer>; quotes: Record<string, UpstreamAnswer> } = {
  explore: {
    "q=NVDA&key=stock%3ANVDA&limit=1": ok({ items: [{ key: "stock:NVDA", name: "NVIDIA Corporation", price: 132.61 }], missing: [] }),
    "q=ZZZZ&key=stock%3AZZZZ&limit=1": ok({ items: [], missing: [] }),
  },
  quotes: {
    "pairs=hk%7C00700": rows({ venue: "hk", symbol: "00700", market: { symbol: "00700", name: "TENCENT", price: 512.5 } }),
    "pairs=hk%7C99999": rows({ venue: "hk", symbol: "99999", refusal: { ok: false, code: "E_MARKET_BAD_REQUEST", layer: "MARKET", message: "no Hong Kong quote for 99999" } }),
    /* 41 characters */
    "pairs=kr%7C005930": rows({ venue: "kr", symbol: "005930", market: { name: "Samsung Electronics Company Limited Prefs", price: 55_000 } }),
    "pairs=tw%7C2330": rows({ venue: "tw", symbol: "2330", market: { name: "TSMC\nTaiwan Semiconductor", price: 1_000 } }),
    "pairs=china%7C600519": rows({ venue: "china", symbol: "600519", market: { price: 1_500 } }),
    /* a source with no name for it falls back to the code, or a form of it */
    "pairs=tw%7C2317": rows({ venue: "tw", symbol: "2317", market: { name: "2317", price: 200 } }),
    "pairs=hk%7C09988": rows({ venue: "hk", symbol: "09988", market: { name: "9988.hk", price: 80 } }),
    "pairs=hk%7C00388": rows({ venue: "hk", symbol: "00388", market: { name: "388", price: 300 } }),
    /* a name a source should never have sent: it holds a key */
    "pairs=kr%7C000660": rows({ venue: "kr", symbol: "000660", market: { name: `Hynix ${KEY}`, price: 180_000 } }),
    "pairs=ix%7Cjp%3An225": rows({ venue: "ix", symbol: "jp:n225", market: { name: "N225", price: 39_000 } }),
  },
};

/** The Market's two reads answering from {@link ANSWERS}, and the queries each was asked. */
function market(): { reads: ListingReads; asked: string[] } {
  const asked: string[] = [];
  const NONE: UpstreamAnswer = { status: 404, body: "not found" };
  return {
    asked,
    reads: {
      explore: async (query) => { asked.push(`explore ${query}`); return ANSWERS.explore[query] ?? NONE; },
      quotes: async (query) => { asked.push(`quotes ${query}`); return ANSWERS.quotes[query] ?? NONE; },
    },
  };
}

/** The Market down: neither read can be asked. */
const DOWN: ListingReads = { explore: async () => ({ unreachable: "ECONNREFUSED" }), quotes: async () => ({ unreachable: "ECONNREFUSED" }) };

/* ---------- the tools ---------- */

/** The two tools over a fresh home, handed the store's `propose` alone; `ops`, the store's own, for a case to make
 * follows with. `operator` and `origin` are read on every call; `reads` is the Market's (the fake by default, null for
 * none wired); `now`, the tools' clock (the wall clock by default). */
function setup(over: { operator?: () => boolean; origin?: () => TaskOrigin; reads?: ListingReads | null; now?: () => number } = {}) {
  const home = freshHome();
  const ops = followOps({ home });
  const fake = market();
  const reads = over.reads === null ? undefined : over.reads ?? fake.reads;
  const defs = followToolDefinitions({ propose: (input) => ops.propose(input) }, {
    home, operatorTurn: over.operator ?? (() => true), ...(over.origin === undefined ? {} : { turnOrigin: over.origin }), hasSecret,
    ...(reads === undefined ? {} : { listing: reads }), ...(over.now === undefined ? {} : { now: over.now }),
  });
  return { home, ops, defs, asked: fake.asked, propose: byName(defs, "follow_propose"), list: byName(defs, "follow_list") };
}

const OPENAI = { name: "OpenAI", kind: "company", listing: "unlisted", names: ["OpenAI", "奥特曼", "Sam Altman", "ChatGPT"] };
const TENCENT = { name: "腾讯", kind: "share", listing: "HK", symbol: "700", names: ["腾讯控股", "腾讯"] };
const NVDA = { name: "NVIDIA", kind: "share", listing: "US", symbol: "nvda", names: ["NVIDIA", "英伟达"] };
const ALTMAN = { name: "Sam Altman", kind: "person", names: ["Sam Altman", "奥特曼"], note: "runs OpenAI; bears on MSFT and NVDA" };

type Answer = Record<string, unknown> & { proposal: string; sha256: string; names: string[]; symbol?: string };

/** `out` against the tool's output schema, as dsh-tools checks each result: no violation. */
function fitsSchema(tool: DeskToolDefinition, out: unknown): void {
  assert.deepEqual(validateJsonSchemaValue(tool.output.schema as never, out), [], JSON.stringify(out));
}

/** The pending proposals in the store. */
async function pending(home: string) {
  const load = await loadFollows(home);
  assert.ok(load.ok);
  return load.store.proposals.filter((p) => p.state === "pending");
}

/** That `home`'s store was never written. */
async function nothingStored(home: string): Promise<void> {
  await assert.rejects(readFile(join(deskDir(home), "follows.json")), { code: "ENOENT" });
}

/* ---------- the cases ---------- */

const PROPOSE_DESCRIPTION =
  "Propose following a name's news: a company listed anywhere or nowhere, a share, an index or a person. Use it when the operator asks to follow something's news, to watch it, or to stop following it (then replaces with remove: true). Only in a turn the operator's message opened. It adds nothing: the operator sees a card in the browser and confirms it there. Until they do, nothing changes: never say it is done. kind is company, share, index or person. listing is US, HK, KR, TW, CN or index with symbol as the Market writes it (NVDA, 00700, 005930, 2330, 600519, jp:n225), or unlisted; a person has none and needs a note naming the companies it bears on. names are 1 to 10 names it is matched by in Chinese and English news, people and products included (OpenAI, 奥特曼, Sam Altman, ChatGPT). replaces is the id of the follow this changes. A price threshold is not a follow: the operator writes it in desk/rules.yml.";

test("the two tools, in order, with their descriptions", () => {
  const { defs, propose, list } = setup();
  assert.deepEqual(defs.map((d) => d.name), ["follow_propose", "follow_list"]);
  assert.equal(propose.description, PROPOSE_DESCRIPTION);
  for (const needle of ["desk/rules.yml", "remove: true", "confirms it there", "nothing changes: never say it is done"]) assert.ok(propose.description.includes(needle), needle);
  assert.equal(list.description, "The names the operator follows and the cards still waiting: ids, names, kinds, listings, what each is matched by.");
  /* none required: the code says what each case needs */
  assert.equal("required" in propose.parameters, false);
  assert.equal(propose.parameters.additionalProperties, false);
  assert.deepEqual(Object.keys(propose.parameters.properties as object), ["name", "kind", "listing", "symbol", "names", "note", "replaces", "remove"]);
  for (const tool of defs) {
    /* dsh-tools' ToolRuntime.register runs this on every output schema */
    assert.doesNotThrow(() => assertSupportedJsonSchema(tool.output.schema as never), tool.name);
    assert.equal(tool.timeoutMs, 15_000);
  }
  assert.deepEqual(propose.presentCall({ name: "OpenAI" }), { card: "generic", title: "Propose follow: OpenAI", kind: "read" });
  /* a stop is titled by the follow it stops */
  assert.deepEqual(propose.presentCall({ replaces: "f_0123abcd", remove: true }), { card: "generic", title: "Propose stop: f_0123abcd", kind: "read" });
});

test("outside an operator's turn it is refused with OPERATOR_ONLY and nothing is stored", async () => {
  const { home, propose, asked } = setup({ operator: () => false });
  for (const args of [OPENAI, TENCENT, { ...OPENAI, name: `OpenAI ${KEY}` }]) {
    await assert.rejects(propose.execute(args, exec), (err: Error) => err.message === OPERATOR_ONLY);
  }
  assert.deepEqual(asked, [], "the Market is not asked");
  await nothingStored(home);
});

test("a secret in the name, a name or the note is refused without echoing it, before anything is stored", async () => {
  const { home, propose, asked } = setup();
  for (const args of [
    { ...OPENAI, name: `OpenAI ${KEY}` },
    { ...OPENAI, names: ["OpenAI", KEY] },
    { ...ALTMAN, note: `runs OpenAI with ${KEY}` },
    { ...TENCENT, symbol: KEY },
    { replaces: "f_0123abcd", remove: true, names: [KEY] },
  ]) {
    let message = "";
    await assert.rejects(propose.execute(args, exec), (err: Error) => { message = err.message; return true; });
    assert.equal(message, FOLLOW_CARRIES_SECRET);
    assert.equal(message, "the follow carries a secret; say it without the key");
    for (let i = 0; i + 4 <= KEY.length; i++) assert.equal(message.includes(KEY.slice(i, i + 4)), false, `echoes ${KEY.slice(i, i + 4)}`);
  }
  assert.deepEqual(asked, [], "the Market is not asked");
  await nothingStored(home);
});

test("an unlisted company proposes without asking the Market", async () => {
  const { home, propose, asked } = setup();
  const out = await propose.execute(OPENAI, exec) as Answer;
  assert.match(out.proposal, /^fp_[0-9a-f]{8}$/);
  assert.match(out.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(out, { ok: true, proposal: out.proposal, sha256: out.sha256, name: "OpenAI", kind: "company", listing: "unlisted", names: OPENAI.names });
  fitsSchema(propose, out);
  assert.deepEqual(asked, [], "no read asked");
  const [stored, ...rest] = await pending(home);
  assert.deepEqual(rest, []);
  assert.equal(stored!.id, out.proposal);
  assert.equal(stored!.sha256, out.sha256);
  assert.deepEqual(stored!.origin, WEB);

  /* a person: no listing, its note, no read */
  const person = await propose.execute(ALTMAN, exec) as Answer;
  assert.deepEqual(person, { ok: true, proposal: person.proposal, sha256: person.sha256, name: "Sam Altman", kind: "person", listing: null, names: ALTMAN.names, note: ALTMAN.note });
  fitsSchema(propose, person);
  assert.deepEqual(asked, []);

  /* the store's own check, its refusal as it is, before any read */
  await assert.rejects(propose.execute({ ...OPENAI, symbol: "OPAI" }, exec), { message: "An unlisted follow names no symbol." });
  await assert.rejects(propose.execute({ ...TENCENT, symbol: "TENCENT" }, exec), { message: "TENCENT is not a HK symbol." });
  assert.deepEqual(asked, []);

  /* a phone turn's proposal records its origin */
  const phone = setup({ origin: () => ({ kind: "phone", network: "telegram" }) });
  await phone.propose.execute(OPENAI, exec);
  assert.deepEqual((await pending(phone.home))[0]!.origin, { kind: "phone", network: "telegram" });
});

test("a listed follow is checked against the Market: a symbol it lacks is refused, nothing stored", async () => {
  const { home, propose, asked } = setup();
  await assert.rejects(propose.execute({ ...TENCENT, symbol: "99999" }, exec), { message: "the Market lists no HK 99999: no Hong Kong quote for 99999" });
  await assert.rejects(propose.execute({ ...NVDA, symbol: "ZZZZ" }, exec), { message: "the Market lists no US ZZZZ: the Market's list has no US share ZZZZ" });
  assert.deepEqual(asked, ["quotes pairs=hk%7C99999", "explore q=ZZZZ&key=stock%3AZZZZ&limit=1"]);
  await nothingStored(home);
});

test("the Market not answering refuses a listed follow and lets an unlisted one through", async () => {
  const { home, propose } = setup({ reads: DOWN });
  await assert.rejects(propose.execute(TENCENT, exec), { message: "The Market could not check 00700 on HK (ECONNREFUSED); nothing was proposed. Try again shortly." });
  await assert.rejects(propose.execute(NVDA, exec), { message: "The Market could not check NVDA on US (ECONNREFUSED); nothing was proposed. Try again shortly." });
  await nothingStored(home);
  /* a reason in words reads as well */
  const worded = setup({ reads: {
    /* NVDA a 503; any other symbol a 200 whose missing names the US share source: the list was not read */
    explore: async (query) => (query.startsWith("q=NVDA&")
      ? { status: 503, body: "" }
      : ok({ items: [], missing: [{ venue: "cboe", venueName: "US stocks", connected: false, why: "Nasdaq did not answer in time", code: "E_VENUE_UNREACHABLE" }] })),
    quotes: async () => ({ status: 429, body: "" }),
  } });
  await assert.rejects(worded.propose.execute(TENCENT, exec), { message: "The Market could not check 00700 on HK (busy); nothing was proposed. Try again shortly." });
  await assert.rejects(worded.propose.execute(NVDA, exec), { message: "The Market could not check NVDA on US (the Market answered 503); nothing was proposed. Try again shortly." });
  await assert.rejects(worded.propose.execute({ name: "Apple", kind: "share", listing: "US", symbol: "AAPL", names: ["Apple"] }, exec),
    { message: "The Market could not check AAPL on US (the Market's US list is not answering); nothing was proposed. Try again shortly." });
  await nothingStored(worded.home);
  const out = await propose.execute(OPENAI, exec) as Answer;
  assert.equal(out.ok, true);
  const person = await propose.execute(ALTMAN, exec) as Answer;
  assert.deepEqual([person.ok, person.listing], [true, null], "a person has no listing to check");
  assert.deepEqual((await pending(home)).map((p) => p.id), [out.proposal, person.proposal], "the unlisted one and the person alone are stored");

  /* no Market wired at all */
  assert.equal(FOLLOW_NO_MARKET, "the Market's reads are not wired here, so a listed follow cannot be checked; tell the operator");
  const bare = setup({ reads: null });
  await assert.rejects(bare.propose.execute(TENCENT, exec), { message: FOLLOW_NO_MARKET });
  await assert.rejects(bare.propose.execute(NVDA, exec), { message: FOLLOW_NO_MARKET });
  await nothingStored(bare.home);
  assert.equal((await bare.propose.execute(OPENAI, exec) as Answer).ok, true);
  assert.equal((await bare.propose.execute(ALTMAN, exec) as Answer).ok, true);
  assert.equal((await pending(bare.home)).length, 2);
});

test("a Hong Kong follow takes the Market's symbol and name; a change keeps the names it is given", async () => {
  const { home, ops, propose, asked } = setup();
  const out = await propose.execute(TENCENT, exec) as Answer;
  assert.equal(out.symbol, "00700");
  assert.deepEqual(out.names, ["腾讯控股", "腾讯", "TENCENT"]);
  assert.deepEqual(out, { ok: true, proposal: out.proposal, sha256: out.sha256, name: "腾讯", kind: "share", listing: "HK", symbol: "00700", names: ["腾讯控股", "腾讯", "TENCENT"] });
  fitsSchema(propose, out);
  assert.deepEqual(asked, ["quotes pairs=hk%7C00700"], "asked in the Market's form");
  const [stored] = await pending(home);
  assert.equal(stored!.symbol, "00700");
  assert.deepEqual(stored!.names, ["腾讯控股", "腾讯", "TENCENT"], "the names as stored, the listing's forms left to the match");

  /* ten names given: none appended */
  const ten = ["腾讯控股", "腾讯", "微信", "WeChat", "QQ音乐", "王者荣耀", "马化腾", "Pony Ma", "Tencent Cloud", "腾讯云"];
  assert.deepEqual((await propose.execute({ ...TENCENT, names: ten }, exec) as Answer).names, ten);
  /* already among them, compared without case */
  assert.deepEqual((await propose.execute({ ...TENCENT, names: ["Tencent", "腾讯"] }, exec) as Answer).names, ["Tencent", "腾讯"]);
  /* a US share takes the Market's ticker and never its name */
  const us = await propose.execute(NVDA, exec) as Answer;
  assert.deepEqual([us.symbol, us.names], ["NVDA", ["NVIDIA", "英伟达"]]);

  /* a change that drops the Market's name keeps it dropped; it still takes the Market's symbol */
  const followed = (await ops.confirm(out.proposal)).follow;
  assert.deepEqual(followed.names, ["腾讯控股", "腾讯", "TENCENT"]);
  const change = await propose.execute({ ...TENCENT, names: ["腾讯控股", "腾讯", "微信"], replaces: followed.id }, exec) as Answer;
  assert.deepEqual([change.symbol, change.names, change.replaces], ["00700", ["腾讯控股", "腾讯", "微信"], followed.id]);
});

test("a Market name that is no name to match by is not appended", async () => {
  const { propose } = setup();
  /* a name the store would refuse: 41 characters, a line break, none at all */
  const kr = await propose.execute({ name: "Samsung", kind: "share", listing: "KR", symbol: "005930", names: ["Samsung", "三星"] }, exec) as Answer;
  assert.deepEqual([kr.symbol, kr.names], ["005930", ["Samsung", "三星"]]);
  const tw = await propose.execute({ name: "TSMC", kind: "share", listing: "TW", symbol: "2330", names: ["TSMC", "台积电"] }, exec) as Answer;
  assert.deepEqual(tw.names, ["TSMC", "台积电"]);
  const cn = await propose.execute({ name: "贵州茅台", kind: "share", listing: "CN", symbol: "600519", names: ["贵州茅台", "茅台"] }, exec) as Answer;
  assert.deepEqual(cn.names, ["贵州茅台", "茅台"]);
  /* a Market name that is the code, a form of it or an index's id - a bare code would match unrelated numbers - is not appended */
  const hon = await propose.execute({ name: "鸿海", kind: "share", listing: "TW", symbol: "2317", names: ["鸿海", "Foxconn"] }, exec) as Answer;
  assert.deepEqual(hon.names, ["鸿海", "Foxconn"]);
  const baba = await propose.execute({ name: "阿里巴巴", kind: "share", listing: "HK", symbol: "9988", names: ["阿里巴巴", "Alibaba"] }, exec) as Answer;
  assert.deepEqual([baba.symbol, baba.names], ["09988", ["阿里巴巴", "Alibaba"]]);
  const hkex = await propose.execute({ name: "港交所", kind: "share", listing: "HK", symbol: "388", names: ["港交所", "HKEX"] }, exec) as Answer;
  assert.deepEqual([hkex.symbol, hkex.names], ["00388", ["港交所", "HKEX"]], "digits alone are a code, whatever their zeros");
  const nikkei = await propose.execute({ name: "日经225", kind: "index", listing: "index", symbol: "JP:N225", names: ["日经225", "Nikkei"] }, exec) as Answer;
  assert.deepEqual([nikkei.symbol, nikkei.names], ["jp:n225", ["日经225", "Nikkei"]]);
  /* a Market name the secret check flags */
  const hynix = await propose.execute({ name: "SK hynix", kind: "share", listing: "KR", symbol: "000660", names: ["SK hynix", "海力士"] }, exec) as Answer;
  assert.deepEqual([hynix.symbol, hynix.names], ["000660", ["SK hynix", "海力士"]]);
  assert.equal(JSON.stringify(hynix).includes(KEY), false);
});

test("replaces and remove", async () => {
  const { ops, propose, asked } = setup({ reads: DOWN });
  const openai = (await ops.confirm((await ops.propose({ ...OPENAI, origin: WEB })).id)).follow;

  /* a change answers what it replaces */
  const change = await propose.execute({ ...OPENAI, names: [...OPENAI.names, "Sora"], replaces: openai.id }, exec) as Answer;
  assert.equal(change.replaces, openai.id);
  assert.equal("remove" in change, false);
  assert.deepEqual(change.names, [...OPENAI.names, "Sora"]);
  fitsSchema(propose, change);

  /* a stop answers remove and the follow's own version, whatever else it was handed */
  const stop = await propose.execute({ replaces: openai.id, remove: true, name: "Other" }, exec) as Answer;
  assert.deepEqual(stop, {
    ok: true, proposal: stop.proposal, sha256: openai.sha256, name: "OpenAI", kind: "company", listing: "unlisted", names: OPENAI.names,
    replaces: openai.id, remove: true,
  });
  fitsSchema(propose, stop);

  /* a listed follow's stop goes to the store with the Market down: nothing to check */
  const tencent = (await ops.confirm((await ops.propose({ ...TENCENT, symbol: "00700", origin: WEB })).id)).follow;
  const off = await propose.execute({ replaces: tencent.id, remove: true }, exec) as Answer;
  assert.deepEqual([off.symbol, off.remove, off.replaces], ["00700", true, tencent.id]);
  assert.deepEqual(asked, []);

  await assert.rejects(propose.execute({ remove: true }, exec), { message: "remove needs replaces: the follow to stop." });
});

test("follow_list: the follows and the waiting cards; an unreadable store answers its error", async () => {
  const { home, ops, list } = setup();
  const confirmed = async (input: Record<string, unknown>) => (await ops.confirm((await ops.propose({ ...input, origin: WEB })).id)).follow;
  const openai = await confirmed(OPENAI);
  const tencent = await confirmed({ ...TENCENT, symbol: "00700", names: ["腾讯控股", "TENCENT"] });
  const altman = await confirmed(ALTMAN);
  const change = await ops.propose({ ...OPENAI, names: ["OpenAI", "ChatGPT"], replaces: openai.id, origin: WEB });
  const stop = await ops.propose({ replaces: tencent.id, remove: true, origin: WEB });
  await ops.dismiss((await ops.propose({ name: "Anthropic", kind: "company", listing: "unlisted", names: ["Anthropic"], origin: WEB })).id);

  const out = await list.execute({}, exec);
  assert.deepEqual(out, {
    follows: [
      { id: openai.id, name: "OpenAI", kind: "company", listing: "unlisted", names: OPENAI.names },
      { id: tencent.id, name: "腾讯", kind: "share", listing: "HK", symbol: "00700", names: ["腾讯控股", "TENCENT"] },
      { id: altman.id, name: "Sam Altman", kind: "person", listing: null, names: ALTMAN.names, note: ALTMAN.note },
    ],
    pending: [
      { proposal: change.id, name: "OpenAI", replaces: openai.id },
      { proposal: stop.id, name: "腾讯", replaces: tencent.id, remove: true },
    ],
  });
  fitsSchema(list, out);

  await writeFile(join(deskDir(home), "follows.json"), "{ cut short");
  const broken = await list.execute({}, exec) as { error: string };
  assert.deepEqual(Object.keys(broken), ["error"]);
  assert.match(broken.error, /^follows\.json is not JSON/);
  fitsSchema(list, broken);
});

test("follow_list leaves out a card past the store's 7-day proposal lifetime, and sweeps nothing", async () => {
  const T0 = Date.parse("2026-11-20T15:00:00.000Z");
  const { home, list } = setup({ now: () => T0 + 7 * 86_400_000 + 1 });
  let at = T0;
  const clocked = followOps({ home, now: () => at });
  const old = await clocked.propose({ ...OPENAI, origin: WEB });
  at = T0 + 1;
  const edge = await clocked.propose({ name: "Anthropic", kind: "company", listing: "unlisted", names: ["Anthropic"], origin: WEB });
  /* 7 days and 1 ms old: left out; 7 days exactly: still waiting, as the store's sweep counts it */
  assert.deepEqual(await list.execute({}, exec), { follows: [], pending: [{ proposal: edge.id, name: "Anthropic" }] });
  assert.deepEqual((await pending(home)).map((p) => p.id), [old.id, edge.id], "the store is not swept by a read");
});

test("no tool confirms, dismisses or removes a follow: the module calls none of the store's acts that do", async () => {
  const source = await readFile(join(FACE, "src", "follow-tools.ts"), "utf8");
  assert.match(source, /\bops\.propose\(/, "the store is reached through ops");
  assert.deepEqual([...source.matchAll(/\bops\s*(\.\s*\w+|\[)/g)].map((m) => m[0].replace(/\s/g, "")), ["ops.propose", "ops.propose"], "ops' propose alone");
  assert.doesNotMatch(source, /\b(confirm|dismiss|remove)\s*\(/, "no call of confirm, dismiss or remove");
  assert.doesNotMatch(source, /\b(confirm|dismiss|remove)\b[^;]*\}\s*=\s*ops\b/, "none taken out of ops");
  /* and the tools, handed the store's propose alone (every case above is too), run each path without reaching another act */
  const { ops, propose, list } = setup();
  const id = (await ops.confirm((await ops.propose({ ...OPENAI, origin: WEB })).id)).follow.id;
  await propose.execute({ ...OPENAI, names: ["OpenAI"], replaces: id }, exec);
  await propose.execute({ replaces: id, remove: true }, exec);
  await propose.execute(TENCENT, exec);
  await list.execute({}, exec);
});
