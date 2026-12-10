// A stand-in service: one read and one write, named by FAKE_PREFIX.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const p = process.env.FAKE_PREFIX || "fake";
if (process.env.FAKE_CRASH === "1") {
  process.stderr.write("fake: refusing to start\n");
  process.exit(3);
}
const server = new McpServer({ name: p, version: "0.0.0" });
server.registerTool(`${p}_read`, { description: "a read", inputSchema: { x: z.string() }, annotations: { readOnlyHint: true } }, async ({ x }) => ({
  content: [{ type: "text", text: JSON.stringify({ ok: true, echo: x, secret: process.env.SOME_API_KEY ?? null }) }],
}));
server.registerTool(`${p}_write`, { description: "a write", inputSchema: {} }, async () => ({ content: [{ type: "text", text: "wrote" }] }));
await server.connect(new StdioServerTransport());
