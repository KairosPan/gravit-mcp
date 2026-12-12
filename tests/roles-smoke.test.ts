/** Role delegation on a real tree: `role_auditor` and `role_worker` (the face's
 * role tool, plugins/role.mjs, D20) start a one-shot child on the role's own
 * preset, `role-<id>`, whose persona is the role's (shadowing gravit's), whose
 * tools are exactly the role's allow list (`role_*` tools absent, `gravit:roles`
 * and `gravit:cycle` blank), and whose report returns through the tool; the
 * auditor's child reads the root `GRAVIT.md` in its `agent-instructions`
 * baseline; a `subagent_fork` child - seeded and unrestricted - is assembled
 * gravit's system text byte for byte (the roles list and the cycle contract
 * included) and gravit's tools, the premise of its inherited prefix's cache
 * reuse; a plain `subagent` child - unseeded and as unrestricted - reads neither
 * section although it can call `create_goal` and every role tool; dsh's two
 * native tools return `started subagent <id>` and report through the parent's
 * `subagent-settled` notice; cancelling gravit's turn while a role child is
 * mid-turn ends the call `aborted` and tears the child down; a role naming a
 * tool the tree lacks fails loudly at delegation, no child created. The two roles are fixtures made from the real `roles/_template`
 * under the test's own roles root, handed to the boot as `rolesRoot`; the MCP
 * tools they name are stand-ins registered under a server name nothing real
 * uses. The second case refuses a role whose tools the tree lacks; the third
 * boots the two shipped roles, `pdf-page-reader` and `source-reader` (fixture
 * copies, the reader's route on the stub). Own file, gated. */
import "./helpers/no-market.ts";
import "./helpers/no-memory.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";
import { SessionId, type Session } from "@deepseek-ai/dsh-session";
import { assembleContextFor } from "@deepseek-ai/dsh-agent";
import { renderPrompt } from "@deepseek-ai/dsh-system-prompt";
import { setupFaceProfile } from "../src/setup.ts";
import { bootFace } from "../src/boot.ts";
import { PERSONA_PATH, readPersona } from "../src/persona.ts";
import { ROLE_TEMPLATE, ROLES_ROOT, readRoles } from "../src/roles.ts";
import { makeBotsRoot } from "./bots-fixture.ts";
import { mountClient, remote, signIn } from "./remote.ts";
import { StubAdapter, type StubReply } from "./stub-llm.ts";

const gated = process.env.FACE_SMOKE !== "1";
/** Planted in the fixture root's GRAVIT.md: what an `agent-instructions` baseline carries when it read the file. */
const GRAVIT_MARK = "GRAVIT-ROOT-MARK-7f3a";
/** The opening words of the research-cycle contract (`dsh/profile/cycle.md`, the `gravit:cycle` section): enough
 *  to tell whether the section reached a prompt, without copying the contract into a test. The em dash is U+2014. */
const CYCLE_HEADING = "Step 0 — ask once";
const sourceKind = (m: { source?: unknown }) => ((m.source ?? {}) as { kind?: string }).kind;
const textOf = (m: GenerateOptions["messages"][number]) => m.content.map((b) => "text" in b ? b.text : "").join("\n");
const lastHuman = (r: GenerateOptions) => [...r.messages].reverse().find((m) => ["user", "tool"].includes(String(sourceKind(m))));
/** The first UTF-16 index where two strings differ, -1 when they are equal: a failure names where. */
function firstDifference(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}
async function waitFor(label: string, check: () => boolean, ms = 30_000) {
  const until = Date.now() + ms;
  while (!check()) { if (Date.now() >= until) throw new Error(`timed out: ${label}`); await new Promise((r) => setTimeout(r, 20)); }
}

/** The fixture roles: each a copy of the repository's real `roles/_template` with its own persona and
 *  allow list. The auditor reads only; the worker runs commands, writes, and owns its background jobs. */
const FIXTURE_ROLES: Record<string, { persona: string; allow: string[] }> = {
  auditor: { persona: "You are the auditor, a fixture role that reads only.", allow: ["read", "glob", "grep", "skill", "mcp__fixture__lookup", "mcp__fixture__history"] },
  worker: { persona: "You are the worker, a fixture role with hands.", allow: ["bash", "job_output", "job_list", "job_kill", "read", "write", "glob", "grep", "skill", "mcp__fixture__lookup", "mcp__fixture__fetch"] },
};
async function makeFixtureRolesRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "face-roles-lib-"));
  await cp(join(ROLES_ROOT, ROLE_TEMPLATE), join(root, ROLE_TEMPLATE), { recursive: true });
  for (const [id, role] of Object.entries(FIXTURE_ROLES)) {
    await cp(join(ROLES_ROOT, ROLE_TEMPLATE), join(root, id), { recursive: true });
    await writeFile(join(root, id, "ROLE.md"), `${role.persona}\n`);
    await writeFile(join(root, id, "role.yml"), `name: ${id}\ndescription: the ${id} fixture role\nallow:\n${role.allow.map((name) => `  - ${name}\n`).join("")}`);
  }
  return root;
}

test("roles smoke: persona, exact tools, the report, the baseline, a fork's identical prefix, a spawn's blank sections, an abort, and a loud failure for a missing tool", { skip: gated && "set FACE_SMOKE=1", timeout: 180_000 }, async () => {
  const bots = await makeBotsRoot();
  const rolesRoot = await makeFixtureRolesRoot();
  const root = await realpath(await mkdtemp(join(tmpdir(), "face-roles-root-")));
  const home = await mkdtemp(join(tmpdir(), "face-roles-home-"));
  let dispose: (() => Promise<void>) | undefined;
  try {
    await mkdir(join(root, ".git"));
    await writeFile(join(root, "GRAVIT.md"), `# fixture\n${GRAVIT_MARK}\n`);
    setupFaceProfile(home);
    const patchPath = join(home, "profiles", "face", "cordis.patch.yml");
    const patch = readFileSync(patchPath, "utf8").replace(/^\[\][ \t]*$/m, "");
    writeFileSync(patchPath, `${patch}\n- id: mcp-account\n  disabled: true\n- id: agent-default-model\n  config:\n    provider: stub\n    model: echo\n`);
    const booted = await bootFace({ profileName: "face", port: 0, dshHome: home, botsRoot: bots, rolesRoot });
    dispose = booted.dispose;
    const { ctx } = booted;
    const tools = ctx.get("tools") as { register(d: unknown): () => void; schemas(scope?: object): { name: string }[] };
    /* Stand-ins under the exact names the fixture roles allow, plus one neither does. */
    const mcpNames = new Set(readRoles(rolesRoot).flatMap((r) => r.allow).filter((n) => n.startsWith("mcp__")));
    mcpNames.add("mcp__fixture__private");
    const unregister = new Map<string, () => void>();
    /* `mcp__fixture__lookup` holds while `hold` is set, until its call is aborted: the abort case's mid-turn child. */
    let hold = false;
    let held = false;
    const holdUntilAborted = (signal: AbortSignal) => new Promise<object>((resolve) => {
      held = true;
      if (signal.aborted) resolve({});
      signal.addEventListener("abort", () => resolve({}), { once: true });
    });
    for (const name of mcpNames) unregister.set(name, tools.register({ name, description: `stand-in ${name}`, parameters: {}, output: { schema: { type: "object" }, render: () => [{ type: "text", text: "ok" }] },
      execute: async (_args: unknown, exec: { signal: AbortSignal }) => name === "mcp__fixture__lookup" && hold ? holdUntilAborted(exec.signal) : {} }));
    const requested = new Map<string, GenerateOptions[]>();
    /* A one-shot child leaves `ctx.sessions` the moment its result returns, which can be before a 20 ms
     * poll looks (measured: the lookup came back empty in most runs), so each session's header is copied
     * while its request is being served, when it is certainly there. */
    const headers = new Map<string, Session["header"]>();
    const isChild = (id: string) => headers.get(id)?.origin === "subagent";
    const script = (request: GenerateOptions): StubReply => {
      if (request.purpose !== undefined) return { kind: "text", text: "fixture" };
      const id = String(request.sessionId);
      requested.set(id, [...requested.get(id) ?? [], request]);
      const header = ctx.sessions.get(request.sessionId!)?.header;
      if (header !== undefined && !headers.has(id)) headers.set(id, { ...header });
      const trigger = lastHuman(request);
      const text = trigger ? textOf(trigger) : "";
      if (header?.isSeeded === true) return { kind: "text", text: "FORK_DONE" };
      if (header?.origin === "subagent" && text.includes("ABORT_FIXTURE")) return { kind: "tool", name: "mcp__fixture__lookup", args: {} };
      if (header?.origin === "subagent") return { kind: "text", text: text.includes("AUDIT_FIXTURE") ? "AUDIT_DONE" : text.includes("SPAWN_FIXTURE") ? "SPAWN_DONE" : "WORK_DONE" };
      if (sourceKind(trigger!) === "user" && text === "RUN_AUDITOR") return { kind: "tool", name: "role_auditor", args: { description: "Audit the fixture", prompt: "AUDIT_FIXTURE: audit the fixture strategy." } };
      if (sourceKind(trigger!) === "user" && text === "RUN_FORK") return { kind: "tool", name: "subagent_fork", args: { description: "Fork the fixture", prompt: "FORK_FIXTURE: continue." } };
      if (sourceKind(trigger!) === "user" && text === "RUN_SUBAGENT") return { kind: "tool", name: "subagent", args: { description: "Spawn the fixture", prompt: "SPAWN_FIXTURE: check one source." } };
      if (sourceKind(trigger!) === "user" && text === "RUN_WORKER") return { kind: "tool", name: "role_worker", args: { description: "Work one task", prompt: "WORK_FIXTURE: one bounded task." } };
      if (sourceKind(trigger!) === "user" && text === "RUN_WORKER_ABORT") return { kind: "tool", name: "role_worker", args: { description: "Hold one task", prompt: "ABORT_FIXTURE: hold until stopped." } };
      return { kind: "text", text: "PARENT_DONE" };
    };
    ctx.llm.registerAdapter(["stub"], new StubAdapter(script));
    const base = `http://127.0.0.1:${ctx.webServer.port}`;
    mountClient(ctx);
    const cookie = await signIn(ctx, base);
    const { sessionId } = await remote<{ sessionId: string }>(base, cookie, "session/create", { request: { cwd: root } });
    const gravit = ctx.agents.get(SessionId(sessionId))!;
    const prompt = (value: string) => remote(base, cookie, "session/prompt", { request: { requestId: `roles-${crypto.randomUUID()}`, sessionId, mode: "queue", content: [{ type: "text", text: value }] } });
    const gravitPrompt = renderPrompt(await ctx.systemPrompt.assemble(assembleContextFor(gravit)));
    /* The positives the child's two negatives below pair with. The persona is compared up to its first
     * `{{`, as bots-smoke does (the text after it is a substituted variable); it is read from the file. */
    const rolesIntro = "Roles. One-shot delegates";
    const gravitPersona = readPersona(PERSONA_PATH).split("{{")[0];
    assert.ok(gravitPrompt.includes("- role_auditor — "), "gravit reads the roles section");
    assert.ok(gravitPrompt.includes(rolesIntro), "gravit reads the roles intro");
    assert.ok(gravitPrompt.includes(CYCLE_HEADING), "gravit reads the cycle contract");
    assert.ok(gravitPrompt.includes(gravitPersona), "gravit is told who it is");
    /* dsh's native delegation tools report through the parent: a `user/message` whose source is `subagent-settled`. */
    const settledWith = (marker: string) => gravit.session.snapshotEvents().some((e) => e.type === "user/message"
      && sourceKind((e.data ?? {}) as { source?: unknown }) === "subagent-settled" && JSON.stringify(e.data).includes(marker));
    const toolResultsOf = () => gravit.session.snapshotEvents().filter((e) => e.type === "tool/result").map((e) => e.data as { message: { isError?: boolean; content: ReadonlyArray<{ text?: string }> } });
    const textOfResult = (message: { content: ReadonlyArray<{ text?: string }> }) => message.content.map((b) => b.text ?? "").join("\n");
    const childRequestAfter = async (marker: string) => {
      await waitFor(`child ${marker}`, () => [...requested.entries()].some(([id, rs]) => isChild(id) && rs.some((r) => r.messages.some((m) => textOf(m).includes(marker)))));
      const [id, rs] = [...requested.entries()].find(([id, rs]) => isChild(id) && rs.some((r) => r.messages.some((m) => textOf(m).includes(marker))))!;
      return { id: SessionId(id), request: rs[0], header: headers.get(id)! };
    };
    /* auditor */
    await prompt("RUN_AUDITOR");
    const auditor = await childRequestAfter("AUDIT_FIXTURE");
    await gravit.whenIdle();
    const auditorTools = auditor.request.tools!.map((t) => t.name).sort();
    for (const kept of ["read", "glob", "grep", "skill", "mcp__fixture__lookup", "mcp__fixture__history"]) assert.ok(auditorTools.includes(kept), `auditor keeps ${kept}`);
    for (const gone of ["bash", "write", "edit", "ask_user_question", "web_search", "subagent", "subagent_fork", "send_message", ...readRoles(rolesRoot).map((r) => r.tool), "mcp__fixture__private", "mcp__fixture__fetch"]) assert.equal(auditorTools.includes(gone), false, `auditor never sees ${gone}`);
    /* Equality, not subsets: dsh exempts a scope's own-layer registrations from `restrict()`, so only an exact
     * comparison with the role's allow list catches a tool the child's layer adds. */
    const role = (id: string) => readRoles(rolesRoot).find((r) => r.id === id)!;
    assert.deepEqual(auditorTools, [...role("auditor").allow].sort(), "the auditor's tools are exactly its allow list");
    const system = auditor.request.messages[0];
    assert.equal(system.role, "system");
    assert.ok(textOf(system).includes("You are the auditor"), "the role persona is the child's");
    assert.equal(textOf(system).includes(gravitPersona), false, "and it shadows gravit's");
    assert.equal(textOf(system).includes(rolesIntro), false, "the roles section is blank for a role child: its allow list removed every role tool");
    assert.equal(textOf(system).includes(CYCLE_HEADING), false, "and so is the cycle section: its allow list removed create_goal, the visibility `gravit:cycle` is gated on");
    assert.match(textOf(system), /Today is \d{4}-\d{2}-\d{2}/, "the date reaches the child");
    assert.equal(auditor.header.origin, "subagent");
    assert.equal(auditor.header.agentPreset, "role-auditor", "a role child composes its own preset (B1)");
    assert.equal(auditor.header.cwd, root);
    const auditorResult = toolResultsOf().at(-1)!.message;
    assert.notEqual(auditorResult.isError, true, "the role call succeeded");
    assert.equal(textOfResult(auditorResult), "AUDIT_DONE", "the child's report is the tool result (D20)");
    /* The workspace map reaches a role child: dsh's agent-instructions row publishes a baseline on every
     * agent's first request, a spawn child's included. gravit's own first request is the positive pair. */
    const baselineHasMark = (r: GenerateOptions) => r.messages.some((m) => sourceKind(m) === "agent-instructions" && textOf(m).includes(GRAVIT_MARK));
    assert.ok(baselineHasMark(requested.get(sessionId)![0]), "gravit's baseline carries the root GRAVIT.md");
    assert.ok(baselineHasMark(auditor.request), "so does the auditor child's first request");
    /* fork: `subagent_fork` seeds its child with gravit's completed turns and restricts nothing, so the
     * child's first request must open with gravit's system text byte for byte and offer gravit's tools,
     * or the inherited prefix loses its cache reuse. `gravit:roles` and `gravit:cycle` are gated on what the
     * assembling scope can call (plugins/gravit.js `canCall`: a role tool, `create_goal`) and on the header
     * (`isRootOrFork`: a root, or a seeded child), which is why both reach the fork unchanged. */
    await prompt("RUN_FORK");
    const fork = await childRequestAfter("FORK_FIXTURE");
    await waitFor("the fork's settlement notice", () => settledWith("FORK_DONE"));
    await gravit.whenIdle();
    assert.equal(fork.header.isSeeded, true, "a subagent_fork child is seeded");
    const atFork = requested.get(sessionId)!.find((r) => { const t = lastHuman(r); return t !== undefined && sourceKind(t) === "user" && textOf(t) === "RUN_FORK"; })!;
    assert.equal(fork.request.messages[0].role, "system");
    const gravitSystem = textOf(atFork.messages[0]);
    const forkSystem = textOf(fork.request.messages[0]);
    assert.ok(gravitSystem.includes(rolesIntro), "gravit's request at the fork carries the roles section");
    assert.ok(gravitSystem.includes(CYCLE_HEADING), "gravit's request at the fork carries the cycle contract");
    assert.ok(forkSystem.includes(CYCLE_HEADING), "and the fork child's does too: `gravit:cycle` reads create_goal's visibility and the header, and a seeded, unrestricted child passes both");
    assert.equal(forkSystem, gravitSystem, `the fork child's system text is gravit's, whole (${forkSystem.length} vs ${gravitSystem.length} characters, first difference at ${firstDifference(forkSystem, gravitSystem)})`);
    assert.deepEqual(fork.request.tools!.map((t) => t.name), atFork.tools!.map((t) => t.name), "and its tools are gravit's, in order");
    assert.ok(toolResultsOf().some((r) => /^started subagent \S+$/.test(textOfResult(r.message))), "subagent_fork returns the child's id at once");
    assert.equal(toolResultsOf().some((r) => textOfResult(r.message).includes("FORK_DONE")), false, "not its text");
    assert.ok(settledWith("FORK_DONE"), "the fork's text reaches gravit through the settlement notice");
    /* spawn: a plain `subagent` child is delegated, unseeded and restricted by nothing, so its scope
     * resolves `create_goal` and every role tool as gravit's does - the visibility half of the gate
     * admits it. It reads neither section all the same: both are gated on the header too
     * (plugins/gravit.js `isRootOrFork`), and only a fork inherits a prefix worth keeping identical;
     * the fork above is this step's positive pair. */
    await prompt("RUN_SUBAGENT");
    const spawn = await childRequestAfter("SPAWN_FIXTURE");
    await waitFor("the spawn's settlement notice", () => settledWith("SPAWN_DONE"));
    await gravit.whenIdle();
    assert.equal(spawn.header.origin, "subagent");
    assert.equal(spawn.header.isSeeded, false, "a subagent child is not seeded");
    const spawnTools = spawn.request.tools!.map((t) => t.name);
    for (const visible of ["create_goal", ...readRoles(rolesRoot).map((r) => r.tool)]) assert.ok(spawnTools.includes(visible), `the spawn child can call ${visible}, so only the header blanks the sections`);
    const spawnSystem = textOf(spawn.request.messages[0]);
    assert.equal(spawn.request.messages[0].role, "system");
    assert.equal(spawnSystem.includes(CYCLE_HEADING), false, "no cycle contract for a delegated child that is not a fork");
    assert.equal(spawnSystem.includes(rolesIntro), false, "and no roles section");
    assert.match(spawnSystem, /Today is \d{4}-\d{2}-\d{2}/, "the date still reaches it");
    assert.equal(toolResultsOf().some((r) => textOfResult(r.message).includes("SPAWN_DONE")), false, "subagent returns an id, not the child's text");
    assert.ok(settledWith("SPAWN_DONE"), "the spawn's text reaches gravit through the settlement notice");
    /* worker */
    await prompt("RUN_WORKER");
    const worker = await childRequestAfter("WORK_FIXTURE");
    await gravit.whenIdle();
    const workerTools = worker.request.tools!.map((t) => t.name);
    assert.ok(["bash", "write", "mcp__fixture__fetch"].every((n) => workerTools.includes(n)));
    assert.equal(workerTools.includes("edit"), false);
    assert.deepEqual([...workerTools].sort(), [...role("worker").allow].sort(), "the worker's tools are exactly its allow list");
    assert.equal(textOfResult(toolResultsOf().at(-1)!.message), "WORK_DONE", "the worker's report is the tool result");
    /* abort (Review Focus 1): gravit's turn cancelled while the role child is mid-turn - its lookup held - ends
     * the role call `aborted` (plugins/role.mjs disposes the activation on exec.signal) and tears the child down. */
    hold = true;
    await prompt("RUN_WORKER_ABORT");
    const holding = await childRequestAfter("ABORT_FIXTURE");
    await waitFor("the child's lookup holds", () => held);
    assert.ok(ctx.agents.get(holding.id) !== undefined, "the role child is live mid-turn");
    await remote(base, cookie, "session/cancel", { request: { sessionId } });
    await gravit.whenIdle();
    hold = false;
    const aborted = toolResultsOf().at(-1)!.message;
    assert.equal(aborted.isError, true, "the cancelled role call is an error");
    assert.match(textOfResult(aborted), /^Error: role role_worker aborted: /, `the role tool's own error, naming aborted: ${textOfResult(aborted)}`);
    await waitFor("the aborted child's agent is released", () => ctx.agents.get(holding.id) === undefined);
    /* a tool the tree lacks: the delegation fails naming it, no child runs */
    unregister.get("mcp__fixture__fetch")!();
    const childrenBefore = [...requested.keys()].filter(isChild).length;
    await prompt("RUN_WORKER");
    await gravit.whenIdle();
    const failed = toolResultsOf().at(-1)!.message;
    assert.equal(failed.isError, true);
    assert.equal(textOfResult(failed), "Error: role role_worker: the tree has no tool mcp__fixture__fetch; no child was created", "the face's refusal names the missing tool");
    assert.equal([...requested.keys()].filter(isChild).length, childrenBefore, "no child was created");
  } finally {
    await dispose?.();
    await Promise.all([rm(bots, { recursive: true, force: true }), rm(rolesRoot, { recursive: true, force: true }), rm(root, { recursive: true, force: true }), rm(home, { recursive: true, force: true })]);
  }
});

/* D20/B1, a broken role: each role's persona and mask is its own preset, `role-<id>`, declared after boot over
 * plugins/bot.js, which throws at the mount when NONE of the role's names exists in the tree (a missing one alone
 * is dropped and admitted when it registers). The registry then lists the preset broken, and bootFace refuses the
 * boot with the registry's reason rather than letting every call of the role's tool fail at the preset. */
test("roles smoke: a role none of whose tools exists makes its preset broken, and the boot is refused naming it", { skip: gated && "set FACE_SMOKE=1", timeout: 180_000 }, async () => {
  const bots = await makeBotsRoot();
  const rolesRoot = await mkdtemp(join(tmpdir(), "face-roles-hollow-"));
  const home = await mkdtemp(join(tmpdir(), "face-roles-home-"));
  try {
    await cp(join(ROLES_ROOT, ROLE_TEMPLATE), join(rolesRoot, ROLE_TEMPLATE), { recursive: true });
    await cp(join(ROLES_ROOT, ROLE_TEMPLATE), join(rolesRoot, "hollow"), { recursive: true });
    await writeFile(join(rolesRoot, "hollow", "ROLE.md"), "You are the hollow role, whose one tool never exists.\n");
    await writeFile(join(rolesRoot, "hollow", "role.yml"), "name: hollow\ndescription: the hollow fixture role\nallow:\n  - mcp__fixture__nothing\n");
    setupFaceProfile(home);
    const patchPath = join(home, "profiles", "face", "cordis.patch.yml");
    const patch = readFileSync(patchPath, "utf8").replace(/^\[\][ \t]*$/m, "");
    writeFileSync(patchPath, `${patch}\n- id: mcp-account\n  disabled: true\n`);
    await assert.rejects(bootFace({ profileName: "face", port: 0, dshHome: home, botsRoot: bots, rolesRoot }), (error: Error) =>
      /role preset "role-hollow" is broken: .*none of the allowed tools exist.* - every role_hollow call would fail agent-preset\/invalid/.test(error.message));
  } finally {
    await Promise.all([bots, rolesRoot, home].map((dir) => rm(dir, { recursive: true, force: true })));
  }
});

/* The shipped roles on a real boot (spec 2026-12-10 §4.8): `pdf-page-reader` and `source-reader`, the two the
 * repository ships. The PDF page reader's shipped route, `deepseek-official/deepseek-flash`, would send its child
 * to dsh-base's real DeepSeek adapter, which no smoke can answer, so the boot reads a FIXTURE roles root - every
 * shipped role copied, the reader's route turned to the stub; the source reader names no route and runs on the
 * tree's default, the stub. What is pinned: gravit's view lists both role tools; each child runs on its route,
 * its persona is its own and shadows gravit's, it reads neither the cycle contract nor the role list, its tools
 * are its allow list (the source reader's children also get `web_fetch` from the face, src/source-reader.ts), and
 * its report returns through the tool. */
test("roles smoke: the shipped pdf-page-reader and source-reader each run as a role on their route, with their own persona and tools", { skip: gated && "set FACE_SMOKE=1", timeout: 180_000 }, async () => {
  const bots = await makeBotsRoot();
  const fixtureRoles = await mkdtemp(join(tmpdir(), "face-roles-fixture-"));
  const root = await realpath(await mkdtemp(join(tmpdir(), "face-roles-root-")));
  const home = await mkdtemp(join(tmpdir(), "face-roles-home-"));
  let dispose: (() => Promise<void>) | undefined;
  try {
    for (const entry of readdirSync(ROLES_ROOT, { withFileTypes: true })) {
      if (entry.isDirectory()) await cp(join(ROLES_ROOT, entry.name), join(fixtureRoles, entry.name), { recursive: true });
    }
    const metaPath = join(fixtureRoles, "pdf-page-reader", "role.yml");
    writeFileSync(metaPath, readFileSync(metaPath, "utf8").replace(/^model: .*$/m, "model: stub/flash-standin"));
    const roles = readRoles(fixtureRoles);
    assert.deepEqual(roles.map((r) => r.id), ["pdf-page-reader", "source-reader"], "the fixture holds the two shipped roles");
    assert.deepEqual(roles.map((r) => [r.id, r.allow]), readRoles(ROLES_ROOT).map((r) => [r.id, r.allow]), "their tools unchanged");
    const [pdf, source] = roles;
    assert.equal(pdf.model, "stub/flash-standin", "the fixture's PDF page reader is routed to the stub");
    assert.equal(source.model, undefined, "the source reader names no route");
    await mkdir(join(root, ".git"));
    setupFaceProfile(home);
    const patchPath = join(home, "profiles", "face", "cordis.patch.yml");
    const patch = readFileSync(patchPath, "utf8").replace(/^\[\][ \t]*$/m, "");
    writeFileSync(patchPath, `${patch}\n- id: mcp-account\n  disabled: true\n- id: agent-default-model\n  config:\n    provider: stub\n    model: echo\n`);
    const booted = await bootFace({ profileName: "face", port: 0, dshHome: home, botsRoot: bots, rolesRoot: fixtureRoles });
    dispose = booted.dispose;
    const { ctx } = booted;
    const requested = new Map<string, GenerateOptions[]>();
    const headers = new Map<string, Session["header"]>();
    const script = (request: GenerateOptions): StubReply => {
      if (request.purpose !== undefined) return { kind: "text", text: "fixture" };
      const id = String(request.sessionId);
      requested.set(id, [...requested.get(id) ?? [], request]);
      const header = ctx.sessions.get(request.sessionId!)?.header;
      if (header !== undefined && !headers.has(id)) headers.set(id, { ...header });
      const trigger = lastHuman(request);
      const text = trigger ? textOf(trigger) : "";
      const briefed = (marker: string) => request.messages.some((m) => sourceKind(m) !== "tool" && textOf(m).includes(marker));
      if (header?.origin === "subagent" && briefed("PDF_FIXTURE")) return { kind: "text", text: "PDF_DONE" };
      if (header?.origin === "subagent" && briefed("SOURCE_FIXTURE")) return { kind: "text", text: "SOURCE_DONE" };
      if (sourceKind(trigger!) === "user" && text === "RUN_PDF_READER") return { kind: "tool", name: pdf.tool, args: { description: "Read the fixture pages", prompt: "PDF_FIXTURE: read /tmp/page-1.png." } };
      if (sourceKind(trigger!) === "user" && text === "RUN_SOURCE_READER") return { kind: "tool", name: source.tool, args: { description: "Date the fixture events", prompt: "SOURCE_FIXTURE: find past spin-offs." } };
      return { kind: "text", text: "PARENT_DONE" };
    };
    ctx.llm.registerAdapter(["stub"], new StubAdapter(script));
    const base = `http://127.0.0.1:${ctx.webServer.port}`;
    mountClient(ctx);
    const cookie = await signIn(ctx, base);
    const { sessionId } = await remote<{ sessionId: string }>(base, cookie, "session/create", { request: { cwd: root } });
    const gravit = ctx.agents.get(SessionId(sessionId))!;
    const prompt = (value: string) => remote(base, cookie, "session/prompt", { request: { requestId: `roles-${crypto.randomUUID()}`, sessionId, mode: "queue", content: [{ type: "text", text: value }] } });
    const lastResult = () => (gravit.session.snapshotEvents().filter((e) => e.type === "tool/result").at(-1)!.data as { message: { isError?: boolean; content: ReadonlyArray<{ text?: string }> } }).message;
    const resultText = (message: { content: ReadonlyArray<{ text?: string }> }) => message.content.map((b) => b.text ?? "").join("\n");
    const childAfter = async (marker: string) => {
      const found = () => [...requested.entries()].find(([id, rs]) => headers.get(id)?.origin === "subagent" && rs.some((r) => r.messages.some((m) => sourceKind(m) !== "tool" && textOf(m).includes(marker))));
      await waitFor(`child ${marker}`, () => found() !== undefined);
      await gravit.whenIdle();
      return found()!;
    };
    const gravitPrompt = renderPrompt(await ctx.systemPrompt.assemble(assembleContextFor(gravit)));
    for (const role of roles) assert.ok(gravitPrompt.includes(role.tool), `gravit's role list names ${role.tool}`);
    const gravitPersona = readPersona(PERSONA_PATH).split("{{")[0];

    await prompt("RUN_PDF_READER");
    const [pdfId, pdfChild] = await childAfter("PDF_FIXTURE");
    assert.equal(headers.get(pdfId)?.agentPreset, "role-pdf-page-reader", "the child joins the role's own preset");
    assert.equal(pdfChild[0].model, "flash-standin", "the child runs on its role's route");
    assert.deepEqual(pdfChild[0].tools!.map((t) => t.name), ["read_image"], "the PDF page reader's tools are exactly its allow list");
    const pdfSystem = textOf(pdfChild[0].messages[0]);
    assert.ok(pdfSystem.includes("You are the PDF page reader"), "the role persona is the child's");
    assert.equal(pdfSystem.includes(gravitPersona), false, "and it shadows gravit's");
    assert.equal(pdfSystem.includes(CYCLE_HEADING), false, "no cycle contract for a role child");
    assert.equal(pdfSystem.includes(source.tool), false, "nor the role list");
    assert.equal(resultText(lastResult()), "PDF_DONE", "the child's report returns through the tool");

    await prompt("RUN_SOURCE_READER");
    const [sourceId, sourceChild] = await childAfter("SOURCE_FIXTURE");
    assert.equal(headers.get(sourceId)?.agentPreset, "role-source-reader", "the child joins the role's own preset");
    assert.equal(sourceChild[0].model, "echo", "with no route of its own, the child runs on the tree's default");
    assert.deepEqual(sourceChild[0].tools!.map((t) => t.name).sort(), ["web_fetch", "web_search"], "the source reader's tools are its allow list and the face's web_fetch");
    const sourceSystem = textOf(sourceChild[0].messages[0]);
    assert.ok(sourceSystem.includes("You are the source reader"), "the role persona is the child's");
    assert.equal(sourceSystem.includes(gravitPersona), false, "and it shadows gravit's");
    assert.equal(sourceSystem.includes(CYCLE_HEADING), false, "no cycle contract for a role child");
    assert.equal(sourceSystem.includes(pdf.tool), false, "nor the role list");
    assert.equal(resultText(lastResult()), "SOURCE_DONE", "the child's report returns through the tool");
  } finally {
    await dispose?.();
    await Promise.all([bots, fixtureRoles, root, home].map((dir) => rm(dir, { recursive: true, force: true })));
  }
});
