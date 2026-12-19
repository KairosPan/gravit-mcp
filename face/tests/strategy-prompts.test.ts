import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/* Strategies in memory (spec §5.3): a strategy is a record in the memory, changed with memory_strategy;
 * strategies/<name>/ is its working folder, out of git. No prompt names the old strategy files, the
 * template folder, or git as a strategy's ledger. */
const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

const FILES = ["GRAVIT.md", "dsh/profile/persona.md", "dsh/profile/cycle.md", "dsh/profile/router.md", "dsh/profile/memory.md",
  "roles/_template/ROLE.md"];

test("no prompt names the old strategy files or git as a strategy's ledger", () => {
  for (const f of FILES) for (const gone of ["THESIS.md", "journal.md", "status.yaml", "git is the ledger", "audit trail", "_template"])
    assert.equal(read(f).includes(gone), false, `${f}: ${gone}`);
});

test("the prompts that change a strategy name memory_strategy", () => {
  for (const f of ["GRAVIT.md", "dsh/profile/persona.md", "dsh/profile/cycle.md", "dsh/profile/router.md"])
    assert.ok(read(f).includes("memory_strategy"), f);
});
