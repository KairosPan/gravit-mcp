// face/src/home.ts
/** Where the face keeps its records - `face/desk/` (the desk's ledgers, switches, follow store),
 * `face/analog/views/`, `face/readthrough/` - in place of dsh's harness home: `GRAVIT_HOME`, else `~/.gravit-mcp`.
 * The subdirectories keep gravit-agent's names, so its home can be read by pointing `GRAVIT_HOME` at it.
 * @module
 */
import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

/** The face's home: `env.GRAVIT_HOME` made absolute, else `~/.gravit-mcp`. */
export function resolveHome(env: NodeJS.ProcessEnv = process.env): string {
  const named = env.GRAVIT_HOME;
  return named !== undefined && named !== "" ? resolve(named) : join(homedir(), ".gravit-mcp");
}

/** Whether this process is a test's: node's test runner sets `NODE_TEST_CONTEXT` in a file's process. */
const isTestProcess = (env: NodeJS.ProcessEnv): boolean => env.NODE_TEST_CONTEXT !== undefined || env.FACE_SMOKE !== undefined;

/** {@link resolveHome}, refused in a test process when it is not under the system's temporary directory: a test never
 * touches the owner's real home (a pause written there silences a running desk). What every entry point uses. */
export function guardedHome(env: NodeJS.ProcessEnv = process.env): string {
  const home = resolveHome(env);
  if (!isTestProcess(env)) return home;
  const roots = [tmpdir()];
  try { roots.push(realpathSync(tmpdir())); } catch { /* the plain path is enough */ }
  if (roots.some((r) => home === r || home.startsWith(`${r}${sep}`))) return home;
  throw new Error(`a test never touches a real home: ${home} is not under ${tmpdir()} - set GRAVIT_HOME to a temporary directory`);
}
