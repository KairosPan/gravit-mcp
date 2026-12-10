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
 * uses. The second case boots the shipped cn-market-analyst (a fixture copy on
 * the stub's route) against the real Lunhui rows, the third the shipped
 * cn-stock-analyst the same way over a sealed market run, the fourth the shipped
 * cn-reviewer on a sealed cn-market run. Own file, gated. */
import "./helpers/no-market.ts";
import "./helpers/no-memory.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";
import { SessionId, type Session } from "@deepseek-ai/dsh-session";
import { assembleContextFor } from "@deepseek-ai/dsh-agent";
import { renderPrompt } from "@deepseek-ai/dsh-system-prompt";
import { setupFaceProfile } from "../src/setup.ts";
import { bootFace } from "../src/boot.ts";
import { wireFolders } from "./helpers/lunhui-folders.ts";
import { PERSONA_PATH, readPersona } from "../src/persona.ts";
import { ROLE_TEMPLATE, ROLES_ROOT, readRoles } from "../src/roles.ts";
import { LUNHUI_RUN_PATH, readProtocol } from "../src/protocols.ts";
import { writeArtifact } from "../plugins/lunhui/lib/runs.mjs";
import { makeBotsRoot } from "./bots-fixture.ts";
import { mountClient, remote, signIn } from "./remote.ts";
import { StubAdapter, type StubReply } from "./stub-llm.ts";

const gated = process.env.FACE_SMOKE !== "1";
/** Planted in the fixture root's GRAVIT.md: what an `agent-instructions` baseline carries when it read the file. */
const GRAVIT_MARK = "GRAVIT-ROOT-MARK-7f3a";
/** The opening words of the research-cycle contract (`dsh/profile/cycle.md`, the `gravit:cycle` section): enough
 *  to tell whether the section reached a prompt, without copying the contract into a test. The em dash is U+2014. */
const CYCLE_HEADING = "Step 0 — ask once";
/** The run protocol's first line (`dsh/profile/lunhui-run.md`, the `lunhui:run` section), read from the file. */
const RUN_HEADING = readProtocol(LUNHUI_RUN_PATH).split("\n")[0];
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

/** The text of each tool result a request sends the model, in order. */
const toolTexts = (request: GenerateOptions) => request.messages.filter((m) => sourceKind(m) === "tool").map(textOf);

/* The shipped cn-market-analyst on a real boot (modules spec A8, A23, §5.9). Its shipped route,
 * `deepseek-official/deepseek-flash`, would send the child to dsh-base's real DeepSeek adapter, which no smoke can
 * answer, so the boot reads a FIXTURE roles root - every shipped role copied, the analyst's route turned to the stub -
 * and a temp strategies root through the `lunhui-runs` row's own config (a home-patch replacement, src/lunhui.ts), so
 * nothing is written under the repository's strategies/. The market run is opened through the booted `lunhuiRuns`
 * service and frozen with nothing, so every context expects NOT_EVALUABLE and the child submits the context's own
 * NOT_EVALUABLE example. What is pinned: the child's tools are exactly its allow list; its persona is its own; its
 * submit passes NOT_A_ROLE and lands in the run; the same submit from gravit's root is NOT_A_ROLE; a freeze is out
 * of the role child's reach (UNKNOWN_TOOL), and a delegated child that can reach one - a plain `subagent` child,
 * unrestricted - is NOT_GRAVIT. */
test("roles smoke: cn-market-analyst reads and submits as a role, gravit's own submit is NOT_A_ROLE, a delegated freeze is NOT_GRAVIT", { skip: gated && "set FACE_SMOKE=1", timeout: 180_000 }, async () => {
  const bots = await makeBotsRoot();
  const fixtureRoles = await mkdtemp(join(tmpdir(), "face-roles-fixture-"));
  const strategies = await realpath(await mkdtemp(join(tmpdir(), "face-roles-strategies-")));
  const root = await realpath(await mkdtemp(join(tmpdir(), "face-roles-root-")));
  const home = await mkdtemp(join(tmpdir(), "face-roles-home-"));
  let dispose: (() => Promise<void>) | undefined;
  try {
    for (const entry of readdirSync(ROLES_ROOT, { withFileTypes: true })) {
      if (entry.isDirectory()) await cp(join(ROLES_ROOT, entry.name), join(fixtureRoles, entry.name), { recursive: true });
    }
    const metaPath = join(fixtureRoles, "cn-market-analyst", "role.yml");
    writeFileSync(metaPath, readFileSync(metaPath, "utf8").replace(/^model: .*$/m, "model: stub/flash-standin"));
    const roles = readRoles(fixtureRoles);
    const analyst = roles.find((r) => r.id === "cn-market-analyst")!;
    assert.equal(analyst.model, "stub/flash-standin", "the fixture's analyst is routed to the stub");
    assert.deepEqual(roles.map((r) => [r.id, r.allow]), readRoles(ROLES_ROOT).map((r) => [r.id, r.allow]), "and the fixture holds every shipped role, its tools unchanged");
    await mkdir(join(strategies, "cn-market"));
    await writeFile(join(strategies, "cn-market", "THESIS.md"), "# cn-market fixture\n");
    await mkdir(join(root, ".git"));
    setupFaceProfile(home);
    const patchPath = join(home, "profiles", "face", "cordis.patch.yml");
    const patch = readFileSync(patchPath, "utf8").replace(/^\[\][ \t]*$/m, "");
    writeFileSync(patchPath, `${patch}\n- id: mcp-account\n  disabled: true\n- id: agent-default-model\n  config:\n    provider: stub\n    model: echo\n- id: lunhui-runs\n  config:\n    strategiesRoot: ${JSON.stringify(strategies)}\n`);
    const booted = await bootFace({ profileName: "face", port: 0, dshHome: home, botsRoot: bots, rolesRoot: fixtureRoles });
    dispose = booted.dispose;
    const { ctx } = booted;
    // The strategies are read from the scratch root's THESIS.md, where main.ts wires the memory's; the inject's
    // callback runs once its fork applies, so the case waits a turn before its first read.
    wireFolders(ctx, strategies);
    await delay(0);
    const service = ctx.get("lunhuiRuns") as { strategiesRoot: string; openRun(s: string, k: "market"): Promise<{ run: string }>; readRun(s: string, r: string): Promise<{ manifest: { artifacts: string[] } }> };
    assert.equal(service.strategiesRoot, strategies, "the rows write under the temp strategies root");
    const { run } = await service.openRun("cn-market", "market");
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
      const results = toolTexts(request);
      const briefed = (marker: string) => request.messages.some((m) => sourceKind(m) !== "tool" && textOf(m).includes(marker));
      if (header?.origin === "subagent" && briefed("MARKET_FIXTURE")) {
        /* The role child: reach for a freeze it does not carry, read the environment context, submit its example. */
        if (results.length === 0) return { kind: "tool", name: "lunhui_freeze_index", args: { strategy: "cn-market" } };
        if (results.length === 1) return { kind: "tool", name: "lunhui_read_environment_context", args: { strategy: "cn-market", run } };
        if (results.length === 2) {
          const context = JSON.parse(results[1]);
          return { kind: "tool", name: "lunhui_submit_environment", args: { strategy: "cn-market", run, analysis: JSON.stringify(context.example) } };
        }
        return { kind: "text", text: "MARKET_DONE" };
      }
      if (header?.origin === "subagent" && briefed("SPAWN_FREEZE")) {
        /* A plain `subagent` child: a freeze, then a module submit - neither is a delegated non-role child's. */
        if (results.length === 0) return { kind: "tool", name: "lunhui_freeze_index", args: { strategy: "cn-market" } };
        if (results.length === 1) return { kind: "tool", name: "lunhui_submit_environment", args: { strategy: "cn-market", run, analysis: "{}" } };
        return { kind: "text", text: "SPAWN_DONE" };
      }
      if (sourceKind(trigger!) === "user" && text === "RUN_ROOT_SUBMIT") return { kind: "tool", name: "lunhui_submit_environment", args: { strategy: "cn-market", run, analysis: "{}" } };
      if (sourceKind(trigger!) === "user" && text === "RUN_MARKET_ANALYST") return { kind: "tool", name: "role_cn_market_analyst", args: { description: "Read the market run", prompt: `MARKET_FIXTURE: cn-market run ${run}.` } };
      if (sourceKind(trigger!) === "user" && text === "RUN_SPAWN_FREEZE") return { kind: "tool", name: "subagent", args: { description: "Freeze from a child", prompt: "SPAWN_FREEZE: freeze the index." } };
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
      return found()![1];
    };

    /* The run protocol: gravit's prompt carries it (lunhui_read_run is registered), the role child's and the
     * spawn child's below do not. */
    assert.ok(renderPrompt(await ctx.systemPrompt.assemble(assembleContextFor(gravit))).includes(RUN_HEADING), "gravit reads the run protocol");

    /* gravit's root: the submit is refused before the run is touched. */
    await prompt("RUN_ROOT_SUBMIT");
    await gravit.whenIdle();
    const refused = lastResult();
    assert.equal(refused.isError, true, "gravit's own submit fails");
    assert.match(resultText(refused), /^Error: NOT_A_ROLE: /, "as NOT_A_ROLE");

    /* The role child. */
    await prompt("RUN_MARKET_ANALYST");
    const child = await childAfter("MARKET_FIXTURE");
    assert.equal(child[0].model, "flash-standin", "the child runs on its role's route");
    assert.deepEqual(child[0].tools!.map((t) => t.name).sort(), [...analyst.allow].sort(), "the analyst's tools are exactly its allow list");
    const system = textOf(child[0].messages[0]);
    assert.ok(system.includes("市场与题材分析员"), "the role persona is the child's");
    assert.equal(system.includes(readPersona(PERSONA_PATH).split("{{")[0]), false, "and it shadows gravit's");
    assert.equal(system.includes(RUN_HEADING), false, "no run protocol for a role child: its allow list carries no lunhui_read_run, and it is no fork");
    const childResults = toolTexts(child.at(-1)!);
    assert.equal(childResults.length, 3, "the freeze, the read and the submit came back");
    assert.match(childResults[0], /unknown tool "lunhui_freeze_index"/, "a freeze is out of the role child's reach");
    assert.match(childResults[1], /NOT_EVALUABLE/, "the empty run's context expects NOT_EVALUABLE");
    assert.match(childResults[2], /"accepted":true/, "the child's submit passed NOT_A_ROLE and was accepted");
    assert.deepEqual((await service.readRun("cn-market", run)).manifest.artifacts, ["environment"], "the artifact landed in the run");
    const artifact = JSON.parse(readFileSync(join(strategies, "cn-market", "analysis", run, "environment.json"), "utf8"));
    assert.deepEqual([artifact.module, artifact.status, artifact.run], ["environment", "NOT_EVALUABLE", run]);
    assert.equal(resultText(lastResult()), "MARKET_DONE", "the child's report returns through the tool");

    /* A delegated child that can reach a freeze: NOT_GRAVIT; and, joined to gravit's preset, no role: NOT_A_ROLE
     * (Review Focus 5, R44). It runs on dsh's managed `subagent`, which reports through gravit's settlement notice. */
    await prompt("RUN_SPAWN_FREEZE");
    await waitFor("the spawn's settlement notice", () => gravit.session.snapshotEvents().some((e) => e.type === "user/message"
      && sourceKind((e.data ?? {}) as { source?: unknown }) === "subagent-settled" && JSON.stringify(e.data).includes("SPAWN_DONE")));
    const spawn = await childAfter("SPAWN_FREEZE");
    assert.ok(spawn[0].tools!.some((t) => t.name === "lunhui_freeze_index"), "the plain subagent child carries the freeze");
    assert.ok(spawn[0].tools!.some((t) => t.name === "lunhui_read_run"), "and the run protocol's probe");
    assert.equal(textOf(spawn[0].messages[0]).includes(RUN_HEADING), false, "yet no run protocol: it is a delegated child that is not a fork");
    assert.match(toolTexts(spawn.at(-1)!)[0], /NOT_GRAVIT/, "and its call is NOT_GRAVIT");
    assert.equal(headers.get([...requested.entries()].find(([, rs]) => rs === spawn)![0])?.agentPreset, "gravit", "the plain subagent child joins gravit's preset");
    assert.match(toolTexts(spawn.at(-1)!)[1], /^Error: NOT_A_ROLE: /, "so its module submit is NOT_A_ROLE");
    assert.deepEqual((await service.readRun("cn-market", run)).manifest.artifacts, ["environment"], "and nothing more landed in the run");
  } finally {
    await dispose?.();
    await Promise.all([bots, fixtureRoles, strategies, root, home].map((dir) => rm(dir, { recursive: true, force: true })));
  }
});

/* The shipped cn-stock-analyst on a real boot (modules spec A8, A23, A27, §5.9), on the second case's footing: a
 * fixture roles root with the stock analyst routed to the stub, a temp strategies root holding cn-market and a
 * strategy, `alpha`. The runs it reads are made through the booted `lunhuiRuns` service and the runs library's own
 * artifact writer, no freeze and no network: a cn-market run holding one evidence source of session 2026-10-23 (an
 * empty 涨停池), sealed, then its theme and sentiment artifacts landed as accepted - what the leader requires of its
 * cited run - and an alpha strategy run holding one frozen equity quote of the same session. The child, briefed with
 * the strategy, the run, the market run and the artifact, reads the leader context citing that market run and submits
 * the context's own example. What is pinned: the child's tools are exactly its allow list; its persona is its own;
 * the context cites the market run and expects OK; its leader submit passes NOT_A_ROLE and lands in the strategy run;
 * the same submit from gravit's root is NOT_A_ROLE. */
test("roles smoke: cn-stock-analyst reads the leader context citing a sealed market run and submits as a role, gravit's own submit is NOT_A_ROLE", { skip: gated && "set FACE_SMOKE=1", timeout: 180_000 }, async () => {
  const bots = await makeBotsRoot();
  const fixtureRoles = await mkdtemp(join(tmpdir(), "face-roles-fixture-"));
  const strategies = await realpath(await mkdtemp(join(tmpdir(), "face-roles-strategies-")));
  const root = await realpath(await mkdtemp(join(tmpdir(), "face-roles-root-")));
  const home = await mkdtemp(join(tmpdir(), "face-roles-home-"));
  let dispose: (() => Promise<void>) | undefined;
  try {
    for (const entry of readdirSync(ROLES_ROOT, { withFileTypes: true })) {
      if (entry.isDirectory()) await cp(join(ROLES_ROOT, entry.name), join(fixtureRoles, entry.name), { recursive: true });
    }
    const metaPath = join(fixtureRoles, "cn-stock-analyst", "role.yml");
    writeFileSync(metaPath, readFileSync(metaPath, "utf8").replace(/^model: .*$/m, "model: stub/flash-standin"));
    const roles = readRoles(fixtureRoles);
    const analyst = roles.find((r) => r.id === "cn-stock-analyst")!;
    assert.equal(analyst.model, "stub/flash-standin", "the fixture's stock analyst is routed to the stub");
    assert.deepEqual(roles.map((r) => [r.id, r.allow]), readRoles(ROLES_ROOT).map((r) => [r.id, r.allow]), "and the fixture holds every shipped role, its tools unchanged");
    for (const strategy of ["cn-market", "alpha"]) {
      await mkdir(join(strategies, strategy));
      await writeFile(join(strategies, strategy, "THESIS.md"), `# ${strategy} fixture\n`);
    }
    await mkdir(join(root, ".git"));
    setupFaceProfile(home);
    const patchPath = join(home, "profiles", "face", "cordis.patch.yml");
    const patch = readFileSync(patchPath, "utf8").replace(/^\[\][ \t]*$/m, "");
    writeFileSync(patchPath, `${patch}\n- id: mcp-account\n  disabled: true\n- id: agent-default-model\n  config:\n    provider: stub\n    model: echo\n- id: lunhui-runs\n  config:\n    strategiesRoot: ${JSON.stringify(strategies)}\n`);
    const booted = await bootFace({ profileName: "face", port: 0, dshHome: home, botsRoot: bots, rolesRoot: fixtureRoles });
    dispose = booted.dispose;
    const { ctx } = booted;
    // The strategies are read from the scratch root's THESIS.md, where main.ts wires the memory's; the inject's
    // callback runs once its fork applies, so the case waits a turn before its first read.
    wireFolders(ctx, strategies);
    await delay(0);
    type Meta = { received_at: string; session: string; host: string; delayed: boolean; truncated: boolean };
    const service = ctx.get("lunhuiRuns") as {
      strategiesRoot: string;
      openRun(s: string, k: "market" | "strategy"): Promise<{ run: string }>;
      addEvidence(s: string, r: string, source: string, items: unknown[], meta: Meta): Promise<unknown>;
      sealRun(s: string, r: string): Promise<unknown>;
      readRun(s: string, r: string): Promise<{ manifest: { artifacts: string[] } }>;
    };
    assert.equal(service.strategiesRoot, strategies, "the rows write under the temp strategies root");
    const meta: Meta = { received_at: "2026-10-23T07:00:00.000Z", session: "2026-10-23", host: "fixture", delayed: false, truncated: false };
    const { run: market } = await service.openRun("cn-market", "market");
    await service.addEvidence("cn-market", market, "limit-up", [], meta);
    await service.sealRun("cn-market", market);
    const marketDir = join(strategies, "cn-market", "analysis", market);
    await writeArtifact(marketDir, "sentiment", { module: "sentiment", run: market, status: "OK", state: "REPAIR", claims: [] });
    await writeArtifact(marketDir, "theme", { module: "theme", run: market, status: "OK", mainline_candidates: [], claims: [] });
    const { run } = await service.openRun("alpha", "strategy");
    await service.addEvidence("alpha", run, "quotes", [{
      symbol: "sh600519", name: "贵州茅台", provider: "tencent", kind: "quote", instrument: "equity",
      last: 1500, previousClose: 1490, open: 1492, high: 1505, low: 1488, change: 10, changePercent: 0.67,
      volumeShares: 3_000_000, amountCny: 4_500_000_000, quotedAt: "2026-10-23T15:00:00+08:00", quality: "close",
    }], meta);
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
      const results = toolTexts(request);
      const briefed = (marker: string) => request.messages.some((m) => sourceKind(m) !== "tool" && textOf(m).includes(marker));
      if (header?.origin === "subagent" && briefed("STOCK_FIXTURE")) {
        /* The role child: read the leader context citing the market run, submit its example. */
        if (results.length === 0) return { kind: "tool", name: "lunhui_read_leader_context", args: { strategy: "alpha", run, market_run: market } };
        if (results.length === 1) {
          const context = JSON.parse(results[0]);
          return { kind: "tool", name: "lunhui_submit_leader", args: { strategy: "alpha", run, analysis: JSON.stringify(context.example) } };
        }
        return { kind: "text", text: "STOCK_DONE" };
      }
      if (sourceKind(trigger!) === "user" && text === "RUN_ROOT_LEADER") return { kind: "tool", name: "lunhui_submit_leader", args: { strategy: "alpha", run, analysis: "{}" } };
      if (sourceKind(trigger!) === "user" && text === "RUN_STOCK_ANALYST") return { kind: "tool", name: "role_cn_stock_analyst", args: { description: "Write the leader artifact", prompt: `STOCK_FIXTURE: strategy alpha, run ${run}, market_run ${market}; write leader.` } };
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

    /* gravit's root: the submit is refused before the run is touched. */
    await prompt("RUN_ROOT_LEADER");
    await gravit.whenIdle();
    const refused = lastResult();
    assert.equal(refused.isError, true, "gravit's own leader submit fails");
    assert.match(resultText(refused), /^Error: NOT_A_ROLE: /, "as NOT_A_ROLE");

    /* The role child. */
    await prompt("RUN_STOCK_ANALYST");
    const found = () => [...requested.entries()].find(([id, rs]) => headers.get(id)?.origin === "subagent" && rs.some((r) => r.messages.some((m) => sourceKind(m) !== "tool" && textOf(m).includes("STOCK_FIXTURE"))));
    await waitFor("child STOCK_FIXTURE", () => found() !== undefined);
    await gravit.whenIdle();
    const child = found()![1];
    assert.equal(child[0].model, "flash-standin", "the child runs on its role's route");
    assert.deepEqual(child[0].tools!.map((t) => t.name).sort(), [...analyst.allow].sort(), "the stock analyst's tools are exactly its allow list");
    const system = textOf(child[0].messages[0]);
    assert.ok(system.includes("个股与预期分析员"), "the role persona is the child's");
    assert.equal(system.includes(readPersona(PERSONA_PATH).split("{{")[0]), false, "and it shadows gravit's");
    const childResults = toolTexts(child.at(-1)!);
    assert.equal(childResults.length, 2, "the read and the submit came back");
    const context = JSON.parse(childResults[0]);
    assert.deepEqual([context.module, context.market_run, context.status_expected], ["leader", market, "OK"], "the context cites the market run and expects OK");
    assert.match(childResults[1], /"accepted":true/, "the child's leader submit passed NOT_A_ROLE and was accepted");
    assert.deepEqual((await service.readRun("alpha", run)).manifest.artifacts, ["leader"], "the artifact landed in the strategy run");
    const artifact = JSON.parse(readFileSync(join(strategies, "alpha", "analysis", run, "leader.json"), "utf8"));
    assert.deepEqual([artifact.module, artifact.status, artifact.run, artifact.market_run], ["leader", "OK", run, market]);
    assert.equal(resultText(lastResult()), "STOCK_DONE", "the child's report returns through the tool");
  } finally {
    await dispose?.();
    await Promise.all([bots, fixtureRoles, strategies, root, home].map((dir) => rm(dir, { recursive: true, force: true })));
  }
});

/* The shipped cn-reviewer on a real boot (modules spec A6, A8, A22, A23, §5.9), on the third case's footing: a fixture
 * roles root with the reviewer routed to the stub, a temp strategies root holding cn-market. The market run is made
 * through the booted `lunhuiRuns` service and the runs library's own artifact writer, no freeze and no network: one
 * evidence source of session 2026-10-23 (an empty 涨停池), sealed, then its environment, sentiment and theme artifacts
 * landed as accepted - what the review reads in cn-market. The child, briefed with the run alone (cn-market takes no
 * market_run), reads the counterevidence context and submits the context's own example. What is pinned: the child's
 * tools are exactly its allow list, sharing only `skill` with each analyst; its persona is its own; the context reads
 * the market run's three artifacts and, with no evidence row to cite, expects NOT_EVALUABLE naming the run's three
 * sources; its submit passes NOT_A_ROLE and lands in the market run; the same
 * submit from gravit's root is NOT_A_ROLE. */
test("roles smoke: cn-reviewer reads the counterevidence context of a sealed cn-market run and submits as a role, gravit's own submit is NOT_A_ROLE", { skip: gated && "set FACE_SMOKE=1", timeout: 180_000 }, async () => {
  const bots = await makeBotsRoot();
  const fixtureRoles = await mkdtemp(join(tmpdir(), "face-roles-fixture-"));
  const strategies = await realpath(await mkdtemp(join(tmpdir(), "face-roles-strategies-")));
  const root = await realpath(await mkdtemp(join(tmpdir(), "face-roles-root-")));
  const home = await mkdtemp(join(tmpdir(), "face-roles-home-"));
  let dispose: (() => Promise<void>) | undefined;
  try {
    for (const entry of readdirSync(ROLES_ROOT, { withFileTypes: true })) {
      if (entry.isDirectory()) await cp(join(ROLES_ROOT, entry.name), join(fixtureRoles, entry.name), { recursive: true });
    }
    const metaPath = join(fixtureRoles, "cn-reviewer", "role.yml");
    writeFileSync(metaPath, readFileSync(metaPath, "utf8").replace(/^model: .*$/m, "model: stub/flash-standin"));
    const roles = readRoles(fixtureRoles);
    const reviewer = roles.find((r) => r.id === "cn-reviewer")!;
    assert.equal(reviewer.model, "stub/flash-standin", "the fixture's reviewer is routed to the stub");
    assert.deepEqual(roles.map((r) => [r.id, r.allow]), readRoles(ROLES_ROOT).map((r) => [r.id, r.allow]), "and the fixture holds every shipped role, its tools unchanged");
    for (const analyst of roles.filter((r) => r.id.endsWith("-analyst"))) {
      assert.deepEqual(reviewer.allow.filter((name) => analyst.allow.includes(name)), ["skill"], `the reviewer shares only skill with ${analyst.id}`);
    }
    /* The PDF page reader (plan 4) holds read_image alone: it shares no tool with the reviewer. */
    const pdf = roles.find((r) => r.id === "pdf-page-reader")!;
    assert.deepEqual(reviewer.allow.filter((name) => pdf.allow.includes(name)), [], "the reviewer shares no tool with pdf-page-reader");
    await mkdir(join(strategies, "cn-market"));
    await writeFile(join(strategies, "cn-market", "THESIS.md"), "# cn-market fixture\n");
    await mkdir(join(root, ".git"));
    setupFaceProfile(home);
    const patchPath = join(home, "profiles", "face", "cordis.patch.yml");
    const patch = readFileSync(patchPath, "utf8").replace(/^\[\][ \t]*$/m, "");
    writeFileSync(patchPath, `${patch}\n- id: mcp-account\n  disabled: true\n- id: agent-default-model\n  config:\n    provider: stub\n    model: echo\n- id: lunhui-runs\n  config:\n    strategiesRoot: ${JSON.stringify(strategies)}\n`);
    const booted = await bootFace({ profileName: "face", port: 0, dshHome: home, botsRoot: bots, rolesRoot: fixtureRoles });
    dispose = booted.dispose;
    const { ctx } = booted;
    // The strategies are read from the scratch root's THESIS.md, where main.ts wires the memory's; the inject's
    // callback runs once its fork applies, so the case waits a turn before its first read.
    wireFolders(ctx, strategies);
    await delay(0);
    type Meta = { received_at: string; session: string; host: string; delayed: boolean; truncated: boolean };
    const service = ctx.get("lunhuiRuns") as {
      strategiesRoot: string;
      openRun(s: string, k: "market"): Promise<{ run: string }>;
      addEvidence(s: string, r: string, source: string, items: unknown[], meta: Meta): Promise<unknown>;
      sealRun(s: string, r: string): Promise<unknown>;
      readRun(s: string, r: string): Promise<{ manifest: { artifacts: string[] } }>;
    };
    assert.equal(service.strategiesRoot, strategies, "the rows write under the temp strategies root");
    const meta: Meta = { received_at: "2026-10-23T07:00:00.000Z", session: "2026-10-23", host: "fixture", delayed: false, truncated: false };
    const { run } = await service.openRun("cn-market", "market");
    await service.addEvidence("cn-market", run, "limit-up", [], meta);
    await service.sealRun("cn-market", run);
    const runDir = join(strategies, "cn-market", "analysis", run);
    await writeArtifact(runDir, "environment", { module: "environment", run, status: "OK", index_state: "UNKNOWN", liquidity_state: "UNKNOWN", claims: [] });
    await writeArtifact(runDir, "sentiment", { module: "sentiment", run, status: "OK", state: "REPAIR", claims: [] });
    await writeArtifact(runDir, "theme", { module: "theme", run, status: "OK", mainline_candidates: [], claims: [] });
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
      const results = toolTexts(request);
      const briefed = (marker: string) => request.messages.some((m) => sourceKind(m) !== "tool" && textOf(m).includes(marker));
      if (header?.origin === "subagent" && briefed("REVIEW_FIXTURE")) {
        /* The role child: read the counterevidence context of the cn-market run, no market_run, submit its example. */
        if (results.length === 0) return { kind: "tool", name: "lunhui_read_counterevidence_context", args: { strategy: "cn-market", run } };
        if (results.length === 1) {
          const context = JSON.parse(results[0]);
          return { kind: "tool", name: "lunhui_submit_counterevidence", args: { strategy: "cn-market", run, analysis: JSON.stringify(context.example) } };
        }
        return { kind: "text", text: "REVIEW_DONE" };
      }
      if (sourceKind(trigger!) === "user" && text === "RUN_ROOT_REVIEW") return { kind: "tool", name: "lunhui_submit_counterevidence", args: { strategy: "cn-market", run, analysis: "{}" } };
      if (sourceKind(trigger!) === "user" && text === "RUN_REVIEWER") return { kind: "tool", name: "role_cn_reviewer", args: { description: "Write the counterevidence artifact", prompt: `REVIEW_FIXTURE: strategy cn-market, run ${run}; write counterevidence.` } };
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

    /* gravit's root: the submit is refused before the run is touched. */
    await prompt("RUN_ROOT_REVIEW");
    await gravit.whenIdle();
    const refused = lastResult();
    assert.equal(refused.isError, true, "gravit's own counterevidence submit fails");
    assert.match(resultText(refused), /^Error: NOT_A_ROLE: /, "as NOT_A_ROLE");

    /* The role child. */
    await prompt("RUN_REVIEWER");
    const found = () => [...requested.entries()].find(([id, rs]) => headers.get(id)?.origin === "subagent" && rs.some((r) => r.messages.some((m) => sourceKind(m) !== "tool" && textOf(m).includes("REVIEW_FIXTURE"))));
    await waitFor("child REVIEW_FIXTURE", () => found() !== undefined);
    await gravit.whenIdle();
    const child = found()![1];
    assert.equal(child[0].model, "flash-standin", "the child runs on its role's route");
    assert.deepEqual(child[0].tools!.map((t) => t.name).sort(), [...reviewer.allow].sort(), "the reviewer's tools are exactly its allow list");
    const system = textOf(child[0].messages[0]);
    assert.ok(system.includes("反证审查员"), "the role persona is the child's");
    assert.equal(system.includes(readPersona(PERSONA_PATH).split("{{")[0]), false, "and it shadows gravit's");
    const childResults = toolTexts(child.at(-1)!);
    assert.equal(childResults.length, 2, "the read and the submit came back");
    const context = JSON.parse(childResults[0]);
    assert.deepEqual([context.module, context.status_expected, context.missing], ["counterevidence", "NOT_EVALUABLE", ["index", "limit-up", "boards"]],
      "no evidence row to cite: the context expects NOT_EVALUABLE naming the run's sources");
    assert.equal(context.market_run, undefined, "cn-market cites no market run");
    assert.deepEqual(context.artifacts.map((row: { module: string }) => row.module), ["environment", "sentiment", "theme"], "the market run's three artifacts are the ones reviewed");
    assert.match(childResults[1], /"accepted":true/, "the child's counterevidence submit passed NOT_A_ROLE and was accepted");
    assert.deepEqual((await service.readRun("cn-market", run)).manifest.artifacts, ["environment", "sentiment", "theme", "counterevidence"], "the artifact landed in the market run");
    const artifact = JSON.parse(readFileSync(join(runDir, "counterevidence.json"), "utf8"));
    assert.deepEqual([artifact.module, artifact.status, artifact.run, artifact.items], ["counterevidence", "NOT_EVALUABLE", run, []]);
    assert.equal(resultText(lastResult()), "REVIEW_DONE", "the child's report returns through the tool");
  } finally {
    await dispose?.();
    await Promise.all([bots, fixtureRoles, strategies, root, home].map((dir) => rm(dir, { recursive: true, force: true })));
  }
});
