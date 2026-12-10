/** A Lunhui strategy reader over plain folders, for tests only: `<root>/<name>/THESIS.md` stands for the memory's
 * thesis, so a test that mounts the Lunhui rows over a temporary strategies root wires this where the face wires
 * {@link lunhuiStrategyReader} (src/main.ts). The file is read whole as the thesis and the falsification is left
 * empty, so a fixture's own `## Falsification` section is what the mode reads. Nothing here is a fallback in the
 * face: the face's Lunhui reads a strategy from the memory alone.
 * @module
 */
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { wireLunhui, type LunhuiReading } from "../../src/lunhui.ts";

/** `<root>/<name>/THESIS.md` as a reading: `{ dir, thesis, wrongIf: "" }`, or `{ refused: "no THESIS.md" }` when no
 *  readable regular file is there (a link is not followed). */
export function folderReader(root: string): (name: string) => Promise<LunhuiReading> {
  return async (name) => {
    const dir = join(root, name);
    try {
      const handle = await open(join(dir, "THESIS.md"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        if (!(await handle.stat()).isFile()) return { refused: "no THESIS.md" };
        return { dir, thesis: await handle.readFile("utf8"), wrongIf: "" };
      } finally {
        await handle.close();
      }
    } catch {
      return { refused: "no THESIS.md" };
    }
  };
}

/** Wire {@link folderReader} over `root` into the `lunhuiRuns` service of `ctx`, as main.ts wires the memory's. */
export function wireFolders(ctx: { inject(deps: string[], cb: (layer: any) => void): unknown }, root: string): void {
  wireLunhui(ctx, folderReader(root));
}
