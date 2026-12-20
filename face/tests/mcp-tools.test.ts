/** src/mcp-tools.ts: the face's tools as the MCP server serves them - their names, which are reads, and what each says
 * on a home nobody made and a Market and Account that are not running. Nothing reaches a real service or home. */
import "./helpers/no-market.ts";
import "./helpers/no-memory.ts";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { faceTools, type FaceTool } from "../src/mcp-tools.ts";
import { createUpstream } from "../src/upstream.ts";

const DEAD = "http://127.0.0.1:9";
const dirs: string[] = [];
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function tools(): Promise<{ tools: FaceTool[]; home: string; root: string }> {
  const base = await mkdtemp(join(tmpdir(), "face-mcp-tools-"));
  dirs.push(base);
  const home = join(base, "home-nobody-made");
  const root = join(base, "repo");
  return { tools: faceTools({ home, root, upstream: createUpstream({ marketUrl: DEAD, accountUrl: DEAD }) }), home, root };
}
const byName = (list: FaceTool[], name: string): FaceTool => list.find((t) => t.name === name)!;
const textOf = (r: { content: { type: string; text?: string }[] }): string => r.content.map((c) => c.text ?? "").join("\n");

describe("faceTools", () => {
  it("serves the face's ten tools, and only follow_propose writes", async () => {
    const { tools: list } = await tools();
    assert.deepEqual(list.map((t) => t.name).sort(), [
      "analog_events", "desk_brief", "desk_headlines", "desk_quotes", "desk_report", "desk_state", "follow_list", "follow_propose", "news_stories", "read_through",
    ]);
    assert.deepEqual(list.filter((t) => !t.readOnly).map((t) => t.name), ["follow_propose"]);
    for (const t of list) {
      assert.equal((t.inputSchema as { type?: string }).type, "object", t.name);
      assert.ok(t.description.length > 40, t.name);
    }
  });

  it("on a home nobody made, the reads answer empty, not an error, and make no home", async () => {
    const { tools: list, home } = await tools();
    const signal = new AbortController().signal;
    const state = await byName(list, "desk_state").call({}, signal);
    assert.notEqual(state.isError, true, textOf(state));
    assert.equal(JSON.parse(textOf(state)).desk.running, false);
    const stories = await byName(list, "news_stories").call({}, signal);
    assert.notEqual(stories.isError, true, textOf(stories));
    const follows = await byName(list, "follow_list").call({}, signal);
    assert.notEqual(follows.isError, true, textOf(follows));
    assert.deepEqual(JSON.parse(textOf(follows)), { follows: [], pending: [] });
    assert.equal(existsSync(home), false, "a read makes no home");
  });

  it("with the Market down, the market reads say so in a sentence", async () => {
    const { tools: list } = await tools();
    const signal = new AbortController().signal;
    const quotes = await byName(list, "desk_quotes").call({ symbols: ["NVDA"] }, signal);
    assert.equal(quotes.isError, true);
    assert.match(textOf(quotes), /unavailable/);
    const bad = await byName(list, "desk_quotes").call({ symbols: ["not a symbol"] }, signal);
    assert.equal(bad.isError, true);
  });

  it("no tool's description names a tool gravit-mcp does not serve", async () => {
    const { tools: list } = await tools();
    const gone = ["role_source_reader", "role_pdf_page_reader", "web_fetch", "task_start", "dispatch", "create_goal", "subagent"];
    for (const t of list) for (const g of gone) assert.equal(new RegExp(`\\b${g}\\b`).test(t.description), false, `${t.name} names ${g}`);
  });

  it("desk_brief that fails marks no brief and writes no standing-order ledger", async () => {
    const { tools: list, home } = await tools();
    const r = await byName(list, "desk_brief").call({}, new AbortController().signal);
    assert.equal(r.isError, true);
    assert.equal(existsSync(join(home, "face", "desk", "firings.jsonl")), false, "gravit-agent's ledger is never written");
    assert.equal(existsSync(join(home, "face", "desk", "briefs.jsonl")), false, "a failed brief is not the last brief");
    assert.doesNotMatch(byName(list, "desk_brief").description, /next one's alerts start there/);
  });

  it("desk_report refuses a strategy name that is not one", async () => {
    const { tools: list } = await tools();
    const r = await byName(list, "desk_report").call({ strategy: "../etc" }, new AbortController().signal);
    assert.equal(r.isError, true);
    assert.match(textOf(r), /strategy/);
  });
});
