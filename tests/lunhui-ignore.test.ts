/**
 * The ignore lines for strategies/ and the Lunhui corpus: strategies live in gravit's memory
 * (2026-12-09), so strategies/ holds working folders out of git, its .gitkeep alone tracked; the
 * corpus stays out of the public repository (spec 2026-10-25 §6, A26, D11).
 * Asked of git itself, `git check-ignore -q` from the repository root (exit 0 ignored, 1 not).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Whether git ignores `path`, relative to the repository root; any other exit is thrown. */
function ignored(path: string): boolean {
  try {
    execFileSync("git", ["check-ignore", "-q", path], { cwd: ROOT, stdio: "ignore" });
    return true;
  } catch (err) {
    if ((err as { status?: number }).status === 1) return false;
    throw err;
  }
}

test("ignore: everything under strategies/ but its .gitkeep", () => {
  for (const p of ["strategies/x/THESIS.md", "strategies/x/analysis/20261023T070000Z-0123abcd/run.json", "strategies/x/levels.yml"])
    assert.equal(ignored(p), true, p);
  assert.equal(ignored("strategies/.gitkeep"), false);
  assert.equal(ignored("docs/research/lunhui/corpus/x.md"), true);
});

test("git tracks nothing under strategies/ but .gitkeep", () => {
  assert.deepEqual(execFileSync("git", ["ls-files", "strategies"], { cwd: ROOT, encoding: "utf8" }).trim().split("\n"), ["strategies/.gitkeep"]);
});
