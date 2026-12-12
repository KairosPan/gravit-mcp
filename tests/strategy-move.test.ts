// face/tests/strategy-move.test.ts — `npm run strategies -- move` (src/strategy-move.ts, scripts/strategies.ts):
// the one-time move of S01 and S02 from their folders into the memory. Every memory here is made with the package's
// own initHome under os.tmpdir(); every strategies/ tree is a temporary one built from the THESIS.md fixtures and
// stand-in journals and statuses. Nothing here reads the repository's strategies/ or a real memory.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { initHome, openMemory, type Memory } from "gravit-memory";
import { openFaceMemory } from "../src/memory.ts";
import {
  MOVE_NAMES, MoveRefusal, journalEntries, moveInputs, runMove, splitThesis, statusOf,
} from "../src/strategy-move.ts";

const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = join(FACE, "tests", "fixtures", "lunhui-strategies");
const TODAY = "2026-12-10";
const FINISH = "restore the memory's home from its backup and run the move again, or ask gravit to write the missing lines";
const DRY_LAST = "dry run: nothing written; run again with --yes to write";
const removal = (today: string): string =>
  `The market read (strategies/cn-market/) was removed on ${today}: no Lunhui strategy run can cite a market run, so this strategy cannot run one.`;

type T = { after: (fn: () => Promise<void>) => void };

/** A temporary directory, removed after the test. */
async function tempDir(t: T, prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A memory home made with the package's own initHome. */
async function memoryHome(t: T): Promise<string> {
  const home = join(await tempDir(t, "strategy-move-home-"), "home");
  await initHome(home);
  return home;
}

/** Stand-in journals and statuses: S01 has two entries (the second with a continuation line and a date inside it),
 *  S02 one. */
const JOURNAL: Record<string, string> = {
  "lunhui-s01-repair": "# Journal\n\n- 2026-10-19: created from the template (a stand-in).\n- 2026-11-02: a second stand-in entry\n  continued here, naming 2026-11-30 inside.\n",
  "lunhui-s02-rotation": "# Journal\n\n- 2026-10-20: created (a stand-in).\n",
};
const STATUS: Record<string, string> = {
  "lunhui-s01-repair": "status: researching   # idea | researching | validated | paper | retired\none_line: \"a stand-in line\"\nnext: \"a stand-in next step\"\nnumbers: { hit_rate: 0.5, runs: 3 }\n",
  "lunhui-s02-rotation": "status: idea   # idea | researching | validated | paper | retired\none_line: \"S02 stand-in\"\n",
};

/** A repository root whose strategies/ holds S01 and S02: the THESIS.md fixtures, the stand-in journals and statuses. */
async function tree(t: T, root?: string): Promise<string> {
  const at = root ?? await tempDir(t, "strategy-move-tree-");
  for (const name of MOVE_NAMES) {
    const dir = join(at, "strategies", name);
    await mkdir(dir, { recursive: true });
    await copyFile(join(FIXTURES, name, "THESIS.md"), join(dir, "THESIS.md"));
    await writeFile(join(dir, "journal.md"), JOURNAL[name]!);
    await writeFile(join(dir, "status.yaml"), STATUS[name]!);
  }
  return at;
}

/** runMove with its lines collected: `head` its first two (the home and the folder it reads), `lines` the rest. */
async function move(opts: { root: string; home: string; yes: boolean; from?: string; today?: string; open?: typeof openFaceMemory }): Promise<{ code: number; head: string[]; lines: string[] }> {
  const all: string[] = [];
  const code = await runMove({ ...opts, today: opts.today ?? TODAY, out: (line) => all.push(line) });
  return { code, head: all.slice(0, 2), lines: all.slice(2) };
}

/** The line runMove prints for a name from its fixture texts, dry (`would open`) or not. */
function lineFor(name: string, dry: boolean): string {
  const { title, thesis, wrongIf } = splitThesis(readFileSync(join(FIXTURES, name, "THESIS.md"), "utf8"), name);
  const entries = journalEntries(JOURNAL[name]!);
  const status = statusOf(STATUS[name]!).status;
  const k = entries.length;
  const notes = `${k} ${k === 1 ? "note" : "notes"} from ${entries[0]!.on} to ${entries.at(-1)!.on} and the removal note`;
  const sizes = `(thesis ${[...thesis].length} chars, falsification ${[...wrongIf].length} chars)`;
  return dry
    ? `${name}: would open "${title}" ${sizes} on ${entries[0]!.on}, set status ${status}, write ${notes}`
    : `${name}: moved "${title}" ${sizes} opened on ${entries[0]!.on}, status ${status}, ${notes}`;
}

/* ---------- the pure parts ---------- */

test("splitThesis: title, thesis without the section, the section's body", () => {
  const last = splitThesis("# Title\n\n## Thesis\nbody\n\n## Falsification\n\nwrong\nmore\n", "x");
  assert.deepEqual(last, { title: "Title", thesis: "# Title\n\n## Thesis\nbody", wrongIf: "wrong\nmore" });
  const middle = splitThesis("# T\n## Falsification\nw\n### still inside\nv\n## Rules\nr\n", "x");
  assert.deepEqual(middle, { title: "T", thesis: "# T\n## Rules\nr", wrongIf: "w\n### still inside\nv" });
  const absent = splitThesis("# T\n\nbody only\n", "x");
  assert.deepEqual(absent, { title: "T", thesis: "# T\n\nbody only", wrongIf: "" });
  assert.equal(splitThesis("no heading here\n", "the-name").title, "the-name");
  const crlf = splitThesis("# T\r\n\r\nbody\r\n## Falsification\r\nw1\r\nw2\r\n", "x");
  assert.deepEqual(crlf, { title: "T", thesis: "# T\n\nbody", wrongIf: "w1\nw2" });
});

test("splitThesis: a tab becomes a space and invisible characters go from the falsification", () => {
  const zw = String.fromCodePoint(0x200b);
  assert.equal(splitThesis(`# T\n\n## Falsification\n\na\tb${zw}c\n`, "x").wrongIf, "a bc");
  const bell = String.fromCodePoint(0x7);
  const lineSep = String.fromCodePoint(0x2028);
  assert.equal(splitThesis(`# T\n## Falsification\nx${bell}y${lineSep}z\nnext\n`, "x").wrongIf, "xyz\nnext");
});

test("journalEntries: entries with their continuation lines, oldest first; a preamble and an inner date start nothing", () => {
  const text = "# Journal\n\nsome preamble 2026-01-01: not an entry\n\n- 2026-11-02: A first line\n  A continued, naming 2026-01-05: inside\n"
    + "- 2026-10-19 : B\n-2026-11-02:C\n\n";
  assert.deepEqual(journalEntries(text), [
    { on: "2026-10-19", text: "B" },
    { on: "2026-11-02", text: "A first line\n  A continued, naming 2026-01-05: inside" },
    { on: "2026-11-02", text: "C" },
  ]);
  assert.deepEqual(journalEntries("- 2026-10-19: x\r\n  y\r\n"), [{ on: "2026-10-19", text: "x\n  y" }]);
  assert.deepEqual(journalEntries("# Journal\n\nnothing dated\n"), []);
});

test("statusOf: the five words, a comment after the word, numbers checked", () => {
  assert.deepEqual(statusOf("status: researching   # idea | researching | validated | paper | retired\n"), { status: "researching" });
  assert.deepEqual(statusOf("status: paper\none_line: one\nnext: two\nnumbers: { hit_rate: 0.54, runs: 3 }\n"),
    { status: "paper", one_line: "one", next: "two", numbers: { hit_rate: 0.54, runs: 3 } });
  const thirteen = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`k${i}`, i]));
  assert.throws(() => statusOf(`status: idea\nnumbers: ${JSON.stringify(thirteen)}\n`), MoveRefusal);
  assert.throws(() => statusOf("status: dreaming\n"), MoveRefusal);
  assert.throws(() => statusOf("one_line: no status\n"), MoveRefusal);
  assert.throws(() => statusOf("status: idea\nnumbers: { Hit: 1 }\n"), MoveRefusal);
  assert.throws(() => statusOf("status: idea\nnumbers: { hit: .inf }\n"), MoveRefusal);
  assert.throws(() => statusOf("status: idea\nnumbers: { hit: \"1\" }\n"), MoveRefusal);
  assert.throws(() => statusOf("status: idea\none_line: [a]\n"), MoveRefusal);
  assert.throws(() => statusOf("status: idea\nmood: fine\n"), MoveRefusal);
  assert.throws(() => statusOf("- a list\n"), MoveRefusal);
  assert.throws(() => statusOf("status: [unclosed\n"), MoveRefusal);
});

test("moveInputs: the opening, the status, a note per entry, the removal note; a cap breach is a one-line refusal", () => {
  const files = { thesis: "# T\nbody\n## Falsification\nw\n", journal: JOURNAL["lunhui-s01-repair"]!, status: "status: idea\n" };
  const inputs = moveInputs("lunhui-s01-repair", files, TODAY);
  assert.deepEqual(inputs, [
    { what: "open", name: "lunhui-s01-repair", title: "T", markets: ["CN"], thesis: "# T\nbody", wrong_if: "w",
      source: `moved from strategies/lunhui-s01-repair/ on ${TODAY}`, on: "2026-10-19" },
    { what: "status", name: "lunhui-s01-repair", status: "idea", reason: "moved from status.yaml" },
    { what: "note", name: "lunhui-s01-repair", text: "created from the template (a stand-in).", on: "2026-10-19" },
    { what: "note", name: "lunhui-s01-repair", text: "a second stand-in entry\n  continued here, naming 2026-11-30 inside.", on: "2026-11-02" },
    { what: "note", name: "lunhui-s01-repair", text: removal(TODAY) },
  ]);
  const undated = moveInputs("lunhui-s01-repair", { ...files, journal: "# Journal\n" }, TODAY);
  assert.equal("on" in undated[0]!, false);
  const refused = (f: typeof files, words: RegExp): void => {
    assert.throws(() => moveInputs("lunhui-s01-repair", f, TODAY), (e: unknown) => e instanceof MoveRefusal && words.test(e.message) && !e.message.includes("\n"));
  };
  refused({ ...files, thesis: `# T\n${"x".repeat(4001)}\n` }, /thesis.*4,00\d/);
  refused({ ...files, thesis: `# T\n## Falsification\n${"x".repeat(1501)}\n` }, /wrong_if.*1,501/);
  refused({ ...files, thesis: `# ${"t".repeat(121)}\nbody\n` }, /title.*121/);
  refused({ ...files, thesis: "## Falsification\nonly\n" }, /thesis/);
  refused({ ...files, status: `status: idea\none_line: ${"o".repeat(301)}\n` }, /one_line.*301/);
  refused({ ...files, journal: `- 2026-10-19: ${"n".repeat(4001)}\n` }, /2026-10-19.*4,00\d/);
  refused({ ...files, journal: "- 2026-10-19:\n" }, /2026-10-19/);
  refused({ ...files, journal: "- 2026-02-30: no such day\n" }, /2026-02-30/);
  refused({ ...files, journal: "- 2026-12-11: after today\n" }, /2026-12-11/);
});

/* ---------- the move over a temporary memory ---------- */

test("a dry run writes nothing and says what it would write", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  const listing = async (): Promise<string[]> => (await readdir(home, { recursive: true })).sort();
  const before = await listing();
  const { code, head, lines } = await move({ root, home, yes: false });
  assert.equal(code, 0);
  assert.deepEqual(head, [`home: ${home}`, `from: ${join(root, "strategies")}`]);
  assert.deepEqual(lines, [lineFor("lunhui-s01-repair", true), lineFor("lunhui-s02-rotation", true), DRY_LAST]);
  assert.deepEqual(await listing(), before, "no file and no lock made in the home");
  assert.ok(!before.includes("lock"));
  assert.deepEqual((await openMemory(home).strategies()).items, []);
});

test("--yes moves both: opening, status, one note per entry with its date, the removal note", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  const { code, head, lines } = await move({ root, home, yes: true });
  assert.equal(code, 0, lines.join("\n"));
  assert.deepEqual(head, [`home: ${home}`, `from: ${join(root, "strategies")}`]);
  assert.deepEqual(lines, [lineFor("lunhui-s01-repair", false), lineFor("lunhui-s02-rotation", false), "done"]);
  const memory = openMemory(home);
  for (const name of MOVE_NAMES) {
    const fixture = readFileSync(join(FIXTURES, name, "THESIS.md"), "utf8");
    const { title, thesis, wrongIf } = splitThesis(fixture, name);
    const entries = journalEntries(JOURNAL[name]!);
    const record = await memory.strategyRecord(name, { limit: 200 });
    assert.ok(record, name);
    assert.equal(record.view.title, title);
    assert.deepEqual(record.view.markets, ["CN"]);
    assert.equal(record.versions.length, 1);
    assert.equal(record.versions[0]!.thesis, thesis);
    assert.equal(record.versions[0]!.wrong_if, wrongIf);
    assert.ok(wrongIf.length > 0, "the fixture has a falsification");
    assert.ok(!thesis.includes("## Falsification"));
    assert.equal(record.versions[0]!.by, "gravit");
    assert.equal(record.source, `moved from strategies/${name}/ on ${TODAY}`);
    assert.equal(record.statuses.at(-1)!.status, statusOf(STATUS[name]!).status);
    assert.equal(record.statuses.at(-1)!.reason, "moved from status.yaml");
    assert.equal(record.notes.length, entries.length + 1);
    const oldestFirst = [...record.notes].reverse();
    assert.deepEqual(oldestFirst.map((n) => n.on), [...entries.map((e) => e.on), null]);
    assert.deepEqual(oldestFirst.map((n) => n.text), [...entries.map((e) => e.text), removal(TODAY)]);
    assert.ok(record.view.opened.startsWith(entries[0]!.on), record.view.opened);
  }
  const s01 = await memory.strategyRecord("lunhui-s01-repair");
  assert.equal(s01!.statuses.at(-1)!.one_line, "a stand-in line");
  assert.deepEqual(s01!.statuses.at(-1)!.numbers, { hit_rate: 0.5, runs: 3 });
});

test("a second run writes nothing and exits 0", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  assert.equal((await move({ root, home, yes: true })).code, 0);
  const before = (await openMemory(home).strategies()).items;
  const again = await move({ root, home, yes: true });
  assert.equal(again.code, 0);
  assert.deepEqual(again.lines, [
    "lunhui-s01-repair: already in the memory (3 notes), skipped",
    "lunhui-s02-rotation: already in the memory (2 notes), skipped",
    "done",
  ]);
  assert.deepEqual((await openMemory(home).strategies()).items, before);
  const dry = await move({ root, home, yes: false });
  assert.equal(dry.code, 0);
  assert.equal(dry.lines.at(-1), DRY_LAST);
});

test("an incomplete record is reported, not called moved, and exits 1", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  const memory = openMemory(home);
  await memory.strategy("gravit", { what: "open", name: "lunhui-s01-repair", title: "opened by hand", thesis: "a hand thesis" });
  const before = await memory.strategyRecord("lunhui-s01-repair");
  const { code, lines } = await move({ root, home, yes: true });
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    `lunhui-s01-repair: in the memory but incomplete: the opening differs from THESIS.md; no status line from status.yaml; 0 of 3 notes; not touched: ${FINISH}`,
    lineFor("lunhui-s02-rotation", false),
    "done",
  ]);
  assert.deepEqual(await memory.strategyRecord("lunhui-s01-repair"), before);
  const dry = await move({ root, home, yes: false });
  assert.equal(dry.code, 1);
  assert.match(dry.lines[0]!, /^lunhui-s01-repair: in the memory but incomplete: .*0 of 3 notes; not touched: restore the memory.s home from its backup/);
});

test("the working tree's text moves, uncommitted lines too", async (t) => {
  const home = await memoryHome(t);
  const root = await tempDir(t, "strategy-move-git-");
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  git("init", "-q");
  await tree(t, root);
  const journal = join(root, "strategies", "lunhui-s02-rotation", "journal.md");
  await writeFile(journal, "# Journal\n\n- 2026-10-20: committed entry.\n");
  git("add", "-A");
  git("-c", "commit.gpgsign=false", "commit", "-q", "-m", "fixture");
  await appendFile(journal, "- 2026-11-05: uncommitted entry.\n");
  assert.equal(journalEntries(git("show", "HEAD:strategies/lunhui-s02-rotation/journal.md")).length, 1);
  const { code } = await move({ root, home, yes: true });
  assert.equal(code, 0);
  const record = await openMemory(home).strategyRecord("lunhui-s02-rotation");
  assert.deepEqual([...record!.notes].reverse().map((n) => n.text), ["committed entry.", "uncommitted entry.", removal(TODAY)]);
});

test("a thesis and falsification past the line's bytes are reported, nothing written for that name", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  const han = String.fromCodePoint(0x7b56);
  const thesis = `# 策略\n\n${han.repeat(3900)}\n\n## Falsification\n\n${han.repeat(1400)}\n`;
  await writeFile(join(root, "strategies", "lunhui-s01-repair", "THESIS.md"), thesis);
  const { code, lines } = await move({ root, home, yes: true });
  assert.equal(code, 1);
  assert.equal(lines.length, 3);
  assert.match(lines[0]!, /^lunhui-s01-repair: not moved: the opening is [\d,]+ bytes .*16,384/);
  assert.equal(lines[1], lineFor("lunhui-s02-rotation", false));
  assert.equal(lines[2], "done");
  const memory = openMemory(home);
  assert.equal(await memory.strategyRecord("lunhui-s01-repair"), null);
  assert.deepEqual((await memory.strategies()).items.map((v) => v.name), ["lunhui-s02-rotation"]);
});

test("a missing file is that name's refusal; the other name still moves", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  await rm(join(root, "strategies", "lunhui-s01-repair", "status.yaml"));
  const { code, lines } = await move({ root, home, yes: true });
  assert.equal(code, 1);
  assert.match(lines[0]!, /^lunhui-s01-repair: not moved: cannot read .*status\.yaml/);
  assert.equal(lines[1], lineFor("lunhui-s02-rotation", false));
  assert.equal(await openMemory(home).strategyRecord("lunhui-s01-repair"), null);
});

test("--from reads another strategies folder; a home nobody made says no memory here", async (t) => {
  const home = await memoryHome(t);
  const copy = await tree(t);
  const emptyRoot = await tempDir(t, "strategy-move-root-");
  const { code, lines } = await move({ root: emptyRoot, from: join(copy, "strategies"), home, yes: false });
  assert.equal(code, 0);
  assert.equal(lines[0], lineFor("lunhui-s01-repair", true));
  const unmade = join(await tempDir(t, "strategy-move-unmade-"), "home");
  const none = await move({ root: copy, home: unmade, yes: true });
  assert.deepEqual(none, { code: 1, head: [`home: ${unmade}`, `from: ${join(copy, "strategies")}`],
    lines: ["no memory here: run gravit-memory init (npx --no gravit-memory init)"] });
  assert.equal(existsSync(unmade), false);
});

test("a home outside the temporary directory is refused in a test process, nothing written", async (t) => {
  const home = join(homedir(), ".gravit-memory-plan4-none");
  const root = await tree(t);
  const { code, lines } = await move({ root, home, yes: true });
  assert.equal(code, 1);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /refused/);
  assert.equal(existsSync(home), false);
});

test("the script: a dry run over a temporary home exits 0", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  const script = join(FACE, "scripts", "strategies.ts");
  const run = (args: string[]): Promise<{ code: number | string | null; stdout: string }> => new Promise((resolve) => execFile(process.execPath,
    [join(FACE, "node_modules", "tsx", "dist", "cli.mjs"), script, ...args],
    { env: process.env, encoding: "utf8" }, (err, stdout) => resolve({ code: err === null ? 0 : (err.code ?? null), stdout })));
  const dry = await run(["move", "--from", join(root, "strategies"), "--home", home]);
  assert.equal(dry.code, 0, dry.stdout);
  const lines = dry.stdout.trimEnd().split("\n");
  assert.equal(lines.length, 5);
  assert.deepEqual(lines.slice(0, 2), [`home: ${home}`, `from: ${join(root, "strategies")}`]);
  assert.match(lines[2]!, /^lunhui-s01-repair: would open "S01 /);
  assert.equal(lines[4], DRY_LAST);
  assert.deepEqual((await openMemory(home).strategies()).items, []);
  const usage = await run(["moev"]);
  assert.equal(usage.code, 2);
  assert.match(usage.stdout, /^usage: npm run strategies -- move/);
  assert.equal((await run(["move", "--yes", "--from"])).code, 2);
});

/** An opener over the real memory at the home whose strategy() throws on its `fail`-th call, the memory's own way. */
function failingOn(fail: number): typeof openFaceMemory {
  return async (opts) => {
    const real = openMemory(opts!.home!);
    let calls = 0;
    const memory: Memory = Object.create(real);
    memory.strategy = (by, input) => {
      calls++;
      if (calls === fail) return Promise.reject(Object.assign(new Error("the ledger is locked by another writer."), { code: "E_LOCKED" }));
      return real.strategy(by, input);
    };
    return { connected: true, memory, home: opts!.home! };
  };
}

test("a write refused part way is a partly moved line naming what was written, and a rerun leaves it alone", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  const first = await move({ root, home, yes: true, open: failingOn(3) });
  assert.equal(first.code, 1);
  assert.deepEqual(first.lines, [
    "lunhui-s01-repair: partly moved: 2 of 5 lines written (opening, status); then the memory refused: the ledger is locked by another writer. "
      + `A rerun leaves it alone; ${FINISH}.`,
    lineFor("lunhui-s02-rotation", false),
    "done",
  ]);
  const record = await openMemory(home).strategyRecord("lunhui-s01-repair");
  assert.equal(record!.view.notes, 0);
  const again = await move({ root, home, yes: true });
  assert.equal(again.code, 1);
  assert.deepEqual(again.lines, [
    `lunhui-s01-repair: in the memory but incomplete: 0 of 3 notes; not touched: ${FINISH}`,
    "lunhui-s02-rotation: already in the memory (2 notes), skipped",
    "done",
  ]);
  const later = await move({ root, home, yes: true, open: failingOn(1) });
  assert.match(later.lines[0]!, /^lunhui-s01-repair: in the memory but incomplete/);
});

test("a write refused at the first line is not moved", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  const { code, lines } = await move({ root, home, yes: true, open: failingOn(1) });
  assert.equal(code, 1);
  assert.equal(lines[0], "lunhui-s01-repair: not moved: the ledger is locked by another writer.");
  assert.equal(await openMemory(home).strategyRecord("lunhui-s01-repair"), null);
});

test("a held strategy whose folder cannot be read is of unknown completeness, not skipped", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  assert.equal((await move({ root, home, yes: true })).code, 0);
  await rm(join(root, "strategies", "lunhui-s01-repair"), { recursive: true });
  for (const yes of [true, false]) {
    const { code, lines } = await move({ root, home, yes });
    assert.equal(code, 1);
    assert.match(lines[0]!, /^lunhui-s01-repair: in the memory, completeness unknown: cannot read .*THESIS\.md: ENOENT; not touched: rerun with --from a copy of the folder, or check it with gravit-memory$/);
    assert.equal(lines[1], "lunhui-s02-rotation: already in the memory (2 notes), skipped");
  }
});

test("a held strategy lacking the move's status line is incomplete", async (t) => {
  const home = await memoryHome(t);
  const root = await tree(t);
  const memory = openMemory(home);
  const inputs = moveInputs("lunhui-s02-rotation", {
    thesis: readFileSync(join(FIXTURES, "lunhui-s02-rotation", "THESIS.md"), "utf8"),
    journal: JOURNAL["lunhui-s02-rotation"]!, status: STATUS["lunhui-s02-rotation"]!,
  }, TODAY);
  for (const input of inputs.filter((i) => i.what !== "status")) await memory.strategy("gravit", input);
  const { code, lines } = await move({ root, home, yes: false });
  assert.equal(code, 1);
  assert.equal(lines[1], `lunhui-s02-rotation: in the memory but incomplete: no status line from status.yaml; not touched: ${FINISH}`);
});
