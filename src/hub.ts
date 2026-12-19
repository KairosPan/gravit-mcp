/** The hub: one MCP server over every service's own. It lists each child's tools under their own names
 * (`market_*`, `portfolio_*`, `memory_*`) and forwards each call to the child that owns it, so a service's
 * tool means the same thing whichever agent holds it — dsh in the face, Claude Code, Codex.
 *
 * Writes: a tool its service does not mark `readOnlyHint` is a write (an order, a payment, a word to the owner).
 * Writes are hidden unless the hub is started with writes on (`--writes`, `GRAVIT_WRITES=1`). Under it, every
 * seat write is still signed with the seat's own key and held to the limits the owner signed for that seat
 * and to the Account's own card: the hub adds no power, only a door. The face's Gate 2 card exists only in
 * the face; another agent's own per-tool approval (Claude Code's permission prompt, Codex's approval mode)
 * stands in that place, so leave writes off unless that client asks before each call.
 *
 * A service that cannot start costs only its own tools: the hub still serves the others, and gravit_status
 * says which is down and why. */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListResourcesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema,
  type CallToolResult, type GetPromptResult, type Prompt, type ReadResourceResult, type Resource, type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import type { ServiceSpec } from "./services.ts";

export const VERSION = "0.3.0";

interface Mounted {
  spec: ServiceSpec;
  client?: Client;
  tools: Tool[];
  /** The prompts and resources the service serves, when it declares them. */
  prompts: Prompt[];
  resources: Resource[];
  error?: string;
}

export interface HubOptions {
  services: ServiceSpec[];
  writes?: boolean;
  /** How long a child may take to start and list its tools. */
  startMs?: number;
}

const STATUS_TOOL: Tool = {
  name: "gravit_status",
  description:
    "Which gravit services are mounted (market, account, memory), how many tools each gives, whether writes are on, and for a service that is down, why and how to start it. Call this first when a market_* or portfolio_* tool is missing.",
  inputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: true },
};

export function isWrite(tool: Tool): boolean {
  return tool.annotations?.readOnlyHint !== true;
}

export class Hub {
  readonly writes: boolean;
  private mounted: Mounted[] = [];
  private owner = new Map<string, Mounted>();
  private promptOwner = new Map<string, Mounted>();
  private resourceOwner = new Map<string, Mounted>();
  private readonly startMs: number;

  constructor(private readonly opts: HubOptions) {
    this.writes = opts.writes ?? false;
    this.startMs = opts.startMs ?? 60_000;
  }

  async start(): Promise<void> {
    this.mounted = await Promise.all(this.opts.services.map((spec) => this.mount(spec)));
    for (const m of this.mounted) {
      for (const t of m.tools) {
        if (t.name === STATUS_TOOL.name || this.owner.has(t.name)) {
          process.stderr.write(`gravit-mcp: ${m.spec.name}'s tool ${t.name} is already taken; skipped\n`);
          continue;
        }
        this.owner.set(t.name, m);
      }
      for (const p of m.prompts) if (!this.promptOwner.has(p.name)) this.promptOwner.set(p.name, m);
      for (const r of m.resources) if (!this.resourceOwner.has(r.uri)) this.resourceOwner.set(r.uri, m);
    }
  }

  private async mount(spec: ServiceSpec): Promise<Mounted> {
    const client = new Client({ name: "gravit-mcp", version: VERSION });
    const transport = new StdioClientTransport({
      command: spec.command,
      args: spec.args,
      cwd: spec.cwd,
      env: spec.env,
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (b: Buffer) => {
      stderr = (stderr + b.toString()).slice(-2000);
      process.stderr.write(`[${spec.name}] ${b}`);
    });
    try {
      await withTimeout(client.connect(transport), this.startMs, `${spec.name} did not start in ${this.startMs} ms`);
      const tools: Tool[] = [];
      let cursor: string | undefined;
      do {
        const page = await withTimeout(client.listTools({ cursor }), this.startMs, `${spec.name} did not list its tools`);
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor);
      const caps = client.getServerCapabilities();
      const prompts: Prompt[] = [];
      if (caps?.prompts !== undefined) {
        let pc: string | undefined;
        do {
          const page = await withTimeout(client.listPrompts({ cursor: pc }), this.startMs, `${spec.name} did not list its prompts`);
          prompts.push(...page.prompts);
          pc = page.nextCursor;
        } while (pc);
      }
      const resources: Resource[] = [];
      if (caps?.resources !== undefined) {
        let rc: string | undefined;
        do {
          const page = await withTimeout(client.listResources({ cursor: rc }), this.startMs, `${spec.name} did not list its resources`);
          resources.push(...page.resources);
          rc = page.nextCursor;
        } while (rc);
      }
      return { spec, client, tools: tools.filter((t) => this.writes || !isWrite(t)), prompts, resources };
    } catch (e) {
      await client.close().catch(() => {});
      const why = e instanceof Error ? e.message : String(e);
      const tail = stderr.trim().split("\n").slice(-3).join(" | ");
      return { spec, tools: [], prompts: [], resources: [], error: tail ? `${why} (${tail})` : why };
    }
  }

  listTools(): Tool[] {
    return [STATUS_TOOL, ...this.owner.keys()].map((n) =>
      typeof n === "string" ? this.owner.get(n)!.tools.find((t) => t.name === n)! : n,
    );
  }

  listPrompts(): Prompt[] {
    return [...this.promptOwner.entries()].map(([name, m]) => m.prompts.find((p) => p.name === name)!);
  }

  listResources(): Resource[] {
    return [...this.resourceOwner.entries()].map(([uri, m]) => m.resources.find((r) => r.uri === uri)!);
  }

  /** A prompt from the service that serves it; rejects for one none serves. */
  async getPrompt(name: string, args: Record<string, string> | undefined): Promise<GetPromptResult> {
    const m = this.promptOwner.get(name);
    if (m?.client === undefined) throw new Error(`no prompt ${name} here`);
    return m.client.getPrompt({ name, ...(args === undefined ? {} : { arguments: args }) }, { timeout: m.spec.timeoutMs });
  }

  /** A resource from the service that serves it; rejects for one none serves. */
  async readResource(uri: string): Promise<ReadResourceResult> {
    const m = this.resourceOwner.get(uri);
    if (m?.client === undefined) throw new Error(`no resource ${uri} here`);
    return m.client.readResource({ uri }, { timeout: m.spec.timeoutMs });
  }

  status(): Record<string, unknown> {
    return {
      ok: true,
      version: VERSION,
      writes: this.writes,
      services: this.mounted.map((m) => ({
        name: m.spec.name,
        about: m.spec.about,
        up: !m.error,
        tools: m.tools.map((t) => t.name).filter((n) => this.owner.get(n) === m),
        ...(m.prompts.length === 0 ? {} : { prompts: m.prompts.length }),
        ...(m.resources.length === 0 ? {} : { resources: m.resources.length }),
        ...(m.error ? { error: m.error, hint: m.spec.hint } : {}),
      })),
    };
  }

  async call(name: string, args: Record<string, unknown> | undefined): Promise<CallToolResult> {
    if (name === STATUS_TOOL.name) return json(this.status());
    const m = this.owner.get(name);
    if (!m || !m.client) {
      const down = this.mounted.filter((x) => x.error).map((x) => x.spec.name);
      return json(
        {
          ok: false,
          error: `no tool ${name} here${down.length ? `; down: ${down.join(", ")} (see gravit_status)` : ""}`,
        },
        true,
      );
    }
    try {
      const res = await m.client.callTool({ name, arguments: args ?? {} }, undefined, { timeout: m.spec.timeoutMs });
      return res as CallToolResult;
    } catch (e) {
      return json({ ok: false, service: m.spec.name, error: e instanceof Error ? e.message : String(e) }, true);
    }
  }

  server(): Server {
    const server = new Server(
      { name: "gravit", version: VERSION },
      {
        capabilities: { tools: {}, prompts: {}, resources: {} },
        instructions:
          "gravit's services. market_* are public market reads (US shares, A shares, HK/KR/TW, indices, crypto, options, prediction markets; AKShare and 问财 for China). portfolio_* are the Account's seat: the owner's holdings and history, and, only when writes are on, paper orders within the limits the owner granted this seat. memory_* is the owner's record of decisions and lessons. gravit's own tools - analog_events, read_through, desk_quotes, desk_headlines, desk_state, desk_brief, desk_report, news_stories, follow_list - and its texts (the gravit prompt, gravit_guide) come from the face. Call gravit_status if a family of tools is missing.",
      },
    );
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: this.listTools() }));
    server.setRequestHandler(CallToolRequestSchema, async (req) => this.call(req.params.name, req.params.arguments));
    server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: this.listPrompts() }));
    server.setRequestHandler(GetPromptRequestSchema, async (req) => this.getPrompt(req.params.name, req.params.arguments));
    server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: this.listResources() }));
    server.setRequestHandler(ReadResourceRequestSchema, async (req) => this.readResource(req.params.uri));
    return server;
  }

  async close(): Promise<void> {
    await Promise.all(this.mounted.map((m) => m.client?.close().catch(() => {})));
  }
}

function json(value: unknown, isError = false): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }], ...(isError ? { isError: true } : {}) };
}

function withTimeout<T>(p: Promise<T>, ms: number, why: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(why)), ms);
    }),
  ]);
}
