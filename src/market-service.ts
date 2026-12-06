/** The market as a background service on this Mac, so that the account and the face can read it at any time: started when the user logs in,
 * started again if it stops by accident, its log where only the user can read it. macOS's own launchd runs it (a LaunchAgent in
 * ~/Library/LaunchAgents), and nothing about it needs an administrator. The operator installs it; an agent never does.
 *
 *   npm run market:service -- install                    run `npm run market` in the background, from now on
 *   npm run market:service -- status                     is it running, and does it answer
 *   npm run market:service -- restart                    start it again (after an update, or to pick up new code)
 *   npm run market:service -- logs                       the last lines it wrote
 *   npm run market:service -- uninstall                  stop it and take it out of launchd
 *
 * What it runs is the code in this folder: a change here reaches it on the next restart. The market keeps no state: a restart reads its
 * sources again. The iFinD token and the news keys stay in the repo's gitignored .env.ifind and .env.news (ENV_FILES): the LaunchAgent
 * names those files' paths (node's --env-file-if-exists, each read at each start when it exists), never their contents, and this
 * installer never reads them. They are the files of the checkout it is installed from: a worktree or a clone has none of its own. A
 * restart keeps the plist's old arguments, so a plist installed before a file joined ENV_FILES does not read it: status and restart name
 * that file, and install writes the plist again. Run from another checkout than the installed one (its package folder compared by its real
 * path), they name the installed checkout instead, from which install is run, and any of that checkout's files the plist does not read.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const LABEL = "com.gravit.market";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** the repo's env files the market reads at each start, by path only and in this order (the `market` script's): the iFinD token, the news keys */
export const ENV_FILES = [".env.ifind", ".env.news"] as const;
const ENV_FLAG = "--env-file-if-exists=";
/** the env files a list of node's arguments names, by path */
const envFilesOf = (args: readonly string[]): string[] => args.filter((a) => a.startsWith(ENV_FLAG)).map((a) => a.slice(ENV_FLAG.length));

export interface ServicePlan {
  plist: string;
  path: string;
  log: string;
  errLog: string;
  args: string[];
}

const d0 = (f: string): boolean => {
  try {
    return existsSync(f) && !f.includes("/node_modules/");
  } catch {
    return false;
  }
};
const xml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** the LaunchAgent for `npm run market -- <serverArgs>`: node and tsx by their full paths (launchd has no shell to find them), the repo's
 * env files by their paths, this folder as the working directory, restarted when it exits by accident, a log only the user can read (umask 077) */
export function plan(serverArgs: string[], o: { node?: string; root?: string; repo?: string; logs?: string; env?: Record<string, string | undefined> } = {}): ServicePlan {
  const env = o.env ?? process.env;
  // node as the PATH finds it (Homebrew's /opt/homebrew/bin/node), not the versioned folder it resolves to: an upgrade does not break it
  const node = o.node ?? (env.PATH ?? "").split(":").map((d) => join(d, "node")).find((f) => d0(f)) ?? process.execPath;
  const root = o.root ?? ROOT;
  const repo = o.repo ?? dirname(root);
  const logs = o.logs ?? join(homedir(), "Library", "Logs", "gravit-market");
  const log = join(logs, "market.log");
  const errLog = join(logs, "market.err.log");
  // the same flags the `market` script passes, in its order: the token and the keys are read from their files at each start, and the plist
  // holds only the files' paths
  const args = [node, ...ENV_FILES.map((f) => `${ENV_FLAG}${join(repo, f)}`), join(root, "node_modules", "tsx", "dist", "cli.mjs"), join(root, "src", "server.ts"), ...serverArgs];
  // the AKShare command is found where the user put it; the bind, the hosts, a token and everything else stay out
  // (without the folders npm puts first on PATH while it runs this script: they are npm's, not the user's)
  const path = (env.PATH ?? "").split(":").filter((d) => d !== "" && !d.includes("/node_modules/")).join(":");
  const keep = Object.fromEntries(Object.entries({ PATH: path, HOME: env.HOME ?? homedir(), MARKET_AKSHARE_BIN: env.MARKET_AKSHARE_BIN }).filter(([, v]) => typeof v === "string" && v !== "")) as Record<string, string>;
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${xml(a)}</string>`).join("\n")}
  </array>
  <key>WorkingDirectory</key><string>${xml(root)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(keep).map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`).join("\n")}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key><false/>
  </dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(errLog)}</string>
  <key>ProcessType</key><string>Standard</string>
</dict>
</plist>
`;
  return { plist, path: join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`), log, errLog, args };
}

const domain = (): string => `gui/${userInfo().uid}`;
const launchctl = (args: string[], quiet = false): string => {
  try {
    return execFileSync("launchctl", args, { encoding: "utf8", stdio: quiet ? ["ignore", "pipe", "ignore"] : ["ignore", "pipe", "pipe"] });
  } catch (err) {
    if (quiet) return "";
    throw err;
  }
};

/** the port the service listens on, as its arguments say (4821 unless --port) */
const portOf = (args: string[]): number => {
  const i = args.indexOf("--port");
  return i >= 0 ? Number(args[i + 1]) : 4821;
};

/** whether a market answers on this port: its health read is ok and says it is the market's (`service: "market"`), not another program's
 * on the same port (an account, or anything else that answers /api/health) */
export async function answers(port: number, http: typeof fetch = fetch): Promise<boolean> {
  try {
    const r = await http(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2_000) });
    if (!r.ok) {
      await r.body?.cancel().catch(() => undefined);
      return false;
    }
    const body = (await r.json()) as { service?: unknown } | null;
    return !!body && typeof body === "object" && body.service === "market";
  } catch {
    return false;
  }
}

/** the installed LaunchAgent's ProgramArguments: `all` of them, and `args`, the server's own options (what follows server.ts) */
function installed(): { args: string[]; all: string[] } | undefined {
  const p = plan([]).path;
  if (!existsSync(p)) return undefined;
  const block = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(readFileSync(p, "utf8"))?.[1] ?? "";
  const strings = [...block.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
  const i = strings.findIndex((s) => s.endsWith("/src/server.ts"));
  return { args: i >= 0 ? strings.slice(i + 1) : [], all: strings };
}

/** the env files the planned arguments pass (`--env-file-if-exists=<path>`) and the installed ones (a plist's ProgramArguments) do not:
 * restart keeps a plist's old arguments, so a file added to ENV_FILES after the install is not read until install writes the plist again */
export function staleEnvFiles(installedArgs: readonly string[], planned: readonly string[]): string[] {
  const read = new Set(envFilesOf(installedArgs));
  return envFilesOf(planned).filter((f) => !read.has(f));
}

/** status's line for one such file */
export function staleEnvLine(path: string): string {
  return `the installed LaunchAgent does not read ${path}: run npm run market:service -- install (restart keeps its old arguments)`;
}

/** the market package whose server a list of node's arguments runs (the folder above its src/server.ts), if it names one */
const packageOf = (args: readonly string[]): string | undefined => {
  const server = args.find((a) => a.endsWith("/src/server.ts"));
  return server === undefined ? undefined : dirname(dirname(server));
};

/** whether two package folders are one: the same path, or, when both exist, the same real path (a link, or a folder written in another
 * case on a case-insensitive disk) */
const sameFolder = (a: string, b: string): boolean => {
  if (a === b) return true;
  try {
    return existsSync(a) && existsSync(b) && realpathSync.native(a) === realpathSync.native(b);
  } catch {
    return false;
  }
};

/** what status and restart print of the installed LaunchAgent's env files, after their own line. A plist installed from another checkout
 * (the primary, while this is a worktree or a clone) is compared with that checkout's own files, never this one's, since an install from
 * here would move the service to this checkout, whose files may not exist: one line names that checkout, and either says it reads that
 * checkout's env files or names those it does not read and says to install from there. Otherwise a line for each stale file. */
export function envFileLines(installedArgs: readonly string[], planned: readonly string[]): string[] {
  const there = packageOf(installedArgs);
  const here = packageOf(planned);
  if (there !== undefined && (here === undefined || !sameFolder(there, here))) {
    const repo = dirname(there);
    const missing = staleEnvFiles(installedArgs, ENV_FILES.map((f) => `${ENV_FLAG}${join(repo, f)}`));
    if (missing.length === 0) return [`the installed LaunchAgent runs another checkout, ${repo}: it reads that checkout's env files, and install is run from there (${there})`];
    return [`the installed LaunchAgent runs another checkout, ${repo}, and does not read ${missing.join(" or ")}: run npm run market:service -- install from there (${there})`];
  }
  return staleEnvFiles(installedArgs, planned).map(staleEnvLine);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd = "status", ...rest] = process.argv.slice(2);
  const p = plan(rest);
  if (cmd === "install") {
    if (process.platform !== "darwin") throw new Error("this installs a macOS LaunchAgent: on another system run `npm run market` under its own service manager");
    mkdirSync(dirname(p.log), { recursive: true, mode: 0o700 });
    mkdirSync(dirname(p.path), { recursive: true });
    // a running copy of an earlier install is taken out first: one service, one port
    launchctl(["bootout", `${domain()}/${LABEL}`], true);
    writeFileSync(p.path, p.plist, { mode: 0o644 });
    launchctl(["bootstrap", domain(), p.path]);
    launchctl(["enable", `${domain()}/${LABEL}`], true);
    console.log(`installed: ${p.path}\n  runs: npm run market -- ${rest.join(" ") || "(no options)"} — at login, and again if it stops by accident\n  reads at each start, when they exist: ${envFilesOf(p.args).join(", ")} (by path; the plist holds no token or key)\n  log: ${p.log} (only you can read it)\n  the market is at http://127.0.0.1:${portOf(rest)} · npm run market:service -- status`);
  } else if (cmd === "uninstall") {
    launchctl(["bootout", `${domain()}/${LABEL}`], true);
    rmSync(p.path, { force: true });
    console.log("uninstalled: the market no longer runs in the background (it kept no state; its logs stay where they were)");
  } else if (cmd === "restart") {
    // kickstart throws when the job is not loaded, so past it the job is really installed
    launchctl(["kickstart", "-k", `${domain()}/${LABEL}`]);
    console.log("restarted: it reads its sources again (the market keeps no state)");
    const inst = installed();
    if (inst) for (const line of envFileLines(inst.all, p.args)) console.log(line);
  } else if (cmd === "logs") {
    for (const f of [p.log, p.errLog]) if (existsSync(f)) console.log(`== ${f}\n${readFileSync(f, "utf8").split("\n").slice(-40).join("\n")}`);
  } else {
    const info = launchctl(["print", `${domain()}/${LABEL}`], true);
    const state = /state = (\w+)/.exec(info)?.[1];
    const pid = /pid = (\d+)/.exec(info)?.[1];
    const inst = installed();
    const port = portOf(inst?.args ?? rest);
    console.log(info ? `${LABEL}: ${state ?? "loaded"}${pid ? ` (pid ${pid})` : ""} · ${(await answers(port)) ? `answering at http://127.0.0.1:${port}` : `not answering on ${port} yet`}` : `${LABEL}: not installed (npm run market:service -- install)`);
    // only for a job launchd holds (`info`) and a plist on disk: never after "not installed"
    if (info && inst) for (const line of envFileLines(inst.all, p.args)) console.log(line);
  }
}
