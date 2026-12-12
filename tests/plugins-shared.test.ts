// face/tests/plugins-shared.test.ts
/** The pieces the in-process plugins share (face/plugins/lib/): the market's origin and the caller gate, and that no
 * analog or read-through file reaches into a Lunhui path for them. Offline and pure. */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_MARKET_URL, marketOrigin } from "../plugins/lib/market-origin.mjs";
import { callerIsChild } from "../plugins/lib/caller.mjs";

const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");

test("marketOrigin: an origin alone, its trailing slash dropped; a path refused", () => {
  assert.equal(marketOrigin("http://127.0.0.1:4821/"), "http://127.0.0.1:4821");
  assert.throws(() => marketOrigin("http://x/a"), (e: unknown) => e instanceof TypeError && /a path \/a/.test(e.message));
  assert.equal(DEFAULT_MARKET_URL, "http://127.0.0.1:4821");
});

test("callerIsChild: a subagent session that is not a seeded fork", () => {
  assert.equal(callerIsChild({ agent: { session: { header: { origin: "subagent" } } } }), true);
  assert.equal(callerIsChild({ agent: { session: { header: { origin: "subagent", isSeeded: true } } } }), false);
  assert.equal(callerIsChild({}), false);
});

const mjsUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? mjsUnder(join(dir, e.name)) : e.name.endsWith(".mjs") ? [join(dir, e.name)] : []);

test("no analog or read-through file imports a lunhui path", () => {
  const files = [...mjsUnder(join(FACE, "plugins/analog")), ...mjsUnder(join(FACE, "plugins/readthrough"))];
  assert.ok(files.length > 0);
  const spec = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g;
  const offenders = files.flatMap(f =>
    [...readFileSync(f, "utf8").matchAll(spec)].map(m => m[1]).filter(s => s.includes("lunhui")).map(s => `${f}: ${s}`));
  assert.deepEqual(offenders, []);
});
