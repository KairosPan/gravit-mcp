// face/src/mcp.ts
/** The face's own stdio MCP server: gravit-agent's tools that need no model and no dsh (src/mcp-tools.ts), and gravit's
 * texts as prompts and resources (src/profile.ts). gravit-mcp's hub mounts it as its `face` service; any MCP client can
 * mount it alone too:
 *
 *   npm run mcp        # in face/; GRAVIT_HOME, GRAVIT_ROOT, FACE_MARKET_URL, FACE_ACCOUNT_URL, GRAVIT_SEAT,
 *                      # FACE_MEMORY_DIR and FACE_MEMORY_HOME say where things are
 *
 * It holds no key and signs nothing. It writes only under its home: a follow proposal, an analog view, a read-through
 * record, the brief's ledger line. A tool that fails answers its own sentence as an error; nothing it does ends the
 * server.
 * @module
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { seatUrl } from "./account-seat.ts";
import { resolveHome } from "./home.ts";
import { marketUrl } from "./market-row.ts";
import { faceTools, type FaceTool } from "./mcp-tools.ts";
import { createUpstream } from "./upstream.ts";
import { FACE_VERSION } from "./version.ts";

/** The repository the face is in: `face/..`. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The server over `tools`. */
export function faceServer(tools: FaceTool[], instructions: string): Server {
  const server = new Server({ name: "face", version: FACE_VERSION }, { capabilities: { tools: {} }, instructions });
  const byName = new Map(tools.map((t) => [t.name, t]));
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema as never, annotations: { readOnlyHint: t.readOnly } })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req, extra): Promise<CallToolResult> => {
    const tool = byName.get(req.params.name);
    if (tool === undefined) return { content: [{ type: "text", text: `no tool ${req.params.name} here` }], isError: true };
    try {
      return await tool.call(req.params.arguments ?? {}, extra.signal);
    } catch (err) {
      return { content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }], isError: true };
    }
  });
  return server;
}

const INSTRUCTIONS =
  "gravit's own tools beside the market's and the seat's: analog_events (what stocks did after past events like this " +
  "one), read_through (which rivals a company's bad news points to), desk_quotes and desk_headlines (the price and the " +
  "headlines now), desk_state, desk_brief and desk_report (the desk's state and the data of the pre-close brief and a " +
  "strategy's pre-market report, for you to write up), news_stories, follow_list and follow_propose (the owner confirms " +
  "a follow in a terminal). Readings of the past and the present, never an order or a recommendation to trade.";

async function main(): Promise<void> {
  const env = process.env;
  const memory = env.FACE_MEMORY_DIR && env.FACE_MEMORY_HOME ? { dir: env.FACE_MEMORY_DIR, home: env.FACE_MEMORY_HOME } : undefined;
  const tools = faceTools({
    home: resolveHome(env),
    root: resolve(env.GRAVIT_ROOT || REPO_ROOT),
    upstream: createUpstream({ marketUrl: marketUrl(), accountUrl: seatUrl() }),
    marketUrl: marketUrl(),
    ...(memory === undefined ? {} : { memory }),
  });
  await faceServer(tools, INSTRUCTIONS).connect(new StdioServerTransport());
  process.stderr.write(`[face] up (stdio) · home ${resolveHome(env)} · market ${marketUrl()} · account ${seatUrl()}${memory === undefined ? "" : " · memory"}\n`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
