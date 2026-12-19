/** The services gravit-mcp mounts, each its own stdio MCP server spawned as a child:
 *
 *  - market  — the Market's keyless public reads (`market/src/mcp.ts`, tools `market_*`), every one a read.
 *              It needs the market service running (`npm run market`, 127.0.0.1:4821).
 *  - account — the Account's seat (`account/src/portfolio/mcp.ts`, tools `portfolio_*`). It needs the Account
 *              running (`npm run account`, 127.0.0.1:4820). The seat holds its own key under the Account's home;
 *              what it may do is what the owner granted that seat at Account › Agents (paper venues only).
 *  - face    — gravit-agent's face without dsh and without a model (`face/src/mcp.ts`): gravit's own tools
 *              (`analog_events`, `read_through`, `desk_*`, `news_stories`, `follow_*`, `gravit_guide`) and gravit's texts
 *              as prompts and resources. It reads the Market and the Account, and keeps its records under
 *              `GRAVIT_HOME` (default `~/.gravit-mcp`).
 *  - memory  — gravit-memory's door (`dist/cli.js mcp`, tools `memory_*`), mounted only when `GRAVIT_MEMORY_DIR`
 *              names an install; the face then reads the same memory (a strategy's status, the lessons under an
 *              alert).
 *
 * The spawn is the face's shape: this process's own node binary and each install's tsx, never npx. A child's
 * environment is an allowlist (PATH, HOME, the locale, the temp dirs, TLS roots and proxies) plus its own
 * variables, so no key from the agent's shell reaches a service. */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export interface ServiceSpec {
  /** The service's name, shown by gravit_status. */
  name: string;
  /** One line on what it gives an agent. */
  about: string;
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** A call's deadline. */
  timeoutMs: number;
  /** What the agent should run when this service does not answer. */
  hint: string;
}

const PASS = /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_[A-Z_]+|TZ|TMPDIR|TEMP|TMP|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|HTTPS?_PROXY|https?_proxy|NO_PROXY|no_proxy)$/;

/** The allowlisted part of `env`. */
export function baseEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && PASS.test(k)) out[k] = v;
  return out;
}

function tsx(dir: string): string {
  return join(dir, "node_modules", "tsx", "dist", "cli.mjs");
}

export function defaultServices(env: NodeJS.ProcessEnv = process.env): ServiceSpec[] {
  const marketDir = env.GRAVIT_MARKET_DIR || join(ROOT, "market");
  const accountDir = env.GRAVIT_ACCOUNT_DIR || join(ROOT, "account");
  const base = baseEnv(env);
  const out: ServiceSpec[] = [];
  if (env.GRAVIT_MARKET !== "0") {
    out.push({
      name: "market",
      about: "public market reads: explore, quotes, candles, book, option chains, AKShare, 问财",
      command: process.execPath,
      args: [tsx(marketDir), "src/mcp.ts"],
      cwd: marketDir,
      env: { ...base, MARKET_URL: env.GRAVIT_MARKET_URL || "http://127.0.0.1:4821" },
      timeoutMs: 130_000, // the market's 120 s AKShare deadline plus margin
      hint: "start the market: npm run market (127.0.0.1:4821)",
    });
  }
  if (env.GRAVIT_ACCOUNT !== "0") {
    out.push({
      name: "account",
      about: "the Account's seat: holdings, history, paper orders under the owner's limits",
      command: process.execPath,
      args: [tsx(accountDir), "src/portfolio/mcp.ts"],
      cwd: accountDir,
      env: {
        ...base,
        PORTFOLIO_URL: env.GRAVIT_ACCOUNT_URL || "http://127.0.0.1:4820",
        PORTFOLIO_AGENT: env.GRAVIT_SEAT || "gravit-mcp",
        ...(env.PORTFOLIO_SEAT_KEYS ? { PORTFOLIO_SEAT_KEYS: env.PORTFOLIO_SEAT_KEYS } : {}),
      },
      timeoutMs: 130_000,
      hint: "start the Account: npm run account (127.0.0.1:4820), then grant this seat at Account › Agents",
    });
  }
  const memoryDir = env.GRAVIT_MEMORY_DIR;
  const memoryOn = memoryDir !== undefined && memoryDir !== "" && existsSync(join(memoryDir, "dist", "cli.js"));
  const memoryHome = env.GRAVIT_MEMORY_HOME || join(homedir(), ".gravit-memory");
  if (env.GRAVIT_FACE !== "0") {
    const faceDir = env.GRAVIT_FACE_DIR || join(ROOT, "face");
    out.push({
      name: "face",
      about: "gravit's own tools - event analogs, read-through, the desk's quotes, headlines, brief and report, follows - and gravit's texts",
      command: process.execPath,
      args: [tsx(faceDir), "src/mcp.ts"],
      cwd: faceDir,
      env: {
        ...base,
        GRAVIT_HOME: resolve(env.GRAVIT_HOME || join(homedir(), ".gravit-mcp")),
        GRAVIT_ROOT: resolve(env.GRAVIT_ROOT || ROOT),
        FACE_MARKET_URL: env.GRAVIT_MARKET_URL || "http://127.0.0.1:4821",
        FACE_ACCOUNT_URL: env.GRAVIT_ACCOUNT_URL || "http://127.0.0.1:4820",
        GRAVIT_SEAT: env.GRAVIT_SEAT || "gravit-mcp",
        ...(env.ALPHA_EDGAR_USER_AGENT ? { ALPHA_EDGAR_USER_AGENT: env.ALPHA_EDGAR_USER_AGENT } : {}),
        ...(memoryOn ? { FACE_MEMORY_DIR: memoryDir, FACE_MEMORY_HOME: memoryHome } : {}),
      },
      timeoutMs: 130_000,
      hint: "install the face: npm ci --prefix face",
    });
  }
  if (memoryOn) {
    out.push({
      name: "memory",
      about: "the owner's record of decisions and lessons (gravit-memory)",
      command: process.execPath,
      args: [
        join(memoryDir, "dist", "cli.js"),
        "mcp",
        "--as",
        env.GRAVIT_MEMORY_AS || "gravit",
        "--home",
        memoryHome,
      ],
      cwd: memoryDir,
      env: base,
      timeoutMs: 60_000,
      hint: "build gravit-memory (npm run build) and set GRAVIT_MEMORY_DIR to it",
    });
  }
  return out;
}
