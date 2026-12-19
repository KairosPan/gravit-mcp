/** The desk's switch and the follows' answers, from a terminal. The switch is desk.ts's `OFF` file ({@link writeOff},
 * {@link clearOff}); the phone can set it too, but nothing but this command, the file's deletion or its own expiry lifts
 * it. The watch's mute is desk.ts's `MUTE` beside `OFF`: the phone sets it; `unmute`, the file's deletion or its own
 * expiry lifts it. A follow an agent proposed (`follow_propose`) waits for the owner here: `follows` lists them,
 * `confirm` makes one a follow the desk's news step watches, `dismiss` settles it.
 *
 *   npm run desk:ctl -- pause          pause the desk until a resume
 *   npm run desk:ctl -- pause 2h       pause it for a while: Nm, Nh or Nd, a whole number of minutes, hours or days
 *   npm run desk:ctl -- resume         lift the pause
 *   npm run desk:ctl -- unmute         lift the watch's mute, which only the phone sets (/mute 2h)
 *   npm run desk:ctl -- follows        the follows, and the proposals waiting
 *   npm run desk:ctl -- confirm fp_…   follow what a proposal names
 *   npm run desk:ctl -- dismiss fp_…   settle a proposal without following
 *
 * It acts on the face's home - `GRAVIT_HOME`, else ~/.gravit-mcp. No desk need be running: the switch and the follows
 * are files, which the desk reads when it needs them; each set and lift of the switch is a line in the desk's ledger.
 *
 * The export is {@link runDesk}, the commands over an injected home, printer and clock, which the tests drive against
 * temp homes. Importing this file runs nothing; run as a script, the guard at the end resolves the home and exits with
 * the command's code.
 * @module
 */
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveHome } from "../src/home.ts";
import { MUTE_FILE, OFF_FILE, clearMute, clearOff, deskDir, deskTime, parseDuration, writeOff, type OffState } from "../src/desk.ts";
import { followOps, loadFollows } from "../src/follows.ts";

/** What {@link runDesk} prints for a command or an argument it does not know. */
const USAGE = "usage: npm run desk:ctl -- pause [Nm | Nh | Nd] | resume | unmute | follows | confirm PROPOSAL | dismiss PROPOSAL";

/** What {@link runDesk} runs over. */
export interface DeskDeps {
  /** The face's home. */
  home: string;
  /** The printer: one call per line printed. */
  out: (line: string) => void;
  /** The clock, `Date.now` by default. */
  now?: () => number;
}

/** A failure as its code when it has one (ENOTDIR, EACCES, EPERM), else its message. */
function reasonOf(err: unknown): string {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  if (typeof code === "string") return code;
  return err instanceof Error ? err.message : String(err);
}

export async function runDesk(cmd: string, args: string[], deps: DeskDeps): Promise<number> {
  const now = deps.now ?? Date.now;
  const file = join(deskDir(deps.home), OFF_FILE);
  if (cmd === "pause" && args.length <= 1) {
    const at = now();
    const ms = args.length === 0 ? undefined : parseDuration(args[0]);
    if (args.length === 1 && ms === undefined) {
      deps.out(USAGE);
      return 2;
    }
    let state: OffState;
    try {
      state = await writeOff(deps.home, { by: "terminal", ...(ms === undefined ? {} : { until: at + ms }) }, () => at);
    } catch (err) {
      deps.out(`cannot write ${file}: ${reasonOf(err)}`);
      return 1;
    }
    deps.out(state.until === undefined ? "paused" : `paused until ${deskTime(new Date(state.until), new Date(at))}`);
    return 0;
  }
  if (cmd === "resume" && args.length === 0) {
    const at = now();
    let lifted: boolean;
    try {
      lifted = await clearOff(deps.home, "terminal", () => at);
    } catch (err) {
      deps.out(`cannot remove ${file}: ${reasonOf(err)}`);
      return 1;
    }
    deps.out(lifted ? "resumed" : "not paused");
    return 0;
  }
  if (cmd === "unmute" && args.length === 0) {
    const at = now();
    let lifted: boolean;
    try {
      lifted = await clearMute(deps.home, "terminal", () => at);
    } catch (err) {
      deps.out(`cannot remove ${join(deskDir(deps.home), MUTE_FILE)}: ${reasonOf(err)}`);
      return 1;
    }
    deps.out(lifted ? "unmuted" : "not muted");
    return 0;
  }
  if (cmd === "follows" && args.length === 0) {
    const load = await loadFollows(deps.home);
    if (!load.ok) {
      deps.out(`the follows cannot be read: ${load.error}`);
      return 1;
    }
    const pending = load.store.proposals.filter((p) => p.state === "pending");
    for (const p of pending) deps.out(`${p.id}  pending  ${p.remove === true ? "stop " : ""}${p.name}  ${p.kind}  ${p.listing ?? "-"}  ${p.names.join(", ")}`);
    for (const f of load.store.follows) deps.out(`${f.id}  following  ${f.name}  ${f.kind}  ${f.listing ?? "-"}  ${f.names.join(", ")}`);
    if (pending.length === 0 && load.store.follows.length === 0) deps.out("no follows and no proposals");
    return 0;
  }
  if ((cmd === "confirm" || cmd === "dismiss") && args.length === 1) {
    const ops = followOps({ home: deps.home, now });
    try {
      if (cmd === "confirm") {
        const { follow, proposal } = await ops.confirm(args[0]!);
        deps.out(proposal.remove === true ? `stopped following ${follow.name}` : `following ${follow.name} (${follow.id})`);
      } else {
        const proposal = await ops.dismiss(args[0]!);
        deps.out(`dismissed ${proposal.id} (${proposal.name})`);
      }
      return 0;
    } catch (err) {
      deps.out(`${args[0]}: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
  }
  deps.out(USAGE);
  return 2;
}

/* Run only as a script - the tests import runDesk. Compared as real paths, as service.ts does: a
 * checkout reached through a symlink spells the same file two ways. */
const invokedAs = process.argv[1];
if (invokedAs !== undefined && existsSync(invokedAs) && realpathSync(invokedAs) === realpathSync(fileURLToPath(import.meta.url))) {
  const [cmd = "", ...args] = process.argv.slice(2);
  const code = await runDesk(cmd, args, { home: resolveHome(), out: (line) => console.log(line) }).catch((err: unknown) => {
    console.error(err);
    return 1;
  });
  /* Exit with the command's code once stdout has drained, as service.ts does: on macOS a pipe is
   * written asynchronously, and process.exit drops what is still queued. */
  process.stdout.write("", () => process.exit(code));
}
