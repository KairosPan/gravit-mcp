/** The Lunhui rows: A-share research as in-process dsh rows (modules spec
 * §5.12), the project layer's third member - boot.ts composes them right after
 * the Account seat's row, after dsh-base and the face's policy defaults and
 * before the profile and home patches, so an operator row with one of these
 * ids replaces that row's config (a replacement restates `strategiesRoot` and
 * `marketRemoved`) and `disabled: true` removes it.
 *
 * Twelve cordis file-plugin rows under `face/plugins/lunhui/`, in one insert:
 * `lunhui-runs`, the backbone that provides the `lunhuiRuns` service and
 * registers `lunhui_read_run`, then the four freeze rows, each injecting
 * `tools` and `lunhuiRuns` and registering one tool, then the six module
 * rows - the three market modules (environment, sentiment, theme), then the
 * leader and the mode, which read a strategy run, then `lunhui-review`, the
 * counterevidence module's row, which reads either channel - each injecting
 * the same and registering its read-context and submit pair - and last
 * `lunhui-present`, injecting the same and registering `lunhui_present`,
 * gravit's composed answer to a market run (run view spec §5.2). The tools are
 * registered tree-wide, as dsh's own are; no bot's allow list names one
 * (`tests/bots.test.ts`). A freeze or module row takes no config in
 * production: a freeze row's `fetch` and `now` keys are test-only.
 *
 * The market read (cn-market) is removed: `lunhui-runs` takes
 * `marketRemoved: true`, so every freeze and every module read and submit
 * refuses `MARKET_READ_REMOVED` (a strategy run cites the day's market run, so
 * none is opened or continued), and cn-market itself is refused; a strategy's
 * existing runs still read through `lunhui_read_run` and the run view. The
 * market code is not deleted, only switched off here: a row config without the
 * key runs it, as the tests and smokes do. */
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { FacePatchList } from "./boot.ts";
import type { MemoryStanding } from "./memory.ts";
import { openStrategy, type OpenedStrategy } from "./strategy-memory.ts";

export const LUNHUI_ROW_IDS = [
  "lunhui-runs", "lunhui-freeze-quotes", "lunhui-freeze-limit-up", "lunhui-freeze-boards", "lunhui-freeze-index",
  "lunhui-environment", "lunhui-sentiment", "lunhui-theme", "lunhui-leader", "lunhui-mode",
  "lunhui-review", "lunhui-present",
] as const;

/** The eighteen tools the rows register, in row order, the backbone's first. */
export const LUNHUI_TOOL_NAMES = [
  "lunhui_read_run", "lunhui_freeze_quotes", "lunhui_freeze_limit_up", "lunhui_freeze_boards", "lunhui_freeze_index",
  "lunhui_read_environment_context", "lunhui_submit_environment",
  "lunhui_read_sentiment_context", "lunhui_submit_sentiment",
  "lunhui_read_theme_context", "lunhui_submit_theme",
  "lunhui_read_leader_context", "lunhui_submit_leader",
  "lunhui_read_mode_context", "lunhui_submit_mode",
  "lunhui_read_counterevidence_context", "lunhui_submit_counterevidence",
  "lunhui_present",
] as const;

/** `face/plugins/lunhui/`, beside this file's `src/`. */
const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "plugins", "lunhui");

/** The checkout this file lives in, so a worktree boots its own `strategies/`. */
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The rows: each `name` the absolute file URL of its plugin file (`lunhui-runs`
 * → `runs-row.mjs`, `lunhui-freeze-quotes` → `freeze-quotes-row.mjs`, ...). */
export function lunhuiPatches(repoRoot = REPO_ROOT): FacePatchList {
  return [{
    insert: LUNHUI_ROW_IDS.map((id) => ({
      id,
      name: pathToFileURL(join(PLUGIN_DIR, `${id.slice("lunhui-".length)}-row.mjs`)).href,
      config: id === "lunhui-runs" ? { strategiesRoot: join(repoRoot, "strategies"), marketRemoved: true } : {},
    })),
  }];
}

/** A strategy as the Lunhui rows read it (`plugins/lunhui/lib/runs.mjs` `StrategyReading`): its working folder,
 * its current thesis and falsification, or why not in words that name no path, with the reason
 * ({@link OpenedStrategy}'s `why`), so the rows tell a memory that could not answer from a strategy it does not know. */
export type LunhuiReading = { dir: string; thesis: string; wrongIf: string } | { refused: string; why?: string };

/** The Lunhui rows' strategy reader: {@link openStrategy} (the workers' lookup and folder, src/strategy-memory.ts),
 *  then the record's current version - its thesis and `wrong_if` - or both empty when the record holds no version.
 *  The memory is the only source: nothing here reads a folder's files. */
export function lunhuiStrategyReader(deps: { open: () => Promise<MemoryStanding>; root: string }): (name: string) => Promise<LunhuiReading> {
  return async (name) => {
    const opened = await openStrategy(deps.open, deps.root, name);
    if (!("dir" in opened)) return { refused: opened.refused, why: opened.why };
    const current = opened.record.versions.at(-1);
    return { dir: opened.dir, thesis: current?.thesis ?? "", wrongIf: current?.wrong_if ?? "" };
  };
}

/** Wire `strategy` into the `lunhuiRuns` service through `ctx.inject(["lunhuiRuns"], ...)`, as
 *  {@link import("./readthrough.ts").wireReadThrough} wires its service, so a reloaded row is wired again; a tree
 *  without the Lunhui rows is passed over. */
export function wireLunhui(
  ctx: { inject(deps: string[], cb: (layer: any) => void): unknown },
  strategy: (name: string) => Promise<LunhuiReading>,
): void {
  ctx.inject(["lunhuiRuns"], (layer: { lunhuiRuns?: { wire(wiring: { strategy: typeof strategy }): void } }) => {
    layer.lunhuiRuns?.wire({ strategy });
  });
}
