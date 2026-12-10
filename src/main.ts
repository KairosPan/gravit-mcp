/** gravit-mcp: gravit's services as one MCP server.
 *
 *   gravit-mcp                 stdio (Claude Code, Codex, dsh)
 *   gravit-mcp --http [port]   Streamable HTTP on 127.0.0.1 (default 4822), path /mcp
 *   gravit-mcp --writes        also expose the seat's writes (paper orders); see src/hub.ts
 *   gravit-mcp --list          print the tools that would be served, then exit */
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Hub } from "./hub.ts";
import { defaultServices } from "./services.ts";

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(n);
const writes = flag("--writes") || process.env.GRAVIT_WRITES === "1";

const hub = new Hub({ services: defaultServices(), writes });
await hub.start();

if (flag("--list")) {
  process.stdout.write(JSON.stringify({ ...hub.status(), all: hub.listTools().map((t) => t.name) }, null, 2) + "\n");
  await hub.close();
  process.exit(0);
}

const shutdown = async () => {
  await hub.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

if (flag("--http")) {
  const at = argv.indexOf("--http");
  const port = Number(argv[at + 1]) || Number(process.env.GRAVIT_MCP_PORT) || 4822;
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  const http = createServer(async (req, res) => {
    // Loopback only, and no browser page may drive it (the services' own fence).
    const host = (req.headers.host || "").split(":")[0];
    if (!["127.0.0.1", "localhost", "[::1]"].includes(host ?? "") || req.headers.origin) {
      res.writeHead(403).end();
      return;
    }
    if (!req.url?.startsWith("/mcp")) {
      res.writeHead(404).end();
      return;
    }
    const id = req.headers["mcp-session-id"];
    let transport = typeof id === "string" ? sessions.get(id) : undefined;
    if (!transport) {
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          sessions.set(sid, transport!);
        },
      });
      transport.onclose = () => {
        if (transport!.sessionId) sessions.delete(transport!.sessionId);
      };
      await hub.server().connect(transport);
    }
    await transport.handleRequest(req, res);
  });
  http.listen(port, "127.0.0.1", () => process.stderr.write(`gravit-mcp: http://127.0.0.1:${port}/mcp (writes ${writes ? "on" : "off"})\n`));
} else {
  await hub.server().connect(new StdioServerTransport());
  process.stderr.write(`gravit-mcp: stdio (writes ${writes ? "on" : "off"})\n`);
}
