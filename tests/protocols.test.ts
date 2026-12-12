import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { LUNHUI_MODULE_MAX_BYTES, LUNHUI_MODULE_PATH, LUNHUI_MODULE_SECTION, LUNHUI_RUN_PATH, LUNHUI_RUN_SECTION, MEMORY_FILE, MEMORY_MAX_BYTES, MEMORY_PATH, MEMORY_PROBE, MEMORY_SECTION, PROTOCOLS_DIR, PROTOCOL_MAX_BYTES, readMemoryProtocol, readProtocol, readProtocols } from "../src/protocols.ts";
import { ROLES_ROOT, readRoles } from "../src/roles.ts";
import { LUNHUI_TOOL_NAMES } from "../src/lunhui.ts";
import { LUNHUI_MODULE_SECTION as PLUGIN_MODULE_SECTION, LUNHUI_RUN_SECTION as PLUGIN_RUN_SECTION, apply, validateGravitConfig } from "../plugins/gravit.js";
import { MEMORY_SERVER, MEMORY_TOOLS } from "../src/memory-row.ts";

/** Both shipped protocol files, for the checks that hold of each. */
const SHIPPED = [LUNHUI_RUN_PATH, LUNHUI_MODULE_PATH];

/* The shipped run protocol (modules spec A9, §5.10, A22): Chinese, within its budget, no `{{`, and the
 * cn-market order - the index freeze opens the run, limit-up and boards join it, quotes are optional,
 * the market analyst is called once with the run id, then the reviewer without a market run, then
 * lunhui_read_run. */
test("the shipped lunhui-run.md reads, fits its budget, and states the cn-market order", () => {
  assert.ok(readFileSync(LUNHUI_RUN_PATH).length <= PROTOCOL_MAX_BYTES, "lunhui-run.md is at most 3,000 bytes");
  const text = readProtocol(LUNHUI_RUN_PATH);
  assert.equal(text.includes("{{"), false);
  assert.ok(/[一-鿿]/.test(text), "the protocol is Chinese");
  const market = text.slice(0, text.indexOf("## 策略目录"));
  const at = (name: string) => market.indexOf(name);
  for (const name of ["lunhui_freeze_index", "lunhui_freeze_limit_up", "lunhui_freeze_boards", "lunhui_freeze_quotes", "role_cn_market_analyst", "role_cn_reviewer", "lunhui_read_run"]) assert.ok(at(name) >= 0, `names ${name}`);
  assert.ok(at("lunhui_freeze_index") < at("lunhui_freeze_limit_up") && at("lunhui_freeze_limit_up") < at("role_cn_market_analyst")
    && at("lunhui_freeze_boards") < at("role_cn_market_analyst"), "the freezes, then the analyst");
  assert.ok(at("role_cn_market_analyst") < at("role_cn_reviewer") && at("role_cn_reviewer") < at("lunhui_read_run"), "the analyst, then the reviewer, then the read");
  assert.ok(market.slice(at("role_cn_reviewer")).includes("不传 market_run"), "the market reviewer takes no market run");
  assert.ok(market.includes("可选"), "quotes are optional");
  for (const word of ["cn-market", "RUN_SEALED", "analysis/", "NOT_A_ROLE", "NOT_EVALUABLE", "delayed", "memory_strategy", "theme.json", "lunhui_present"]) assert.ok(text.includes(word), `carries ${word}`);
});

/* The strategy channel (spec §5.10, A5, A22, A27): find the market run by lunhui_read_run on cn-market
 * without a run - the day's or the previous trading day's sealed run - choose candidates from its
 * theme's members and pools (read from the market run's evidence files, ../cn-market/analysis/<run>/,
 * since the read returns headlines only), freeze their quotes on the strategy, the stock analyst for
 * the leader with both run ids, then - once the leader is accepted - the reviewer with both and the
 * analyst again for the mode, then lunhui_read_run. A WAIT, a NOT_EVALUABLE artifact and a refused mode are results; a
 * stale market run means a fresh market run and a re-read with it, which a sealed strategy run allows
 * until its leader is accepted - so no "a sealed run cannot be re-anchored" reason. */
test("lunhui-run.md states the strategy channel's order after the cn-market one", () => {
  const text = readProtocol(LUNHUI_RUN_PATH);
  const strategy = text.indexOf("## 策略目录");
  assert.ok(strategy > text.indexOf("role_cn_reviewer"), "the strategy channel follows the market one");
  const part = text.slice(strategy, text.indexOf("## 规则"));
  const at = (word: string, from = 0) => part.indexOf(word, from);
  const find = at("lunhui_read_run");
  assert.ok(find >= 0 && part.slice(find, at("mainline_candidates")).includes("不带 run"), "the market run found without a run");
  assert.ok(part.slice(0, at("mainline_candidates")).includes("cn-market"), "on cn-market");
  assert.ok(part.includes("前一个交易日") && part.includes("当日"), "the day's or the previous trading day's (A5)");
  const leader = at("role_cn_stock_analyst");
  const reviewer = at("role_cn_reviewer");
  const mode = at("role_cn_stock_analyst", leader + 1);
  assert.ok(find < at("mainline_candidates") && at("mainline_candidates") < at("lunhui_freeze_quotes") && at("lunhui_freeze_quotes") < leader, "the market run, candidates, their quotes, then the leader");
  assert.ok(leader >= 0 && leader < reviewer && reviewer < mode && at("lunhui_read_run", mode) > mode, "leader, reviewer, mode, then the run read back");
  assert.ok(leader < at("写 leader") && at("写 leader") < reviewer && mode < at("写 mode"), "the first analyst call writes the leader, the second the mode");
  assert.ok(part.slice(reviewer, mode).includes("被接受"), "the mode waits for the leader's acceptance");
  assert.ok(part.slice(at("写 leader"), reviewer).includes("被接受"), "the reviewer waits for the leader's acceptance too - a review read before it is NOT_EVALUABLE for good");
  const pick = part.slice(at("mainline_candidates"), at("lunhui_freeze_quotes"));
  assert.ok(pick.includes("evidence-boards.json") && pick.includes("evidence-limit-up.json"), "the members and pools are named where they live - lunhui_read_run returns headlines only");
  assert.doesNotMatch(text, /先冻结新的/, "a fresh unread market run is unsealed and refused");
  for (const word of ["market_run", "1–4", "sh60", "sz00", "WAIT", "NOT_EVALUABLE", "被拒的 mode", "STALE_MARKET_RUN", "重读"]) assert.ok(part.includes(word), `carries ${word}`);
  assert.doesNotMatch(text, /不能改引/, "a sealed strategy run can be re-read with a fresh market run");
  const stale = part.slice(part.indexOf("STALE_MARKET_RUN"));
  assert.ok(stale.slice(0, stale.indexOf("。")).includes("上一节") && stale.includes("开新的"), "a stale read is cured by a whole sealed market run, or a new strategy run when that run itself is stale");
  assert.doesNotMatch(text, /以后加入|现在没有/, "the reviewer is no longer to come");
});

/* Every lunhui_* tool a protocol names is one the composed rows register (src/lunhui.ts), so a
 * later plan's tool cannot be described before it exists, nor a tool renamed under the protocol. */
test("every lunhui_* tool lunhui-run.md and lunhui-module.md name is a tool the Lunhui rows register", () => {
  const registered = new Set<string>(LUNHUI_TOOL_NAMES);
  for (const path of SHIPPED) {
    const named = [...new Set(readProtocol(path).match(/\blunhui_[a-z_]+/g) ?? [])].sort();
    assert.ok(named.length > 0, `${path} names a lunhui_* tool`);
    assert.deepEqual(named.filter((tool) => !registered.has(tool)), [], `${path} names ${named.join(", ")}`);
  }
});

test("the section names are the same in src/protocols.ts and plugins/gravit.js", () => {
  assert.equal(LUNHUI_RUN_SECTION, PLUGIN_RUN_SECTION);
  assert.equal(LUNHUI_MODULE_SECTION, PLUGIN_MODULE_SECTION);
});

/* A protocol names the role it delegates to by tool name, and nothing else ties the two. */
test("every role_* tool lunhui-run.md and lunhui-module.md name is a role the shipped library has", () => {
  const shipped = new Set(readRoles(ROLES_ROOT).map((role) => role.tool));
  for (const path of SHIPPED) {
    const named = [...new Set(readProtocol(path).match(/\brole_[a-z0-9_]+/g) ?? [])].sort();
    assert.ok(named.length > 0, `${path} names a role_* tool`);
    assert.deepEqual(named.filter((tool) => !shipped.has(tool)), [], `${path} names ${named.join(", ")}`);
  }
});

/* The single-module protocol (modules-cards spec G4, Appendix C): Chinese, within its own 1,500-byte
 * budget under the loader's 3,000, no `{{`, and the rules a card's message needs. */
test("the shipped lunhui-module.md reads, fits its own budget under the loader's, is Chinese, and states the single-module rules", () => {
  const bytes = readFileSync(LUNHUI_MODULE_PATH).length;
  assert.ok(bytes <= LUNHUI_MODULE_MAX_BYTES, `lunhui-module.md is ${bytes} bytes; its budget is ${LUNHUI_MODULE_MAX_BYTES}`);
  assert.equal(LUNHUI_MODULE_MAX_BYTES, 1500);
  assert.ok(LUNHUI_MODULE_MAX_BYTES < PROTOCOL_MAX_BYTES);
  const text = readProtocol(LUNHUI_MODULE_PATH);
  assert.ok(/[一-鿿]/.test(text) && !text.includes("{{"));
  for (const word of ["只做这一个模块", "lunhui:run", "role_cn_market_analyst", "点名只写", "没点名", "封存", "lunhui_freeze_quotes", "role_cn_stock_analyst", "role_cn_reviewer", "反证在 mode 之前", "ALREADY_SUBMITTED", "STALE_MARKET_RUN", "MISSING_EVIDENCE", "不自行开新的市场运行", "NOT_EVALUABLE", "delayed", "lunhui_present"]) assert.ok(text.includes(word), `carries ${word}`);
  const at = (w: string) => text.indexOf(w);
  assert.ok(at("counterevidence 只在") < at("mode 只在"), "the reviewer's rule before the mode's");
  assert.ok(at("开新运行（cn-market）") < at("已有运行："), "a new run's freeze rule before the existing-run rule");
});

test("the module protocol's budget is its own, under the loader's: 1,500 bytes read, 1,501 still read by the loader but failed by the budget check", async () => {
  const dir = await mkdtemp(join(tmpdir(), "face-module-protocol-"));
  try {
    const at = join(dir, "lunhui-module.md"); await writeFile(at, "运".repeat(LUNHUI_MODULE_MAX_BYTES / 3));
    assert.equal(readProtocol(at).length, LUNHUI_MODULE_MAX_BYTES / 3);
    const over = join(dir, "over.md"); await writeFile(over, "运".repeat(LUNHUI_MODULE_MAX_BYTES / 3) + "\n");
    assert.equal(readProtocol(over).length, LUNHUI_MODULE_MAX_BYTES / 3, "the loader admits it (under 3,000)");
    assert.ok(readFileSync(over).length > LUNHUI_MODULE_MAX_BYTES, "and the budget check is what refuses it");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("readProtocols: the run and module protocols, gated on lunhui_read_run, then the memory's, from the profile directory or a given one", async () => {
  assert.deepEqual(readProtocols(), [
    { name: LUNHUI_RUN_SECTION, probe: "lunhui_read_run", text: readProtocol(LUNHUI_RUN_PATH) },
    { name: LUNHUI_MODULE_SECTION, probe: "lunhui_read_run", text: readProtocol(LUNHUI_MODULE_PATH) },
    readMemoryProtocol(),
  ]);
  assert.equal(LUNHUI_RUN_SECTION, "lunhui:run");
  assert.equal(LUNHUI_MODULE_SECTION, "lunhui:module");
  assert.equal(LUNHUI_RUN_PATH, join(PROTOCOLS_DIR, "lunhui-run.md"));
  assert.equal(LUNHUI_MODULE_PATH, join(PROTOCOLS_DIR, "lunhui-module.md"));
  const dir = await mkdtemp(join(tmpdir(), "face-protocols-"));
  try {
    await writeFile(join(dir, "lunhui-run.md"), "\n# 运行\n\n先冻结。\n");
    const onlyRun = join(dir, "lunhui-module.md");
    assert.throws(() => readProtocols(dir), (e: Error) => e.message === `${onlyRun}: the protocol file is missing`, "the run file alone: the module file is named");
    await writeFile(onlyRun, "# 单模块\n\n只做这一个。\n");
    const noMemory = join(dir, "memory.md");
    assert.throws(() => readProtocols(dir), (e: Error) => e.message === `${noMemory}: the protocol file is missing`, "the Lunhui files alone: the memory's file is named");
    await writeFile(noMemory, "Memory. Record first.\n");
    assert.deepEqual(readProtocols(dir), [
      { name: "lunhui:run", probe: "lunhui_read_run", text: "# 运行\n\n先冻结。" },
      { name: "lunhui:module", probe: "lunhui_read_run", text: "# 单模块\n\n只做这一个。" },
      { name: "gravit:memory", probe: "mcp__memory__memory_recall", text: "Memory. Record first." },
    ]);
    const empty = await mkdtemp(join(tmpdir(), "face-protocols-"));
    try {
      const missing = join(empty, "lunhui-run.md");
      assert.throws(() => readProtocols(empty), (e: Error) => e.message === `${missing}: the protocol file is missing`, "neither file: the run file is named");
    } finally { await rm(empty, { recursive: true, force: true }); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

/* readCycle's refusals, path-first, plus one: the section does not interpolate, but a `{{` in a
 * protocol is refused all the same (spec §5.10: no `{{`), so the file never reads as a template. */
test("readProtocol: trimmed; missing, unreadable, empty, oversized and templated refused path-first", async () => {
  const dir = await mkdtemp(join(tmpdir(), "face-protocols-"));
  try {
    const missing = join(dir, "no-such.md");
    assert.throws(() => readProtocol(missing), (e: Error) => e.message === `${missing}: the protocol file is missing`);
    assert.throws(() => readProtocol(relative(process.cwd(), missing)), (e: Error) => e.message === `${missing}: the protocol file is missing`);
    const notAFile = join(dir, "a-directory.md");
    await mkdir(notAFile);
    assert.throws(() => readProtocol(notAFile), (e: Error) => e.message.startsWith(`${notAFile}: cannot be read: `) && e.message.includes("EISDIR"));
    const empty = join(dir, "empty.md");
    await writeFile(empty, "  \n");
    assert.throws(() => readProtocol(empty), (e: Error) => e.message === `${empty}: the protocol is empty`);
    const templated = join(dir, "templated.md");
    await writeFile(templated, "先冻结 {{run}}。\n");
    assert.throws(() => readProtocol(templated), (e: Error) => e.message === `${templated}: contains {{, which a protocol may not`);
    const single = join(dir, "single.md");
    await writeFile(single, "{run} 是一个字面量。\n");
    assert.equal(readProtocol(single), "{run} 是一个字面量。", "a single brace is prose");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

/* The cap counts raw bytes, inclusive: 1,000 three-byte characters are exactly the limit. */
test("readProtocol: the limit is inclusive and counts raw bytes - PROTOCOL_MAX_BYTES accepted, one more refused", async () => {
  const dir = await mkdtemp(join(tmpdir(), "face-protocols-"));
  try {
    assert.equal(PROTOCOL_MAX_BYTES, 3000);
    const atLimit = join(dir, "at-limit.md");
    await writeFile(atLimit, "运".repeat(PROTOCOL_MAX_BYTES / 3));
    assert.equal(readProtocol(atLimit), "运".repeat(PROTOCOL_MAX_BYTES / 3));
    const over = join(dir, "over.md");
    await writeFile(over, "运".repeat(PROTOCOL_MAX_BYTES / 3) + "\n");
    assert.throws(() => readProtocol(over), (e: Error) => e.message === `${over}: is ${PROTOCOL_MAX_BYTES + 1} bytes; the limit is ${PROTOCOL_MAX_BYTES}`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

/* The memory's section (memory-connect plan 1, Task 3): what only this host knows about the
 * memory's tools - the Market's spelling of a symbol, whose call is registered when, the facts the
 * face can compute for a lesson card, and the seat's notes as another store. Gated on the recall
 * tool, by the full name the MCP row registers it under (`mcp__<server>__<raw>`). */
test("the memory's section: its file, its cap, its probe", () => {
  const p = readMemoryProtocol();
  assert.deepEqual({ name: p.name, probe: p.probe }, { name: "gravit:memory", probe: "mcp__memory__memory_recall" });
  assert.equal(MEMORY_SECTION, "gravit:memory");
  assert.equal(MEMORY_PROBE, `mcp__${MEMORY_SERVER}__${MEMORY_TOOLS[0]}`, "the probe is the row's recall tool, by its registered name");
  assert.equal(MEMORY_PATH, join(PROTOCOLS_DIR, MEMORY_FILE));
  assert.equal(MEMORY_MAX_BYTES, 1000);
  assert.ok(statSync(MEMORY_PATH).size <= 1000, `memory.md is ${statSync(MEMORY_PATH).size} bytes`);
  for (const word of ["600519", "whose: agent", "whose: owner", "change_5d_pct", "portfolio_memory"]) assert.ok(p.text.includes(word), word);
  assert.equal(p.text.includes("{{"), false);
});

test("three protocols for gravit, in order", () => assert.deepEqual(readProtocols().map((p) => p.name), ["lunhui:run", "lunhui:module", "gravit:memory"]));

test("a memory.md over 1,000 bytes is refused, path first", async () => {
  const dir = await mkdtemp(join(tmpdir(), "face-memory-protocol-"));
  try {
    const at = join(dir, MEMORY_FILE);
    await writeFile(at, "m".repeat(MEMORY_MAX_BYTES));
    assert.equal(readMemoryProtocol(dir).text, "m".repeat(MEMORY_MAX_BYTES), "exactly the cap is read");
    await writeFile(at, "m".repeat(MEMORY_MAX_BYTES) + "\n");
    assert.throws(() => readMemoryProtocol(dir), (e: Error) => e.message === `${at}: is ${MEMORY_MAX_BYTES + 1} bytes; the limit is ${MEMORY_MAX_BYTES}`);
    await rm(at);
    assert.throws(() => readMemoryProtocol(dir), (e: Error) => e.message === `${at}: the protocol file is missing`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

/** A stand-in scope for the plugin's `apply`, as tests/gravit-plugin.test.ts builds one: the sections
 *  it registers, and a registry whose `get(name, scope)` resolves a name the scope lists in `visible`. */
function fakeScope() {
  const sections: Array<{ name: string; text: unknown }> = [];
  const ctx = {
    effect(fn: () => unknown) { return fn(); },
    systemPrompt: {
      section(section: { name: string; text: unknown }) { sections.push(section); return () => {}; },
      getSectionOrder: () => 10_000,
    },
    tools: { get: (name: string, scope?: { visible?: readonly string[] }) => scope?.visible?.includes(name) ? { name } : undefined },
  };
  return { ctx, sections };
}

test("the section is in a prompt only where the recall tool can be called", () => {
  const memory = readMemoryProtocol();
  const tree = fakeScope();
  apply(tree.ctx, { protocols: [memory] });
  const section = tree.sections.find((s) => s.name === MEMORY_SECTION)!;
  assert.ok(section, "registered under its own name");
  const textFor = (visible: string[], header: object) => (section.text as (c: unknown) => string)({ scope: { visible }, agent: { session: { header } } });
  const withRecall = ["read", ...MEMORY_TOOLS.map((raw) => `mcp__memory__${raw}`)];
  assert.equal(textFor(withRecall, { id: "root", isSeeded: false }), memory.text, "a root session that can call the recall tool: the text");
  assert.equal(textFor(withRecall, { id: "fork", origin: "subagent", isSeeded: true }), memory.text, "a fork child: the same text");
  assert.equal(textFor(["read", "grep"], { id: "root", isSeeded: false }), "", "the recall tool not callable (no row, or a mask without it): nothing");
  assert.equal(textFor(withRecall, { id: "spawn", origin: "subagent", isSeeded: false }), "", "a delegated child that is not a fork: nothing");
});

test("the plugin takes the router's contract with the memory's section", () => {
  assert.equal(validateGravitConfig({ router: { text: "T", root: "/r" }, protocols: [readMemoryProtocol()] }), undefined);
  const tree = fakeScope();
  apply(tree.ctx, { router: { text: "T", root: "/r" }, protocols: [readMemoryProtocol()] });
  assert.deepEqual(tree.sections.map((s) => s.name).sort(), ["deployment:today", "gravit:memory", "gravit:router"]);
});
