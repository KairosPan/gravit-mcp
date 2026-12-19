// A stand-in service: one read, one write, one prompt and one resource, named by FAKE_PREFIX.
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
if (process.env.FAKE_TEXTS === "1") {
  server.registerPrompt(`${p}_prompt`, { description: "a prompt", argsSchema: { who: z.string() } }, ({ who }) => ({
    messages: [{ role: "user", content: { type: "text", text: `hello ${who} from ${p}` } }],
  }));
  server.registerResource(`${p}_doc`, `fake://${p}/doc`, { description: "a doc", mimeType: "text/markdown" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/markdown", text: `# ${p}'s doc` }],
  }));
}
await server.connect(new StdioServerTransport());
