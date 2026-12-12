import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/* Lunhui left the product in 2026-12 (face, page, gravit's prompt and roles, the Market). This guard keeps its
 * name out of product code: the folders below and GRAVIT.md are scanned line by line. face/tests and the docs
 * are not scanned: they may still say what was removed. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCANNED = ["face/src", "face/plugins", "face/client", "face/scripts", "market/src", "account/src", "dsh/profile", "roles", "GRAVIT.md"];
const LUNHUI = /lunhui/i;
/* The Chinese word, except inside "一轮回" phrases such as the round-back wording (新一轮回购). */
const LUNHUI_ZH = /(?<!一)轮回/;

const matches = (line: string): boolean => LUNHUI.test(line) || LUNHUI_ZH.test(line);

test("no tracked product file names Lunhui", () => {
  const files = execFileSync("git", ["ls-files", "-z", "--", ...SCANNED], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 })
    .split("\0")
    .filter(Boolean);
  assert.ok(files.length > 200, `walked ${files.length} files`);
  assert.ok(files.includes("GRAVIT.md"), "GRAVIT.md is walked");
  const hits: string[] = [];
  for (const file of files) {
    const buf = readFileSync(join(ROOT, file));
    if (buf.includes(0)) continue;
    buf
      .toString("utf8")
      .split("\n")
      .forEach((line, i) => {
        if (matches(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
  }
  assert.deepEqual(hits, [], `Lunhui is gone; these lines bring it back:\n${hits.join("\n")}`);
});

test("the pattern separates the word from one-round phrases", () => {
  for (const ok of ["一轮回调", "新一轮回升", "新一轮回购"]) assert.equal(matches(ok), false, ok);
  for (const bad of ["《轮回》", "轮回", "Lunhui", "lunhui_present"]) assert.equal(matches(bad), true, bad);
});
