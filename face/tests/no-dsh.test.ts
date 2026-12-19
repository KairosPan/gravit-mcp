/** gravit-mcp's face keeps no dsh: no source, plugin, script or test imports an `@deepseek-ai/` package, the manifest and
 * the lockfile name none, and the version a boot record carries is the face's own. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { FACE_VERSION } from "../src/version.ts";

const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|mjs|js)$/.test(name)) out.push(p);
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
