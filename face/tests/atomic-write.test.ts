/** src/atomic-write.ts: the face's own atomic write and cross-process file lock, in place of dsh-atomic-write. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { lockState, withFileLock, writeFileAtomic } from "../src/atomic-write.ts";

const dir = mkdtempSync(join(tmpdir(), "face-atomic-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("writeFileAtomic", () => {
  it("writes then renames, never leaves a temp file", async () => {
    const sub = join(dir, "a", "b");
    const file = join(sub, "f.json");
    await writeFileAtomic(file, "one\n", { mode: 0o600, dirMode: 0o700 });
    await writeFileAtomic(file, "two\n", { mode: 0o600 });
    assert.equal(readFileSync(file, "utf8"), "two\n");
    assert.deepEqual(readdirSync(sub), ["f.json"]);
    assert.equal(statSync(file).mode & 0o777, 0o600);
  });
});

describe("withFileLock", () => {
  it("four processes appending under one lock lose no line", async () => {
    const counter = join(dir, "counter");
    writeFileSync(counter, "0");
    const script = `
      import { readFileSync } from "node:fs";
      import { withFileLock, writeFileAtomic } from ${JSON.stringify(join(FACE, "src", "atomic-write.ts"))};
      const file = ${JSON.stringify(counter)};
      for (let i = 0; i < 200; i++) {
        await withFileLock(file, async () => {
          const n = Number(readFileSync(file, "utf8"));
          await writeFileAtomic(file, String(n + 1));
        });
      }`;
    const run = () => new Promise<number | null>((done) => {
      const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { cwd: FACE, stdio: "inherit" });
      child.on("exit", (code) => done(code));
    });
    const codes = await Promise.all([run(), run(), run(), run()]);
    assert.deepEqual(codes, [0, 0, 0, 0]);
    assert.equal(readFileSync(counter, "utf8"), "800");
  });

  it("a lock released between a failed take and its check reads gone, never stale - so no one deletes the next holder's", async () => {
    assert.equal(await lockState(join(dir, "never-made.lock"), 30_000), "gone");
    writeFileSync(join(dir, "mine.lock"), `${process.pid}\n`);
    assert.equal(await lockState(join(dir, "mine.lock"), 30_000), "held");
    writeFileSync(join(dir, "dead.lock"), "999999999\n");
    assert.equal(await lockState(join(dir, "dead.lock"), 30_000), "stale");
  });

  it("a lock held by a dead pid is taken over", async () => {
    const file = join(dir, "stale");
    writeFileSync(`${file}.lock`, "999999999\n");
    const got = await withFileLock(file, async () => "ran", { timeoutMs: 2_000 });
    assert.equal(got, "ran");
  });

  it("a lock older than staleMs is taken over", async () => {
    const file = join(dir, "old");
    writeFileSync(`${file}.lock`, `${process.pid}\n`);
    const past = new Date(Date.now() - 60_000);
    utimesSync(`${file}.lock`, past, past);
    assert.equal(await withFileLock(file, async () => "ran", { staleMs: 30_000, timeoutMs: 2_000 }), "ran");
  });

  it("the lock is released when the work throws", async () => {
    const file = join(dir, "throws");
    await assert.rejects(withFileLock(file, async () => { throw new Error("boom"); }), /boom/);
    assert.equal(await withFileLock(file, async () => "again", { timeoutMs: 500 }), "again");
  });
});
