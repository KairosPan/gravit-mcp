// face/src/strategy-move.ts
/** The move: `npm run strategies -- move` (scripts/strategies.ts), the one-time carry of the two Lunhui strategies,
 * {@link MOVE_NAMES}, from their folders (`strategies/<name>/THESIS.md`, `journal.md`, `status.yaml`) into the memory,
 * written as {@link AGENT_MEMORY_NAME}: the opening (title, thesis, falsification as `wrong_if`, market CN, the
 * folder as its source, dated by the oldest journal entry), the status, one note per journal entry with its date,
 * oldest first, and last a note saying the market read was removed.
 *
 * The operator runs it, once. A dry run is the default and writes nothing: it says what it would write. `--yes`
 * writes. A name the memory already holds is never written again, so a second run changes nothing; a held name with
 * fewer notes than its journal gives is called incomplete and left for the operator. Every cap the memory holds a
 * field to is checked before the first write ({@link moveInputs}), so a refusal is one line and nothing is written
 * for that name. The files are read from disk as they stand - the working tree, never git - and nothing here deletes
 * a folder.
 * @module
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { load } from "js-yaml";
import type { StrategyInput, StrategyRecord } from "gravit-memory";
import { AGENT_MEMORY_NAME, memoryFaultWords, openFaceMemory } from "./memory.ts";

/** The strategies the move carries, in the order it carries them. */
export const MOVE_NAMES: readonly string[] = ["lunhui-s01-repair", "lunhui-s02-rotation"];

/** A field the move cannot carry as it stands; its message is one line. */
export class MoveRefusal extends Error {
  override name = "MoveRefusal";
}

/** The memory's caps (gravit-memory 0.3.0's limits, characters as code points; one ledger line in bytes). */
const CAP = { title: 120, thesis: 4000, wrong_if: 1500, source: 200, line: 300, note: 4000, numbers: 12 } as const;
const LINE_MAX_BYTES = 16_384;
/** Room left on the opening's line for its own fields: id, time, kind, name, author, markets, status, date. */
const LINE_ROOM_BYTES = 600;
const STATUSES = ["idea", "researching", "validated", "paper", "retired"];
type StatusWord = Extract<StrategyInput, { what: "status" }>["status"];
/** The reason of the status line the move writes, by which a held record's is found. */
const STATUS_REASON = "moved from status.yaml";
const NUMBER_KEY = /^[a-z][a-z0-9_]{0,39}$/;
/** What the memory refuses in a `wrong_if`: a control, format or separator character; the newline is kept apart. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const ENTRY = /^-\s*(\d{4}-\d{2}-\d{2})\s*:\s*(.*)$/;
const FALSIFICATION = /^##\s+Falsification\s*$/;
const HEADING = /^#{1,2}\s/;
const TITLE = /^#\s+(\S.*)$/;

/** A text's lines, a carriage return before a newline dropped. */
function linesOf(text: string): string[] {
  return text.split(/\r?\n/);
}

/** Code points. */
function charsOf(text: string): number {
  return [...text].length;
}

/** A count as the move prints it: `4,001`. */
function n(count: number): string {
  return count.toLocaleString("en-US");
}

/**
 * A THESIS.md as the memory takes it: `title` the first `# ` heading's text (none: `name`); `wrongIf` the body of the
 * first `## Falsification` section - to the next `#` or `##` heading, or the end, as the Lunhui mode read it from
 * THESIS.md before the move (it now takes `wrong_if` itself) - trimmed, a tab made a space and every other control, format or separator character but the
 * newline removed; `thesis` the text without that section, trimmed.
 */
export function splitThesis(text: string, name: string): { title: string; thesis: string; wrongIf: string } {
  const lines = linesOf(text);
  let title = name;
  for (const line of lines) {
    const heading = TITLE.exec(line);
    if (heading) {
      title = heading[1]!.trim();
      break;
    }
  }
  const start = lines.findIndex((line) => FALSIFICATION.test(line));
  if (start < 0) return { title, thesis: lines.join("\n").trim(), wrongIf: "" };
  const after = lines.slice(start + 1);
  const length = after.findIndex((line) => HEADING.test(line));
  const body = length < 0 ? after : after.slice(0, length);
  const rest = length < 0 ? [] : after.slice(length);
  const wrongIf = body.join("\n").trim()
    .split("\n").map((line) => line.replace(/\t/g, " ").replace(UNSEEN, "")).join("\n");
  return { title, thesis: [...lines.slice(0, start), ...rest].join("\n").trim(), wrongIf };
}

/** A journal.md's entries, oldest first: each starts at a line `- YYYY-MM-DD: text` and runs to the next one, its
 *  continuation lines joined on with newlines, trimmed; lines before the first entry are none. The sort is stable,
 *  so entries of one day keep their order. */
export function journalEntries(text: string): Array<{ on: string; text: string }> {
  const entries: Array<{ on: string; lines: string[] }> = [];
  for (const line of linesOf(text)) {
    const entry = ENTRY.exec(line);
    if (entry) entries.push({ on: entry[1]!, lines: [entry[2]!] });
    else entries.at(-1)?.lines.push(line);
  }
  return entries
    .map((e) => ({ on: e.on, text: e.lines.join("\n").trim() }))
    .sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
}

/** A status.yaml as the memory takes it: `status` one of the five words, `one_line` and `next` strings, `numbers` at
 *  most 12 keys of a lower-case letter then letters, digits or underscores, each a finite number. Anything else -
 *  another key, another type, a file that is not a mapping - is a {@link MoveRefusal}. */
export function statusOf(text: string): { status: string; one_line?: string; next?: string; numbers?: Record<string, number> } {
  let doc: unknown;
  try {
    doc = load(linesOf(text).join("\n"));
  } catch (error) {
    throw new MoveRefusal(`status.yaml does not parse: ${firstLine(error)}`);
  }
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) throw new MoveRefusal("status.yaml is not a mapping");
  const fields = doc as Record<string, unknown>;
  const unknown = Object.keys(fields).find((key) => !["status", "one_line", "next", "numbers"].includes(key));
  if (unknown !== undefined) throw new MoveRefusal(`status.yaml has a key the memory does not take: ${unknown}`);
  const { status, one_line: oneLine, next, numbers } = fields;
  if (typeof status !== "string" || !STATUSES.includes(status)) {
    throw new MoveRefusal(`status.yaml's status must be one of ${STATUSES.join(", ")}`);
  }
  const out: { status: string; one_line?: string; next?: string; numbers?: Record<string, number> } = { status };
  for (const [key, value] of [["one_line", oneLine], ["next", next]] as const) {
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") throw new MoveRefusal(`status.yaml's ${key} must be a string`);
    out[key] = value;
  }
  if (numbers !== undefined && numbers !== null) {
    if (typeof numbers !== "object" || Array.isArray(numbers)) throw new MoveRefusal("status.yaml's numbers must be a mapping");
    const entries = Object.entries(numbers as Record<string, unknown>);
    if (entries.length > CAP.numbers) {
      throw new MoveRefusal(`status.yaml's numbers hold ${entries.length} keys; the memory holds at most ${CAP.numbers}`);
    }
    for (const [key, value] of entries) {
      if (!NUMBER_KEY.test(key)) throw new MoveRefusal(`status.yaml's numbers key ${JSON.stringify(key)} is not a lower-case name`);
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new MoveRefusal(`status.yaml's numbers ${key} must be a finite number`);
      }
    }
    out.numbers = Object.fromEntries(entries) as Record<string, number>;
  }
  return out;
}

/** Throws when `text` is outside `min..max` code points: the field and its size, one line. */
function capped(field: string, text: string, max: number, min = 1): void {
  const size = charsOf(text);
  if (size < min) throw new MoveRefusal(`${field} is empty; the memory needs at least ${min} character`);
  if (size > max) throw new MoveRefusal(`${field} is ${n(size)} characters; the memory holds at most ${n(max)}`);
}

/** Whether `day` is a calendar date (2026-02-30 is not). */
function isDate(day: string): boolean {
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day;
}

/**
 * What the move writes for `name`, in order: the opening (market CN, the folder as its source, dated by the oldest
 * entry when there is one), the status, a note per journal entry with its date, oldest first, and the removal note.
 * Every cap is checked first: a field past the memory's cap, an entry dated after `today` or on no calendar day, or an
 * opening whose line would pass the memory's 16,384 bytes is a {@link MoveRefusal} naming the field and its size.
 */
export function moveInputs(name: string, files: { thesis: string; journal: string; status: string }, today: string): StrategyInput[] {
  const { title, thesis, wrongIf } = splitThesis(files.thesis, name);
  const entries = journalEntries(files.journal);
  const status = statusOf(files.status);
  const source = `moved from strategies/${name}/ on ${today}`;
  capped("title", title, CAP.title);
  capped("thesis", thesis, CAP.thesis);
  capped("wrong_if (the Falsification section)", wrongIf, CAP.wrong_if, 0);
  capped("source", source, CAP.source);
  if (status.one_line !== undefined) capped("status.yaml's one_line", status.one_line, CAP.line, 0);
  if (status.next !== undefined) capped("status.yaml's next", status.next, CAP.line, 0);
  for (const entry of entries) {
    if (!isDate(entry.on)) throw new MoveRefusal(`the journal entry of ${entry.on} is not dated on a calendar day`);
    if (entry.on > today) throw new MoveRefusal(`the journal entry of ${entry.on} is dated after today, ${today}`);
    capped(`the journal entry of ${entry.on}`, entry.text, CAP.note);
  }
  const bytes = Buffer.byteLength(JSON.stringify({ title, thesis, wrong_if: wrongIf, source }), "utf8") + LINE_ROOM_BYTES;
  if (bytes > LINE_MAX_BYTES) {
    throw new MoveRefusal(
      `the opening is ${n(bytes)} bytes (thesis ${n(Buffer.byteLength(thesis))} bytes, wrong_if ${n(Buffer.byteLength(wrongIf))} bytes); `
        + `a line of the memory holds at most ${n(LINE_MAX_BYTES)}`,
    );
  }
  const oldest = entries[0]?.on;
  return [
    { what: "open", name, title, markets: ["CN"], thesis, wrong_if: wrongIf, source, ...(oldest === undefined ? {} : { on: oldest }) },
    /* statusOf took only the five words */
    { what: "status", name, ...status, status: status.status as StatusWord, reason: STATUS_REASON },
    ...entries.map((entry): StrategyInput => ({ what: "note", name, text: entry.text, on: entry.on })),
    {
      what: "note", name,
      text: `The market read (strategies/cn-market/) was removed on ${today}: no Lunhui strategy run can cite a market run, so this strategy cannot run one.`,
    },
  ];
}

/** An error's message as one line. */
function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s*[\r\n]+\s*/g, " ").trim();
}

/** "1 note" or "2 notes". */
function notes(count: number): string {
  return `${count} ${count === 1 ? "note" : "notes"}`;
}

/** What the move prints for a name it writes or would write. */
function plan(name: string, inputs: StrategyInput[], today: string, dry: boolean): string {
  const open = inputs[0] as Extract<StrategyInput, { what: "open" }>;
  const status = inputs[1] as Extract<StrategyInput, { what: "status" }>;
  const entries = inputs.slice(2, -1) as Array<Extract<StrategyInput, { what: "note" }>>;
  const sizes = `(thesis ${charsOf(open.thesis)} chars, falsification ${charsOf(open.wrong_if ?? "")} chars)`;
  const on = open.on ?? today;
  const written = entries.length === 0
    ? "the removal note"
    : `${notes(entries.length)} from ${entries[0]!.on} to ${entries.at(-1)!.on} and the removal note`;
  return dry
    ? `${name}: would open "${open.title}" ${sizes} on ${on}, set status ${status.status}, write ${written}`
    : `${name}: moved "${open.title}" ${sizes} opened on ${on}, status ${status.status}, ${written}`;
}

/** The words for a memory that cannot be read: a home nobody made, else the fault's one line. */
function unreadable(error: unknown): string {
  const words = memoryFaultWords(error);
  return words.startsWith("no memory here") ? "no memory here: run gravit-memory init (npx --no gravit-memory init)" : words;
}

/** What a held strategy lacks against its source, by what the move would have written: the opening (title, thesis
 *  and falsification as THESIS.md gives them), the status line it writes (its reason), and the notes (the journal's
 *  entries and the removal note). Empty when nothing is missing. */
function missingOf(record: StrategyRecord, inputs: StrategyInput[]): string[] {
  const open = inputs[0] as Extract<StrategyInput, { what: "open" }>;
  const first = record.versions[0];
  const missing: string[] = [];
  if (!first || record.view.title !== open.title || first.thesis !== open.thesis || first.wrong_if !== (open.wrong_if ?? "")) {
    missing.push("the opening differs from THESIS.md");
  }
  if (!record.statuses.some((s) => s.reason === STATUS_REASON)) missing.push("no status line from status.yaml");
  const want = inputs.length - 2;
  if (record.view.notes < want) missing.push(`${record.view.notes} of ${want} notes`);
  return missing;
}

/** The three files of a strategy's folder, read from disk; a file that cannot be read is a {@link MoveRefusal}. */
async function filesOf(dir: string): Promise<{ thesis: string; journal: string; status: string }> {
  const files = { thesis: "", journal: "", status: "" };
  for (const [key, file] of [["thesis", "THESIS.md"], ["journal", "journal.md"], ["status", "status.yaml"]] as const) {
    const path = join(dir, file);
    try {
      files[key] = await readFile(path, "utf8");
    } catch (error) {
      throw new MoveRefusal(`cannot read ${path}: ${(error as NodeJS.ErrnoException).code ?? firstLine(error)}`);
    }
  }
  return files;
}

/** What the lines written so far were: `opening, status, 2 notes`. */
function writtenOf(count: number): string {
  const parts = ["opening", "status"].slice(0, Math.min(count, 2));
  if (count > 2) parts.push(notes(count - 2));
  return parts.join(", ");
}

const FINISH = "restore the memory's home from its backup and run the move again, or ask gravit to write the missing lines";

/**
 * The move, over the memory at `home` and the folders in `from` (default `<root>/strategies`); its first two lines
 * name both. For each of {@link MOVE_NAMES}: a name the memory holds is checked against its folder - the opening, the
 * status line and the note count ({@link missingOf}) - and skipped when complete, reported incomplete or of unknown
 * completeness (its folder unreadable) otherwise, and never written; a name it does not hold has its three files read
 * and its inputs built, and printed (a dry run) or written in order as {@link AGENT_MEMORY_NAME} (`yes`). A refusal or
 * a missing file is that name's one line, nothing written for it; a write the memory refuses after some were written
 * is a "partly moved" line naming what was written. The memory not connected, or refused by the test process's guard,
 * is one line after the two. Returns the exit code: 0, or 1 when any name was not carried whole or not known complete.
 */
export async function runMove(opts: {
  root: string; from?: string; home: string; yes: boolean; today: string;
  out: (line: string) => void; open?: typeof openFaceMemory;
}): Promise<number> {
  const { home, yes, today, out } = opts;
  const from = opts.from ?? join(opts.root, "strategies");
  out(`home: ${home}`);
  out(`from: ${from}`);
  let standing: Awaited<ReturnType<typeof openFaceMemory>>;
  try {
    standing = await (opts.open ?? openFaceMemory)({ home });
  } catch (error) {
    out(firstLine(error));
    return 1;
  }
  if (!standing.connected) {
    out(standing.say);
    return 1;
  }
  const memory = standing.memory;
  let held: Set<string>;
  try {
    held = new Set((await memory.strategies()).items.map((view) => view.name));
  } catch (error) {
    out(unreadable(error));
    return 1;
  }
  let code = 0;
  for (const name of MOVE_NAMES) {
    const dir = join(from, name);
    let inputs: StrategyInput[];
    try {
      inputs = moveInputs(name, await filesOf(dir), today);
    } catch (error) {
      if (held.has(name)) {
        out(`${name}: in the memory, completeness unknown: ${firstLine(error)}; not touched: rerun with --from a copy of the folder, or check it with gravit-memory`);
      } else {
        out(`${name}: not moved: ${firstLine(error)}`);
      }
      code = 1;
      continue;
    }
    if (held.has(name)) {
      let record: StrategyRecord | null;
      try {
        record = await memory.strategyRecord(name, { limit: 1 });
      } catch (error) {
        out(`${name}: in the memory, completeness unknown: ${unreadable(error)}; not touched: run the move again`);
        code = 1;
        continue;
      }
      const missing = record ? missingOf(record, inputs) : ["no record"];
      if (missing.length > 0) {
        out(`${name}: in the memory but incomplete: ${missing.join("; ")}; not touched: ${FINISH}`);
        code = 1;
      } else {
        out(`${name}: already in the memory (${notes(record!.view.notes)}), skipped`);
      }
      continue;
    }
    if (!yes) {
      out(plan(name, inputs, today, true));
      continue;
    }
    let written = 0;
    try {
      for (const input of inputs) {
        await memory.strategy(AGENT_MEMORY_NAME, input);
        written++;
      }
    } catch (error) {
      out(written === 0
        ? `${name}: not moved: ${unreadable(error)}`
        : `${name}: partly moved: ${written} of ${inputs.length} lines written (${writtenOf(written)}); then the memory refused: `
          + `${unreadable(error).replace(/\.$/, "")}. A rerun leaves it alone; ${FINISH}.`);
      code = 1;
      continue;
    }
    out(plan(name, inputs, today, false));
  }
  out(yes ? "done" : "dry run: nothing written; run again with --yes to write");
  return code;
}
