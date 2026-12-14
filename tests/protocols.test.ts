import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { MEMORY_FILE, MEMORY_MAX_BYTES, MEMORY_PATH, MEMORY_PROBE, MEMORY_SECTION, PROTOCOLS_DIR, PROTOCOL_MAX_BYTES, readMemoryProtocol, readProtocol, readProtocols } from "../src/protocols.ts";
import { GRAVIT_PLUGIN_URL, ROLE_PLUGIN_URL, ROLES_ROOT, gravitRows, readRoles } from "../src/roles.ts";
import { apply, validateGravitConfig } from "../plugins/gravit.js";
import { MEMORY_SERVER, MEMORY_TOOLS } from "../src/memory-row.ts";

test("readProtocols: the memory's alone, from the profile directory or a given one", async () => {
  assert.deepEqual(readProtocols(), [readMemoryProtocol()]);
  const dir = await mkdtemp(join(tmpdir(), "face-protocols-"));
  try {
    const noMemory = join(dir, "memory.md");
    assert.throws(() => readProtocols(dir), (e: Error) => e.message === `${noMemory}: the protocol file is missing`, "an empty directory: the memory's file is named");
    await writeFile(noMemory, "Memory. Record first.\n");
    assert.deepEqual(readProtocols(dir), [{ name: "gravit:memory", probe: "mcp__memory__memory_recall", text: "Memory. Record first." }]);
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

/* Lunhui removal 2026-12-10: gravit's composed row carries the memory's protocol alone. */
test("gravit's prompt carries no Lunhui protocol", () => {
  const [row] = gravitRows(readRoles(ROLES_ROOT), { plugin: GRAVIT_PLUGIN_URL, rolePlugin: ROLE_PLUGIN_URL, protocols: readProtocols() }) as Array<{ config: { protocols?: Array<{ name: string }> } }>;
  assert.deepEqual(row.config.protocols?.map((p) => p.name), ["gravit:memory"]);
});
