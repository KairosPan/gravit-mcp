/** gravit-mcp's face keeps no dsh: no source, plugin, script or test imports an `@deepseek-ai/` package, the manifest and
 * the lockfile name none, and the version a boot record carries is the face's own. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { FACE_VERSION } from "../src/version.ts";

const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Every source file under `dir`. `node_modules` and `tests/tmp` are skipped - the second is scratch that other test
 * files make and delete while this one runs - and an entry's type comes from the listing itself, so nothing that
 * vanishes mid-walk is stat'd. */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || (entry.name === "tmp" && dir.endsWith("tests"))) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.isFile() && /\.(ts|mjs|js)$/.test(entry.name)) out.push(p);
  }
  return out;
}

describe("no dsh", () => {
  it("no file under face/ imports @deepseek-ai", () => {
    const files = ["src", "plugins", "scripts", "tests"].flatMap((d) => walk(join(FACE, d)));
    assert.ok(files.length > 100, `walked ${files.length} files`);
    const importing = files.filter((f) => /(from\s*|import\(\s*)["']@deepseek-ai\//.test(readFileSync(f, "utf8")));
    assert.deepEqual(importing, []);
  });

  it("package.json and package-lock.json name no @deepseek-ai package", () => {
    for (const file of ["package.json", "package-lock.json"]) {
      assert.equal(readFileSync(join(FACE, file), "utf8").includes("@deepseek-ai/"), false, file);
    }
  });

  it("the face's version is its package's", () => {
    assert.equal(FACE_VERSION, JSON.parse(readFileSync(join(FACE, "package.json"), "utf8")).version);
  });
});
