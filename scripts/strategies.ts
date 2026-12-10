/** The strategies' one-time move from their folders into the memory (src/strategy-move.ts), from a terminal:
 *
 *   npm run strategies -- move                     a dry run: say what would be written, write nothing
 *   npm run strategies -- move --yes               write it, as gravit
 *   npm run strategies -- move --from <dir>        read the folders from <dir> (default: this checkout's strategies/)
 *   npm run strategies -- move --home <dir>        the memory's home (default: FACE_MEMORY_HOME, GRAVIT_MEMORY_HOME, ~/.gravit-memory)
 *
 * The operator's command: it writes the memory the face reads. Importing this file runs nothing; run as a script, the
 * guard at the end parses the arguments and exits with the move's code, 2 for arguments it does not know.
 * @module
 */
import { existsSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { etDate } from "../src/et.ts";
import { memoryHome } from "../src/memory.ts";
import { runMove } from "../src/strategy-move.ts";

/** What the command prints for arguments it does not know. */
export const USAGE = "usage: npm run strategies -- move [--yes] [--from <dir>] [--home <dir>]";

/** The repository this script sits in: `<root>/face/scripts/strategies.ts`. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The arguments of `move`, or null when they are not its own. */
export function parseMove(args: readonly string[]): { yes: boolean; from?: string; home?: string } | null {
  const [cmd, ...rest] = args;
  if (cmd !== "move") return null;
  const parsed: { yes: boolean; from?: string; home?: string } = { yes: false };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--yes" && !parsed.yes) parsed.yes = true;
    else if ((arg === "--from" || arg === "--home") && parsed[arg === "--from" ? "from" : "home"] === undefined) {
      const value = rest[++i];
      if (value === undefined || value === "" || value.startsWith("--")) return null;
      /* npm runs a script in face/; a relative path is the operator's, from where they typed it */
      parsed[arg === "--from" ? "from" : "home"] = resolve(process.env.INIT_CWD ?? process.cwd(), value);
    } else return null;
  }
  return parsed;
}

/* Run only as a script. Compared as real paths, as desk.ts does. */
const invokedAs = process.argv[1];
if (invokedAs !== undefined && existsSync(invokedAs) && realpathSync(invokedAs) === realpathSync(fileURLToPath(import.meta.url))) {
  const parsed = parseMove(process.argv.slice(2));
  const code = parsed === null
    ? (console.log(USAGE), 2)
    : await runMove({
      root: REPO_ROOT,
      ...(parsed.from === undefined ? {} : { from: parsed.from }),
      home: parsed.home ?? memoryHome(process.env),
      yes: parsed.yes,
      today: etDate(new Date()),
      out: (line) => console.log(line),
    }).catch((err: unknown) => {
      console.error(err);
      return 1;
    });
  /* Exit once stdout has drained: on macOS a pipe is written asynchronously, and process.exit drops what is queued. */
  process.stdout.write("", () => process.exit(code));
}
