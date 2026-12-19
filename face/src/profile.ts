// face/src/profile.ts
/** gravit's texts, for whichever agent works as gravit: read from the repository's `profile/` and `desk/` and served by
 * the face's MCP server three ways - as prompts (a client offers them to its user), as resources (a client reads them
 * into context), and through the `gravit_guide` tool, for a client that shows its model tools alone.
 *
 * - `profile/persona.md`, `cycle.md`, `memory.md`, `workspace.md` - `gravit://profile/<name>`;
 * - `profile/skills/<group>/<name>/SKILL.md` - `gravit://skills/<name>`, frontmatter and all;
 * - `profile/roles/<name>/ROLE.md` - `gravit://roles/<name>`.
 *
 * The prompts: `gravit` (the persona, then the workspace), `research-cycle`, `pre-close-brief` (desk/STANDING.md),
 * `pre-market-report` (desk/STANDING.report.example.md, for the strategy it is given), `source-reader` and
 * `pdf-page-reader` (the roles). The server's instructions are the workspace's opening paragraphs.
 *
 * The texts are read once, when the server starts; a missing one, or a cycle or memory text over its cap, fails the
 * start loudly.
 * @module
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FaceTool, ToolAnswer } from "./mcp-tools.ts";

/** The most the research cycle may be, in bytes: what gravit-agent held every request to. */
export const CYCLE_MAX_BYTES = 3300;
/** The most the memory notes may be, in bytes. */
export const MEMORY_MAX_BYTES = 1000;
/** The most the server's instructions may be, in bytes. */
const INSTRUCTIONS_MAX_BYTES = 1200;

export interface ProfilePrompt {
  name: string;
  description: string;
  arguments?: { name: string; description: string; required: boolean }[];
  text(args: Record<string, string | undefined>): string;
}
export interface ProfileResource { uri: string; name: string; description: string; mimeType: "text/markdown" }
export interface Profile {
  prompts: ProfilePrompt[];
  resources: ProfileResource[];
  /** Each resource's text, by URI. */
  texts: Map<string, string>;
  instructions: string;
}

function read(path: string, max?: number): string {
  const text = readFileSync(path, "utf8");
  if (max !== undefined && Buffer.byteLength(text) > max) throw new Error(`${path} is ${Buffer.byteLength(text)} bytes, over its cap of ${max}`);
  return text;
}

/** The workspace's paragraphs before its first section, title left out: the server's instructions. */
function instructionsOf(workspace: string): string {
  const head = workspace.split(/\n## /)[0]!.replace(/^# .*\n+/, "").trim();
  return Buffer.byteLength(head) <= INSTRUCTIONS_MAX_BYTES ? head : head.slice(0, INSTRUCTIONS_MAX_BYTES - 3).trimEnd() + "…";
}

/** gravit's texts under `root`, the repository. */
export function readProfile(root: string): Profile {
  const dir = join(root, "profile");
  const texts = new Map<string, string>();
  const resources: ProfileResource[] = [];
  const add = (uri: string, name: string, description: string, text: string): void => {
    texts.set(uri, text);
    resources.push({ uri, name, description, mimeType: "text/markdown" });
  };
  const persona = read(join(dir, "persona.md"));
  const cycle = read(join(dir, "cycle.md"), CYCLE_MAX_BYTES);
  const memory = read(join(dir, "memory.md"), MEMORY_MAX_BYTES);
  const workspace = read(join(dir, "workspace.md"));
  add("gravit://profile/persona", "persona", "who gravit is and how it works", persona);
  add("gravit://profile/cycle", "cycle", "the research cycle: one idea run to its verdict", cycle);
  add("gravit://profile/memory", "memory", "what gravit adds to the memory's own instructions", memory);
  add("gravit://profile/workspace", "workspace", "the workbench's layers, reads, strategies, seat and desk", workspace);
  const dirsIn = (path: string): string[] => readdirSync(path, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  for (const group of dirsIn(join(dir, "skills"))) {
    for (const name of dirsIn(join(dir, "skills", group))) {
      const file = join(dir, "skills", group, name, "SKILL.md");
      if (!existsSync(file)) continue;
      const text = read(file);
      const description = /^description: (.+)$/m.exec(text)?.[1] ?? name;
      add(`gravit://skills/${name}`, name, `${group === "mechanics" ? "mechanics" : "the operator's style"}: ${description}`, text);
    }
  }
  const roles = new Map<string, string>();
  for (const name of dirsIn(join(dir, "roles"))) {
    const file = join(dir, "roles", name, "ROLE.md");
    if (!existsSync(file)) continue;
    const text = read(file);
    roles.set(name, text);
    add(`gravit://roles/${name}`, name, `a one-shot helper's brief: ${name.replace(/-/g, " ")}`, text);
  }
  const brief = read(join(root, "desk", "STANDING.md"));
  const report = read(join(root, "desk", "STANDING.report.example.md"));
  const role = (name: string): string => {
    const text = roles.get(name);
    if (text === undefined) throw new Error(`profile/roles/${name}/ROLE.md is missing`);
    return text;
  };
  const prompts: ProfilePrompt[] = [
    { name: "gravit", description: "Work as gravit: the persona, then the workspace's facts and rules.", text: () => `${persona.trim()}\n\n${workspace.trim()}\n` },
    { name: "research-cycle", description: "Run one research idea as a strategy, to its verdict.", text: () => cycle },
    { name: "pre-close-brief", description: "Write the operator's pre-close market brief from desk_brief.", text: () => brief },
    {
      name: "pre-market-report",
      description: "Write one strategy's pre-market report from desk_report.",
      arguments: [{ name: "strategy", description: "the strategy's name", required: true }],
      text: (args) => `${report.trim()}\n\nThe strategy is \`${args.strategy ?? "<strategy>"}\`: call desk_report with it.\n`,
    },
    { name: "source-reader", description: "Find and date past events of one kind from pages you open (for analog_events).", text: () => role("source-reader") },
    { name: "pdf-page-reader", description: "Read rendered PDF pages and transcribe what a question needs.", text: () => role("pdf-page-reader") },
  ];
  return { prompts, resources, texts, instructions: instructionsOf(workspace) };
}

/** `gravit_guide`: every text by name, for a client that shows its model tools alone. */
export function guideTool(profile: Profile): FaceTool {
  const byName = new Map<string, () => string>();
  for (const r of profile.resources) byName.set(r.name, () => profile.texts.get(r.uri)!);
  for (const p of profile.prompts) if (!byName.has(p.name)) byName.set(p.name, () => p.text({}));
  const answer = (text: string, isError = false): ToolAnswer => ({ content: [{ type: "text", text }], ...(isError ? { isError: true as const } : {}) });
  return {
    name: "gravit_guide",
    description:
      "gravit's texts by name: with no name, the list of them; with a name, that text whole. persona, cycle, memory and " +
      "workspace are who gravit is and how it works; the skills (analog-guide, account-seat-guide, doctrine, signals, " +
      "lessons) are the mechanics and the operator's style; source-reader and pdf-page-reader brief a helper; " +
      "pre-close-brief and pre-market-report say how to write the desk's two reports. A read.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "a text's name, from the list" } }, additionalProperties: false },
    readOnly: true,
    async call(args) {
      const name = args.name;
      if (name === undefined) {
        const lines = [
          ...profile.resources.map((r) => `${r.name} — ${r.description}`),
          ...profile.prompts.filter((p) => !profile.resources.some((r) => r.name === p.name)).map((p) => `${p.name} — ${p.description}`),
        ];
        return answer(lines.join("\n"));
      }
      const text = typeof name === "string" ? byName.get(name) : undefined;
      return text === undefined ? answer(`no text named ${String(name)}; call gravit_guide with no name for the list`, true) : answer(text());
    },
  };
}
