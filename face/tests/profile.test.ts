/** src/profile.ts and the texts under profile/: gravit's persona, research cycle, memory notes, workspace, skills and
 * roles, as prompts, resources and `gravit_guide` - and the texts themselves, which name no tool gravit-mcp lacks. */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CYCLE_MAX_BYTES, MEMORY_MAX_BYTES, readProfile, guideTool } from "../src/profile.ts";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const profile = readProfile(REPO);

/** Tools gravit-agent's texts named that gravit-mcp has not: dsh's own, the conversation's, the roles'. */
const GONE = [
  "create_goal", "update_goal", "get_goal", "dispatch", "subagent", "subagent_fork", "list_agents", "send_message", "interrupt_agent",
  "task_start", "task_steer", "task_stop", "routine_propose", "role_source_reader", "role_pdf_page_reader", "web_fetch", "ask_user_question",
];

describe("profile", () => {
  it("serves its prompts by name", () => {
    assert.deepEqual(profile.prompts.map((p) => p.name).sort(), ["gravit", "pdf-page-reader", "pre-close-brief", "pre-market-report", "research-cycle", "source-reader"]);
    const report = profile.prompts.find((p) => p.name === "pre-market-report")!;
    assert.deepEqual(report.arguments?.map((a) => a.name), ["strategy"]);
    assert.ok(report.text({ strategy: "demo" }).includes("desk_report"));
    assert.ok(report.text({ strategy: "demo" }).includes("demo"));
    for (const p of profile.prompts) assert.ok(p.text({ strategy: "demo" }).length > 200, p.name);
  });

  it("serves every text as a resource", () => {
    const uris = profile.resources.map((r) => r.uri);
    for (const u of ["gravit://profile/persona", "gravit://profile/cycle", "gravit://profile/memory", "gravit://profile/workspace",
      "gravit://skills/account-seat-guide", "gravit://skills/analog-guide", "gravit://skills/doctrine", "gravit://skills/signals", "gravit://skills/lessons",
      "gravit://roles/source-reader", "gravit://roles/pdf-page-reader"]) assert.ok(uris.includes(u), u);
    for (const r of profile.resources) {
      assert.equal(r.mimeType, "text/markdown");
      assert.ok((profile.texts.get(r.uri) ?? "").length > 100, r.uri);
    }
  });

  it("names no tool gravit-mcp does not serve, and no mcp__ prefix", () => {
    for (const [uri, text] of profile.texts) {
      assert.equal(text.includes("mcp__"), false, `${uri} names an mcp__ prefix`);
      for (const tool of GONE) assert.equal(new RegExp(`\\b${tool}\\b`).test(text), false, `${uri} names ${tool}`);
    }
    for (const p of profile.prompts) {
      const text = p.text({ strategy: "demo" });
      for (const tool of GONE) assert.equal(new RegExp(`\\b${tool}\\b`).test(text), false, `prompt ${p.name} names ${tool}`);
    }
  });

  it("keeps the skills' frontmatter and the byte caps", () => {
    for (const name of ["account-seat-guide", "analog-guide", "doctrine", "signals", "lessons"]) {
      const text = profile.texts.get(`gravit://skills/${name}`)!;
      assert.match(text, new RegExp(`^---\\nname: ${name}\\ndescription: .+\\n---\\n`), name);
    }
    assert.ok(Buffer.byteLength(readFileSync(join(REPO, "profile", "cycle.md"))) <= CYCLE_MAX_BYTES);
    assert.ok(Buffer.byteLength(readFileSync(join(REPO, "profile", "memory.md"))) <= MEMORY_MAX_BYTES);
    assert.equal(CYCLE_MAX_BYTES, 3300);
    assert.equal(MEMORY_MAX_BYTES, 1000);
  });

  it("the server's instructions are short and the workspace's", () => {
    assert.ok(Buffer.byteLength(profile.instructions) <= 1_200, `${Buffer.byteLength(profile.instructions)} bytes`);
    assert.ok(profile.instructions.length > 200);
  });

  it("gravit_guide lists the texts, gives one by name, and refuses an unknown one", async () => {
    const tool = guideTool(profile);
    assert.equal(tool.name, "gravit_guide");
    assert.equal(tool.readOnly, true);
    const signal = new AbortController().signal;
    const list = await tool.call({}, signal);
    assert.notEqual(list.isError, true);
    for (const name of ["persona", "cycle", "workspace", "analog-guide", "source-reader", "pre-close-brief"]) assert.ok(list.content[0]!.text.includes(name), name);
    const one = await tool.call({ name: "analog-guide" }, signal);
    assert.equal(one.content[0]!.text, profile.texts.get("gravit://skills/analog-guide"));
    assert.equal((await tool.call({ name: "nothing" }, signal)).isError, true);
  });
});

describe("profile on disk", () => {
  it("a stray file among the skills' groups or the roles (a .DS_Store) is passed over", () => {
    const copy = mkdtempSync(join(tmpdir(), "profile-copy-"));
    try {
      cpSync(join(REPO, "profile"), join(copy, "profile"), { recursive: true });
      cpSync(join(REPO, "desk"), join(copy, "desk"), { recursive: true });
      for (const d of ["profile/skills", "profile/skills/mechanics", "profile/roles"]) writeFileSync(join(copy, d, ".DS_Store"), "x");
      const read = readProfile(copy);
      assert.equal(read.resources.length, profile.resources.length);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });
});
