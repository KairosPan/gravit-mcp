/** One whole cn-market run on a real boot (modules spec §10 item 2, A22, §5.10, §5.11): gravit, played by
 * the stub, freezes the index (opening the run), the limit-up pools and the boards into that run, delegates to
 * role_cn_market_analyst, then to role_cn_reviewer (no market_run: the run is the market run), and reads the run
 * back; each role child, played by the stub too, reads its module's context and submits an artifact it builds
 * from that context's own text - ids from its derived and evidence lists, envelope fields copied - so the run
 * proves the contexts are usable as a role receives them. Pinned: the run sealed with three evidence files;
 * environment.json, sentiment.json and theme.json each an OK artifact, and the reviewer's counterevidence.json
 * one item against the sentiment, all named in artifacts[] and each passing its contract again when re-read
 * against a digest rebuilt from the sealed run's files; metrics.json's calls within budget and submitted
 * listing the four; the channel's runs card listing the run with four chips; gravit's prompt carrying the run
 * protocol.
 *
 * The boot: a temp DSH_HOME, port 0, the seat off, the default model the stub, `lunhui-runs`
 * over a temp strategies root holding a copy of the cn-market fixture (tests/fixtures/lunhui-strategies), read
 * through the folder reader wired where main.ts wires the memory's, the four freeze rows' `fetch` one
 * directory holding both fixture sets, and a fixture roles root whose cn-market-analyst is routed to the
 * stub. The clock: a freeze row's `config.now` is a function, and `bootFace` structured-clones every patch
 * (a function is a DataCloneError), so no patch can carry it into a booted row; the freezes read the
 * system clock instead, which this file shifts - `Date` replaced for the boot's lifetime by one whose
 * "now" starts at Friday 2026-10-23 15:00 China time, the session the Eastmoney fixtures carry, and
 * advances in real time.
 *
 * THE OWNER'S LESSONS on the run (src/memory-lunhui.ts). Once the run is sealed, a store made by
 * `createLunhuiLessons` over this boot's `lunhuiRuns` service, as main.ts makes it, is asked for the run. The memory
 * is the real gravit-memory package over a home made by its own `initHome` under the system's temporary directory,
 * opened through the face's own opener over the row the tree composed, with one caveat armed there through
 * `Memory.owner` - in this test only - that says `careful` for `buy`, scoped to the market `CN`; the leaders' price
 * facts are a stub, and the answers are kept in a directory under the system's temporary directory. The run was
 * sealed moments ago, so it is fresh: the answer is `checked`, its leaders exactly `leadersOf` the run's own view -
 * the fixture's limit-up pool has names on rungs of two boards and up, so there are some - each carrying the card
 * and each asked once; the kept file holds the answer; a second ask of the store, and a fresh store over the same
 * directory, add no recall.
 *
 * Own file, gated. */
import "./helpers/no-market.ts";
import "./helpers/no-memory.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";
import { SessionId, type Session } from "@deepseek-ai/dsh-session";
import { initHome, openMemory } from "gravit-memory";
import { setupFaceProfile } from "../src/setup.ts";
import type { SeatEntryLike } from "../src/account-seat.ts";
import { bootFace } from "../src/boot.ts";
import { wireFolders } from "./helpers/lunhui-folders.ts";
import type { LunhuiViewService } from "../src/lunhui-view.ts";
import { createLunhuiLessons, leadersOf } from "../src/memory-lunhui.ts";
import { composedMemoryRow } from "../src/memory-row.ts";
import { FACE_MEMORY_NAME, memoryOpener } from "../src/memory.ts";
import { ROLES_ROOT, readRoles } from "../src/roles.ts";
import { LUNHUI_RUN_PATH, readProtocol } from "../src/protocols.ts";
import { readAnalysisRuns } from "../src/channels.ts";
import { buildContext, validateEnvelope } from "../plugins/lunhui/lib/contract-core.mjs";
import { contract as environmentContract } from "../plugins/lunhui/lib/contracts/environment.mjs";
import { contract as sentimentContract } from "../plugins/lunhui/lib/contracts/sentiment.mjs";
import { contract as themeContract } from "../plugins/lunhui/lib/contracts/theme.mjs";
import { marketContract as reviewContract } from "../plugins/lunhui/lib/contracts/counterevidence.mjs";
import { MODULES as MODULE_TABLE } from "../plugins/lunhui/lib/modules.mjs";
import { makeBotsRoot } from "./bots-fixture.ts";
import { mountClient, remote, signIn } from "./remote.ts";
import { StubAdapter, type StubReply } from "./stub-llm.ts";

const gated = process.env.FACE_SMOKE !== "1";
const TESTS = dirname(fileURLToPath(import.meta.url));
const TENCENT = join(TESTS, "fixtures", "lunhui");
const EASTMONEY = join(TESTS, "fixtures", "lunhui-eastmoney");
const CN_MARKET = join(TESTS, "fixtures", "lunhui-strategies", "cn-market");
/** Friday 2026-10-23, 15:00 in China: after the close of the session the Eastmoney fixtures carry. */
const FRIDAY = Date.parse("2026-10-23T07:00:00.000Z");
const FREEZE_ROWS = ["lunhui-freeze-quotes", "lunhui-freeze-limit-up", "lunhui-freeze-boards", "lunhui-freeze-index"];
const MODULES = ["environment", "sentiment", "theme"] as const;
type Module = (typeof MODULES)[number];
/** The run's four artifacts: the analyst's three, then the reviewer's. */
const ARTIFACTS = [...MODULES, "counterevidence"] as const;
const CONTRACTS: Record<(typeof ARTIFACTS)[number], any> = { environment: environmentContract, sentiment: sentimentContract, theme: themeContract, counterevidence: reviewContract };
/** The one lesson armed in the memory. */
const LESSON = "cn-buying-careful";
const LESSON_WORDS = "Buying a limit-up leader the day after: size it small.";
/** The run protocol's first line (`dsh/profile/lunhui-run.md`, the `lunhui:run` section), read from the file. */
const RUN_HEADING = readProtocol(LUNHUI_RUN_PATH).split("\n")[0];

const sourceKind = (m: { source?: unknown }) => ((m.source ?? {}) as { kind?: string }).kind;
const textOf = (m: GenerateOptions["messages"][number]) => m.content.map((b) => "text" in b ? b.text : "").join("\n");
const lastHuman = (r: GenerateOptions) => [...r.messages].reverse().find((m) => ["user", "tool"].includes(String(sourceKind(m))));
/** The text of each tool result a request sends the model, in order. */
const toolTexts = (request: GenerateOptions) => request.messages.filter((m) => sourceKind(m) === "tool").map(textOf);
async function waitFor(label: string, check: () => boolean, ms = 60_000) {
  const until = Date.now() + ms;
  while (!check()) { if (Date.now() >= until) throw new Error(`timed out: ${label}`); await new Promise((r) => setTimeout(r, 20)); }
}

/** `Date` with its "now" moved to `at`, advancing in real time; a date built from arguments is unchanged. */
function shiftedDate(at: number): DateConstructor {
  const Real = Date;
  const offset = at - Real.now();
  const now = () => Real.now() + offset;
  return new Proxy(Real, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget),
    apply: () => new Real(now()).toString(),
    get: (target, key, receiver) => key === "now" ? now : Reflect.get(target, key, receiver),
  });
}

/** One directory holding both fixture sets, and the members of every fixture board (the freeze reads all four). */
async function fixtureDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "face-market-run-fixtures-"));
  await cp(TENCENT, dir, { recursive: true });
  await cp(EASTMONEY, dir, { recursive: true });
  for (const code of ["BK0493", "BK1099"]) await cp(join(EASTMONEY, "members-BK0715.json"), join(dir, `members-${code}.json`));
  return dir;
}

/* The artifacts the role child builds: each from the parsed context text alone. */
type Context = { module: string; status_expected: string; missing: string[]; evidence: any[]; derived: any[]; example: any; [field: string]: any };

/** The envelope fields, copied from the context, and the status it expects. */
function envelopeOf(context: Context) {
  const { module, contract_version, hypotheses_version, snapshot_id, run, as_of, session } = context;
  return { module, contract_version, hypotheses_version, snapshot_id, run, as_of, session, status: context.status_expected, missing_sources: [...context.missing] };
}
const need = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`the context lacks ${what}`);
  return value;
};
const derivedOf = (context: Context, measure: string, board?: string) =>
  need(context.derived.find((d) => d.measure === measure && (board === undefined || d.params?.board === board)), `the derived ${measure}${board ? ` of ${board}` : ""}`);

/** The index state from the sh000001 quote, the liquidity from the two markets' turnover: each its own claim. */
function environmentArtifact(context: Context) {
  const quote = need(context.evidence.find((e) => e.kind === "index" && e.symbol === "sh000001"), "the sh000001 index quote");
  const turnover = derivedOf(context, "total_turnover");
  const index_state = quote.changePercent > 0.3 ? "STRONG" : quote.changePercent < -0.3 ? "WEAK" : "NEUTRAL";
  return {
    ...envelopeOf(context),
    index_state,
    liquidity_state: "STABLE",
    cycle_anchor: "单日读数给出的工作标签，待后续交易日的冻结证据复核。",
    claims: [
      { id: "c1", basis: "CURRENT", evidence_ids: [quote.id], text: `${quote.name}收于 ${quote.last}，较前收变动 ${quote.changePercent}%，指数状态记为 ${index_state}。` },
      { id: "c2", basis: "CURRENT", evidence_ids: [turnover.id], text: `两市成交额合计约 ${Math.round(turnover.value / 1e8)} 亿元，流动性状态记为 STABLE。` },
    ],
    limitations: ["缺少前后交易日的对比读数。"],
  };
}

/** The money effect from yesterday's limit-ups, the freeze reading from the seal ratio, the state across both and the counts. */
function sentimentArtifact(context: Context) {
  const median = derivedOf(context, "yesterday_return_median");
  const seal = derivedOf(context, "seal_ratio");
  const streak = derivedOf(context, "streak_distribution");
  const counts = need(context.evidence.find((e) => e.kind === "counts"), "the market counts");
  const money_effect = median.value > 0 ? "POSITIVE" : median.value < 0 ? "NEGATIVE" : "MIXED";
  const freeze_type = seal.value >= 0.5 ? "NONE" : "ICE_POINT";
  const highest = Math.max(...Object.keys(streak.value).map(Number));
  return {
    ...envelopeOf(context),
    state: highest >= 3 && seal.value >= 0.5 ? "EXPANSION" : "CHAOS",
    money_effect,
    freeze_type,
    claims: [
      { id: "c1", basis: "CURRENT", evidence_ids: [median.id], text: `昨日涨停股本交易日涨跌幅中位数为 ${median.value}%，赚钱效应记为 ${money_effect}。` },
      { id: "c2", basis: "CURRENT", evidence_ids: [seal.id], text: `封板率约 ${seal.value.toFixed(2)}，冰点读数记为 ${freeze_type}。` },
      { id: "c3", basis: "CURRENT", evidence_ids: [streak.id, counts.id], text: `连板分布最高为 ${highest} 板；家数计数为上涨 ${counts.advancers} 家、下跌 ${counts.decliners} 家。` },
    ],
    limitations: [],
  };
}

/** One candidate, the board with the largest turnover share and a breadth; the stage on its breadth, the rotation on the runner-up's share. */
function themeArtifact(context: Context) {
  const shares = context.derived.filter((d) => d.measure === "turnover_share" && typeof d.value === "number").sort((a, b) => b.value - a.value);
  const top = need(shares.find((d) => typeof derivedOf(context, "breadth", d.params.board).value === "number"), "a board with a turnover share and a breadth");
  const second = need(shares.find((d) => d !== top), "a second board's turnover share");
  const code = top.params.board;
  const board = need(context.evidence.find((e) => e.kind === "board" && e.code === code), `the board item of ${code}`);
  const members = need(context.evidence.find((e) => e.kind === "members" && e.board === code), `the members item of ${code}`);
  const runnerUp = need(context.evidence.find((e) => e.kind === "board" && e.code === second.params.board), `the board item of ${second.params.board}`);
  const breadth = derivedOf(context, "breadth", code);
  return {
    ...envelopeOf(context),
    mainline_candidates: [{ board: code, name: board.name, evidence_ids: [board.id, members.id, breadth.id, top.id] }],
    theme_stage: "FERMENT",
    rotation: "ROTATING",
    claims: [
      { id: "c1", basis: "CURRENT", evidence_ids: [breadth.id], text: `${board.name}板块上涨占比约 ${breadth.value.toFixed(2)}，题材阶段记为 FERMENT。` },
      { id: "c2", basis: "CURRENT", evidence_ids: [second.id], text: `成交占比第二的板块为${runnerUp.name}，约 ${second.value.toFixed(2)}，轮动方向记为 ROTATING。` },
    ],
    limitations: [],
  };
}
const BUILD: Record<Module, (context: Context) => unknown> = { environment: environmentArtifact, sentiment: sentimentArtifact, theme: themeArtifact };

/** The reviewer's: one item against the sentiment artifact - its seal ratio a single session's reading - and a claim on that measure. */
function reviewArtifact(context: Context) {
  const sentiment = need(context.artifacts?.find((a: { module: string }) => a.module === "sentiment"), "the sentiment artifact");
  const seal = derivedOf(context, "seal_ratio");
  return {
    ...envelopeOf(context),
    items: [{ id: "x1", against: "sentiment", kind: "MISSING_EVIDENCE", text: "封板率只有一个交易日的读数，缺少前一交易日的对照。", evidence_ids: [seal.id, sentiment.id] }],
    claims: [{ id: "c1", basis: "CURRENT", evidence_ids: [seal.id], text: "所引封板率是本运行冻结的单日读数。" }],
    limitations: [],
  };
}

test("market run smoke: gravit freezes three sources into one run, the analyst submits three OK artifacts built from its contexts, the reviewer its counterevidence, the run reads back sealed and on the runs card, the owner's lessons on its leaders asked once and kept", { skip: gated && "set FACE_SMOKE=1", timeout: 180_000 }, async () => {
  const RealDate = Date;
  const bots = await makeBotsRoot();
  const fixtureRoles = await mkdtemp(join(tmpdir(), "face-market-run-roles-"));
  const strategies = await realpath(await mkdtemp(join(tmpdir(), "face-market-run-strategies-")));
  const root = await realpath(await mkdtemp(join(tmpdir(), "face-market-run-root-")));
  const home = await mkdtemp(join(tmpdir(), "face-market-run-home-"));
  const fixtures = await fixtureDir();
  const memoryDir = await mkdtemp(join(tmpdir(), "face-market-run-memory-"));
  const keptDir = await mkdtemp(join(tmpdir(), "face-market-run-kept-"));
  const memoryEnv = process.env.FACE_MEMORY_HOME;
  let dispose: (() => Promise<void>) | undefined;
  try {
    globalThis.Date = shiftedDate(FRIDAY);
    /* The owner's memory, made by the package on the shifted clock, with one caveat armed by the owner's door:
     * `careful` for `buy`, on the market CN; the environment names it for the boot. */
    const memoryHome = join(memoryDir, "home");
    assert.equal((await initHome(memoryHome)).created, true, "the package made the memory's home");
    const owner = openMemory(memoryHome);
    const proposal = await owner.propose("smoke-proposer", {
      what: "new", lesson: LESSON, reason: "A caveat for the market run smoke.",
      card: { id: LESSON, says: "careful", actions: ["buy"], strength: "caveat", scope: { market: ["CN"] }, words: LESSON_WORDS },
    });
    await owner.owner.edit(proposal.id);
    await owner.owner.arm(LESSON);
    process.env.FACE_MEMORY_HOME = memoryHome;
    for (const entry of readdirSync(ROLES_ROOT, { withFileTypes: true })) {
      if (entry.isDirectory()) await cp(join(ROLES_ROOT, entry.name), join(fixtureRoles, entry.name), { recursive: true });
    }
    for (const role of ["cn-market-analyst", "cn-reviewer"]) {
      const metaPath = join(fixtureRoles, role, "role.yml");
      writeFileSync(metaPath, readFileSync(metaPath, "utf8").replace(/^model: .*$/m, "model: stub/flash-standin"));
      assert.equal(readRoles(fixtureRoles).find((r) => r.id === role)!.model, "stub/flash-standin", `the fixture's ${role} is routed to the stub`);
    }
    // The channel's files without its analysis/ runs: a run a drill left in the checkout would be the listing's latest.
    await cp(CN_MARKET, join(strategies, "cn-market"), { recursive: true, filter: (source) => basename(source) !== "analysis" });
    await mkdir(join(root, ".git"));
    setupFaceProfile(home);
    const patchPath = join(home, "profiles", "face", "cordis.patch.yml");
    const patch = readFileSync(patchPath, "utf8").replace(/^\[\][ \t]*$/m, "");
    const freezeRows = FREEZE_ROWS.map((id) => `- id: ${id}\n  config:\n    fetch: ${JSON.stringify(fixtures)}\n`).join("");
    writeFileSync(patchPath, `${patch}\n- id: mcp-account\n  disabled: true\n- id: agent-default-model\n  config:\n    provider: stub\n    model: echo\n- id: lunhui-runs\n  config:\n    strategiesRoot: ${JSON.stringify(strategies)}\n${freezeRows}`);
    const booted = await bootFace({ profileName: "face", port: 0, dshHome: home, botsRoot: bots, rolesRoot: fixtureRoles });
    dispose = booted.dispose;
    const { ctx } = booted;
    // The strategies are read from the scratch root's THESIS.md, where main.ts wires the memory's.
    wireFolders(ctx, strategies);

    const requested = new Map<string, GenerateOptions[]>();
    const headers = new Map<string, Session["header"]>();
    /** Each child's brief, by its session id: the analyst's or the reviewer's. */
    const briefs = new Map<string, string>();
    /** The child's run id, read from its brief; gravit's, from the index freeze's reply. */
    const runFrom = (text: string) => need(/"run":"([^"]+)"/.exec(text)?.[1] ?? /run (\S+?)[。.]?$/m.exec(text)?.[1], "a run id");
    const script = (request: GenerateOptions): StubReply => {
      if (request.purpose !== undefined) return { kind: "text", text: "fixture" };
      const id = String(request.sessionId);
      requested.set(id, [...requested.get(id) ?? [], request]);
      const header = ctx.sessions.get(request.sessionId!)?.header;
      if (header !== undefined && !headers.has(id)) headers.set(id, { ...header });
      const results = toolTexts(request);
      if (header?.origin === "subagent") {
        const brief = request.messages.find((m) => sourceKind(m) !== "tool" && /MARKET_RUN|REVIEW_RUN/.test(textOf(m)));
        if (brief === undefined) return { kind: "text", text: "UNEXPECTED_CHILD" };
        briefs.set(id, textOf(brief));
        const review = /REVIEW_RUN cn-market run=(\S+)/.exec(textOf(brief));
        if (review !== null) {
          /* The reviewer: read without market_run, submit what it built from that read, report. */
          if (results.length === 0) return { kind: "tool", name: "lunhui_read_counterevidence_context", args: { strategy: "cn-market", run: review[1] } };
          if (results.length === 1) return { kind: "tool", name: "lunhui_submit_counterevidence", args: { strategy: "cn-market", run: review[1], analysis: JSON.stringify(reviewArtifact(JSON.parse(results[0]) as Context)) } };
          return { kind: "text", text: "REVIEW_REPORT: counterevidence submitted." };
        }
        /* The analyst: read, then submit what it built from that read, module by module; then report. */
        const run = runFrom(textOf(brief));
        const step = results.length;
        if (step >= MODULES.length * 2) return { kind: "text", text: "MARKET_REPORT: three artifacts submitted." };
        const module = MODULES[Math.floor(step / 2)];
        if (step % 2 === 0) return { kind: "tool", name: `lunhui_read_${module}_context`, args: { strategy: "cn-market", run } };
        const context = JSON.parse(results[step - 1]) as Context;
        return { kind: "tool", name: `lunhui_submit_${module}`, args: { strategy: "cn-market", run, analysis: JSON.stringify(BUILD[module](context)) } };
      }
      /* gravit: the protocol's four steps, one tool per request. */
      const trigger = lastHuman(request);
      if (results.length === 0) return trigger && textOf(trigger) === "RUN_MARKET" ? { kind: "tool", name: "lunhui_freeze_index", args: { strategy: "cn-market" } } : { kind: "text", text: "PARENT_DONE" };
      const run = runFrom(results[0]);
      switch (results.length) {
        case 1: return { kind: "tool", name: "lunhui_freeze_limit_up", args: { strategy: "cn-market", run } };
        case 2: return { kind: "tool", name: "lunhui_freeze_boards", args: { strategy: "cn-market", run } };
        case 3: return { kind: "tool", name: "role_cn_market_analyst", args: { description: "Analyse the market run", prompt: `MARKET_RUN: cn-market run ${run}` } };
        case 4: return { kind: "tool", name: "role_cn_reviewer", args: { description: "Review the market run", prompt: `REVIEW_RUN cn-market run=${run}` } };
        case 5: return { kind: "tool", name: "lunhui_read_run", args: { strategy: "cn-market", run } };
        default: return { kind: "text", text: "RUN_DONE" };
      }
    };
    ctx.llm.registerAdapter(["stub"], new StubAdapter(script));
    const base = `http://127.0.0.1:${ctx.webServer.port}`;
    mountClient(ctx);
    const cookie = await signIn(ctx, base);
    const { sessionId } = await remote<{ sessionId: string }>(base, cookie, "session/create", { request: { cwd: root } });
    const gravit = ctx.agents.get(SessionId(sessionId))!;
    await remote(base, cookie, "session/prompt", { request: { requestId: `market-run-${crypto.randomUUID()}`, sessionId, mode: "queue", content: [{ type: "text", text: "RUN_MARKET" }] } });
    const gravitRequests = () => requested.get(sessionId) ?? [];
    await waitFor("gravit's last request", () => gravitRequests().some((r) => toolTexts(r).length >= 6));
    await gravit.whenIdle();

    /* gravit's side: the protocol in its prompt, every tool result a success, the run read back last. */
    const gravitResults = toolTexts(gravitRequests().at(-1)!);
    assert.ok(textOf(gravitRequests()[0].messages[0]).includes(RUN_HEADING), "gravit's prompt carried the lunhui:run protocol");
    assert.equal(gravitResults.length, 6, `six tool results came back to gravit: ${gravitResults.map((t) => t.slice(0, 120)).join(" | ")}`);
    for (const text of gravitResults) assert.doesNotMatch(text, /^Error:/, `no tool call failed: ${text.slice(0, 300)}`);
    const run = runFrom(gravitResults[0]);
    assert.deepEqual(gravitResults.slice(0, 3).map((t) => [JSON.parse(t).run, JSON.parse(t).source, JSON.parse(t).session]),
      [[run, "index", "2026-10-23"], [run, "limit-up", "2026-10-23"], [run, "boards", "2026-10-23"]], "the three freezes landed in one run, on the fixtures' session");
    assert.match(gravitResults[3], /MARKET_REPORT/, "the analyst's report returned through the role tool");
    assert.match(gravitResults[4], /REVIEW_REPORT/, "the reviewer's report returned through its role tool");
    const readBack = JSON.parse(gravitResults[5]);
    assert.deepEqual([readBack.manifest.run, readBack.artifacts.map((a: { module: string }) => a.module).sort()], [run, [...ARTIFACTS].sort()], "the run read back with its four artifacts");

    /* The analyst's side: three reads, three accepted submits. */
    const childOf = (tag: string) => need([...headers.entries()].find(([id, h]) => h.origin === "subagent" && briefs.get(id)?.includes(tag))?.[0], `the ${tag} child`);
    const childId = childOf("MARKET_RUN");
    const childResults = toolTexts(requested.get(childId)!.at(-1)!);
    assert.equal(childResults.length, 6, "three reads and three submits came back to the child");
    for (const [i, module] of MODULES.entries()) {
      const context = JSON.parse(childResults[i * 2]) as Context;
      assert.equal(context.status_expected, "OK", `the ${module} context expects OK: every source it needs was frozen`);
      assert.equal(childResults[i * 2 + 1], JSON.stringify({ accepted: true, module, run }), `the ${module} artifact was accepted: ${childResults[i * 2 + 1].slice(0, 400)}`);
    }

    /* The reviewer's side: one read without market_run, expecting OK over the three accepted artifacts; one accepted submit. */
    const reviewResults = toolTexts(requested.get(childOf("REVIEW_RUN"))!.at(-1)!);
    assert.equal(reviewResults.length, 2, "the reviewer read once and submitted once");
    const reviewContext = JSON.parse(reviewResults[0]) as Context;
    assert.equal(reviewContext.status_expected, "OK", "the review context expects OK");
    assert.equal(Object.hasOwn(reviewContext, "market_run"), false, "a cn-market review cites no market run");
    assert.deepEqual(reviewContext.artifacts!.map((a: { module: string }) => a.module).sort(), [...MODULES].sort(), "the review sees the three market artifacts");
    assert.equal(reviewResults[1], JSON.stringify({ accepted: true, module: "counterevidence", run }), `the counterevidence artifact was accepted: ${reviewResults[1].slice(0, 400)}`);

    /* The run on disk: sealed, three evidence files, three artifacts named and valid on a re-read. */
    const runDir = join(strategies, "cn-market", "analysis", run);
    const manifest = JSON.parse(await readFile(join(runDir, "run.json"), "utf8"));
    assert.equal(typeof manifest.sealed_at, "string", "the run is sealed");
    assert.deepEqual(manifest.evidence.map((e: { source: string }) => e.source).sort(), ["boards", "index", "limit-up"]);
    const files = await readdir(runDir);
    assert.deepEqual(files.filter((f) => f.startsWith("evidence-")).sort(), ["evidence-boards.json", "evidence-index.json", "evidence-limit-up.json"]);
    assert.deepEqual([...manifest.artifacts].sort(), [...ARTIFACTS].sort(), "artifacts[] names the three modules and the review");
    const evidence = await Promise.all(manifest.evidence.map(async (entry: { source: string; session: string }) => ({
      source: entry.source, session: entry.session, items: JSON.parse(await readFile(join(runDir, `evidence-${entry.source}.json`), "utf8")).items,
    })));
    const accepted: Record<string, any> = {};
    for (const module of ARTIFACTS) {
      const text = await readFile(join(runDir, `${module}.json`), "utf8");
      const artifact = JSON.parse(text);
      assert.deepEqual([artifact.module, artifact.status, artifact.run, artifact.snapshot_id], [module, "OK", run, manifest.snapshot_id]);
      const contract = CONTRACTS[module];
      /* The digest as the read built it (lib/module-tool.mjs): the review reads the run's accepted market artifacts as they stood. */
      const { digest } = buildContext({
        module, run: manifest.run, manifest, evidence,
        sources: contract.sources, derivedFirst: contract.derivedFirst, derivedView: contract.derivedView, priority: contract.priority,
        hypotheses: contract.hypotheses, schema: contract.schema, hints: contract.hints, example: contract.example, required: contract.required,
        requiredAny: contract.requiredAny, evidenceRequired: contract.evidenceRequired, runArtifacts: contract.runArtifacts,
        artifacts: contract.runArtifacts === undefined ? undefined : Object.fromEntries(contract.runArtifacts.map((name: string) => [name, accepted[name]])),
      });
      assert.deepEqual(validateEnvelope(text, { module, context: digest, schema: contract.schema, owns: contract.owns, ownedBy: contract.ownedBy,
        exemptPaths: contract.exemptPaths, scopedFields: contract.scopedFields, rules: contract.rules }),
      artifact, `${module}.json passes its contract again against the sealed run`);
      accepted[module] = artifact;
      if (module === "counterevidence") {
        assert.deepEqual(artifact.items.map((item: { id: string; against: string }) => [item.id, item.against]), [["x1", "sentiment"]], "one item, against the sentiment artifact");
        continue;
      }
      const headline = MODULE_TABLE.find((entry) => entry.name === module)!.headline;
      assert.ok(headline.some((field) => !["UNKNOWN", undefined].includes(artifact[field]) && !(Array.isArray(artifact[field]) && artifact[field].length === 0)), `${module}.json states a reading, not only UNKNOWN`);
    }
    const metrics = JSON.parse(await readFile(join(runDir, "metrics.json"), "utf8"));
    assert.equal(metrics.freezes, 3, "three freezes counted");
    for (const module of ARTIFACTS) assert.ok(metrics.calls[module] >= 1 && metrics.calls[module] <= 10, `${module} within its ten calls (${metrics.calls[module]})`);
    assert.deepEqual([...metrics.submitted].sort(), [...ARTIFACTS].sort(), "submitted lists the four");

    /* The runs card: the run listed, sealed, with a chip per artifact. */
    const body = await readAnalysisRuns(join(strategies, "cn-market"));
    const row = body.runs.find((r) => r.run === run)!;
    assert.ok(row, "the runs card lists the run");
    assert.equal(row.sealed, true);
    assert.deepEqual(Object.keys(row.artifacts).sort(), [...ARTIFACTS].sort(), "four chips");
    for (const module of ARTIFACTS) assert.equal(row.artifacts[module].status, "OK");
    assert.equal(body.latestRun?.run, run, "and it is the latest run");

    /* The owner's lessons on the run's leaders, asked once by the face's own code and kept. */
    const runs = ctx.get("lunhuiRuns") as LunhuiViewService | undefined;
    assert.ok(runs !== undefined, "the Lunhui rows are mounted");
    const view = (strategy: string, runId: string): Promise<unknown> => runs.view(strategy, runId, { modules: [] });
    const loader = ctx.get("loader") as { entries(): Iterable<SeatEntryLike> };
    const open = memoryOpener(composedMemoryRow(loader.entries()));
    const memoryLog: string[] = [];
    const storeOf = () => createLunhuiLessons({
      dir: keptDir, view, open,
      facts: async () => ({ facts: { price: 10 }, sources: { price: "the smoke's stub quote" } }),
      log: (line) => { memoryLog.push(line); },
    });
    type RecallLine = { kind: string; by: string; symbol?: string; market?: string; considering?: string[]; applied?: string[] };
    const recalls = async (): Promise<RecallLine[]> =>
      (await readFile(join(memoryHome, "recalls.jsonl"), "utf8")).split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l) as RecallLine)
        .filter((l) => l.kind === "recall");
    const leaders = leadersOf(await view("cn-market", run));
    assert.ok(leaders.length > 0, "the fixture's pool has names on rungs of two boards and up");
    const store = storeOf();
    const lessons = await store.get("cn-market", run);
    assert.ok(lessons.state === "checked", `a fresh run is checked; saw ${JSON.stringify(lessons)}`);
    assert.deepEqual([lessons.strategy, lessons.run], ["cn-market", run], "keyed by the names the runs service gives");
    assert.deepEqual(lessons.leaders.map((l) => ({ code: l.code, boards: l.boards })), leaders, "the leaders are leadersOf the run's view, in its order");
    for (const leader of lessons.leaders) {
      assert.equal(leader.fault, undefined, `${leader.code} was asked without a fault`);
      assert.match(String(leader.recall), /\S/, `${leader.code}'s answer names its recall`);
      assert.deepEqual(leader.lessons.map((l) => [l.id, l.strength, l.says, l.words]), [[LESSON, "caveat", "careful", LESSON_WORDS]],
        `${leader.code} carries the card`);
    }
    const asked = await recalls();
    assert.deepEqual(asked.map((l) => [l.by, l.symbol, l.market, l.considering, l.applied]),
      leaders.map((l) => [FACE_MEMORY_NAME, l.code, "CN", ["buy"], [LESSON]]), "one recall a leader, in turn, by the face, for a buy in CN");
    assert.deepEqual(JSON.parse(await readFile(join(keptDir, "cn-market", `${run}.json`), "utf8")), lessons, "the kept file holds the answer");
    assert.deepEqual(await store.get("cn-market", run), lessons, "a second ask answers the same");
    assert.deepEqual(await storeOf().get("cn-market", run), lessons, "and so does a fresh store, from the kept file");
    assert.equal((await recalls()).length, asked.length, "neither added a recall");
    assert.deepEqual(memoryLog, [], "no ask faulted");
  } finally {
    globalThis.Date = RealDate;
    if (memoryEnv === undefined) delete process.env.FACE_MEMORY_HOME;
    else process.env.FACE_MEMORY_HOME = memoryEnv;
    await dispose?.();
    await Promise.all([bots, fixtureRoles, strategies, root, home, fixtures, memoryDir, keptDir].map((dir) => rm(dir, { recursive: true, force: true })));
  }
});

