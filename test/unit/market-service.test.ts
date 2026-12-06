import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answers, ENV_FILES, envFileLines, LABEL, plan, staleEnvFiles, staleEnvLine } from "../../src/market-service.ts";

/** The LaunchAgent that keeps the market up: what launchd is told to run, and what it is not given */
describe("the market as a background service", () => {
  const env = {
    PATH: "/r/market/node_modules/.bin:/opt/homebrew/lib/node_modules/npm/node_modules/@npmcli/run-script/lib/node-gyp-bin:/opt/homebrew/bin:/usr/bin",
    HOME: "/Users/me",
    MARKET_AKSHARE_BIN: "/opt/x/akshare-mcp",
    MARKET_BIND: "0.0.0.0",
    IFIND_ACCESS_TOKEN: "ifind-fixture-token",
    SECRET_TOKEN: "secret-fixture-value",
    NEWS_ALPACA_KEY_ID: "alpaca-key-fixture",
    NEWS_ALPACA_SECRET_KEY: "alpaca-secret-fixture",
    NEWS_FINNHUB_KEY: "finnhub-key-fixture",
  };
  const p = plan(["--port", "4821"], { node: "/opt/homebrew/bin/node", root: "/r/market", logs: "/l", env });

  it("runs this folder's market server under node and tsx by their full paths", () => {
    expect(p.args).toEqual(["/opt/homebrew/bin/node", "--env-file-if-exists=/r/.env.ifind", "--env-file-if-exists=/r/.env.news", "/r/market/node_modules/tsx/dist/cli.mjs", "/r/market/src/server.ts", "--port", "4821"]);
    expect(LABEL).toBe("com.gravit.market");
    expect(p.plist).toContain("<key>Label</key><string>com.gravit.market</string>");
    expect(p.plist).toContain("<key>WorkingDirectory</key><string>/r/market</string>");
    expect(p.path.endsWith("/Library/LaunchAgents/com.gravit.market.plist")).toBe(true);
  });

  it("loads the iFinD token and the news keys by their files' paths at each start, never by value", () => {
    expect(ENV_FILES).toEqual([".env.ifind", ".env.news"]);
    expect(p.plist).toContain("<string>--env-file-if-exists=/r/.env.ifind</string>");
    expect(p.plist).toContain("<string>--env-file-if-exists=/r/.env.news</string>");
    for (const s of ["ifind-fixture-token", "NEWS_ALPACA_KEY_ID", "NEWS_ALPACA_SECRET_KEY", "NEWS_FINNHUB_KEY", "alpaca-key-fixture", "alpaca-secret-fixture", "finnhub-key-fixture"]) expect(p.plist).not.toContain(s);
    const elsewhere = plan([], { node: "/n", root: "/r/market", repo: "/elsewhere", logs: "/l", env }).args;
    expect(elsewhere[1]).toBe("--env-file-if-exists=/elsewhere/.env.ifind");
    expect(elsewhere[2]).toBe("--env-file-if-exists=/elsewhere/.env.news");
  });

  it("starts at login, again only after an exit by accident, logs only the user can read", () => {
    expect(p.plist).toMatch(/<key>RunAtLoad<\/key><true\/>/);
    expect(p.plist).toMatch(/<key>KeepAlive<\/key>\s*<dict>\s*<key>SuccessfulExit<\/key><false\/>/);
    expect(p.plist).toContain("<key>Umask</key><integer>63</integer>");
    expect([p.log, p.errLog]).toEqual(["/l/market.log", "/l/market.err.log"]);
    expect(p.plist).toContain("<key>StandardOutPath</key><string>/l/market.log</string>");
    expect(p.plist).toContain("<key>StandardErrorPath</key><string>/l/market.err.log</string>");
  });

  it("keeps PATH, HOME and the AKShare command; never the bind, a token or anything else", () => {
    expect(p.plist).toContain("<key>PATH</key><string>/opt/homebrew/bin:/usr/bin</string>");
    expect(p.plist).toContain("<key>HOME</key><string>/Users/me</string>");
    expect(p.plist).toContain("<key>MARKET_AKSHARE_BIN</key><string>/opt/x/akshare-mcp</string>");
    for (const s of ["MARKET_BIND", "0.0.0.0", "IFIND_ACCESS_TOKEN", "ifind-fixture-token", "SECRET_TOKEN", "secret-fixture-value", "NEWS_ALPACA_KEY_ID", "alpaca-key-fixture", "NEWS_ALPACA_SECRET_KEY", "alpaca-secret-fixture", "NEWS_FINNHUB_KEY", "finnhub-key-fixture", "node_modules/.bin"]) expect(p.plist).not.toContain(s);
  });

  it("status names an env file the installed plist does not read", () => {
    // a plist installed before .env.news joined the flags: restart keeps its arguments, so status says install again
    const before = ["/n", "--env-file-if-exists=/r/.env.ifind", "/t", "/r/market/src/server.ts"];
    expect(staleEnvFiles(before, p.args)).toEqual(["/r/.env.news"]);
    expect(staleEnvFiles(p.args, p.args)).toEqual([]);
    expect(staleEnvLine("/r/.env.news")).toBe("the installed LaunchAgent does not read /r/.env.news: run npm run market:service -- install (restart keeps its old arguments)");
    // what status and restart print beside their own line, from the checkout the plist runs
    expect(envFileLines(before, p.args)).toEqual([staleEnvLine("/r/.env.news")]);
    expect(envFileLines(p.args, p.args)).toEqual([]);
  });

  it("from another checkout than the installed one, status and restart name that checkout, and a file of its own it does not read", () => {
    // a worktree or a clone has no env files of its own: an install from it would move the service there
    const there = ["/n", "--env-file-if-exists=/primary/.env.ifind", "/primary/market/node_modules/tsx/dist/cli.mjs", "/primary/market/src/server.ts", "--port", "4821"];
    // a plist installed there before .env.news joined the flags: the line names that checkout's file it does not read, and where to install
    expect(envFileLines(there, p.args)).toEqual([
      "the installed LaunchAgent runs another checkout, /primary, and does not read /primary/.env.news: run npm run market:service -- install from there (/primary/market)",
    ]);
    // one that reads them all: that checkout's files are read
    expect(envFileLines([...there.slice(0, 2), "--env-file-if-exists=/primary/.env.news", ...there.slice(2)], p.args)).toEqual(["the installed LaunchAgent runs another checkout, /primary: it reads that checkout's env files, and install is run from there (/primary/market)"]);
    // one that reads neither: both named
    expect(envFileLines(["/n", ...there.slice(2)], p.args)).toEqual([
      "the installed LaunchAgent runs another checkout, /primary, and does not read /primary/.env.ifind or /primary/.env.news: run npm run market:service -- install from there (/primary/market)",
    ]);
  });

  it("one checkout named by two paths (a link, a folder written in another case) is the same checkout: its stale file is named", () => {
    const root = mkdtempSync(join(tmpdir(), "market-service-"));
    try {
      mkdirSync(join(root, "primary", "market", "src"), { recursive: true });
      symlinkSync(join(root, "primary"), join(root, "linked"));
      const planned = plan([], { node: "/n", root: join(root, "primary", "market"), logs: "/l", env: {} }).args;
      const linked = ["/n", `--env-file-if-exists=${join(root, "primary", ".env.ifind")}`, "/t", join(root, "linked", "market", "src", "server.ts")];
      expect(envFileLines(linked, planned)).toEqual([staleEnvLine(join(root, "primary", ".env.news"))]);
      // a folder that does not exist is compared as written
      const gone = ["/n", "/t", join(root, "gone", "market", "src", "server.ts")];
      expect(envFileLines(gone, planned)[0]).toMatch(/^the installed LaunchAgent runs another checkout, .*gone, and does not read /);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("writes what it is given as XML text", () => {
    expect(plan(["--x", "/tmp/a&b<c>"], { node: "/n", root: "/r/market", logs: "/l", env: {} }).plist).toContain("<string>/tmp/a&amp;b&lt;c&gt;</string>");
  });

  it("status counts only a market as answering", async () => {
    let reply: { status: number; body: unknown } = { status: 200, body: { ok: true, service: "account" } };
    const stub = createServer((_req, res) => {
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(JSON.stringify(reply.body));
    });
    await new Promise<void>((go) => stub.listen(0, "127.0.0.1", go));
    const port = (stub.address() as AddressInfo).port;
    try {
      expect(await answers(port)).toBe(false);
      reply = { status: 200, body: { ok: true, service: "market" } };
      expect(await answers(port)).toBe(true);
      reply = { status: 500, body: { ok: true, service: "market" } };
      expect(await answers(port)).toBe(false);
    } finally {
      await new Promise<void>((go) => stub.close(() => go()));
    }
    // nothing listening: not answering
    expect(await answers(port)).toBe(false);
  });
});
