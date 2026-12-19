/** src/mcp.ts as a client meets it: spawned over stdio with a scratch home and a Market and Account that are not
 * running, it lists its tools, and each market tool answers one sentence within its bound instead of failing. */
import "./helpers/no-market.ts";
import "./helpers/no-memory.ts";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEAD = "http://127.0.0.1:9";
let base = "";
let client: Client;

before(async () => {
  base = await mkdtemp(join(tmpdir(), "face-mcp-"));
  client = new Client({ name: "face-mcp-test", version: "0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [join(FACE, "node_modules", "tsx", "dist", "cli.mjs"), join(FACE, "src", "mcp.ts")],
    cwd: FACE,
    env: { PATH: process.env.PATH ?? "", HOME: base, GRAVIT_HOME: join(base, "home"), GRAVIT_ROOT: join(base, "repo"), FACE_MARKET_URL: DEAD, FACE_ACCOUNT_URL: DEAD },
    stderr: "pipe",
  }));
});
after(async () => {
  await client?.close();
  await rm(base, { recursive: true, force: true });
});

const textOf = (r: Record<string, unknown>): string => ((r.content ?? []) as { text?: string }[]).map((c) => c.text ?? "").join("\n");

describe("the face's MCP server", () => {
  it("lists its tools, every one but follow_propose marked a read", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["analog_events", "read_through", "desk_quotes", "desk_headlines", "desk_state", "desk_brief", "desk_report", "news_stories", "follow_list", "follow_propose"]) {
      assert.ok(names.includes(n), n);
    }
    assert.deepEqual(tools.filter((t) => t.annotations?.readOnlyHint !== true).map((t) => t.name), ["follow_propose"]);
  });

  it("with nothing running, each market tool answers a sentence in time", async () => {
    const calls: [string, Record<string, unknown>][] = [
      ["desk_quotes", { symbols: ["NVDA"] }],
      ["analog_events", { title: "a test", events: [{ symbol: "NVDA", label: "x", group: "g", date: "2024-03-01", timing: "pre", source: "https://example.com/a", verified: false }] }],
      ["read_through", { symbol: "NVDA", basis: "company", event: "董事会启动调查", sources: ["NVIDIA newsroom 11-08 18:00 ET"], logic: "供应不确定", peers: [{ symbol: "AMD", reason: "数据中心 GPU" }], certainty: "low" }],
      ["desk_brief", {}],
    ];
    for (const [name, args] of calls) {
      const started = Date.now();
      const r = await client.callTool({ name, arguments: args });
      assert.equal(r.isError, true, `${name}: ${textOf(r)}`);
      assert.ok(textOf(r).length > 0 && textOf(r).length < 4_000, `${name}: one sentence, not a dump`);
      assert.ok(Date.now() - started < 15_000, `${name} answered in ${Date.now() - started} ms`);
    }
    const headlines = await client.callTool({ name: "desk_headlines", arguments: { symbols: ["NVDA"] } });
    assert.match(textOf(headlines), /unavailable|not read|no headlines/);
  });

  it("serves gravit's texts as prompts, resources and gravit_guide, and says what it is", async () => {
    const { prompts } = await client.listPrompts();
    assert.ok(prompts.some((p) => p.name === "gravit") && prompts.some((p) => p.name === "pre-market-report"));
    const got = await client.getPrompt({ name: "pre-market-report", arguments: { strategy: "demo" } });
    assert.match(String((got.messages[0]!.content as { text?: string }).text), /desk_report with it/);
    const { resources } = await client.listResources();
    assert.ok(resources.some((r) => r.uri === "gravit://skills/analog-guide"));
    const read = await client.readResource({ uri: "gravit://profile/cycle" });
    assert.match(String((read.contents[0] as { text?: string }).text), /The research cycle/);
    const guide = await client.callTool({ name: "gravit_guide", arguments: {} });
    assert.match(textOf(guide), /workspace/);
    assert.match(client.getInstructions() ?? "", /Three layers/);
  });

  it("an unknown tool is an error, not a crash", async () => {
    const r = await client.callTool({ name: "no_such_tool", arguments: {} });
    assert.equal(r.isError, true);
  });
});
