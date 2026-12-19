// face/src/home.ts
/** Where the face keeps its records - `face/desk/` (the desk's ledgers, switches, follow store),
 * `face/analog/views/`, `face/readthrough/` - in place of dsh's harness home: `GRAVIT_HOME`, else `~/.gravit-mcp`.
 * The subdirectories keep gravit-agent's names, so its home can be read by pointing `GRAVIT_HOME` at it.
 * @module
 */
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** The face's home: `env.GRAVIT_HOME` made absolute, else `~/.gravit-mcp`. */
export function resolveHome(env: NodeJS.ProcessEnv = process.env): string {
  const named = env.GRAVIT_HOME;
  return named !== undefined && named !== "" ? resolve(named) : join(homedir(), ".gravit-mcp");
}
