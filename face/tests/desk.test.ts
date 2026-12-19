// face/tests/desk.test.ts
import test, { after as afterAll } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { lstat, lutimes, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { withFileLock } from "@deepseek-ai/dsh-atomic-write";
import {
  ALERTS_FILE, ASLEEP_THRESHOLD_MS, ASLEEP_TICK_MS, EVENTS_FILE, FILINGS_FILE, FIRINGS_FILE, LEDGER_ROTATE_BYTES, MUTE_FILE, MUTE_USAGE, OFF_FILE,
  ALERT_DEADLINE_MS, WATCH_LEASE_FILE, deskLines, RAIL_TEXT_MAX, appendChain, appendEvent, appendRecord, appendRecordOnce, budgetLine,
  budgetPhoneLine, budgetReplyLine, budgetState, clearMute, clearOff, deliverAs, deskDir, deskStatus, deskStatusLines, deskTime, installAsleepWatch,
  installDesk, lastConversation, lastDeskSession, noteBudgetSpent, muteReplyLine, parseDuration, phoneLine, phoneSentRecorder, readBudget,
  readEvents, readMuteState, readOffState, readRecords, registerDeskRoutes, runsOf, standingLines, watchLines, writeMute, writeOff, disposeLanes,
  NEWS_NARROW_SHARE, NEWS_TOKENS_DEFAULT, newsBriefBudgetLine, newsBriefBudgetState, newsBudgetState, readNewsBriefBudget, readNewsBudget,
  type BudgetState, type DeskEvent, type DeskStatus, type PhoneStatus, type TurnUsage,
} from "../src/desk.ts";
import { NEWS_BRIEF_INVITE, NEWS_BRIEF_SOURCE, NEWS_BRIEF_TOKENS_DEFAULT } from "../src/news-brief.ts";
import { followOps } from "../src/follows.ts";
import type { PhoneClient } from "../src/phone.ts";
import type { DeliverOpts, DeskConversationCtxLike } from "../src/desk-conversation.ts";
import type { DeskLine } from "../src/conversation.ts";
import { DESK_PRESET } from "../src/desk-names.ts";
import type { DeskGuardCtxLike, DeskToolDefinition } from "../src/desk-tools.ts";
import type { AgentLike, SessionLike } from "../src/room.ts";
import type { EventLike } from "../src/room-rules.ts";
import { renderOrder, sha256Hex, writeStanding, type FiringSummary, type StandingStatus } from "../src/standing.ts";
import { fakeCalendar, WallClock } from "./desk-fakes.ts";
import { unwiredMarketQuotes, type MarketQuoteSource } from "../src/market-quotes.ts";
import { bjDate } from "../src/et.ts";
import { recorder } from "./route-recorder.ts";
import type { PictureStore } from "../src/desk-pictures.ts";
import type { MarketWatchStatus, WatchStatus } from "../src/watch.ts";
import type { NewsBusRead, NewsNamesRead } from "../src/news-read.ts";
import type { NewsStatus } from "../src/news-step.ts";
import type { BusItem } from "../src/news-wire.ts";

/** Every harness home made with {@link home}, removed once the file's tests are done. */
const homes: string[] = [];
afterAll(() => Promise.all(homes.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))));
/** A fresh harness home under the system's temp directory, removed after the file's tests. */
const home = async (): Promise<string> => {
  const made = await mkdtemp(join(tmpdir(), "face-desk-"));
  homes.push(made);
  return made;
};
const boot = (t: string, pid: number): DeskEvent => ({ t, kind: "boot", pid, version: "0.2.0-rc.2", deskEnabled: true });

test("appendEvent creates face/desk/events.jsonl mode 0600 and readEvents round-trips in order", async () => {
  const h = await home();
  await appendEvent(h, boot("2026-10-19T13:00:00.000Z", 11));
  await appendEvent(h, { t: "2026-10-19T13:05:00.000Z", kind: "asleep", from: "2026-10-19T13:02:00.000Z", to: "2026-10-19T13:05:00.000Z", gapMs: 180_000 });
  const file = join(deskDir(h), "events.jsonl");
  assert.equal(((await stat(file)).mode & 0o777), 0o600);
  const text = await readFile(file, "utf8");
  assert.equal(text.split("\n").filter(Boolean).length, 2, "one JSON line per event");
  const { events, skipped } = await readEvents(h);
  assert.equal(skipped, 0);
  assert.deepEqual(events.map((e) => e.kind), ["boot", "asleep"]);
});

test("readEvents: an absent ledger is empty; a bad line is skipped and counted", async () => {
  const h = await home();
  assert.deepEqual(await readEvents(h), { events: [], skipped: 0 });
  await appendEvent(h, boot("2026-10-19T13:00:00.000Z", 11));
  await writeFile(join(deskDir(h), "events.jsonl"), `{"t":"x","kind":"nope"}\nnot json\n`, { flag: "a" });
  const { events, skipped } = await readEvents(h);
  assert.equal(events.length, 1);
  assert.equal(skipped, 2);
});

/* A desk turn's web_fetch is on the record (spec 2026-11-07 §5.6): its line carries the session and the URL as
 * asked, both strings, and a line missing either is no event - the Desk view would have nothing to show for it. */
test("readEvents keeps a desk-fetch line and skips one without a sessionId or url", async () => {
  const h = await home();
  const fetched: DeskEvent = { t: "2026-11-07T21:05:00.000Z", kind: "desk-fetch", sessionId: "desk-1", url: "https://www.nasdaq.com/articles/intc" };
  await appendEvent(h, fetched);
  await writeFile(join(deskDir(h), "events.jsonl"), [
    `{"t":"2026-11-07T21:06:00.000Z","kind":"desk-fetch","url":"https://example.com/"}`,
    `{"t":"2026-11-07T21:07:00.000Z","kind":"desk-fetch","sessionId":"desk-1"}`,
    `{"t":"2026-11-07T21:08:00.000Z","kind":"desk-fetch","sessionId":"desk-1","url":42}`,
    "",
  ].join("\n"), { flag: "a" });
  assert.deepEqual(await readEvents(h), { events: [fetched], skipped: 3 });
});

test("appendEvent rotates a ledger over rotateBytes into a dated sibling", async () => {
  const h = await home();
  await appendEvent(h, boot("2026-10-19T13:00:00.000Z", 11), { rotateBytes: 10 });
  await appendEvent(h, boot("2026-10-19T14:00:00.000Z", 12), { rotateBytes: 10 });
  const { events } = await readEvents(h);
  assert.equal(events.length, 1, "the current file holds only the event written after the rotation");
  assert.equal((events[0] as { pid: number }).pid, 12);
  const { readdir } = await import("node:fs/promises");
  const names = await readdir(deskDir(h));
  assert.ok(names.some((n) => /^events\.2026-10-19T14-00-00\.000Z\.jsonl$/.test(n)), names.join(","));
  assert.equal(LEDGER_ROTATE_BYTES, 50 * 1024 * 1024);
});

/* After a rotation the current file would hold no desk-session, and the next post would open a new desk conversation
 * (src/desk-session.ts `ensureDeskSession` reads the current file only): the new file opens with the last one. */
test("a rotation carries the ledger's last desk-session into the new file, as written, so the desk conversation is found again", async () => {
  const h = await home();
  const sessionA = { t: "2026-10-19T13:00:01.000Z", kind: "desk-session", sessionId: "session-a", reason: "created" } as const;
  const sessionB = { t: "2026-10-19T15:00:00.000Z", kind: "desk-session", sessionId: "session-b", reason: "new" } as const;
  const turn = { t: "2026-10-19T15:01:00.000Z", kind: "desk-turn", sessionId: "session-b", source: "telegram", turn: 1, outcome: "ended", wallMs: 900 } as const;
  for (const event of [boot("2026-10-19T13:00:00.000Z", 11), sessionA, sessionB, turn] as DeskEvent[]) await appendEvent(h, event);
  const before = await readFile(join(deskDir(h), "events.jsonl"), "utf8");
  const asleep: DeskEvent = { t: "2026-10-20T14:00:00.000Z", kind: "asleep", from: "2026-10-20T13:00:00.000Z", to: "2026-10-20T14:00:00.000Z", gapMs: 3_600_000 };
  await appendEvent(h, asleep, { rotateBytes: 10 });
  const { events, skipped } = await readEvents(h);
  assert.equal(skipped, 0);
  assert.deepEqual(events, [sessionB, asleep], "the new file opens with the last desk-session, then the event that rotated it");
  assert.equal(lastDeskSession(events), "session-b");
  assert.equal(readFileSync(join(deskDir(h), "events.jsonl"), "utf8").split("\n")[0], JSON.stringify(sessionB), "the line as it was written");
  const rotated = (await readdir(deskDir(h))).filter((name) => /^events\..+\.jsonl$/.test(name));
  assert.equal(rotated.length, 1);
  assert.equal(await readFile(join(deskDir(h), rotated[0]), "utf8"), before, "the rotated file keeps every line it had");
  /* A desk-session that rotates the file follows the one carried, and is the last. */
  const sessionC = { t: "2026-10-21T09:00:00.000Z", kind: "desk-session", sessionId: "session-c", reason: "new" } as const;
  await appendEvent(h, sessionC, { rotateBytes: 10 });
  assert.deepEqual((await readEvents(h)).events, [sessionB, sessionC]);
  assert.equal(lastDeskSession((await readEvents(h)).events), "session-c");
  /* A ledger with no desk-session carries nothing; and the carry is the ledger's: another JSONL rotates bare. */
  const bare = await home();
  await appendEvent(bare, boot("2026-10-19T13:00:00.000Z", 11));
  await appendEvent(bare, boot("2026-10-19T14:00:00.000Z", 12), { rotateBytes: 10 });
  assert.deepEqual((await readEvents(bare)).events.map((e) => e.kind), ["boot"]);
  await appendRecord(bare, "telegram.jsonl", { t: "2026-10-19T13:00:00.000Z", kind: "desk-session", sessionId: "session-x" });
  await appendRecord(bare, "telegram.jsonl", { t: "2026-10-19T14:00:00.000Z", kind: "sent" }, { rotateBytes: 10 });
  assert.deepEqual(readFileSync(join(deskDir(bare), "telegram.jsonl"), "utf8"), `${JSON.stringify({ t: "2026-10-19T14:00:00.000Z", kind: "sent" })}\n`);
});

/* The one conversation is found by its ledger line (spec 2026-11-08 §5.10): a rotation must hand it on beside the desk's. */
test("readEvents keeps a conversation line; lastConversation finds the last; a rotation carries the last desk-session line and the last conversation line", async () => {
  const h = await home();
  const convA = { t: "2026-11-08T13:00:01.000Z", kind: "conversation", sessionId: "session-conv-a", reason: "created" } as const;
  const desk = { t: "2026-11-08T13:00:02.000Z", kind: "desk-session", sessionId: "session-desk", reason: "created" } as const;
  const convB = { t: "2026-11-08T13:00:03.000Z", kind: "conversation", sessionId: "session-conv-b", reason: "new" } as const;
  const deskOld = { t: "2026-11-08T12:00:00.000Z", kind: "desk-session", sessionId: "session-desk-old", reason: "created" } as const;
  for (const event of [deskOld, boot("2026-11-08T13:00:00.000Z", 11), convA, desk, convB] as DeskEvent[]) await appendEvent(h, event);
  const read = await readEvents(h);
  assert.equal(read.skipped, 0);
  assert.deepEqual(read.events.filter((e) => e.kind === "conversation"), [convA, convB]);
  assert.equal(lastConversation(read.events), "session-conv-b");
  assert.equal(lastConversation([boot("2026-11-08T13:00:00.000Z", 11)]), undefined);
  assert.equal(lastDeskSession(read.events), "session-desk", "a conversation line is no desk session");
  const asleep: DeskEvent = { t: "2026-11-09T14:00:00.000Z", kind: "asleep", from: "2026-11-09T13:00:00.000Z", to: "2026-11-09T14:00:00.000Z", gapMs: 3_600_000 };
  await appendEvent(h, asleep, { rotateBytes: 10 });
  assert.deepEqual((await readEvents(h)).events, [desk, convB, asleep], "both carried lines, in file order, then the event that rotated it");
  /* in the other file order the conversation line comes first */
  const h2 = await home();
  for (const event of [convA, desk] as DeskEvent[]) await appendEvent(h2, event);
  await appendEvent(h2, asleep, { rotateBytes: 10 });
  assert.deepEqual((await readEvents(h2)).events, [convA, desk, asleep]);
  /* a ledger with only a conversation line carries that line alone */
  const h3 = await home();
  await appendEvent(h3, convA);
  await appendEvent(h3, asleep, { rotateBytes: 10 });
  assert.deepEqual((await readEvents(h3)).events, [convA, asleep]);
});

test("an unwritable ledger logs and does not throw", async () => {
  const h = await home();
  await writeFile(join(h, "face"), "a file where the directory should be"); // mkdir face/desk fails
  const lines: string[] = [];
  await appendEvent(h, boot("2026-10-19T13:00:00.000Z", 11), { log: (l) => lines.push(l) });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^gravit-face: the desk ledger at .*events\.jsonl could not be written: /);
});

test("runsOf marks a boot with no shutdown before the next boot as lost", () => {
  const runs = runsOf([
    boot("2026-10-19T13:00:00.000Z", 11),
    { t: "2026-10-19T13:30:00.000Z", kind: "shutdown", pid: 11, code: 0 },
    boot("2026-10-19T14:00:00.000Z", 12),
    boot("2026-10-19T15:00:00.000Z", 13),
  ]);
  assert.deepEqual(runs, [
    { bootedAt: "2026-10-19T13:00:00.000Z", pid: 11, endedAt: "2026-10-19T13:30:00.000Z", code: 0, lost: false },
    { bootedAt: "2026-10-19T14:00:00.000Z", pid: 12, lost: true },
    { bootedAt: "2026-10-19T15:00:00.000Z", pid: 13, lost: false },
  ]);
});

/* The reader checks only `t` and `kind`, so a line written by hand can lack a field the face always
 * writes. A run takes `endedAt` and `code` only when its `shutdown` carries them: an `undefined` key
 * would fail dsh's lossless snapshot of `desk_state`'s value, and the route would drop it anyway. */
test("runsOf: a hand-written shutdown with no code ends its run without one - absent, never undefined", async () => {
  const h = await home();
  await mkdir(deskDir(h), { recursive: true });
  await writeFile(join(deskDir(h), "events.jsonl"),
    '{"t":"2026-10-20T13:00:00.000Z","kind":"boot","pid":11,"version":"v","deskEnabled":true}\n' +
    '{"t":"2026-10-20T14:00:00.000Z","kind":"shutdown","pid":11}\n');
  const runs = runsOf((await readEvents(h)).events);
  assert.deepEqual(runs, [{ bootedAt: "2026-10-20T13:00:00.000Z", pid: 11, endedAt: "2026-10-20T14:00:00.000Z", lost: false }]);
  assert.equal(Object.hasOwn(runs[0], "code"), false);
});

test("a torn last line stays one skipped line: the next boot is kept and the cut-off run reads as lost", async () => {
  const h = await home();
  await appendEvent(h, boot("2026-10-19T13:00:00.000Z", 11));
  // a write that a crash or a full disk cut short: no closing newline
  await writeFile(join(deskDir(h), "events.jsonl"), `{"t":"2026-10-19T13:30:00.000Z","kind":"asl`, { flag: "a" });
  await appendEvent(h, boot("2026-10-19T14:00:00.000Z", 12));
  const { events, skipped } = await readEvents(h);
  assert.deepEqual(events.map((e) => e.kind), ["boot", "boot"], "both boots kept");
  assert.equal(skipped, 1, "the fragment is one skipped line of its own");
  assert.deepEqual(runsOf(events), [
    { bootedAt: "2026-10-19T13:00:00.000Z", pid: 11, lost: true },
    { bootedAt: "2026-10-19T14:00:00.000Z", pid: 12, lost: false },
  ]);
});

function fakeTimer() {
  let tick: (() => void) | undefined; let cleared = false; let every: number | undefined;
  return {
    setInterval: (fn: () => void, ms: number) => { tick = fn; every = ms; return 1; },
    clearInterval: () => { cleared = true; },
    fire: () => tick?.(),
    get cleared() { return cleared; },
    /** The interval the watch asked for. */
    get ms() { return every; },
  };
}

test("the watch writes one asleep event for a gap over two minutes and nothing for a normal tick", () => {
  const timer = fakeTimer(); let t = 1_700_000_000_000; const got: DeskEvent[] = [];
  const dispose = installAsleepWatch({ now: () => t, setInterval: timer.setInterval, clearInterval: timer.clearInterval, append: (e) => { got.push(e); } });
  t += ASLEEP_TICK_MS; timer.fire();
  assert.equal(got.length, 0);
  t += 5 * 60_000; timer.fire();
  assert.equal(got.length, 1);
  assert.deepEqual(got[0], { t: new Date(t).toISOString(), kind: "asleep", from: new Date(t - 5 * 60_000).toISOString(), to: new Date(t).toISOString(), gapMs: 5 * 60_000 });
  t += ASLEEP_TICK_MS; timer.fire();
  assert.equal(got.length, 1, "the gap is counted once");
  dispose();
  assert.ok(timer.cleared);
  assert.equal(ASLEEP_THRESHOLD_MS, 120_000);
});

test("a backwards clock is no gap", () => {
  const timer = fakeTimer(); let t = 1_700_000_000_000; const got: DeskEvent[] = [];
  installAsleepWatch({ now: () => t, setInterval: timer.setInterval, clearInterval: timer.clearInterval, append: (e) => { got.push(e); } });
  t -= 10 * 60_000; timer.fire();
  const landed = t;
  t += ASLEEP_TICK_MS; timer.fire();
  assert.equal(got.length, 0);
  t += 5 * 60_000; timer.fire();
  assert.deepEqual(got, [{ t: new Date(t).toISOString(), kind: "asleep", from: new Date(landed + ASLEEP_TICK_MS).toISOString(), to: new Date(t).toISOString(), gapMs: 5 * 60_000 }],
    "the watch keeps running, and measures on the clock where it landed");
  assert.equal(timer.cleared, false);
});

test("a gap of exactly the threshold is no sleep and one millisecond more is; the tick defaults to ASLEEP_TICK_MS", () => {
  const timer = fakeTimer(); let t = 1_700_000_000_000; const got: DeskEvent[] = [];
  installAsleepWatch({ now: () => t, setInterval: timer.setInterval, clearInterval: timer.clearInterval, append: (e) => { got.push(e); } });
  assert.equal(timer.ms, ASLEEP_TICK_MS); assert.equal(ASLEEP_TICK_MS, 30_000);
  t += ASLEEP_THRESHOLD_MS; timer.fire();
  assert.equal(got.length, 0, "strictly greater: a gap of exactly the threshold writes nothing");
  t += ASLEEP_THRESHOLD_MS + 1; timer.fire();
  assert.equal(got.length, 1);
  assert.equal((got[0] as { gapMs: number }).gapMs, ASLEEP_THRESHOLD_MS + 1);
});

test("deskStatus: pid, version, uptime, the gaps since boot and the runs", async () => {
  const h = await home();
  const bootedAt = Date.parse("2026-10-19T13:00:00.000Z");
  await appendEvent(h, { t: "2026-10-19T12:00:00.000Z", kind: "asleep", from: "2026-10-19T11:50:00.000Z", to: "2026-10-19T12:00:00.000Z", gapMs: 600_000 });
  await appendEvent(h, boot("2026-10-19T13:00:00.000Z", 11));
  await appendEvent(h, { t: "2026-10-19T13:10:00.000Z", kind: "asleep", from: "2026-10-19T13:05:00.000Z", to: "2026-10-19T13:10:00.000Z", gapMs: 300_000 });
  const s = await deskStatus({ home: h, bootedAt, enabled: true, now: () => bootedAt + 3_600_000, pid: 11, version: "v" });
  assert.equal(s.ok, true); assert.equal(s.pid, 11); assert.equal(s.version, "v");
  assert.equal(s.bootedAt, "2026-10-19T13:00:00.000Z"); assert.equal(s.uptimeMs, 3_600_000);
  assert.deepEqual(s.desk, { enabled: true, dir: deskDir(h) });
  assert.deepEqual(s.asleep.map((g) => g.gapMs), [300_000], "the gap before this boot is not this run's");
  assert.equal(s.runs.length, 1);
});

test("GET /data/desk/status is fenced and reports desk.enabled", async () => {
  const h = await home(); const rec = recorder();
  registerDeskRoutes(rec, { home: h, bootedAt: Date.now(), enabled: false });
  assert.deepEqual(rec.paths(), ["/data/desk/status", "/data/desk/pause"]);
  const ok = JSON.parse(await rec.call("/data/desk/status")) as { status: number; body: { ok: boolean; desk: { enabled: boolean } } };
  assert.equal(ok.status, 200); assert.equal(ok.body.ok, true); assert.equal(ok.body.desk.enabled, false);
  const forged = JSON.parse(await rec.call("/data/desk/status", { host: "evil.example.com" })) as { status: number; body: { ok: boolean; error: string } };
  assert.equal(forged.status, 403); assert.deepEqual(forged.body, { ok: false, error: "forbidden" });
});

test("installDesk: enabled writes boot and shutdown; disabled writes nothing and still answers", async () => {
  const on = await home(); const timer = fakeTimer();
  const desk = installDesk(recorder(), { home: on, enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval } });
  await desk.ready;
  await desk.dispose(0);
  await desk.dispose(0);
  const { events } = await readEvents(on);
  assert.deepEqual(events.map((e) => e.kind), ["boot", "shutdown"], "dispose is idempotent");
  assert.equal((events[1] as { code: number }).code, 0); assert.ok(timer.cleared);
  const off = await home(); const rec = recorder();
  const quiet = installDesk(rec, { home: off, enabled: false });
  await quiet.ready; await quiet.dispose(0);
  assert.deepEqual(await readEvents(off), { events: [], skipped: 0 });
  assert.deepEqual(rec.paths(), [
    "/data/desk/status", "/data/desk/pause", "/data/desk/feed", "/data/desk/media",
    "/data/desk/routines", "/data/desk/routines/switch", "/data/desk/routines/test", "/data/desk/routines/delete",
    "/data/desk/routines/confirm", "/data/desk/routines/dismiss",
    "/data/desk/follows", "/data/desk/follows/confirm", "/data/desk/follows/dismiss", "/data/desk/follows/remove",
  ], "every route whatever enabled says: the switch is the home's, not this face's");
  assert.equal((JSON.parse(await rec.call("/data/desk/feed")) as { status: number }).status, 200, "a desk that is off still reads its Feed");
  assert.equal((await rec.raw("/data/desk/media/" + "0".repeat(32))).status, 404, "a desk that is off has its picture store: an unknown id is a 404");
  assert.equal(quiet.routines, undefined, "a desk that is off starts no routines' clock");
  const read = JSON.parse(await rec.call("/data/desk/routines")) as { status: number; body: { ok: boolean; load: { ok: boolean }; routines: unknown[]; queued: unknown[] } };
  assert.equal(read.status, 200, "and still reads its routines, from the store alone");
  assert.deepEqual([read.body.ok, read.body.load.ok, read.body.routines, read.body.queued], [true, true, [], []]);
  assert.deepEqual(JSON.parse(await rec.call("/data/desk/routines/test", { method: "POST", json: { id: "r-00000000" } })),
    { status: 409, body: { ok: false, error: "paused" } }, "nothing runs while the desk is off");
});

test("an unreadable ledger still answers 200: no gaps, no runs, and ledgerError names the code", async () => {
  const h = await home(); const rec = recorder();
  await mkdir(join(deskDir(h), "events.jsonl"), { recursive: true }); // a directory where the ledger should be: EISDIR
  registerDeskRoutes(rec, { home: h, bootedAt: Date.now(), enabled: true });
  const got = JSON.parse(await rec.call("/data/desk/status")) as { status: number; body: { ok: boolean; asleep: unknown[]; runs: unknown[]; ledgerError?: string } };
  assert.equal(got.status, 200); assert.equal(got.body.ok, true);
  assert.deepEqual(got.body.asleep, []); assert.deepEqual(got.body.runs, []);
  assert.equal(got.body.ledgerError, "EISDIR");
  const fine = await deskStatus({ home: await home(), bootedAt: Date.now(), enabled: true });
  assert.equal(Object.hasOwn(fine, "ledgerError"), false, "absent when the ledger reads");
});

/* P1: the desk's other files, the OFF switch, the desk's records and what the status makes of them. */

test("appendRecord writes any file under the desk's directory as the ledger is written: 0600, a torn line kept to itself, rotated under its record's t", async () => {
  const h = await home();
  const file = join(deskDir(h), "telegram.jsonl");
  await appendRecord(h, "telegram.jsonl", { t: "2026-10-20T13:00:00.000Z", kind: "sent", parts: 1, chars: 5 });
  assert.equal(((await stat(file)).mode & 0o777), 0o600);
  await writeFile(file, `{"t":"2026-10-20T13:01:00.000Z","kind":"se`, { flag: "a" }); // a write cut short
  await appendRecord(h, "telegram.jsonl", { t: "2026-10-20T13:02:00.000Z", kind: "queued", chars: 9 });
  assert.equal(await readFile(file, "utf8"), `{"t":"2026-10-20T13:00:00.000Z","kind":"sent","parts":1,"chars":5}\n`
    + `{"t":"2026-10-20T13:01:00.000Z","kind":"se\n{"t":"2026-10-20T13:02:00.000Z","kind":"queued","chars":9}\n`);
  await appendRecord(h, "telegram.jsonl", { t: "2026-10-20T14:00:00.000Z", kind: "conflict" }, { rotateBytes: 10 });
  assert.equal(await readFile(file, "utf8"), `{"t":"2026-10-20T14:00:00.000Z","kind":"conflict"}\n`);
  assert.deepEqual((await readdir(deskDir(h))).sort(), ["telegram.2026-10-20T14-00-00.000Z.jsonl", "telegram.jsonl"]);
  assert.deepEqual(await readEvents(h), { events: [], skipped: 0 }, "the events ledger is another file");
});

test("appendRecord rotates a record with no t under the time of the append, and logs a failure naming its file", async () => {
  const h = await home();
  await appendRecord(h, "notes.jsonl", { text: "a" });
  await appendRecord(h, "notes.jsonl", { text: "b" }, { rotateBytes: 1 });
  const names = await readdir(deskDir(h));
  assert.equal(names.length, 2, names.join(","));
  assert.ok(names.some((n) => /^notes\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z\.jsonl$/.test(n)), names.join(","));
  const blocked = await home();
  await writeFile(join(blocked, "face"), "a file where the directory should be");
  const lines: string[] = [];
  await appendRecord(blocked, "telegram.jsonl", { t: "2026-10-20T13:00:00.000Z", kind: "sent" }, { log: (l) => lines.push(l) });
  assert.deepEqual(lines, [`gravit-face: the desk ledger at ${join(deskDir(blocked), "telegram.jsonl")} could not be written: ENOTDIR`]);
});

test("appendRecord refuses a path for a file name with a TypeError, before anything is touched", async () => {
  const h = await home();
  for (const file of ["../escape.jsonl", "sub/notes.jsonl", join(h, "abs.jsonl"), "..", ".", ""]) {
    const lines: string[] = [];
    await assert.rejects(appendRecord(h, file, { t: "2026-10-20T13:00:00.000Z" }, { log: (l) => lines.push(l) }), TypeError, JSON.stringify(file));
    assert.deepEqual(lines, [], "a caller's mistake, not a ledger failure");
  }
  assert.deepEqual(await readdir(h), [], "not even the desk's directory was made");
});

test("the ledger reads back P1's kinds in order, and runsOf passes over them", async () => {
  const h = await home();
  const usage: TurnUsage = { uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4, routes: ["deepseek-official/deepseek-flash"] };
  const events: DeskEvent[] = [
    boot("2026-10-20T13:00:00.000Z", 11),
    { t: "2026-10-20T13:01:00.000Z", kind: "off-set", by: "telegram", until: "2026-10-20T15:01:00.000Z" },
    { t: "2026-10-20T13:02:00.000Z", kind: "off-cleared", by: "expiry" },
    { t: "2026-10-20T13:03:00.000Z", kind: "desk-session", sessionId: "session-a", reason: "created" },
    { t: "2026-10-20T13:04:00.000Z", kind: "desk-turn", sessionId: "session-a", source: "telegram", turn: 1, outcome: "ended", wallMs: 4_200, usage },
    { t: "2026-10-20T13:05:00.000Z", kind: "desk-refused", reason: "instruction chain", path: "GRAVIT.md" },
  ];
  for (const event of events) await appendEvent(h, event);
  assert.deepEqual(await readEvents(h), { events, skipped: 0 });
  assert.deepEqual(runsOf(events), [{ bootedAt: "2026-10-20T13:00:00.000Z", pid: 11, lost: false }]);
});

test("lastDeskSession is the sessionId of the last desk-session event", () => {
  assert.equal(lastDeskSession([]), undefined);
  assert.equal(lastDeskSession([boot("2026-10-20T13:00:00.000Z", 11)]), undefined);
  assert.equal(lastDeskSession([
    { t: "2026-10-20T13:00:00.000Z", kind: "desk-session", sessionId: "session-a", reason: "created" },
    { t: "2026-10-20T14:00:00.000Z", kind: "desk-session", sessionId: "session-b", reason: "new" },
    { t: "2026-10-20T14:05:00.000Z", kind: "desk-turn", sessionId: "session-b", source: "telegram", turn: 1, outcome: "ended", wallMs: 1 },
  ]), "session-b");
});

test("writeOff, readOffState and clearOff round-trip with ledger events", async () => {
  const h = await home(); const now = () => Date.parse("2026-10-20T18:00:00Z");
  const s = await writeOff(h, { by: "telegram", until: now() + 7_200_000 }, now);
  assert.deepEqual(s, { setAt: "2026-10-20T18:00:00.000Z", by: "telegram", until: "2026-10-20T20:00:00.000Z" });
  assert.equal(((await stat(join(deskDir(h), "OFF"))).mode & 0o777), 0o600);
  assert.deepEqual(await readOffState(h, now), { state: s, expired: false });
  assert.equal((await readOffState(h, () => now() + 7_200_001)).expired, true);
  assert.equal(await clearOff(h, "terminal"), true);
  assert.equal(await clearOff(h, "terminal"), false, "no file, no second event");
  assert.deepEqual((await readEvents(h)).events.map((e) => e.kind), ["off-set", "off-cleared"]);
});

test("a pause and a mute set from iMessage are by imessage, read back as written", async () => {
  const h = await home(); const now = () => Date.parse("2026-10-20T18:00:00Z");
  const off = await writeOff(h, { by: "imessage", until: now() + 7_200_000 }, now);
  assert.equal(off.by, "imessage");
  assert.deepEqual(await readOffState(h, now), { state: off, expired: false }, "imessage is one of OFF's setters");
  const mute = await writeMute(h, { by: "imessage", until: now() + 3_600_000 }, now);
  assert.equal(mute.by, "imessage");
  assert.deepEqual((await readEvents(h)).events.map((e) => [e.kind, (e as { by?: unknown }).by]), [["off-set", "imessage"], ["mute-set", "imessage"]]);
});

test("a pause and a mute set from Slack are by slack, read back as written", async () => {
  const h = await home(); const now = () => Date.parse("2026-10-20T18:00:00Z");
  const off = await writeOff(h, { by: "slack", until: now() + 7_200_000 }, now);
  assert.deepEqual(off, { setAt: "2026-10-20T18:00:00.000Z", by: "slack", until: "2026-10-20T20:00:00.000Z" });
  assert.deepEqual(await readOffState(h, now), { state: off, expired: false }, "slack is one of OFF's setters");
  const mute = await writeMute(h, { by: "slack", until: now() + 3_600_000 }, now);
  assert.deepEqual(await readMuteState(h, now), { state: mute, expired: false }, "and one of MUTE's");
  assert.deepEqual((await readEvents(h)).events.map((e) => [e.kind, (e as { by?: unknown }).by]), [["off-set", "slack"], ["mute-set", "slack"]]);
  /* a setter neither switch knows is still no state: the file is read as a terminal's */
  await writeFile(join(deskDir(h), OFF_FILE), JSON.stringify({ setAt: "2026-10-20T18:00:00.000Z", by: "matrix" }));
  assert.equal((await readOffState(h, now)).state?.by, "terminal");
});

test("OFF holds the state as JSON and the events carry it; a pause without until never expires; at until it has", async () => {
  const h = await home(); const now = () => Date.parse("2026-10-20T18:00:00Z");
  assert.deepEqual(await readOffState(h, now), { expired: false }, "no switch: not paused");
  const timed = await writeOff(h, { by: "page", until: now() + 60_000 }, now);
  assert.deepEqual(JSON.parse(await readFile(join(deskDir(h), OFF_FILE), "utf8")), timed);
  assert.equal((await readOffState(h, () => now() + 59_999)).expired, false);
  assert.equal((await readOffState(h, () => now() + 60_000)).expired, true, "at until the pause is over");
  const open = await writeOff(h, { by: "terminal" }, () => now() + 1_000);
  assert.deepEqual(open, { setAt: "2026-10-20T18:00:01.000Z", by: "terminal" }, "no until key at all");
  assert.deepEqual(await readOffState(h, () => now() + 365 * 86_400_000), { state: open, expired: false }, "the second write replaced the first");
  assert.equal(await clearOff(h, "terminal", () => now() + 2_000), true);
  assert.deepEqual(await readOffState(h, now), { expired: false });
  assert.deepEqual((await readEvents(h)).events, [
    { t: "2026-10-20T18:00:00.000Z", kind: "off-set", by: "page", until: "2026-10-20T18:01:00.000Z" },
    { t: "2026-10-20T18:00:01.000Z", kind: "off-set", by: "terminal" },
    { t: "2026-10-20T18:00:02.000Z", kind: "off-cleared", by: "terminal" },
  ]);
});

/** 14:00 ET on 2026-10-20, and the clock `ms` after it. */
const AT = Date.parse("2026-10-20T18:00:00Z");
const after = (ms: number) => (): number => AT + ms;

/** The OFF file's text under the home `h`. */
const offText = (h: string): Promise<string> => readFile(join(deskDir(h), OFF_FILE), "utf8");

test("a phone or page pause never shortens one in force: nothing is written or recorded, and the pause that stands is returned", async () => {
  const open = await home();
  const terminal = await writeOff(open, { by: "terminal" }, after(0));
  const before = await offText(open);
  assert.deepEqual(await writeOff(open, { by: "telegram", until: AT + 1_000 + 60_000 }, after(1_000)), terminal, "an open-ended pause survives a phone /pause 1m");
  assert.equal(await offText(open), before, "the file is as it was");
  assert.deepEqual(await readOffState(open, after(3_600_000)), { state: terminal, expired: false }, "and the minute passing lifts nothing");
  assert.deepEqual((await readEvents(open)).events.map((e) => e.kind), ["off-set"], "no event for a file left alone");

  const twoHours = await home();
  const held = await writeOff(twoHours, { by: "terminal", until: AT + 7_200_000 }, after(0));
  assert.deepEqual(await writeOff(twoHours, { by: "page", until: AT + 60_000 }, after(0)), held, "a 2 h pause survives a page 1 m pause");
  assert.deepEqual(await writeOff(twoHours, { by: "telegram", until: AT + 7_200_000 }, after(0)), held, "and an equal one changes nothing");
  assert.deepEqual((await readOffState(twoHours, after(0))).state, held);
  assert.equal((await readEvents(twoHours)).events.length, 1);

  const touched = await home();
  await mkdir(deskDir(touched), { recursive: true });
  await writeFile(join(deskDir(touched), OFF_FILE), "");
  const asRead = (await readOffState(touched)).state;
  assert.deepEqual(await writeOff(touched, { by: "telegram", until: AT + 60_000 }, after(0)), asRead, "a touched OFF is an open-ended pause");
  assert.equal(await offText(touched), "");
});

test("a phone or page pause that outlasts the one in force replaces it: a later until, or no end at all", async () => {
  const h = await home();
  await writeOff(h, { by: "page", until: AT + 3_600_000 }, after(0));
  const longer = await writeOff(h, { by: "telegram", until: AT + 1_000 + 10_800_000 }, after(1_000));
  assert.deepEqual(longer, { setAt: "2026-10-20T18:00:01.000Z", by: "telegram", until: "2026-10-20T21:00:01.000Z" }, "a 1 h pause extended by a phone 3 h pause");
  assert.deepEqual((await readOffState(h, after(7_200_000))).state, longer, "still in force when the hour has gone");
  const open = await writeOff(h, { by: "page" }, after(2_000));
  assert.deepEqual(open, { setAt: "2026-10-20T18:00:02.000Z", by: "page" }, "an open-ended pause outlasts any timed one");
  assert.deepEqual((await readEvents(h)).events.map((e) => [e.kind, (e as { by?: string }).by]), [["off-set", "page"], ["off-set", "telegram"], ["off-set", "page"]]);
});

test("the terminal's pause replaces any pause, and an expired one is replaced from anywhere as though there were none", async () => {
  const h = await home();
  await writeOff(h, { by: "telegram" }, after(0));
  const short = await writeOff(h, { by: "terminal", until: AT + 60_000 }, after(0));
  assert.deepEqual(short, { setAt: "2026-10-20T18:00:00.000Z", by: "terminal", until: "2026-10-20T18:01:00.000Z" }, "the terminal replaces an open-ended pause with a 1 m one");
  assert.equal((await readOffState(h, after(60_000))).expired, true, "which then ends on time");
  const fresh = await writeOff(h, { by: "page", until: AT + 120_000 + 60_000 }, after(120_000));
  assert.deepEqual(fresh, { setAt: "2026-10-20T18:02:00.000Z", by: "page", until: "2026-10-20T18:03:00.000Z" }, "an expired pause is replaced as if absent");
  assert.deepEqual((await readOffState(h, after(120_000))).state, fresh);
  assert.equal((await readEvents(h)).events.length, 3);
});

test("clearOff by expiry reads OFF again under the lock: a fresh or open-ended pause stays, an expired one goes", async () => {
  const h = await home();
  const fresh = await writeOff(h, { by: "telegram", until: AT + 60_000 }, after(0));
  assert.equal(await clearOff(h, "expiry", after(0)), false, "a pause written since the caller found one expired");
  assert.deepEqual(await readOffState(h, after(0)), { state: fresh, expired: false }, "is left as it is");
  assert.equal(await clearOff(h, "expiry", after(60_000)), true);
  assert.deepEqual(await readOffState(h), { expired: false });
  await writeOff(h, { by: "terminal" }, after(0));
  assert.equal(await clearOff(h, "expiry", after(365 * 86_400_000)), false, "an open-ended pause never expires");
  assert.deepEqual((await readEvents(h)).events.map((e) => [e.kind, (e as { by?: string }).by]),
    [["off-set", "telegram"], ["off-cleared", "expiry"], ["off-set", "terminal"]]);
});

test("writeOff and clearOff wait for the switch's lock", async () => {
  const h = await home();
  await mkdir(deskDir(h), { recursive: true });
  const lock = join(deskDir(h), OFF_FILE);
  let writing: Promise<unknown> = Promise.resolve();
  await withFileLock(lock, async () => {
    writing = writeOff(h, { by: "terminal" });
    await new Promise((done) => setTimeout(done, 100));
    assert.deepEqual(await readOffState(h), { expired: false }, "nothing written while another holds the lock");
  });
  await writing;
  assert.equal((await readOffState(h)).state?.by, "terminal", "written once it was let go");
  let clearing: Promise<boolean> = Promise.resolve(false);
  await withFileLock(lock, async () => {
    clearing = clearOff(h, "terminal");
    await new Promise((done) => setTimeout(done, 100));
    assert.equal((await readOffState(h)).state?.by, "terminal", "nothing removed while another holds the lock");
  });
  assert.equal(await clearing, true);
  assert.deepEqual(await readOffState(h), { expired: false });
});

test("an unparseable OFF file still reads as paused", async () => {
  const h = await home();
  await mkdir(deskDir(h), { recursive: true });
  const file = join(deskDir(h), OFF_FILE);
  const mtime = new Date("2026-10-20T12:34:56.000Z");
  const later = () => Date.parse("2027-01-01T00:00:00Z");
  // "" is what `touch` leaves; the rest are not { setAt, by, until? }
  for (const text of ["junk", "", "null", "[]", "{}", `{"setAt":"2026-10-20T18:00:00.000Z","by":"phone"}`, `{"setAt":"later","by":"page"}`,
    `{"setAt":"2026-10-20T18:00:00.000Z","by":"page","until":"soon"}`, `{"setAt":"2026-10-20T18:00:00.000Z","by":"page","until":1}`]) {
    await writeFile(file, text);
    await utimes(file, mtime, mtime);
    assert.deepEqual(await readOffState(h, later), { state: { setAt: "2026-10-20T12:34:56.000Z", by: "terminal" }, expired: false }, JSON.stringify(text));
  }
  assert.equal(await clearOff(h, "terminal"), true, "resume clears it like any other");
  assert.deepEqual(await readOffState(h, later), { expired: false });
});

test("an OFF that is not a file still reads as paused and clearOff will not remove it; no desk directory is no switch", async () => {
  const h = await home();
  const dir = join(deskDir(h), OFF_FILE);
  await mkdir(dir, { recursive: true }); // the read fails with EISDIR
  const mtime = new Date("2026-10-20T12:34:56.000Z");
  await utimes(dir, mtime, mtime);
  assert.deepEqual(await readOffState(h), { state: { setAt: "2026-10-20T12:34:56.000Z", by: "terminal" }, expired: false });
  await assert.rejects(clearOff(h, "terminal"));
  assert.deepEqual(await readEvents(h), { events: [], skipped: 0 }, "no off-cleared for a switch still there");
  const blocked = await home();
  await writeFile(join(blocked, "face"), "a file where the directory should be"); // ENOTDIR: no switch can be there
  assert.deepEqual(await readOffState(blocked), { expired: false });
  assert.equal(await clearOff(blocked, "terminal"), false);
});

test("a link to nothing at OFF still reads as paused, at the link's own time, and resume removes the link", async () => {
  const h = await home();
  await mkdir(deskDir(h), { recursive: true });
  const link = join(deskDir(h), OFF_FILE);
  await symlink(join(h, "nowhere"), link);
  const mtime = new Date("2026-10-20T12:34:56.000Z");
  await lutimes(link, mtime, mtime);
  assert.deepEqual(await readOffState(h), { state: { setAt: "2026-10-20T12:34:56.000Z", by: "terminal" }, expired: false });
  assert.equal(await clearOff(h, "expiry"), false, "it never expires");
  assert.equal(await clearOff(h, "terminal"), true);
  await assert.rejects(lstat(link), { code: "ENOENT" });
  await assert.rejects(stat(join(h, "nowhere")), { code: "ENOENT" }, "nothing was made where it pointed");
});

/* The Desk panel's Pause: `POST /data/desk/pause`, which pauses from the page and never resumes. */

/** Play one request at `path` and hand back `{ status, body }`. */
const play = async (rec: ReturnType<typeof recorder>, path: string, options: Parameters<ReturnType<typeof recorder>["call"]>[1] = {}) =>
  JSON.parse(await rec.call(path, options)) as { status: number; body: Record<string, any> };

test("POST /data/desk/pause writes OFF by page, for a duration or until a resume, and answers the pause in force", async () => {
  const h = await home(); const rec = recorder();
  let clock = AT;
  registerDeskRoutes(rec, { home: h, bootedAt: AT, enabled: true, now: () => clock });
  const timed = await play(rec, "/data/desk/pause", { method: "POST", json: { until: "2h" } });
  assert.deepEqual(timed, { status: 200, body: { ok: true, off: { setAt: "2026-10-20T18:00:00.000Z", by: "page", until: "2026-10-20T20:00:00.000Z" } } });
  assert.deepEqual(JSON.parse(await offText(h)), timed.body.off, "OFF holds what the route answered");
  assert.deepEqual((await readEvents(h)).events, [{ t: "2026-10-20T18:00:00.000Z", kind: "off-set", by: "page", until: "2026-10-20T20:00:00.000Z" }]);

  clock = AT + 60_000;
  const shorter = await play(rec, "/data/desk/pause", { method: "POST", json: { until: "30m" } });
  assert.deepEqual(shorter, { status: 200, body: { ok: true, off: timed.body.off } }, "a shorter page pause stands down: the answer is the pause that stands");
  assert.equal((await readEvents(h)).events.length, 1, "and nothing is recorded for it");

  const open = await play(rec, "/data/desk/pause", { method: "POST", json: {} });
  assert.deepEqual(open, { status: 200, body: { ok: true, off: { setAt: "2026-10-20T18:01:00.000Z", by: "page" } } }, "no until is a pause until a resume, which outlasts any timed one");
  const status = await play(rec, "/data/desk/status");
  assert.deepEqual(status.body.off, open.body.off, "the status route reads the same switch");
});

test("POST /data/desk/pause is fenced, POST-only and JSON-only, refuses an until that is no duration, and has no resume beside it", async () => {
  const h = await home(); const rec = recorder();
  registerDeskRoutes(rec, { home: h, bootedAt: AT, enabled: true, now: after(0) });
  assert.deepEqual(rec.paths(), ["/data/desk/status", "/data/desk/pause"], "a pause route and no resume route: only a terminal resumes");
  assert.deepEqual(await play(rec, "/data/desk/pause", { method: "POST", json: { until: "2h" }, host: "evil.example.com" }), { status: 403, body: { ok: false, error: "forbidden" } });
  assert.deepEqual(await play(rec, "/data/desk/pause", { method: "POST", json: {}, headers: { origin: "http://evil.example.com" } }), { status: 403, body: { ok: false, error: "forbidden" } }, "a cross-site page posting to loopback");
  assert.equal((await play(rec, "/data/desk/pause", { method: "GET" })).status, 405);
  assert.equal((await play(rec, "/data/desk/pause", { method: "POST", body: '{"until":"2h"}', headers: { "content-type": "text/plain" } })).status, 415);
  for (const until of ["soon", "", "0m", "2 h", "1.5h", "2H", 30, null, false, ["2h"], { h: 2 }]) {
    assert.deepEqual(await play(rec, "/data/desk/pause", { method: "POST", json: { until } }),
      { status: 400, body: { ok: false, error: "until must look like 30m, 2h or 1d" } }, JSON.stringify(until));
  }
  assert.deepEqual(await readOffState(h), { expired: false }, "nothing refused wrote OFF");
  assert.deepEqual(await readEvents(h), { events: [], skipped: 0 }, "nor recorded a pause");
});

test("a pause the face cannot write is a 500 with a fixed message - never a pause reported", async () => {
  const h = await home(); const rec = recorder();
  await writeFile(join(h, "face"), "a file where the desk's directory should be");
  registerDeskRoutes(rec, { home: h, bootedAt: AT, enabled: true, now: after(0) });
  assert.deepEqual(await play(rec, "/data/desk/pause", { method: "POST", json: { until: "30m" } }), { status: 500, body: { ok: false, error: "request failed" } });
});

test("parseDuration", () => {
  assert.equal(parseDuration("30m"), 1_800_000); assert.equal(parseDuration("2h"), 7_200_000); assert.equal(parseDuration("1d"), 86_400_000);
  for (const bad of ["", "2", "2x", "-1h", "1.5h", " 2h", "0m"]) assert.equal(parseDuration(bad), undefined, bad);
});

test("parseDuration refuses every zero, every other spelling and anything past 36,500 days", () => {
  for (const bad of ["0h", "0d", "00m", "2h ", "2H", "+2h", "2hm", "h", "1e3m", "2 h", "36501d", "876001h", "99999999d", "99999999999999999999d"]) {
    assert.equal(parseDuration(bad), undefined, bad);
  }
  assert.equal(parseDuration("90m"), 5_400_000);
  assert.equal(parseDuration("010m"), 600_000, "a leading zero is still a digit");
  assert.equal(parseDuration("36500d"), 36_500 * 86_400_000, "a hundred years is the longest");
  assert.ok(new Date(Date.now() + (parseDuration("36500d") ?? 0)).getTime() > 0, "and its end is a time");
});

test("deskTime dates a time on another New York date than now's, and only then", () => {
  const now = new Date("2026-10-21T03:30:00Z"); // 23:30 ET on the 20th
  assert.equal(deskTime(new Date("2026-10-20T04:00:00Z"), now), "00:00 ET", "the 20th's first minute");
  assert.equal(deskTime(new Date("2026-10-21T03:59:00Z"), now), "23:59 ET", "its last, though UTC says the 21st");
  assert.equal(deskTime(new Date("2026-10-21T04:00:00Z"), now), "2026-10-21 00:00 ET", "the 21st");
  assert.equal(deskTime(new Date("2026-10-20T03:59:00Z"), now), "2026-10-19 23:59 ET", "the 19th");
});

test("deskStatus reports off, the desk session and today's desk turns", async () => {
  const h = await home();
  const now = () => Date.parse("2026-10-20T18:00:00Z"); // 14:00 ET: the ET day began at 04:00 UTC
  const usage = (uncachedInputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number): TurnUsage =>
    ({ uncachedInputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, routes: ["deepseek-official/deepseek-flash"] });
  const turn = (t: string, sessionId: string, n: number, u?: TurnUsage): DeskEvent =>
    ({ t, kind: "desk-turn", sessionId, source: "telegram", turn: n, outcome: "ended", wallMs: 1_000, ...(u === undefined ? {} : { usage: u }) });
  await appendEvent(h, { t: "2026-10-19T20:00:00.000Z", kind: "desk-session", sessionId: "session-a", reason: "created" });
  await appendEvent(h, turn("2026-10-20T03:59:59.999Z", "session-a", 1, usage(7, 7, 7, 7))); // 23:59 ET on the 19th: yesterday
  await appendEvent(h, turn("2026-10-20T04:00:00.000Z", "session-a", 2, usage(100, 10, 1000, 0)));
  await appendEvent(h, { t: "2026-10-20T17:00:00.000Z", kind: "desk-session", sessionId: "session-b", reason: "new" });
  await appendEvent(h, turn("2026-10-20T17:30:00.000Z", "session-b", 1, usage(50, 5, 0, 0)));
  const off = await writeOff(h, { by: "page", until: now() + 3_600_000 }, now);
  const s = await deskStatus({ home: h, bootedAt: now() - 60_000, enabled: true, now, phone: () => ({ configured: true, polling: true, networks: [], queued: 1, strangers: 2 }) });
  assert.equal(s.deskSession, "session-b");
  assert.deepEqual(s.turnsToday, { count: 2, usage: { uncachedInputTokens: 150, outputTokens: 15, cacheReadTokens: 1000, cacheWriteTokens: 0 } });
  assert.deepEqual(s.off, off);
  assert.deepEqual(s.phone, { configured: true, polling: true, networks: [], queued: 1, strangers: 2 });

  await appendEvent(h, turn("2026-10-20T18:30:00.000Z", "session-b", 2)); // a turn may end with no usage
  const later = await deskStatus({ home: h, bootedAt: now() - 60_000, enabled: true, now: () => now() + 3_600_000 });
  assert.deepEqual(later.turnsToday, { count: 3, usage: { uncachedInputTokens: 150, outputTokens: 15, cacheReadTokens: 1000, cacheWriteTokens: 0 } },
    "it counts and adds nothing");
  assert.equal(Object.hasOwn(later, "off"), false, "a pause past its until is not in force");
  assert.equal(Object.hasOwn(later, "phone"), false, "no provider, no field");

  const empty = await deskStatus({ home: await home(), bootedAt: now(), enabled: true, now });
  assert.deepEqual(empty.turnsToday, { count: 0, usage: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } });
  for (const key of ["off", "deskSession", "phone", "ledgerError"]) assert.equal(Object.hasOwn(empty, key), false, key);
});

test("phoneSentRecorder writes one phone-sent line per text the account took, its what the sender's or, with none, its kind's", async () => {
  const h = await home();
  let at = Date.parse("2026-11-07T15:00:00.000Z");
  const record = phoneSentRecorder(h, { now: () => at });
  record({ kind: "alert", what: "alert", queued: false });
  at += 1_000;
  record({ kind: "chat", what: "answer", queued: true });
  record({ kind: "card", queued: false });
  record({ kind: "chat", queued: false });
  record({ kind: "brief", queued: false });
  await record.settled();
  assert.deepEqual((await readEvents(h)).events, [
    { t: "2026-11-07T15:00:00.000Z", kind: "phone-sent", what: "alert", as: "alert" },
    { t: "2026-11-07T15:00:01.000Z", kind: "phone-sent", what: "answer", as: "chat", queued: true },
    { t: "2026-11-07T15:00:01.000Z", kind: "phone-sent", what: "card", as: "card" },
    { t: "2026-11-07T15:00:01.000Z", kind: "phone-sent", what: "other", as: "chat" },
    { t: "2026-11-07T15:00:01.000Z", kind: "phone-sent", what: "firing", as: "brief" },
  ]);
});

test("deskStatus counts what reached the phone today by what, none from yesterday; deskStatusLines says it under the phone line", async () => {
  const h = await home();
  const now = () => Date.parse("2026-11-07T21:00:00Z"); // 16:00 ET: the ET day began at 05:00 UTC (EST)
  const sent = (t: string, what: string, as: string, queued?: true): DeskEvent => ({ t, kind: "phone-sent", what, as, ...(queued ? { queued } : {}) } as DeskEvent);
  await appendEvent(h, sent("2026-11-07T04:59:59.999Z", "alert", "alert")); // 23:59 ET on the 6th
  for (const [what, as] of [["alert", "alert"], ["alert", "urgent"], ["check", "alert"], ["line", "alert"], ["lessons", "alert"], ["notice", "alert"],
    ["firing", "brief"], ["card", "card"], ["answer", "chat"], ["answer", "chat"], ["report", "chat"], ["other", "chat"]] as const) {
    await appendEvent(h, sent("2026-11-07T15:00:00.000Z", what, as));
  }
  await appendEvent(h, sent("2026-11-07T15:01:00.000Z", "alert", "alert", true));
  await appendEvent(h, sent("2026-11-07T15:02:00.000Z", "lost-in-a-later-face", "alert"));
  const s = await deskStatus({ home: h, bootedAt: now() - 60_000, enabled: true, now, phone: () => ({ configured: true, polling: true, networks: [], queued: 0, strangers: 0 }) });
  assert.deepEqual(s.phoneToday, {
    date: "2026-11-07", total: 14, queued: 1,
    by: { alert: 3, check: 1, line: 1, lessons: 1, notice: 1, firing: 1, card: 1, answer: 2, report: 1, other: 2 },
  }, "a what this face does not know counts as other");
  const phoneLines = (status: DeskStatus): string[] => deskStatusLines(status, new Date(now())).filter((l) => l.startsWith("phone"));
  assert.deepEqual(phoneLines(s), [
    "phone: nothing connected (Account › Identity)",
    "phone today: 14 sent (1 still queued) - 3 alerts, 1 check, 1 lost/cut/restart line, 1 lessons note, 1 watch notice, 1 firing, 1 card notice, 2 answers, 1 task report, 2 other",
  ]);
  const empty = await deskStatus({ home: await home(), bootedAt: now(), enabled: true, now, phone: () => ({ configured: true, polling: true, networks: [], queued: 0, strangers: 0 }) });
  assert.deepEqual(empty.phoneToday, { date: "2026-11-07", total: 0, queued: 0, by: { alert: 0, check: 0, line: 0, lessons: 0, notice: 0, firing: 0, card: 0, answer: 0, report: 0, other: 0 } });
  assert.deepEqual(phoneLines(empty), ["phone: nothing connected (Account › Identity)", "phone today: none sent"]);
  const noBridge = await deskStatus({ home: await home(), bootedAt: now(), enabled: true, now });
  assert.deepEqual(phoneLines(noBridge), [], "no phone and nothing sent: no line");
});

test("deliverAs tags a sender's sends with its what, unless the send names its own", async () => {
  const got: DeliverOpts[] = [];
  const deliver = deliverAs("alert", async (_text, opts) => { got.push(opts); return { sent: ["x:1"] }; });
  await deliver("an alert", { kind: "alert" });
  await deliver("a lessons note", { kind: "alert", replyTo: "telegram:1", what: "lessons" });
  assert.deepEqual(got, [{ kind: "alert", what: "alert" }, { kind: "alert", replyTo: "telegram:1", what: "lessons" }]);
});

test("deskStatus lists today's desk-fetch lines newest first, at most 50, none from yesterday", async () => {
  const h = await home();
  const now = () => Date.parse("2026-11-07T21:00:00Z"); // 16:00 ET: the ET day began at 05:00 UTC (EST)
  const fetch = (t: string, url: string, sessionId = "desk-1"): DeskEvent => ({ t, kind: "desk-fetch", sessionId, url });
  await appendEvent(h, fetch("2026-11-07T04:59:59.999Z", "https://example.com/yesterday")); // 23:59 ET on the 6th
  for (let i = 0; i < 52; i++) {
    await appendEvent(h, fetch(new Date(Date.parse("2026-11-07T05:00:00.000Z") + i * 60_000).toISOString(), `https://example.com/${i}`, i === 51 ? "unknown" : "desk-1"));
  }
  await appendEvent(h, { t: "2026-11-07T20:00:00.000Z", kind: "desk-session", sessionId: "desk-2", reason: "new" });
  const s = await deskStatus({ home: h, bootedAt: now() - 60_000, enabled: true, now });
  assert.equal(s.fetchesToday?.length, 50, "at most 50");
  assert.deepEqual(s.fetchesToday?.[0], { t: "2026-11-07T05:51:00.000Z", sessionId: "unknown", url: "https://example.com/51" }, "newest first");
  assert.deepEqual(s.fetchesToday?.at(-1), { t: "2026-11-07T05:02:00.000Z", sessionId: "desk-1", url: "https://example.com/2" }, "the oldest two of today's fall off");
  assert.ok(!s.fetchesToday?.some((f) => f.url.endsWith("/yesterday")), "none from yesterday");

  const empty = await deskStatus({ home: await home(), bootedAt: now(), enabled: true, now });
  assert.deepEqual(empty.fetchesToday, [], "no fetch today: an empty list");
});

test("deskStatus still answers when the desk's directory cannot be read: ledgerError names it, and there is no off", async () => {
  const h = join(await home(), "x".repeat(300)); // a name past NAME_MAX: every read under it fails ENAMETOOLONG
  const s = await deskStatus({ home: h, bootedAt: Date.now(), enabled: true });
  assert.equal(s.ok, true);
  assert.equal(s.ledgerError, "ENAMETOOLONG");
  assert.equal(Object.hasOwn(s, "off"), false);
  await assert.rejects(readOffState(h), { code: "ENAMETOOLONG" }, "readOffState itself says it cannot tell");
});

/* P1: the desk conversation installDesk creates (src/desk-conversation.ts). Its repository root - the desk
 * session runs in <root>/desk/journal - sits under tests/tmp/, inside the repository, as the fence's fixtures do. */

const TMP = join(dirname(fileURLToPath(import.meta.url)), "tmp", `desk-${process.pid}`);
afterAll(() => rm(TMP, { recursive: true, force: true }));

/** A desk agent whose status the test sets, recording its cancels. */
class FakeAgent implements AgentLike {
  status: "idle" | "running" = "idle";
  readonly cancels: unknown[][] = [];
  readonly followups: unknown[] = [];
  readonly session: SessionLike;
  constructor(readonly id: string) {
    this.session = { id, header: {}, seq: 0, snapshotEvents: () => [], append: () => undefined };
  }
  followup(message: unknown): void { this.followups.push(message); }
  cancel(...args: unknown[]): void { this.cancels.push(args); }
}

/** A booted root as the desk conversation reads it. Its bus's disposer notes what the ledger held when the
 * conversation let go of it; `gate`, when set, holds every create until it opens. */
function conversationRoot(ledger: () => string) {
  const agents: FakeAgent[] = [];
  const stored = new Map<string, string>();
  const listeners = new Set<unknown>();
  const letGo: string[] = [];
  const state: { gate?: Promise<void>; creates: number } = { creates: 0 };
  const ctx: DeskConversationCtxLike = {
    agents: {
      get: (id) => agents.find((agent) => agent.id === id),
      create: async (options) => {
        state.creates += 1;
        await state.gate;
        const agent = new FakeAgent(options.sessionId);
        await options.setup({}, agent);
        agents.push(agent);
        return { agent, dispose: async () => {} };
      },
      resume: async (options) => { throw new Error(`no ${options.resumeSessionId} here`); },
    },
    agentPresets: { mount: async (_agentCtx, id) => ({ id }) },
    permissionPresets: { set: (session, name) => { stored.set(session.id, name); }, current: (session) => stored.get(session.id) ?? "read-only" },
    on: (name, listener) => {
      if (String(name) !== "session/event") return () => {}; // the conversation's agent/inbox/claimed: no bus here
      listeners.add(listener);
      return () => {
        const file = ledger();
        letGo.push(existsSync(file) ? readFileSync(file, "utf8") : "");
        listeners.delete(listener);
      };
    },
  };
  return { ctx, agents, listeners, letGo, state };
}

async function until(what: string, ok: () => boolean): Promise<void> {
  const limit = Date.now() + 5_000;
  while (!ok()) {
    if (Date.now() > limit) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 2));
  }
}

test("installDesk creates the desk conversation only when enabled with root, route, sessionCtx and installModelSelection, and disposes it before the shutdown", async () => {
  const made: string[] = [];
  const own = async (): Promise<string> => {
    const h = await home();
    made.push(h);
    return h;
  };
  try {
    let ledger = "";
    const fake = conversationRoot(() => ledger);
    const full = {
      root: join(TMP, "repo"),
      route: { provider: "stub", model: "echo" },
      sessionCtx: fake.ctx,
      installModelSelection: () => () => {},
    };
    const quiet = installDesk(recorder(), { home: await own(), enabled: false, ...full });
    assert.equal(quiet.conversation, undefined, "a disabled desk creates none");
    await quiet.dispose(0);
    for (const [left, partial] of [
      ["root", { ...full, root: undefined }],
      ["route", { ...full, route: undefined }],
      ["sessionCtx", { ...full, sessionCtx: undefined }],
      ["installModelSelection", { ...full, installModelSelection: undefined }],
    ] as const) {
      const timer = fakeTimer();
      const desk = installDesk(recorder(), { home: await own(), enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval }, ...partial });
      assert.equal(desk.conversation, undefined, `none without ${left}`);
      await desk.dispose(0);
    }
    assert.equal(fake.agents.length, 0);

    const h = await own();
    ledger = join(deskDir(h), "events.jsonl");
    const timer = fakeTimer();
    const desk = installDesk(recorder(), { home: h, enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval }, ...full });
    assert.notEqual(desk.conversation, undefined);
    await until("the conversation's start, which installDesk does not await", () => fake.listeners.size === 1);
    assert.equal(fake.agents.length, 1);
    const agent = fake.agents[0];
    assert.deepEqual(desk.conversation?.current(), { sessionId: agent.id, running: false });

    agent.status = "running";
    await desk.dispose(0);
    await desk.dispose(0);
    assert.deepEqual(agent.cancels, [[{ kind: "hook", reason: "shutdown" }]], "the running desk turn is cancelled once");
    assert.equal(fake.listeners.size, 0);
    assert.equal(fake.letGo.length, 1);
    assert.doesNotMatch(fake.letGo[0], /"kind":"shutdown"/, "the conversation was let go before the shutdown was written");
    const kinds = (await readEvents(h)).events.map((e) => e.kind);
    assert.deepEqual([kinds.slice(0, 2).sort(), kinds.slice(2)], [["boot", "desk-session"], ["shutdown"]]);
  } finally {
    await Promise.all(made.map((h) => rm(h, { recursive: true, force: true })));
  }
});

test("installDesk's dispose lets a start still ensuring finish first, so its desk-session lands before the shutdown", async () => {
  const h = await home();
  try {
    const fake = conversationRoot(() => join(deskDir(h), "events.jsonl"));
    let open: () => void = () => {};
    fake.state.gate = new Promise((done) => { open = done; });
    const timer = fakeTimer();
    const desk = installDesk(recorder(), {
      home: h, enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
      root: join(TMP, "repo-race"), route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {},
    });
    await until("the start's create under way", () => fake.state.creates === 1);
    const disposing = desk.dispose(0);
    await new Promise((done) => setTimeout(done, 50));
    open();
    await disposing;
    assert.deepEqual((await readEvents(h)).events.map((e) => e.kind), ["boot", "desk-session", "shutdown"]);
    assert.equal(fake.listeners.size, 0, "a start that finished after dispose began supervises nothing");
  } finally {
    await rm(h, { recursive: true, force: true });
  }
});

/* installDesk's deadline seam (tests/phone-smoke.test.ts cuts a parked card at 1,500 ms through it): the
 * conversation it creates times every desk turn by `deskDeadlineMs`, and by its own five minutes without it. */
test("installDesk's deskDeadlineMs is every desk turn's deadline; without it a turn is timed by the conversation's five minutes", async () => {
  const made: string[] = [];
  /* Disposed in `finally` too: a failure would otherwise leave a supervisor's five-minute timer holding the process. */
  const desks: { dispose(code: number): Promise<void> }[] = [];
  const realSetTimeout = globalThis.setTimeout;
  try {
    /** A desk on the fake root, its conversation started, with the bus, the agent and what reached the outlet. */
    const deskWith = async (label: string, deskDeadlineMs: number | undefined) => {
      const h = join(TMP, `deadline-${label}`);
      await mkdir(h, { recursive: true });
      made.push(h);
      const fake = conversationRoot(() => "");
      const timer = fakeTimer();
      const desk = installDesk(recorder(), {
        home: h, enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
        root: join(TMP, `repo-deadline-${label}`), route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {},
        ...(deskDeadlineMs === undefined ? {} : { deskDeadlineMs }),
      });
      desks.push(desk);
      await until(`the ${label} conversation's start`, () => fake.listeners.size === 1);
      const agent = fake.agents[0];
      const sent: string[] = [];
      desk.conversation?.setOutlet({ send: async (text) => { sent.push(text); return { sent: ["telegram:1"] }; } });
      /** One event of the desk session on the root bus, as the supervisor hears it. */
      const emit = (type: string, data: Record<string, unknown>): void => {
        for (const listener of fake.listeners) (listener as (session: { id: string }, event: EventLike) => void)({ id: agent.id }, { type, seq: 0, data });
      };
      return { h, desk, agent, sent, emit };
    };

    const cut = await deskWith("seam", 40);
    cut.emit("turn/start", { turn: 1 });
    cut.emit("user/message", { turn: 1, source: { kind: "telegram" } });
    await until("the 40 ms deadline's cancel", () => cut.agent.cancels.length === 1);
    assert.deepEqual(cut.agent.cancels, [[{ kind: "hook", reason: "desk deadline" }, { keepInbox: true }]], "the seam's deadline cut the turn");
    cut.emit("turn/end", { turn: 1, reason: { kind: "aborted" } });
    await until("the timed-out line at the outlet", () => cut.sent.length === 1);
    assert.deepEqual(cut.sent, ["timed out after 0.04 s; a card or a long tool was pending"], "the line names the seam's deadline");
    assert.deepEqual((await readEvents(cut.h)).events.filter((e) => e.kind === "desk-turn").map((e) => (e as { outcome?: unknown }).outcome), ["timed-out"]);
    await cut.desk.dispose(0);

    const plain = await deskWith("default", undefined);
    const armed: unknown[] = [];
    /* The supervisor arms a turn's timer inside the bus listener, synchronously, on the global timers
     * installDesk's clock calls: the delay it asks for is the deadline in force. */
    globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
      armed.push(ms);
      return realSetTimeout(fn, ms, ...rest);
    }) as unknown as typeof setTimeout;
    try {
      plain.emit("turn/start", { turn: 1 });
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    assert.deepEqual(armed, [300_000], "with no seam the deadline is the conversation's five minutes");
    plain.emit("user/message", { turn: 1, source: { kind: "telegram" } });
    plain.emit("turn/end", { turn: 1, reason: { kind: "completed" } });
    await until("the default turn's record", () => existsSync(join(deskDir(plain.h), "events.jsonl"))
      && readFileSync(join(deskDir(plain.h), "events.jsonl"), "utf8").includes(`"kind":"desk-turn"`));
    assert.deepEqual(plain.agent.cancels, [], "a turn that ended inside five minutes is never cut");
    await plain.desk.dispose(0);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    await Promise.all(desks.map((desk) => desk.dispose(0)));
    await Promise.all(made.map((h) => rm(h, { recursive: true, force: true })));
  }
});

/* P1: the desk's lines as the terminal and the phone read them, and the phone bridge (src/phone-bridge.ts),
 * which installDesk loads on first use. */

test("deskStatusLines: the desk line, then the pause and the phone lines, a time on another New York date carrying it", () => {
  const now = new Date("2026-10-20T18:30:00Z"); // 14:30 ET
  const base: DeskStatus = {
    ok: true, pid: 7, version: "v", bootedAt: "2026-10-20T17:00:00.000Z", uptimeMs: 90 * 60_000 + 59_999, desk: { enabled: true, dir: "/d" },
    asleep: [], runs: [], turnsToday: { count: 0, usage: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } },
  };
  assert.deepEqual(deskStatusLines(base, now), ["up 1h 30m since 2026-10-20T17:00:00.000Z · desk on"], "neither line without its field");
  assert.deepEqual(deskStatusLines({ ...base, desk: { enabled: false, dir: "/d" } }, now), ["up 1h 30m since 2026-10-20T17:00:00.000Z · desk off (FACE_DESK=0)"]);
  const polled: PhoneStatus = { configured: true, polling: true, lastPollAt: "2026-10-20T18:29:00.000Z", networks: [{ network: "telegram", polling: true }], queued: 1, strangers: 2 };
  assert.deepEqual(deskStatusLines({ ...base, off: { setAt: "2026-10-20T18:00:00.000Z", by: "telegram", until: "2026-10-20T20:00:00.000Z" }, phone: polled }, now).slice(1), [
    "desk: paused since 14:00 ET by telegram until 16:00 ET (npm run desk -- resume)",
    "phone: telegram polling, last poll 14:29 ET, 1 queued, 2 strangers",
  ]);
  assert.deepEqual(deskStatusLines({ ...base, off: { setAt: "2026-10-19T18:00:00.000Z", by: "page", until: "2026-10-21T18:00:00.000Z" },
    phone: { ...polled, lastPollAt: "2026-10-20T03:59:00.000Z" } }, now).slice(1), [
    "desk: paused since 2026-10-19 14:00 ET by page until 2026-10-21 14:00 ET (npm run desk -- resume)",
    "phone: telegram polling, last poll 2026-10-19 23:59 ET, 1 queued, 2 strangers",
  ], "every time, the last poll's too: 03:59 UTC on the 20th is still the 19th in New York");
});

test("phoneLine: none, nothing connected, each network, and an account that does not answer", () => {
  const NOW = new Date("2026-10-20T18:30:00Z");
  const AT = "2026-10-20T18:03:00.000Z"; // 14:03 ET
  assert.equal(phoneLine({ configured: true, polling: true, lastPollAt: AT, networks: [{ network: "telegram", polling: true }], queued: 0, strangers: 2 }, NOW),
    "phone: telegram polling, last poll 14:03 ET, 0 queued, 2 strangers");
  assert.equal(phoneLine({ configured: true, polling: true, networks: [], queued: 0, strangers: 0 }, NOW), "phone: nothing connected (Account › Identity)");
  assert.equal(phoneLine({ configured: false, polling: false, networks: [], queued: 0, strangers: 0 }, NOW), "phone: none (the account's half is off)");
  const failing = { since: AT, reason: "ECONNREFUSED" };
  assert.equal(phoneLine({ configured: true, polling: true, accountFailing: failing, networks: [], queued: 0, strangers: 0 }, NOW),
    "phone: nothing connected (Account › Identity), the account has not answered since 14:03 ET: ECONNREFUSED");
  assert.equal(phoneLine({ configured: true, polling: true, lastPollAt: AT, accountFailing: failing, networks: [{ network: "telegram", polling: true }], queued: 3, strangers: 1 }, NOW),
    "phone: telegram polling, last poll 14:03 ET, 3 queued, 1 stranger, the account has not answered since 14:03 ET: ECONNREFUSED");
  assert.equal(phoneLine({ configured: true, polling: true, networks: [{ network: "telegram", polling: false, blocked: true }], queued: 0, strangers: 0 }, NOW),
    "phone: telegram blocked (403), not polling, no poll yet, 0 queued, 0 strangers", "a bot the operator blocked says so first");
  assert.equal(phoneLine({ configured: true, polling: true, lastPollAt: AT, networks: [{
    network: "telegram", polling: true, conflictAt: "2026-10-20T18:10:00.000Z", pollFailing: { since: "2026-10-20T18:11:00.000Z", reason: "HTTP 401 Unauthorized" },
  }], queued: 0, strangers: 0 }, NOW), "phone: telegram polling, last poll 14:03 ET, 0 queued, 0 strangers, telegram conflict at 14:10 ET, telegram poll failing since 14:11 ET: HTTP 401 Unauthorized");
});

/* The pause switch (scripts/desk.ts) and scripts/service.ts import desk.ts; neither runs a bridge, so
 * desk.ts names phone-bridge.ts statically for its types alone and loads it with a dynamic import. */
test("desk.ts loads the phone bridge on first use: its one static import of phone-bridge.ts is types", async () => {
  const source = await readFile(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "desk.ts"), "utf8");
  const statics = (source.match(/^import\b.*$/gm) ?? []).filter((line) => line.includes('"./phone-bridge.ts"') || line.includes('"./phone.ts"'));
  assert.equal(statics.length, 2);
  for (const line of statics) assert.match(line, /^import type /, `a value edge: ${line}`);
  assert.match(source, /import\("\.\/phone-bridge\.ts"\)/, "the module itself comes through a dynamic import");
  assert.doesNotMatch(source, /telegram\.ts/, "nothing names the retired bridge");
});

test("installDesk runs the phone bridge only with the desk on, a phone client and a conversation; the status is the bridge's; dispose ends it before the conversation", async () => {
  const made: string[] = [];
  const own = async (label: string): Promise<string> => {
    const h = join(TMP, `phone-${made.length}-${label}`);
    await mkdir(h, { recursive: true });
    made.push(h);
    return h;
  };
  /** A phone client whose inbox read holds until it is aborted, noting how many buses the conversation had let go of by then. */
  const client = (letGo: () => number) => {
    const state = { reads: 0, sends: 0, abortedAfter: [] as number[] };
    const phone: PhoneClient = {
      send: async () => { state.sends += 1; return { sent: [] }; },
      inbox: (_after, _wait, signal) => {
        state.reads += 1;
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => { state.abortedAfter.push(letGo()); reject(signal.reason); }, { once: true });
        });
      },
    };
    return { state, phone };
  };
  const phoneOf = async (rec: ReturnType<typeof recorder>): Promise<unknown> =>
    (JSON.parse(await rec.call("/data/desk/status")) as { body: DeskStatus }).body.phone;
  const watch = () => { const timer = fakeTimer(); return { setInterval: timer.setInterval, clearInterval: timer.clearInterval }; };
  const conversationDeps = (fake: ReturnType<typeof conversationRoot>, label: string) =>
    ({ root: join(TMP, `repo-phone-${label}`), route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {} });
  const idle = { configured: true, polling: false, networks: [], queued: 0, strangers: 0 };
  try {
    const plainRec = recorder();
    const plain = installDesk(plainRec, { home: await own("plain"), enabled: true, watch: watch(), ...conversationDeps(conversationRoot(() => ""), "plain") });
    assert.deepEqual(await phoneOf(plainRec), { ...idle, configured: false }, "no phone: the status says so");
    await plain.dispose(0);

    for (const [label, enabled, withConversation] of [["off", false, true], ["no conversation", true, false]] as const) {
      const quiet = client(() => 0);
      const rec = recorder();
      const desk = installDesk(rec, {
        home: await own(label), enabled, watch: watch(), phone: quiet.phone,
        ...(withConversation ? conversationDeps(conversationRoot(() => ""), label) : {}),
      });
      await new Promise((done) => setTimeout(done, 50));
      assert.deepEqual(quiet.state.reads, 0, `no bridge, no read (${label})`);
      assert.deepEqual(await phoneOf(rec), idle, `configured, not polling (${label})`);
      await desk.dispose(0);
    }

    const fake = conversationRoot(() => "");
    const live = client(() => fake.letGo.length);
    const rec = recorder();
    const desk = installDesk(rec, { home: await own("live"), enabled: true, watch: watch(), phone: live.phone, ...conversationDeps(fake, "live") });
    const order: string[] = [];
    const conversation = desk.conversation!;
    const setOutlet = conversation.setOutlet.bind(conversation);
    const start = conversation.start.bind(conversation);
    conversation.setOutlet = (outlet) => { order.push(outlet === undefined ? "outlet unset" : "outlet set"); setOutlet(outlet); };
    conversation.start = () => { order.push("start"); return start(); };
    await until("the bridge's first read, which installDesk does not await", () => live.state.reads === 1);
    await until("the conversation's start, which installDesk does not await", () => order.includes("start"));
    assert.deepEqual(order, ["outlet set", "start"], "installDesk starts the conversation after the bridge, never before");
    assert.deepEqual(await phoneOf(rec), { ...idle, polling: true }, "the status is the bridge's own");
    await until("the conversation's start", () => fake.listeners.size === 1);
    await desk.dispose(0);
    assert.deepEqual(live.state.abortedAfter, [0], "the read was aborted before the conversation let go of the bus");
    assert.equal(fake.letGo.length, 1, "and the conversation was disposed after it");
    assert.deepEqual(await phoneOf(rec), idle);
  } finally {
    await Promise.all(made.map((h) => rm(h, { recursive: true, force: true })));
  }
});

/* One-entry plan 3: the phone reaches gravit's one conversation once main.ts binds it; with FACE_ROUTER=0 the desk
 * session answers it as before. */

/** A phone client that hands over `texts` on its first read, then holds each read until it is aborted; and what was sent. */
function phoneWith(texts: string[]) {
  const state = { reads: 0, sends: [] as { kind: string; text: string; network?: string }[] };
  const phone: PhoneClient = {
    send: async (kind, text, opts) => { state.sends.push({ kind, text, ...(opts?.network === undefined ? {} : { network: opts.network }) }); return { sent: ["telegram:900"] }; },
    inbox: (after, _wait, signal) => {
      state.reads += 1;
      if (after === 0 && texts.length > 0) {
        const at = "2026-10-20T18:03:00.000Z";
        const messages = texts.map((text, i) => ({ id: i + 1, network: "telegram", messageId: `telegram:${i + 41}`, text, at }));
        return Promise.resolve({ messages, last: messages.length, status: { networks: [], queued: 0, strangers: 0 } });
      }
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => { reject(signal.reason); }, { once: true });
      });
    },
  };
  return { state, phone };
}

/** The conversation root with a session persistence, so a keyed post can be checked against the desk session's log. */
function persistedRoot() {
  const fake = conversationRoot(() => "");
  const ctx: DeskConversationCtxLike = {
    ...fake.ctx,
    agents: {
      ...fake.ctx.agents,
      /* a desk session, as a real one's header says: the next ensure keeps it */
      create: async (options) => {
        const made = await fake.ctx.agents.create(options);
        (made.agent.session as { header: SessionLike["header"] }).header = { agentPreset: DESK_PRESET, cwd: options.meta.cwd };
        return made;
      },
    },
    sessionPersistence: {
      open: async () => ({ read: async () => ({ events: [] }), [Symbol.asyncDispose]: async () => {} }),
      flush: async () => {},
    },
  };
  return { ...fake, ctx };
}

test("with the router bound the desk session is not created", async () => {
  const h = join(TMP, "routed");
  await mkdir(h, { recursive: true });
  try {
    const fake = persistedRoot();
    const { state, phone } = phoneWith(["how is NVDA?"]);
    const timer = fakeTimer();
    const desk = installDesk(recorder(), {
      home: h, enabled: true, router: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval }, phone,
      root: join(TMP, "repo-routed"), route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {},
    });
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(state.reads, 0, "the bridge waits for the router's bind");
    assert.equal(fake.state.creates, 0, "and the desk session is not opened meanwhile");
    const posts: unknown[] = [];
    /* the carry is asked for once the outlet is set: a line it delivers reaches the phone, not "no phone" */
    const carried: unknown[] = [];
    desk.bindRouter({
      post: async (input) => { posts.push(input); return { opened: true, sessionId: "conv-1" }; },
      stop: async () => false,
      carry: async () => { carried.push(await desk.conversation!.deliver("a carried answer", { kind: "chat", network: "telegram" })); },
      status: async () => ({ sessionId: "conv-1", running: 0, waiting: 0 }),
      note: () => {},
    });
    await until("the carry", () => carried.length === 1);
    assert.deepEqual(carried, [{ sent: ["telegram:900"] }], "the carry ran after the outlet was set");
    assert.deepEqual(state.sends, [{ kind: "chat", text: "a carried answer", network: "telegram" }]);
    await until("the text reaches the conversation", () => posts.length === 1);
    assert.equal((posts[0] as { text: string }).text, "how is NVDA?");
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(fake.state.creates, 0, "no desk session was created");
    assert.equal(fake.agents.length, 0);
    await desk.dispose(0);
    assert.deepEqual((await readEvents(h)).events.map((e) => e.kind), ["boot", "shutdown"], "no desk-session line");
  } finally {
    await rm(h, { recursive: true, force: true });
  }
});

test("with the router expected, the standing orders' clock loads before the bind", async () => {
  const h = join(TMP, "routed-schedule");
  await mkdir(h, { recursive: true });
  try {
    const fake = persistedRoot();
    const timer = fakeTimer();
    const desk = installDesk(recorder(), {
      home: h, enabled: true, router: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
      root: join(TMP, "repo-routed-schedule"), route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {},
      schedule: { calendar: fakeCalendar({}), tickMs: 86_400_000 },
    });
    const made = await Promise.race([desk.schedule, new Promise<"late">((done) => setTimeout(() => done("late"), 3_000))]);
    assert.notEqual(made, "late", "the clock does not wait for the router");
    assert.notEqual(made, undefined);
    desk.bindRouter(undefined);
    await desk.dispose(0);
  } finally {
    await rm(h, { recursive: true, force: true });
  }
});

test("quiesce stops reading the phone's inbox and keeps the outlet for the conversation's last answers", async () => {
  const h = join(TMP, "quiesce");
  await mkdir(h, { recursive: true });
  try {
    const fake = persistedRoot();
    const { state, phone } = phoneWith([]);
    const timer = fakeTimer();
    const desk = installDesk(recorder(), {
      home: h, enabled: true, router: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval }, phone,
      root: join(TMP, "repo-quiesce"), route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {},
    });
    desk.bindRouter({ post: async () => ({ opened: true, sessionId: "c" }), stop: async () => false, carry: async () => {}, status: async () => ({ running: 0, waiting: 0 }), note: () => {} });
    await until("the first read", () => state.reads === 1);
    await desk.quiesce();
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(state.reads, 1, "no read after quiesce");
    assert.deepEqual(await desk.conversation!.deliver("last answer", { kind: "chat", network: "telegram" }), { sent: ["telegram:900"] }, "the outlet stays");
    await desk.dispose(0);
  } finally {
    await rm(h, { recursive: true, force: true });
  }
});

test("with the router expected, a dispose before the bind opens no desk session and starts no bridge", async () => {
  const h = join(TMP, "routed-disposed");
  await mkdir(h, { recursive: true });
  try {
    const fake = persistedRoot();
    const { state, phone } = phoneWith(["too early"]);
    const timer = fakeTimer();
    const desk = installDesk(recorder(), {
      home: h, enabled: true, router: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval }, phone,
      root: join(TMP, "repo-routed-disposed"), route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {},
    });
    await desk.dispose(0);
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(state.reads, 0);
    assert.equal(fake.state.creates, 0);
  } finally {
    await rm(h, { recursive: true, force: true });
  }
});

test("with the router expected but not installed, the desk session answers the phone as before", async () => {
  const h = join(TMP, "routed-failed");
  await mkdir(h, { recursive: true });
  try {
    const fake = persistedRoot();
    const { phone } = phoneWith(["anyone there?"]);
    const timer = fakeTimer();
    const desk = installDesk(recorder(), {
      home: h, enabled: true, router: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval }, phone,
      root: join(TMP, "repo-routed-failed"), route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {},
    });
    desk.bindRouter(undefined);
    await until("the desk session's followup", () => fake.agents[0]?.followups.length === 1);
    await desk.dispose(0);
  } finally {
    await rm(h, { recursive: true, force: true });
  }
});

test("with the router off the desk session answers the phone as before", async () => {
  const h = join(TMP, "router-off");
  await mkdir(h, { recursive: true });
  try {
    const fake = persistedRoot();
    const { phone } = phoneWith(["anyone there?"]);
    const timer = fakeTimer();
    const desk = installDesk(recorder(), {
      home: h, enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval }, phone,
      root: join(TMP, "repo-router-off"), route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {},
    });
    await until("the desk session's followup", () => fake.agents[0]?.followups.length === 1);
    const sent = fake.agents[0]!.followups[0] as { id: string; content: { text: string }[]; source: unknown };
    assert.equal(sent.id, "telegram:41#1@2026-10-20T18:03:00.000Z");
    assert.match(sent.content.at(-1)!.text, /anyone there\?$/);
    assert.deepEqual(sent.source, { kind: "telegram", network: "telegram", messageId: "telegram:41" });
    assert.equal(fake.agents.length, 1, "one desk session");
    await desk.dispose(0);
    assert.ok((await readEvents(h)).events.some((e) => e.kind === "desk-session"));
  } finally {
    await rm(h, { recursive: true, force: true });
  }
});

/* The final review's M3: a bridge whose install throws is one line, and the conversation still starts - no unhandled
 * rejection (a process exit under installFailLoud), and dispose still settles. */
test("installDesk: a phone bridge that throws as it installs is one line, and the conversation starts all the same", async () => {
  const h = join(TMP, "phone-throws");
  await mkdir(h, { recursive: true });
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => { unhandled.push(reason); };
  process.on("unhandledRejection", onUnhandled);
  try {
    const fake = conversationRoot(() => "");
    const lines: string[] = [];
    const timer = fakeTimer();
    const phone = {
      send: async () => ({ sent: [] }),
      get inbox(): PhoneClient["inbox"] { throw new Error("the phone client cannot be read"); },
    } as PhoneClient;
    const desk = installDesk(recorder(), {
      home: h, enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval }, phone, log: (line) => { lines.push(line); },
      root: join(TMP, "repo-phone-throws"), route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {},
    });
    await until("the conversation's start", () => fake.listeners.size === 1);
    await new Promise((done) => setTimeout(done, 20));
    assert.deepEqual(unhandled, [], "no unhandled rejection");
    assert.deepEqual(lines.filter((l) => l.includes("phone bridge")), ["gravit-face: desk: the phone bridge could not be started: the phone client cannot be read"]);
    await desk.dispose(0);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    await rm(h, { recursive: true, force: true });
  }
});

/* P2: the day's token budget, the once-only append, any desk JSONL read back, and what the status carries of them. */

/** A desk turn recorded at `t`, opened by `source`, ending `outcome`, with its four buckets in the ledger's order. */
const tokenTurn = (t: string, source: string, u: [number, number, number, number], outcome: "ended" | "timed-out" | "cancelled" | "failed" = "ended"): DeskEvent => ({
  t, kind: "desk-turn", sessionId: "s", source, turn: 1, outcome, wallMs: 1,
  usage: { uncachedInputTokens: u[0], outputTokens: u[1], cacheReadTokens: u[2], cacheWriteTokens: u[3], routes: [] },
});
/** A day's budget spent: 2,013,402 tokens of 2,000,000. */
const SPENT: BudgetState = {
  dailyTokens: 2_000_000,
  used: { uncachedInputTokens: 13_402, outputTokens: 0, cacheReadTokens: 2_000_000, cacheWriteTokens: 0, total: 2_013_402 },
  spent: true,
};

test("budgetState sums the four buckets of today's desk turns, phone and schedule alike, from 00:00 ET", () => {
  const now = Date.parse("2026-11-27T17:00:00Z");   // 12:00 ET
  const turn = (t: string, source: string, u: [number, number, number, number]) => ({ t, kind: "desk-turn" as const, sessionId: "s", source, turn: 1,
    outcome: "ended" as const, wallMs: 1, usage: { uncachedInputTokens: u[0], outputTokens: u[1], cacheReadTokens: u[2], cacheWriteTokens: u[3], routes: [] } });
  const events = [turn("2026-11-27T04:59:00.000Z", "telegram", [999, 0, 0, 0]),   // 23:59 ET on the 26th
    turn("2026-11-27T05:03:00.000Z", "telegram", [1, 1, 1, 1]),                      // 00:03 ET: the new day
    turn("2026-11-27T15:00:00.000Z", "telegram", [100, 10, 1000, 5]), turn("2026-11-27T16:00:00.000Z", "schedule", [50, 5, 0, 0])];
  assert.deepEqual(budgetState(events, now), { used: { uncachedInputTokens: 151, outputTokens: 16, cacheReadTokens: 1001, cacheWriteTokens: 6, total: 1174 }, spent: false });
  assert.equal(budgetState(events, now, 1174).spent, true); assert.equal(budgetState(events, now, 1175).spent, false);
});

test("budgetState: a cancelled, failed or timed-out turn's tokens count; a turn without usage, any other event and a bucket that is no count add nothing", () => {
  const now = Date.parse("2026-11-27T17:00:00Z");
  const handWritten = { ...tokenTurn("2026-11-27T14:50:00.000Z", "telegram", [0, 0, 0, 0]),
    usage: { uncachedInputTokens: "7", outputTokens: -3, cacheReadTokens: null, routes: [] } } as unknown as DeskEvent; // the reader checks t and kind only
  const events: DeskEvent[] = [
    tokenTurn("2026-11-27T14:00:00.000Z", "telegram", [10, 1, 0, 0], "cancelled"),
    tokenTurn("2026-11-27T14:10:00.000Z", "schedule", [20, 2, 0, 0], "failed"),
    tokenTurn("2026-11-27T14:20:00.000Z", "alert", [30, 3, 0, 0], "timed-out"),
    { t: "2026-11-27T14:30:00.000Z", kind: "desk-turn", sessionId: "s", source: "telegram", turn: 2, outcome: "ended", wallMs: 1 },
    { t: "2026-11-27T14:40:00.000Z", kind: "budget-spent", date: "2026-11-27", used: 5_000_000, dailyTokens: 1 },
    handWritten,
  ];
  assert.deepEqual(budgetState(events, now, 66), {
    dailyTokens: 66, used: { uncachedInputTokens: 60, outputTokens: 6, cacheReadTokens: 0, cacheWriteTokens: 0, total: 66 }, spent: true,
  });
});

/* The news judge's cap is its own (spec 2026-12-04 §5.6): its calls never spend the day's budget, which the price
 * alerts' annotations live on, and the day's turns never spend its. */

/** One call of the news judge recorded at `t`, with the tokens it reported. */
const judged = (t: string, tokens: number): DeskEvent => ({ t, kind: "news-judge", items: 20, tokens, model: "deepseek-official/deepseek-v4-flash", outcome: "judged" });

test("news-judge lines count against the news budget, never the day's", () => {
  assert.equal(NEWS_TOKENS_DEFAULT, 5_000_000);
  assert.equal(NEWS_NARROW_SHARE, 0.8);
  const now = Date.parse("2026-11-27T17:00:00Z");   // 12:00 ET
  const events: DeskEvent[] = [
    judged("2026-11-27T04:59:00.000Z", 900_000),                                  // 23:59 ET on the 26th
    tokenTurn("2026-11-27T14:00:00.000Z", "telegram", [600, 400, 0, 0]),
    judged("2026-11-27T15:00:00.000Z", 3_000_000),
    { t: "2026-11-27T16:00:00.000Z", kind: "news-judge", items: 3, tokens: 1_500_000, model: "deepseek-official/deepseek-v4-flash", outcome: "malformed" },
  ];
  assert.equal(budgetState(events, now).used.total, 1_000, "the day's cap counts the desk turn alone");
  assert.deepEqual(newsBudgetState(events, now), { newsTokens: 5_000_000, used: 4_500_000, narrowed: true, spent: false });
  assert.deepEqual(newsBudgetState(events, now, 4_000_000), { newsTokens: 4_000_000, used: 4_500_000, narrowed: true, spent: true });
  assert.deepEqual(newsBudgetState(events, now, 4_500_000), { newsTokens: 4_500_000, used: 4_500_000, narrowed: true, spent: true }, "spent at 100%");
  assert.deepEqual(newsBudgetState(events, now, 5_625_000), { newsTokens: 5_625_000, used: 4_500_000, narrowed: true, spent: false }, "narrowed at 80%");
  assert.deepEqual(newsBudgetState(events, now, 5_625_005), { newsTokens: 5_625_005, used: 4_500_000, narrowed: false, spent: false }, "and not below it");
  assert.deepEqual(newsBudgetState([], now), { newsTokens: 5_000_000, used: 0, narrowed: false, spent: false });

  /* a count is a finite number above 0: anything else a hand-written line carries adds nothing */
  const handWritten = ["7", -3, 0, null, undefined].map((tokens) => ({ ...judged("2026-11-27T16:30:00.000Z", 1), tokens }) as unknown as DeskEvent);
  assert.equal(newsBudgetState([...handWritten, judged("2026-11-27T16:40:00.000Z", 2.5)], now).used, 2.5);

  /* 00:00 ET on a day the clocks change: EDT's midnight on 2026-11-01, EST's on 2026-03-08 */
  const fallBack = [judged("2026-11-01T03:59:00.000Z", 7), judged("2026-11-01T04:00:00.000Z", 11)];
  assert.equal(newsBudgetState(fallBack, Date.parse("2026-11-01T18:00:00Z")).used, 11);
  const springForward = [judged("2026-03-08T04:59:00.000Z", 7), judged("2026-03-08T05:00:00.000Z", 11)];
  assert.equal(newsBudgetState(springForward, Date.parse("2026-03-08T18:00:00Z")).used, 11);
});

test("readEvents keeps a news-judge line", async () => {
  const h = await home();
  const lines: DeskEvent[] = (["judged", "malformed", "failed", "timed-out"] as const).map((outcome, i) => ({
    t: `2026-11-27T15:0${i}:00.000Z`, kind: "news-judge", items: 20 - i, tokens: 41_230 + i, model: "deepseek-official/deepseek-v4-flash", outcome,
  }));
  for (const line of lines) await appendEvent(h, line);
  assert.deepEqual(await readEvents(h), { events: lines, skipped: 0 });
});

test("readNewsBudget fails open", async () => {
  const now = Date.parse("2026-11-27T17:00:00Z");
  const broken = await home();
  await mkdir(join(deskDir(broken), EVENTS_FILE), { recursive: true }); // a directory where the ledger should be: EISDIR
  assert.deepEqual(await readNewsBudget(broken, now), { newsTokens: 5_000_000, used: 0, narrowed: false, spent: false, error: "EISDIR" });
  assert.deepEqual(await readNewsBudget(broken, now, 1), { newsTokens: 1, used: 0, narrowed: false, spent: false, error: "EISDIR" }, "never spent, whatever the cap");
  const h = await home();
  assert.deepEqual(await readNewsBudget(h, now), { newsTokens: 5_000_000, used: 0, narrowed: false, spent: false }, "no ledger yet: nothing used");
  await appendEvent(h, judged("2026-11-27T15:00:00.000Z", 3_000_000));
  await appendEvent(h, judged("2026-11-27T16:00:00.000Z", 1_500_000));
  assert.deepEqual(await readNewsBudget(h, now, 4_000_000), { newsTokens: 4_000_000, used: 4_500_000, narrowed: true, spent: true });
});

/* The news briefs' cap is their own (spec 2026-12-04 §5.8, decision 29): a busy news day spends the briefs' cap, never
 * the day's, which the standing orders and the price alerts' annotations live on. */

/** The ledger of a news day at 12:00 ET on 2026-11-27: a price alert's annotation (1,000 tokens), two briefs today
 * (2,000,000 and 1,000,000, in mixed buckets) and one brief of yesterday 23:59 ET. */
const BRIEF_DAY_NOW = Date.parse("2026-11-27T17:00:00Z");
const BRIEF_DAY: DeskEvent[] = [
  tokenTurn("2026-11-27T04:59:00.000Z", NEWS_BRIEF_SOURCE, [900_000, 0, 0, 0]),                     // 23:59 ET on the 26th
  tokenTurn("2026-11-27T14:00:00.000Z", "alert", [600, 400, 0, 0]),
  tokenTurn("2026-11-27T15:00:00.000Z", NEWS_BRIEF_SOURCE, [1_200_000, 300_000, 400_000, 100_000]),
  tokenTurn("2026-11-27T16:00:00.000Z", NEWS_BRIEF_SOURCE, [500_000, 0, 500_000, 0], "timed-out"),
];

test("news-brief turns count against the briefs' cap, never the day's", () => {
  assert.equal(NEWS_BRIEF_SOURCE, "news-brief");
  assert.equal(NEWS_BRIEF_TOKENS_DEFAULT, 3_000_000);
  const now = BRIEF_DAY_NOW;
  assert.deepEqual(budgetState(BRIEF_DAY, now, 5_000),
    { dailyTokens: 5_000, used: { uncachedInputTokens: 600, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0, total: 1_000 }, spent: false },
    "the day's cap counts the alert's turn alone");
  assert.deepEqual(newsBriefBudgetState(BRIEF_DAY, now), { newsBriefTokens: 3_000_000, used: 3_000_000, spent: true }, "spent at the cap");
  assert.deepEqual(newsBriefBudgetState(BRIEF_DAY, now, 4_000_000), { newsBriefTokens: 4_000_000, used: 3_000_000, spent: false });
  assert.deepEqual(newsBriefBudgetState(BRIEF_DAY, now, 3_000_001), { newsBriefTokens: 3_000_001, used: 3_000_000, spent: false }, "and not below it");
  assert.deepEqual(newsBriefBudgetState([], now), { newsBriefTokens: 3_000_000, used: 0, spent: false });
  assert.equal(newsBudgetState(BRIEF_DAY, now).used, 0, "a brief's turn adds nothing to the news judge's cap either");

  /* the briefs' cap counts their turns alone: a news-judge line, any other source and a turn without usage add nothing */
  const others: DeskEvent[] = [
    ...BRIEF_DAY,
    { t: "2026-11-27T16:10:00.000Z", kind: "news-judge", items: 3, tokens: 50_000, model: "deepseek-official/deepseek-v4-flash", outcome: "judged" },
    tokenTurn("2026-11-27T16:20:00.000Z", "schedule", [7, 0, 0, 0]),
    { t: "2026-11-27T16:30:00.000Z", kind: "desk-turn", sessionId: "s", source: NEWS_BRIEF_SOURCE, turn: 1, outcome: "failed", wallMs: 1 },
    { ...tokenTurn("2026-11-27T16:40:00.000Z", NEWS_BRIEF_SOURCE, [0, 0, 0, 0]),
      usage: { uncachedInputTokens: "7", outputTokens: -3, cacheReadTokens: null, cacheWriteTokens: 2.5, routes: [] } } as unknown as DeskEvent,
  ];
  assert.equal(newsBriefBudgetState(others, now).used, 3_000_002.5);
  assert.equal(budgetState(others, now).used.total, 1_007, "the day's cap: the alert's turn and the firing's, no brief");

  /* 00:00 ET on a day the clocks change: EDT's midnight on 2026-11-01, EST's on 2026-03-08 */
  const fallBack = [tokenTurn("2026-11-01T03:59:00.000Z", NEWS_BRIEF_SOURCE, [7, 0, 0, 0]), tokenTurn("2026-11-01T04:00:00.000Z", NEWS_BRIEF_SOURCE, [11, 0, 0, 0])];
  assert.equal(newsBriefBudgetState(fallBack, Date.parse("2026-11-01T18:00:00Z")).used, 11);
  const springForward = [tokenTurn("2026-03-08T04:59:00.000Z", NEWS_BRIEF_SOURCE, [7, 0, 0, 0]), tokenTurn("2026-03-08T05:00:00.000Z", NEWS_BRIEF_SOURCE, [11, 0, 0, 0])];
  assert.equal(newsBriefBudgetState(springForward, Date.parse("2026-03-08T18:00:00Z")).used, 11);
});

test("deskStatus counts every turn today and budgets the day without the briefs", async () => {
  const h = await home();
  for (const e of BRIEF_DAY) await appendEvent(h, e);
  const now = () => BRIEF_DAY_NOW;
  const s = await deskStatus({ home: h, bootedAt: BRIEF_DAY_NOW - 60_000, enabled: true, now, dailyTokens: () => 5_000 });
  assert.equal(s.turnsToday.count, 3, "every turn of the day, the briefs among them");
  assert.deepEqual(s.turnsToday.usage, { uncachedInputTokens: 1_700_600, outputTokens: 300_400, cacheReadTokens: 900_000, cacheWriteTokens: 100_000 },
    "and every turn's tokens");
  assert.deepEqual(s.budget, { dailyTokens: 5_000, used: { uncachedInputTokens: 600, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0, total: 1_000 }, spent: false },
    "the day's budget leaves the briefs out");
  assert.equal(s.budget?.used.total, 1_000);
  assert.deepEqual(await readBudget(h, BRIEF_DAY_NOW, 5_000), s.budget, "readBudget, which refuses a firing or an annotation, reads the same sum");
});

test("readNewsBriefBudget fails open", async () => {
  const now = BRIEF_DAY_NOW;
  const broken = await home();
  await mkdir(join(deskDir(broken), EVENTS_FILE), { recursive: true }); // a directory where the ledger should be: EISDIR
  assert.deepEqual(await readNewsBriefBudget(broken, now), { newsBriefTokens: 3_000_000, used: 0, spent: false, error: "EISDIR" });
  assert.deepEqual(await readNewsBriefBudget(broken, now, 1), { newsBriefTokens: 1, used: 0, spent: false, error: "EISDIR" }, "never spent, whatever the cap");
  const h = await home();
  assert.deepEqual(await readNewsBriefBudget(h, now), { newsBriefTokens: 3_000_000, used: 0, spent: false }, "no ledger yet: nothing used");
  for (const e of BRIEF_DAY) await appendEvent(h, e);
  assert.deepEqual(await readNewsBriefBudget(h, now), { newsBriefTokens: 3_000_000, used: 3_000_000, spent: true });
  assert.deepEqual(await readNewsBriefBudget(h, now, 4_000_000), { newsBriefTokens: 4_000_000, used: 3_000_000, spent: false });
});

test("the brief cap's line, word for word", () => {
  assert.equal(newsBriefBudgetLine({ newsBriefTokens: 3_000_000, used: 3_012_000, spent: true }),
    "the news briefs' token budget for today is spent: 3,012,000 of 3,000,000 tokens since 00:00 ET. Briefs wait for midnight ET, or raise budget.newsBriefTokens in standing.yml and restart the face");
});

test("budgetPhoneLine: the fallback's refusal says the text was not taken and when the budget opens again", () => {
  assert.equal(budgetPhoneLine(SPENT),
    "the desk's token budget for today is spent: 2,013,402 of 2,000,000 tokens since 00:00 ET; your text was not taken. It opens again at 00:00 ET, or raise budget.dailyTokens in standing.yml");
});

test("budgetReplyLine: the budget line names standing orders and annotations", () => {
  assert.equal(budgetReplyLine(SPENT),
    "the desk's token budget for today is spent: 2,013,402 of 2,000,000 tokens since 00:00 ET. Standing orders and annotations wait for midnight ET, or raise budget.dailyTokens in standing.yml");
  assert.equal(budgetReplyLine({ used: SPENT.used, spent: false }),
    "the desk's token budget for today is spent: 2,013,402 tokens since 00:00 ET. Standing orders and annotations wait for midnight ET, or raise budget.dailyTokens in standing.yml",
    "a state with no cap names none");
});

test("appendRecordOnce appends a key once even when two callers race", async () => {   // Review Focus 4
  const h = await home();
  const rec = { t: "2026-11-27T17:30:10.000Z", kind: "started", key: "preclose:2026-11-27" };
  const same = (x: unknown) => (x as { kind?: string; key?: string }).kind === "started" && (x as { key?: string }).key === rec.key;
  assert.deepEqual((await Promise.all([appendRecordOnce(h, "firings.jsonl", rec, same), appendRecordOnce(h, "firings.jsonl", rec, same)])).sort(), ["appended", "duplicate"]);
  const file = join(deskDir(h), FIRINGS_FILE);
  assert.equal(FIRINGS_FILE, "firings.jsonl");
  assert.equal(await readFile(file, "utf8"), `${JSON.stringify(rec)}\n`, "the file holds one line");
  assert.equal(((await stat(file)).mode & 0o777), 0o600);

  /* A torn last line is skipped by the check, and stays a line of its own. */
  const torn = `{"t":"2026-11-30T17:30:05.000Z","kind":"started","key":"preclose:2026-11-3`;
  await writeFile(file, torn, { flag: "a" });
  const next = { t: "2026-11-30T17:30:10.000Z", kind: "started", key: "preclose:2026-11-30" };
  const nextSame = (x: unknown) => (x as { key?: unknown }).key === next.key;
  assert.equal(await appendRecordOnce(h, FIRINGS_FILE, next, nextSame), "appended");
  assert.equal(await appendRecordOnce(h, FIRINGS_FILE, next, nextSame), "duplicate");
  assert.deepEqual((await readFile(file, "utf8")).split("\n"), [JSON.stringify(rec), torn, JSON.stringify(next), ""]);

  /* The check is handed every line that is a JSON object, in order, and nothing else. */
  await writeFile(file, `null\n7\n"text"\n[1]\n`, { flag: "a" });
  const handed: unknown[] = [];
  const noted = { t: "2026-12-01T17:30:10.000Z", kind: "noted" };
  assert.equal(await appendRecordOnce(h, FIRINGS_FILE, noted, (x) => { handed.push(x); return false; }), "appended");
  assert.deepEqual(handed, [rec, next]);

  /* The check reads the whole file before any rotation: a duplicate in a file past rotateBytes is found and nothing moves;
   * a new record rotates the file, which then opens with what carry hands on. */
  const big = await home();
  await appendRecord(big, FIRINGS_FILE, rec);
  assert.equal(await appendRecordOnce(big, FIRINGS_FILE, rec, same, { rotateBytes: 10 }), "duplicate");
  assert.deepEqual(await readdir(deskDir(big)), [FIRINGS_FILE], "nothing moved");
  assert.equal(await appendRecordOnce(big, FIRINGS_FILE, next, nextSame, { rotateBytes: 10, carry: () => ['{"carried":true}'] }), "appended");
  assert.deepEqual((await readdir(deskDir(big))).sort(), ["firings.2026-11-30T17-30-10.000Z.jsonl", FIRINGS_FILE]);
  assert.equal(await readFile(join(deskDir(big), FIRINGS_FILE), "utf8"), `{"carried":true}\n${JSON.stringify(next)}\n`);

  /* A failure is one line and "failed" - never a rejection, a check that throws included; a path for a name is the caller's TypeError. */
  const blocked = await home();
  await mkdir(join(deskDir(blocked), FIRINGS_FILE), { recursive: true }); // a directory where firings.jsonl should be
  const lines: string[] = [];
  assert.equal(await appendRecordOnce(blocked, FIRINGS_FILE, rec, same, { log: (l) => lines.push(l) }), "failed");
  assert.deepEqual(lines, [`gravit-face: the desk ledger at ${join(deskDir(blocked), FIRINGS_FILE)} could not be written: EISDIR`]);
  const thrown: string[] = [];
  assert.equal(await appendRecordOnce(h, FIRINGS_FILE, rec, () => { throw new Error("a broken check"); }, { log: (l) => thrown.push(l) }), "failed");
  assert.deepEqual(thrown, [`gravit-face: the desk ledger at ${file} could not be written: a broken check`]);
  await assert.rejects(appendRecordOnce(h, "../firings.jsonl", rec, same), TypeError);
});

test("noteBudgetSpent appends one budget-spent per ET date", async () => {
  const h = await home();
  const at = Date.parse("2026-11-27T17:30:10.000Z");
  const noted = (t: string, date: string): DeskEvent => ({ t, kind: "budget-spent", date, used: 2_013_402, dailyTokens: 2_000_000 });
  assert.equal(await noteBudgetSpent(h, at, SPENT), true);
  assert.equal(await noteBudgetSpent(h, at + 3_600_000, SPENT), false, "the same ET date");
  assert.equal(await noteBudgetSpent(h, Date.parse("2026-11-28T04:59:59.999Z"), SPENT), false, "23:59 ET is still the 27th");
  assert.equal(await noteBudgetSpent(h, Date.parse("2026-11-28T05:00:00.000Z"), SPENT), true, "00:00 ET opens the 28th");
  assert.deepEqual(await readEvents(h), { events: [noted("2026-11-27T17:30:10.000Z", "2026-11-27"), noted("2026-11-28T05:00:00.000Z", "2026-11-28")], skipped: 0 });

  const raced = await home();
  assert.deepEqual((await Promise.all([noteBudgetSpent(raced, at, SPENT), noteBudgetSpent(raced, at, SPENT)])).sort(), [false, true], "two faces at once: one notes it");
  assert.equal(await noteBudgetSpent(raced, Date.parse("2026-11-30T17:30:10.000Z"), { ...SPENT, spent: false }), false, "a budget that is not spent notes nothing");
  assert.equal((await readEvents(raced)).events.length, 1);

  /* events.jsonl is the ledger: a rotation the note makes carries the desk conversation on. */
  const rotating = await home();
  const session = { t: "2026-11-27T13:00:00.000Z", kind: "desk-session", sessionId: "session-a", reason: "created" } as const;
  await appendEvent(rotating, session);
  assert.equal(await noteBudgetSpent(rotating, at, SPENT, { rotateBytes: 10 }), true);
  assert.deepEqual((await readEvents(rotating)).events, [session, noted("2026-11-27T17:30:10.000Z", "2026-11-27")]);

  /* A ledger that cannot be written is one line, and true: nothing says the day has heard it already. */
  const blocked = await home();
  await writeFile(join(blocked, "face"), "a file where the directory should be");
  const lines: string[] = [];
  assert.equal(await noteBudgetSpent(blocked, at, SPENT, { log: (l) => lines.push(l) }), true);
  assert.deepEqual(lines, [`gravit-face: the desk ledger at ${join(deskDir(blocked), EVENTS_FILE)} could not be written: ENOTDIR`]);
});

test("readRecords reads any desk JSONL through a guard; events.jsonl takes the three new kinds", async () => {
  const h = await home();
  type Started = { t: string; kind: "started"; key: string };
  const isStarted = (x: unknown): x is Started => (x as { kind?: unknown }).kind === "started" && typeof (x as { key?: unknown }).key === "string";
  assert.deepEqual(await readRecords(h, FIRINGS_FILE, isStarted), { records: [], skipped: 0 }, "no file holds nothing");
  const a: Started = { t: "2026-11-27T17:30:10.000Z", kind: "started", key: "preclose:2026-11-27" };
  const b: Started = { t: "2026-11-30T17:30:10.000Z", kind: "started", key: "preclose:2026-11-30" };
  await appendRecord(h, FIRINGS_FILE, a);
  await appendRecord(h, FIRINGS_FILE, { t: "2026-11-27T17:36:00.000Z", kind: "finished", key: a.key });
  await writeFile(join(deskDir(h), FIRINGS_FILE), `null\n{"t":"2026-11-28T17:30:10.000Z","kind":"sta`, { flag: "a" });
  await appendRecord(h, FIRINGS_FILE, b);
  assert.deepEqual(await readRecords(h, FIRINGS_FILE, isStarted), { records: [a, b], skipped: 3 },
    "what the guard refuses, a line that is no object and the torn line: each skipped and counted, the guard never handed a non-object");

  const fresh: DeskEvent[] = [
    { t: "2026-11-27T17:00:00.000Z", kind: "standing-error", errors: ["orders[0] (preclose): not armed: npm run desk -- arm desk --id preclose"] },
    { t: "2026-11-27T17:00:30.000Z", kind: "calendar-error", date: "2026-11-27", clock: "fake clock", error: "the clock is down" },
    { t: "2026-11-27T17:30:10.000Z", kind: "budget-spent", date: "2026-11-27", used: 2_013_402, dailyTokens: 2_000_000 },
  ];
  const ledger = await home();
  for (const event of fresh) await appendEvent(ledger, event);
  assert.deepEqual(await readEvents(ledger), { events: fresh, skipped: 0 });

  const broken = await home();
  await mkdir(join(deskDir(broken), FIRINGS_FILE), { recursive: true });
  await assert.rejects(readRecords(broken, FIRINGS_FILE, isStarted), { code: "EISDIR" }, "an unreadable file never reads as an empty one");
  await assert.rejects(readRecords(h, "../events.jsonl", isStarted), TypeError);
  await assert.rejects(readRecords(h, "", isStarted), TypeError);
});

test("deskStatus carries the budget and passes the standing provider through", async () => {
  const h = await home();
  const now = () => Date.parse("2026-11-27T17:00:00Z"); // 12:00 ET
  await appendEvent(h, tokenTurn("2026-11-27T04:59:00.000Z", "telegram", [999, 0, 0, 0])); // 23:59 ET on the 26th
  await appendEvent(h, tokenTurn("2026-11-27T15:00:00.000Z", "telegram", [100, 10, 1000, 5]));
  await appendEvent(h, tokenTurn("2026-11-27T16:00:00.000Z", "schedule", [50, 5, 0, 0], "cancelled"));
  const used = { uncachedInputTokens: 150, outputTokens: 15, cacheReadTokens: 1000, cacheWriteTokens: 5, total: 1170 };
  const standing: StandingStatus = {
    file: { path: join(deskDir(h), "standing.yml"), state: "loaded", loadedAt: "2026-11-27T16:59:30.000Z" },
    calendar: { clock: "fake clock", state: "ok", today: { date: "2026-11-27", open: "2026-11-27T14:30:00.000Z", close: "2026-11-27T18:00:00.000Z", early: true } },
    orders: [], queued: [], recent: [],
  };
  let asked = 0;
  const s = await deskStatus({ home: h, bootedAt: now() - 60_000, enabled: true, now, dailyTokens: () => { asked += 1; return 1_000; }, standing: () => standing });
  assert.deepEqual(s.budget, { dailyTokens: 1_000, used, spent: true });
  assert.equal(asked, 1, "the cap is read once a call");
  assert.deepEqual(s.standing, standing);
  assert.deepEqual(s.turnsToday, { count: 2, usage: { uncachedInputTokens: 150, outputTokens: 15, cacheReadTokens: 1000, cacheWriteTokens: 5 } }, "the turns the budget counts");

  const none = await deskStatus({ home: h, bootedAt: now() - 60_000, enabled: true, now, dailyTokens: () => undefined, standing: () => undefined });
  assert.deepEqual(none.budget, { used, spent: false }, "no cap: never spent, and no dailyTokens key");
  assert.equal(Object.hasOwn(none, "standing"), false, "no standing orders read yet: no key");
  assert.deepEqual((await deskStatus({ home: h, bootedAt: now(), enabled: true, now })).budget, { used, spent: false }, "always set, providers or none");
  const rec = recorder();
  registerDeskRoutes(rec, { home: h, bootedAt: now(), enabled: true, now, dailyTokens: () => 2_000, standing: () => standing });
  const routed = JSON.parse(await rec.call("/data/desk/status")) as { body: DeskStatus };
  assert.deepEqual([routed.body.budget, routed.body.standing], [{ dailyTokens: 2_000, used, spent: false }, standing], "the route carries both");

  /* An unreadable ledger is zeros and not spent, its code in error: in the status and from readBudget alike. */
  const broken = await home();
  await mkdir(join(deskDir(broken), EVENTS_FILE), { recursive: true });
  const zeros = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, total: 0 };
  assert.deepEqual((await deskStatus({ home: broken, bootedAt: now(), enabled: true, now, dailyTokens: () => 1_000 })).budget,
    { dailyTokens: 1_000, used: zeros, spent: false, error: "EISDIR" });
  assert.deepEqual(await readBudget(broken, now(), 1_000), { dailyTokens: 1_000, used: zeros, spent: false, error: "EISDIR" });
  assert.deepEqual(await readBudget(h, now(), 1_170), { dailyTokens: 1_170, used, spent: true });
  assert.deepEqual(await readBudget(h, now()), { used, spent: false });
  assert.deepEqual(await readBudget(await home(), now(), 1), { dailyTokens: 1, used: zeros, spent: false }, "no ledger yet: nothing used");
});

test("deskStatus carries news when the watch gives it; with no provider, or one that has none yet, no news key", async () => {
  const h = await home();
  const now = () => Date.parse("2026-11-27T17:00:00Z");
  const news: NewsStatus = {
    rule: true, marketWide: false, brief: true, bus: "ok", sources: [{ id: "cls", state: "ok" }], perSymbolLeftOut: 0, queued: { names: 0, market: 0 },
    names: [{ key: "NVDA", label: "NVDA", from: "rules", matchedBy: ["NVDA", "英伟达"], noChineseName: false }],
  };
  let asked = 0;
  const s = await deskStatus({ home: h, bootedAt: now() - 60_000, enabled: true, now, news: () => { asked += 1; return news; } });
  assert.deepEqual(s.news, news);
  assert.equal(asked, 1, "read once a call");
  const none = await deskStatus({ home: h, bootedAt: now() - 60_000, enabled: true, now });
  assert.equal(Object.hasOwn(none, "news"), false, "no provider: no key");
  const unmade = await deskStatus({ home: h, bootedAt: now() - 60_000, enabled: true, now, news: () => undefined });
  assert.equal(Object.hasOwn(unmade, "news"), false, "no news step yet: no key");
  const rec = recorder();
  registerDeskRoutes(rec, { home: h, bootedAt: now(), enabled: true, now, news: () => news });
  const routed = JSON.parse(await rec.call("/data/desk/status")) as { body: DeskStatus };
  assert.deepEqual(routed.body.news, news, "the route carries it");
});

/* The pause switch (scripts/desk.ts) imports desk.ts, and standing.ts brings js-yaml: desk.ts names it for its types alone. */
test("desk.ts names standing.ts for its types alone", async () => {
  const source = await readFile(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "desk.ts"), "utf8");
  const statics = (source.match(/^import\b.*$/gm) ?? []).filter((line) => line.includes('"./standing.ts"'));
  assert.equal(statics.length, 1);
  assert.match(statics[0], /^import type /, `a value edge: ${statics[0]}`);
});

/* P2: the standing orders and the day's budget as the terminal's `status` and the phone's /status print them. */

test("standingLines names a changed, gone or unreadable levels.yml, an A-share order's market and the A-share calendar's failure", () => {
  const now = new Date("2026-11-30T12:00:00Z"); // 07:00 ET
  type Order = StandingStatus["orders"][number];
  const report: Order = {
    id: "demo-report", dir: "strategies/demo", market: "us", file: "STANDING.md", at: "open-90m", producer: "builtin:report", wake: true, enabled: true,
    expires: "2026-12-31", expired: false, hash: "ok", levelsHash: "ok", nextAnchor: "2026-11-30T13:00:00.000Z",
  };
  const calendar: StandingStatus["calendar"] = { clock: "fake clock", state: "ok" };
  const base: StandingStatus = { file: { path: "/h/face/desk/standing.yml", state: "loaded" }, calendar, orders: [report], queued: [], recent: [] };
  const one = (fields: Partial<Order>, s: Partial<StandingStatus> = {}): string[] => standingLines({ ...base, ...s, orders: [{ ...report, ...fields }] }, now);
  assert.deepEqual(one({}), ["standing demo-report: open-90m, next 08:00 ET"]);
  assert.deepEqual(one({ levelsHash: "changed" }), ["standing demo-report: strategies/demo/levels.yml changed since arming (npm run desk -- rearm demo-report)"]);
  assert.deepEqual(one({ levelsHash: "missing" }), ["standing demo-report: strategies/demo/levels.yml is gone since arming (npm run desk -- rearm demo-report)"]);
  assert.deepEqual(one({ levelsHash: "unreadable" }), ["standing demo-report: strategies/demo/levels.yml cannot be read"]);
  assert.deepEqual(one({ levelsHash: "unknown" }), ["standing demo-report: open-90m, next 08:00 ET"], "a pin not yet checked claims nothing");
  assert.deepEqual(one({ hash: "changed", levelsHash: "changed" }),
    ["standing demo-report: strategies/demo/STANDING.md changed since arming (npm run desk -- rearm demo-report)"], "the text's pin before the levels'");

  const cn: StandingStatus["calendar"] = { clock: "fake XSHG", state: "failed", error: "the fake calendar has no 2026-12-01" };
  assert.deepEqual(one({ id: "lunhui-report", market: "cn", nextAnchor: "2026-12-01T00:00:00.000Z" }, { calendars: { us: calendar, cn } }), [
    "standing orders: no A-share calendar today, fake XSHG: the fake calendar has no 2026-12-01",
    "standing lunhui-report: market cn, open-90m, next 19:00 ET",
  ]);
});

test("standingLines and budgetLine print the orders, the calendar and the budget exactly", () => {
  const now = new Date("2026-11-27T16:00:00Z"); // 11:00 ET
  const last: FiringSummary = {
    key: "preclose:2026-11-26", order: "preclose", date: "2026-11-26", kind: "finished", outcome: "delivered", t: "2026-11-26T20:31:40.000Z",
    sessionId: "session-26", wallMs: 252_000, files: 1,
  };
  type Order = StandingStatus["orders"][number];
  const bare: Order = {
    id: "preclose", dir: "desk", file: "STANDING.md", at: "close-30m", producer: "builtin:brief", wake: true, enabled: true,
    expires: "2026-12-31", expired: false, hash: "ok", nextAnchor: "2026-11-27T17:30:00.000Z",
  };
  const loaded: StandingStatus = {
    file: { path: "/h/face/desk/standing.yml", state: "loaded", loadedAt: "2026-11-27T15:59:30.000Z" },
    calendar: { clock: "fake clock", state: "ok", today: { date: "2026-11-27", open: "2026-11-27T14:30:00.000Z", close: "2026-11-27T18:00:00.000Z", early: true } },
    orders: [{ ...bare, last }], queued: [], recent: [last],
  };
  const lastLine = "standing preclose: close-30m, next 12:30 ET; last delivered 2026-11-26 15:31 ET";
  assert.deepEqual(standingLines(loaded, now), [lastLine]);

  /* An order's line says the first that holds of: its firing running, disabled, expired, its text's pin, its script's pin, its schedule. */
  const one = (fields: Partial<Order>, s: Partial<StandingStatus> = {}): string[] => standingLines({ ...loaded, ...s, orders: [{ ...bare, ...fields }] }, now);
  assert.deepEqual(one({ hash: "changed" }), ["standing preclose: desk/STANDING.md changed since arming (npm run desk -- rearm preclose)"]);
  assert.deepEqual(one({ hash: "missing" }), ["standing preclose: desk/STANDING.md is missing"]);
  assert.deepEqual(one({ producer: "scripts/p.py", producerHash: "changed" }), ["standing preclose: scripts/p.py changed since arming (npm run desk -- rearm preclose)"]);
  assert.deepEqual(one({ producer: "scripts/p.py", producerHash: "missing" }), ["standing preclose: scripts/p.py is missing"]);
  assert.deepEqual(one({ hash: "changed", producer: "scripts/p.py", producerHash: "changed" }),
    ["standing preclose: desk/STANDING.md changed since arming (npm run desk -- rearm preclose)"], "the text's pin before the script's");
  assert.deepEqual(one({ hash: "unknown" }), ["standing preclose: close-30m, next 12:30 ET"], "a pin not yet checked claims nothing");
  assert.deepEqual(one({ nextAnchor: undefined }), ["standing preclose: close-30m, no session in the calendar's window"]);
  assert.deepEqual(one({ at: "15:30", nextAnchor: "2026-11-30T20:30:00.000Z" }), ["standing preclose: 15:30, next 2026-11-30 15:30 ET"], "another New York date carries it");
  assert.deepEqual(one({ enabled: false, hash: "changed" }), ["standing preclose: disabled"]);
  assert.deepEqual(one({ expired: true, expires: "2026-11-26", hash: "changed" }), ["standing preclose: expired after 2026-11-26"]);
  const running = { key: "preclose:2026-11-27", startedAt: "2026-11-27T17:30:04.000Z", sessionId: "session-run" };
  assert.deepEqual(one({ enabled: false }, { running }), ["standing preclose: running since 12:30 ET"]);
  assert.deepEqual(one({}, { running: { ...running, key: "preclose-2:2026-11-27" } }), ["standing preclose: close-30m, next 12:30 ET"], "another order's firing is not this one's");
  assert.deepEqual(one({ enabled: false, last: { ...last, outcome: "refused (budget)", t: "2026-11-27T15:30:10.000Z" } }),
    ["standing preclose: disabled; last refused (budget) 10:30 ET"], "the last firing after any state");
  assert.deepEqual(one({ last: { ...last, t: "yesterday" } }), ["standing preclose: close-30m, next 12:30 ET; last delivered yesterday"],
    "a time the ledger holds that is no time is shown as written, never a throw");

  /* The whole book's lines, before the orders': none armed, a refused file, an unreadable ledger, no calendar today. */
  assert.deepEqual(standingLines({ ...loaded, orders: [] }, now), ["standing orders: none armed (npm run desk -- arm)"]);
  assert.deepEqual(standingLines({ ...loaded, file: { path: "/h/face/desk/standing.yml", state: "missing" }, orders: [] }, now), ["standing orders: none armed (npm run desk -- arm)"]);
  const errors = [
    'orders[0] (preclose): at must be an anchor - open, close, open-Nm, close-Nm or HH:MM - not "9:30"',
    "orders[1] (weekly): not armed: npm run desk -- arm strategies/alpha --id weekly …",
    'budget.dailyTokens must be a whole number above zero, not "lots"',
  ];
  const refused: StandingStatus["file"] = { path: "/h/face/desk/standing.yml", state: "refused", errors };
  assert.deepEqual(standingLines({ ...loaded, file: refused, orders: [] }, now), [
    'standing orders stopped: standing.yml is refused: orders[0] (preclose): at must be an anchor - open, close, open-Nm, close-Nm or HH:MM - not "9:30"; '
    + "orders[1] (weekly): not armed: npm run desk -- arm strategies/alpha --id weekly …; budget.dailyToken…",
  ], "the errors joined and cut at 200 characters; a refused file is not an empty book");
  assert.deepEqual(standingLines({ ...loaded, file: { ...refused, errors: errors.slice(2) } }, now), [
    'standing orders stopped: standing.yml is refused: budget.dailyTokens must be a whole number above zero, not "lots"',
    lastLine,
  ], "the last good load's orders still listed");
  assert.deepEqual(standingLines({ ...loaded, ledger: { error: "EISDIR" } }, now), ["standing orders stopped: the firing ledger cannot be read (EISDIR)", lastLine]);
  assert.deepEqual(standingLines({ ...loaded, calendar: { clock: "fake clock", state: "failed", error: "the clock is down" } }, now),
    ["standing orders: no calendar today, fake clock: the clock is down", lastLine]);
  assert.deepEqual(standingLines({ ...loaded, calendar: { clock: "fake clock", state: "stale" } }, now), [lastLine], "a stale window still covers today");
  assert.deepEqual(standingLines({ ...loaded, orders: [], ledger: { error: "EACCES" }, calendar: { clock: "fake clock", state: "failed", error: "exit 1" } }, now), [
    "standing orders: none armed (npm run desk -- arm)",
    "standing orders stopped: the firing ledger cannot be read (EACCES)",
    "standing orders: no calendar today, fake clock: exit 1",
  ]);

  const used = (total: number): BudgetState["used"] => ({ uncachedInputTokens: 0, outputTokens: total, cacheReadTokens: 0, cacheWriteTokens: 0, total });
  assert.equal(budgetLine({ used: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, total: 1234567 }, spent: false }),
    "budget: 1,234,567 tokens today, cap not set (budget.dailyTokens in standing.yml)");
  assert.equal(budgetLine({ dailyTokens: 2_000_000, used: used(1_234_567), spent: false }), "budget: 1,234,567 of 2,000,000 tokens today");
  assert.equal(budgetLine({ dailyTokens: 2_000_000, used: used(2_013_402), spent: true }),
    "budget: spent, 2,013,402 of 2,000,000 tokens today; standing orders and annotations wait for 00:00 ET");
  assert.equal(budgetLine({ dailyTokens: 2_000_000, used: used(0), spent: false, error: "EACCES" }), "budget: 0 of 2,000,000 tokens today (ledger unreadable: EACCES)");

  /* deskStatusLines: the budget line, then the standing orders', after the phone line - each only with its field. */
  const base: DeskStatus = {
    ok: true, pid: 7, version: "v", bootedAt: "2026-11-27T14:30:00.000Z", uptimeMs: 90 * 60_000, desk: { enabled: true, dir: "/d" }, asleep: [], runs: [],
    turnsToday: { count: 0, usage: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } },
    phone: { configured: true, polling: true, lastPollAt: "2026-11-27T15:59:00.000Z", networks: [{ network: "telegram", polling: true }], queued: 0, strangers: 0 },
  };
  const budget: BudgetState = { dailyTokens: 2_000_000, used: used(1_234_567), spent: false };
  assert.deepEqual(deskStatusLines({ ...base, budget, standing: { ...loaded, orders: [{ ...bare, last }, { ...bare, id: "weekly", hash: "changed" }] } }, now).slice(1), [
    "phone: telegram polling, last poll 10:59 ET, 0 queued, 0 strangers",
    "budget: 1,234,567 of 2,000,000 tokens today",
    lastLine,
    "standing weekly: desk/STANDING.md changed since arming (npm run desk -- rearm weekly)",
  ]);
  assert.deepEqual(deskStatusLines({ ...base, budget }, now).slice(1), ["phone: telegram polling, last poll 10:59 ET, 0 queued, 0 strangers", "budget: 1,234,567 of 2,000,000 tokens today"],
    "no standing orders' clock, no lines of theirs");
  assert.deepEqual(deskStatusLines(base, now).slice(1), ["phone: telegram polling, last poll 10:59 ET, 0 queued, 0 strangers"], "a status with neither field: neither line");
});

/* P2: the clock row (src/schedule.ts), which installDesk loads on first use, once the bridge has set the outlet. */

/** The booted root as the desk tools and the guard read it: one live `gravit-desk` agent, whose own tool layer keeps
 * what is registered in it, and whose `inject` starts nothing; `state` calls its desk_state. */
function deskToolsRoot() {
  const registered: DeskToolDefinition[] = [];
  const agent = {
    id: "desk-agent",
    /* web_fetch's child plugin is never started: this root reads desk_state alone */
    ctx: { preset: DESK_PRESET, tools: { register(definition: DeskToolDefinition) { registered.push(definition); return () => {}; } }, inject: () => ({}) },
  };
  const ctx: DeskGuardCtxLike = {
    on: () => () => true,
    inject: () => ({ dispose: async () => {} }),
    agents: { list: () => [agent] },
    agentPresets: { composedPreset: (agentCtx) => (agentCtx as { preset?: string }).preset },
  };
  const state = async (): Promise<DeskStatus> => {
    const tool = registered.find((definition) => definition.name === "desk_state");
    assert.ok(tool, "desk_state is registered");
    return await tool.execute({}, { signal: new AbortController().signal }) as DeskStatus;
  };
  return { ctx, state };
}

test("installDesk loads the schedule only with the conversation; its status reaches the route and desk_state; dispose stops it first", async () => {
  const h = join(TMP, "schedule-home");
  const root = join(TMP, "repo-schedule");
  await mkdir(deskDir(h), { recursive: true });
  await mkdir(join(root, "desk", "journal"), { recursive: true });
  await writeFile(join(root, "desk", "STANDING.md"), "# The brief\n");
  await writeStanding(h, `budget:\n  dailyTokens: 1000\norders:\n${renderOrder({
    id: "preclose", dir: "desk", file: "STANDING.md", sha256: sha256Hex("# The brief\n"), at: "close-30m", producer: "builtin:brief", wake: true,
    turnDeadline: "10m", producerDeadline: "5m", expires: "2026-12-31", armedAt: "2026-11-20T15:00:00.000Z",
  }, 2)}`);
  await appendEvent(h, tokenTurn("2026-11-27T15:00:00.000Z", "telegram", [600, 400, 0, 0])); // the day's 1,000 tokens: the cap

  const fake = conversationRoot(() => "");
  const clock = new WallClock("2026-11-27T16:00:00Z");
  /* how many of the clock row's timers are still armed when the conversation lets go of the bus */
  const armedAtLetGo: number[] = [];
  const on = fake.ctx.on;
  fake.ctx.on = (name, listener) => {
    const off = on(name, listener);
    if (String(name) !== "session/event") return off;
    return () => {
      armedAtLetGo.push(clock.pending());
      return off();
    };
  };
  const tools = deskToolsRoot();
  const rec = recorder();
  const timer = fakeTimer();
  const desk = installDesk(rec, {
    home: h, enabled: true, now: () => Date.parse("2026-11-27T16:00:00Z"), watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
    ctx: tools.ctx, quotes: { snapshot: async () => ({ ok: true, generated_at: "2026-11-27T16:00:00.000Z", quotes: [], providers: [] }) },
    root, route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {},
    python: "python3",
    schedule: { clock, calendar: fakeCalendar({ "2026-11-27": { date: "2026-11-27", open: "2026-11-27T14:30:00Z", close: "2026-11-27T18:00:00Z", early: true } }), tickMs: 86_400_000 },
    log: () => {},
  });
  assert.ok(desk.schedule !== undefined, "a desk with its conversation loads the clock row");
  const schedule = await desk.schedule;
  assert.ok(schedule !== undefined);
  await until("the conversation's start", () => fake.listeners.size === 1);
  await clock.advance(0);
  await schedule.tick();
  assert.equal(schedule.status().orders[0].id, "preclose");

  const routed = JSON.parse(await rec.call("/data/desk/status")) as { body: DeskStatus };
  assert.equal(routed.body.standing?.orders[0].id, "preclose", "the route reads the clock row's status");
  assert.deepEqual([routed.body.budget?.dailyTokens, routed.body.budget?.spent], [1000, true], "and its cap");
  const state = await tools.state();
  assert.equal(state.standing?.orders[0].id, "preclose", "and so does desk_state");
  assert.ok(desk.routines !== undefined, "a desk with its schedule loads the routines' clock row");
  assert.ok(await desk.routines !== undefined);
  const routinesRead = JSON.parse(await rec.call("/data/desk/routines")) as { status: number; body: { load: { ok: boolean }; cap: { dailyTokens: number } } };
  assert.deepEqual([routinesRead.status, routinesRead.body.load.ok, routinesRead.body.cap.dailyTokens], [200, true, 10_000_000], "the route reads its status");
  assert.equal((JSON.parse(await rec.call("/data/desk/routines/test", { method: "POST", json: { id: "r-00000000" } })) as { status: number }).status, 404,
    "and a test of no routine is the clock row's unknown");
  const posted = await desk.conversation?.post({ text: "how is the book?", source: { kind: "telegram" }, message: { kind: "telegram", from: 42, chat: 42, messageId: 7 } });
  assert.deepEqual(posted, {
    refused: "budget",
    line: "the desk's token budget for today is spent: 1,000 of 1,000 tokens since 00:00 ET; your text was not taken. It opens again at 00:00 ET, or raise budget.dailyTokens in standing.yml",
  }, "the conversation's budget is the clock row's cap");

  await desk.dispose(0);
  assert.deepEqual(armedAtLetGo, [0], "the clock row was disposed before the conversation let go of the bus");
  assert.equal(clock.pending(), 0, "and nothing of it is armed");

  /* a desk disposed before the clock's module arrives starts no clock */
  const early = new WallClock("2026-11-27T16:00:00Z");
  const brief = installDesk(recorder(), {
    home: h, enabled: true, now: () => Date.parse("2026-11-27T16:00:00Z"), watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
    root, route: { provider: "stub", model: "echo" }, sessionCtx: conversationRoot(() => "").ctx, installModelSelection: () => () => {},
    schedule: { clock: early, calendar: fakeCalendar({}), tickMs: 86_400_000 }, log: () => {},
  });
  const stopped = brief.dispose(0);
  assert.equal(await brief.schedule, undefined);
  assert.equal(await brief.routines, undefined, "nor any routines' clock");
  await stopped;
  assert.equal(early.pending(), 0, "nothing armed on its clock");

  for (const label of ["off", "no conversation"] as const) {
    const quiet = installDesk(recorder(), {
      home: join(TMP, `schedule-${label.replace(" ", "-")}`), enabled: label !== "off", watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
      root, route: { provider: "stub", model: "echo" }, sessionCtx: label === "off" ? conversationRoot(() => "").ctx : undefined,
      installModelSelection: () => () => {}, log: () => {},
    });
    assert.equal(quiet.schedule, undefined, `no clock row (${label})`);
    assert.equal(quiet.routines, undefined, `no routines' clock (${label})`);
    await quiet.dispose(0);
  }
});

/* ---------- P3: the mute, and one append chain per file ---------- */

test("the watch's files are named beside OFF", () => {
  assert.deepEqual([ALERTS_FILE, FILINGS_FILE, MUTE_FILE, WATCH_LEASE_FILE], ["alerts.jsonl", "filings.jsonl", "MUTE", "watch.lease"]);
  assert.equal(MUTE_USAGE, "mute needs a duration: /mute 30m, /mute 2h or /mute 1d");
});

test("writeMute, readMuteState and clearMute round-trip with ledger events", async () => {
  const h = await home(); const now = () => Date.parse("2026-11-30T15:00:00Z");
  assert.deepEqual(await readMuteState(h, now), { expired: false }, "no MUTE: not muted");
  const s = await writeMute(h, { by: "telegram", until: now() + 7_200_000 }, now);
  assert.deepEqual(s, { setAt: "2026-11-30T15:00:00.000Z", by: "telegram", until: "2026-11-30T17:00:00.000Z" });
  assert.equal((await stat(join(deskDir(h), "MUTE"))).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(join(deskDir(h), MUTE_FILE), "utf8")), s);
  assert.deepEqual(await readMuteState(h, now), { state: s, expired: false });
  assert.equal((await readMuteState(h, () => now() + 7_200_001)).expired, true);
  assert.equal(await clearMute(h, "expiry", now), false, "a mute in force does not expire");
  assert.equal(await clearMute(h, "expiry", () => now() + 7_200_001), true);
  assert.equal(await clearMute(h, "terminal"), false, "nothing to lift, no second event");
  assert.deepEqual(await readOffState(h), { expired: false }, "the mute is not the pause");
  assert.deepEqual((await readEvents(h)).events, [
    { t: "2026-11-30T15:00:00.000Z", kind: "mute-set", by: "telegram", until: "2026-11-30T17:00:00.000Z" },
    { t: "2026-11-30T17:00:00.001Z", kind: "mute-cleared", by: "expiry" },
  ]);
});

test("the phone never shortens a mute, and a touched MUTE mutes with no end", async () => {
  const h = await home(); const at = Date.parse("2026-11-30T15:00:00Z");
  const twoHours = await writeMute(h, { by: "telegram", until: at + 7_200_000 }, () => at);
  assert.deepEqual(await writeMute(h, { by: "telegram", until: at + 60_000 + 3_600_000 }, () => at + 60_000), twoHours, "a 1 h mute stands aside");
  assert.deepEqual((await readMuteState(h, () => at)).state, twoHours);
  const longer = await writeMute(h, { by: "telegram", until: at + 60_000 + 10_800_000 }, () => at + 60_000);
  assert.deepEqual(longer, { setAt: "2026-11-30T15:01:00.000Z", by: "telegram", until: "2026-11-30T18:01:00.000Z" }, "a 3 h one outlasts it");
  assert.deepEqual((await readEvents(h)).events.map((e) => e.kind), ["mute-set", "mute-set"], "one event per real change");

  const touched = await home();
  await mkdir(deskDir(touched), { recursive: true });
  const file = join(deskDir(touched), MUTE_FILE);
  await writeFile(file, "");
  const mtime = new Date("2026-11-30T12:34:56.000Z");
  await utimes(file, mtime, mtime);
  const asRead = { setAt: "2026-11-30T12:34:56.000Z", by: "terminal" };
  assert.deepEqual(await readMuteState(touched, () => at + 365 * 86_400_000), { state: asRead, expired: false }, "a mute by terminal, with no end");
  assert.deepEqual(await writeMute(touched, { by: "telegram", until: at + 60_000 }, () => at), asRead, "the phone cannot shorten it");
  assert.equal(await readFile(file, "utf8"), "");
  for (const text of [`{"setAt":"2026-11-30T15:00:00.000Z","by":"page"}`, "junk"]) {
    await writeFile(file, text);
    await utimes(file, mtime, mtime);
    assert.deepEqual((await readMuteState(touched)).state, asRead, `${text}: the mute has no page setter`);
  }
  assert.equal(await clearMute(touched, "expiry", () => at + 365 * 86_400_000), false, "it never expires");
  assert.equal(await clearMute(touched, "terminal"), true);
  assert.deepEqual((await readEvents(touched)).events.map((e) => [e.kind, (e as { by?: string }).by]), [["mute-cleared", "terminal"]]);
});

test("the mute and the pause each take their own lock", async () => {
  const h = await home();
  await mkdir(deskDir(h), { recursive: true });
  let muting: Promise<unknown> = Promise.resolve();
  await withFileLock(join(deskDir(h), MUTE_FILE), async () => {
    assert.equal((await writeOff(h, { by: "terminal" })).by, "terminal", "OFF is not held by MUTE's lock");
    muting = writeMute(h, { by: "telegram", until: Date.now() + 60_000 });
    await new Promise((done) => setTimeout(done, 100));
    assert.deepEqual(await readMuteState(h), { expired: false }, "nothing written while another holds MUTE's lock");
  });
  await muting;
  assert.equal((await readMuteState(h)).state?.by, "telegram");
});

test("appendChain writes a burst in order and drops nothing", async () => {
  const h = await home();
  const chain = appendChain(h, ALERTS_FILE);
  for (let i = 0; i < 40; i++) chain.append({ t: `2026-11-30T15:00:00.${String(i).padStart(3, "0")}Z`, kind: "alert", n: i });
  await chain.settled();
  assert.deepEqual((await readRecords(h, ALERTS_FILE, (x): x is { n: number } => true)).records.map((r) => r.n), [...Array(40).keys()],
    "P0 measured 20 bare appends at once, 6 dropped (P3-6); one chain drops none");
  assert.equal((await stat(join(deskDir(h), ALERTS_FILE))).mode & 0o777, 0o600);
  chain.append({ t: "2026-11-30T15:00:01.000Z", kind: "alert", n: 40 });
  await chain.settled();
  assert.equal((await readRecords(h, ALERTS_FILE, (x): x is object => true)).records.length, 41, "the chain goes on after it settles");

  const stuck = await home();
  await mkdir(join(deskDir(stuck), FILINGS_FILE), { recursive: true }); // a directory in its place
  const lines: string[] = [];
  const failing = appendChain(stuck, FILINGS_FILE, { log: (line) => { lines.push(line); } });
  for (let i = 0; i < 3; i++) assert.equal(failing.append({ t: "2026-11-30T15:00:00.000Z", n: i }), undefined, "append returns nothing and never throws");
  await failing.settled();
  assert.equal(lines.length, 3, "one log line per record");
  for (const line of lines) assert.match(line, /^gravit-face: the desk ledger at .*filings\.jsonl could not be written: E[A-Z]+$/);
  assert.throws(() => appendChain(h, "../alerts.jsonl"), TypeError, "a path is the caller's mistake, refused before anything is touched");
});

test("appendChain on events.jsonl keeps the desk-session a rotation carries", async () => {
  const h = await home();
  const chain = appendChain(h, EVENTS_FILE);
  chain.append({ t: "2026-11-30T15:00:00.000Z", kind: "desk-session", sessionId: "desk-s1", reason: "created" });
  chain.append({ t: "2026-11-30T15:00:01.000Z", kind: "watch-load", file: "desk/rules.yml", loaded: 2, refused: [] });
  await chain.settled();
  assert.equal(lastDeskSession((await readEvents(h)).events), "desk-s1");
  assert.deepEqual((await readEvents(h)).events.map((e) => e.kind), ["desk-session", "watch-load"]);
});

test("muteReplyLine names the end, and dates it on another ET day", () => {
  const now = new Date("2026-11-30T15:00:00Z");
  assert.equal(muteReplyLine({ setAt: "2026-11-30T15:00:00.000Z", by: "telegram", until: "2026-11-30T17:00:00.000Z" }, now),
    "alerts muted until 12:00 ET; detection and the ledger go on. A terminal lifts it: npm run desk -- unmute");
  assert.equal(muteReplyLine({ setAt: "2026-11-30T15:00:00.000Z", by: "telegram", until: "2026-12-01T15:00:00.000Z" }, now),
    "alerts muted until 2026-12-01 10:00 ET; detection and the ledger go on. A terminal lifts it: npm run desk -- unmute");
  assert.equal(muteReplyLine({ setAt: "2026-11-30T12:34:56.000Z", by: "terminal" }, now),
    "alerts muted until a terminal lifts it; detection and the ledger go on. A terminal lifts it: npm run desk -- unmute");
});

test("events.jsonl takes the three new kinds", async () => {
  const fresh: DeskEvent[] = [
    { t: "2026-11-30T15:00:00.000Z", kind: "mute-set", by: "telegram", until: "2026-11-30T17:00:00.000Z" },
    { t: "2026-11-30T15:30:00.000Z", kind: "mute-cleared", by: "terminal" },
    { t: "2026-11-30T15:30:01.000Z", kind: "watch-load", file: "desk/rules.yml", loaded: 3, refused: ["#2 NVDA: kind must be move_pct, gap or filing"] },
    { t: "2026-11-30T15:30:02.000Z", kind: "watch-load", file: "desk/levels.yml", loaded: 0, refused: [], error: "levels.yml: not YAML" },
  ];
  const h = await home();
  for (const event of fresh) await appendEvent(h, event);
  assert.deepEqual(await readEvents(h), { events: fresh, skipped: 0 });
  assert.deepEqual(runsOf(fresh), [], "no run in them");
});

/* ---------- P3: the watch row ---------- */

test("installDesk starts the watch with a source, shares the US calendar with the schedule, wires the watch's post to the annotator, not to the conversation, and disposes schedule, watch, annotator, bridge, conversation in order", async () => {
  assert.equal(ALERT_DEADLINE_MS, 240_000);
  const h = join(TMP, "watch-home");
  const root = join(TMP, "repo-watch");
  await mkdir(join(root, "desk", "journal"), { recursive: true });
  await writeFile(join(root, "desk", "levels.yml"), [
    "- symbol: NVDA\n  kind: stop\n  price: 170\n  when: cross_down\n  plan: sell half\n  expires: 2027-12-31\n",
    "- symbol: \"600519\"\n  kind: watch\n  price: 1400\n  when: cross_down\n  plan: reread the thesis\n  expires: 2027-12-31\n",
  ].join(""));
  const timer = fakeTimer();
  const base = {
    enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
    root, route: { provider: "stub", model: "echo" }, installModelSelection: () => () => {}, log: () => {},
  };
  const asked: string[][] = [];
  const watchClock = new WallClock("2026-12-01T02:00:00Z");
  /** 600519's print once the test sets one: none until then. */
  let price: number | undefined;
  const quotes: MarketQuoteSource = {
    snapshot: async (assets) => {
      asked.push(assets.map((a) => a.id));
      const at = new Date(watchClock.now()).toISOString();
      const priced = price === undefined ? [] : assets.filter((a) => a.symbol === "600519").map((a) => ({
        ...a, change: null, volume: null, volume_as_of: null, source: "market", feed: "tencent", basis: "previous_close" as const,
        cn: { phase: "trading", lastSession: null }, price: price!, prev_close: 1410, change_pct: null, as_of: at, received_at: at,
        quote_status: "live", market_status: "open", message: "",
      }));
      return { ok: true, generated_at: at, quotes: priced, providers: [] } as Awaited<ReturnType<MarketQuoteSource["snapshot"]>>;
    },
  };

  /* no watchRow, no watch; an unwired source, none either */
  const none = installDesk(recorder(), { ...base, home: join(TMP, "watch-none"), sessionCtx: conversationRoot(() => "").ctx, quotes });
  assert.equal(none.watchRow, undefined);
  await none.dispose(0);
  const unwired = installDesk(recorder(), {
    ...base, home: join(TMP, "watch-unwired"), sessionCtx: conversationRoot(() => "").ctx, quotes: unwiredMarketQuotes(), watchRow: { clock: new WallClock("2026-12-01T02:00:00Z") },
  });
  assert.equal(await unwired.watchRow, undefined, "a source that cannot answer starts no watch");
  await unwired.dispose(0);

  const fake = conversationRoot(() => "");
  const scheduleClock = new WallClock("2026-12-01T02:00:00Z");
  const us = fakeCalendar({ "2026-11-30": "closed" });
  const cn = fakeCalendar({ "2026-12-01": { date: "2026-12-01", open: "2026-12-01T01:30:00Z", close: "2026-12-01T07:00:00Z", early: false } }, "fake XSHG", (n) => bjDate(new Date(n)));
  /* what had stopped when the conversation let go of the bus */
  const atLetGo: { schedule: number; watch: number; state?: string; lease: boolean }[] = [];
  let handle: Awaited<NonNullable<ReturnType<typeof installDesk>["watchRow"]>>;
  const on = fake.ctx.on;
  fake.ctx.on = (name, listener) => {
    const off = on(name, listener);
    return () => {
      atLetGo.push({ schedule: scheduleClock.pending(), watch: watchClock.pending(), state: handle?.status().state, lease: existsSync(join(deskDir(h), WATCH_LEASE_FILE)) });
      return off();
    };
  };
  const rec = recorder();
  const desk = installDesk(rec, {
    ...base, home: h, sessionCtx: fake.ctx, quotes, alertDeadlineMs: 40,
    /* the XSHG calendar only through the watch's seam: the clock row holds it only through installDesk's one pair */
    schedule: { clock: scheduleClock, calendar: us, tickMs: 86_400_000 },
    watchRow: { clock: watchClock, tickMs: 5_000, edgar: null, alive: () => false, calendars: { cn } },
  });
  assert.ok(desk.watchRow !== undefined, "watchRow given: the handle is promised, with no telegram config");
  handle = await desk.watchRow;
  assert.ok(handle !== undefined);
  await watchClock.advance(0);
  await until("the A-share poll", () => asked.length >= 1);
  assert.equal(handle.status().state, "watching");
  assert.deepEqual(asked[0], ["cn:600519"]);
  assert.deepEqual([us.asked, cn.asked], [["2026-11-30"], ["2026-12-01"]], "the schedule's XNYS calendar and the given XSHG one reach the watch");
  assert.equal(handle.status().markets.us.state, "closed");
  const routed = JSON.parse(await rec.call("/data/desk/status")) as { body: DeskStatus };
  assert.equal(routed.body.watch?.state, "watching", "the status route carries the watch");
  assert.equal(routed.body.standing?.calendars?.cn?.clock, "fake XSHG", "the clock row holds the same XSHG calendar as the watch");

  /* installDesk wires the watch's post to the annotator, not to the conversation (spec §16 H1) */
  await until("the conversation's start", () => fake.listeners.size === 1);
  const deskAgent = fake.agents[0];
  assert.ok(desk.annotator !== undefined, "the annotator comes with the conversation");
  const phone: [string, string | undefined][] = [];
  desk.conversation?.setOutlet({ send: async (text, opts) => { phone.push([text, opts.replyTo]); return { sent: [`telegram:${phone.length}`] }; } });
  price = 1390; // 600519 under its watch level at its session's first judged print
  await watchClock.advance(10_000);
  await until("the annotation's own agent", () => fake.agents.length === 2);
  const annotation = fake.agents[1];
  assert.notEqual(annotation.id, deskAgent.id, "a session of its own");
  assert.equal(annotation.followups.length, 1, "the annotation's message went to it");
  assert.deepEqual(deskAgent.followups, [], "and nothing to the desk conversation");
  const emit = (type: string, data: Record<string, unknown>): void => {
    for (const listener of fake.listeners) (listener as (session: { id: string }, event: EventLike) => void)({ id: annotation.id }, { type, seq: 0, data });
  };
  /* its turn is cut at alertDeadlineMs, and its line goes as a reply under the alert */
  emit("turn/start", { turn: 1 });
  emit("user/message", { turn: 1, source: { kind: "alert", alert: "a-000000000001", symbol: "600519" } });
  await until("the 40 ms alert deadline's cancel", () => annotation.cancels.length === 1);
  emit("turn/end", { turn: 1, reason: { kind: "aborted" } });
  await until("the cut line under the alert", () => phone.length === 2);
  assert.deepEqual(phone[1], ["timed out after 0.04 s; a card or a long tool was pending", "telegram:1"]);
  await until("the annotated note in alerts.jsonl", () => readFileSync(join(deskDir(h), "alerts.jsonl"), "utf8").includes('"kind":"annotated"'));

  await desk.dispose(0);
  assert.deepEqual(atLetGo.at(-1), { schedule: 0, watch: 0, state: "stopped", lease: false }, "the clock row and the watch stopped, and the lease released, before the conversation let go");
  assert.equal(fake.listeners.size, 0, "the annotation's supervision and the conversation's both let go");
});

test("an annotation's sources reach alerts.jsonl, and their links the picture store", async () => {
  const h = join(TMP, "sources-home");
  const root = join(TMP, "repo-sources");
  await mkdir(join(root, "desk", "journal"), { recursive: true });
  await writeFile(join(root, "desk", "levels.yml"), "- symbol: \"600519\"\n  kind: watch\n  price: 1400\n  when: cross_down\n  plan: reread the thesis\n  expires: 2027-12-31\n");
  const timer = fakeTimer();
  const watchClock = new WallClock("2026-12-01T02:00:00Z");
  let price: number | undefined;
  const quotes: MarketQuoteSource = {
    snapshot: async (assets) => {
      const at = new Date(watchClock.now()).toISOString();
      const priced = price === undefined ? [] : assets.filter((a) => a.symbol === "600519").map((a) => ({
        ...a, change: null, volume: null, volume_as_of: null, source: "market", feed: "tencent", basis: "previous_close" as const,
        cn: { phase: "trading", lastSession: null }, price: price!, prev_close: 1410, change_pct: null, as_of: at, received_at: at,
        quote_status: "live", market_status: "open", message: "",
      }));
      return { ok: true, generated_at: at, quotes: priced, providers: [] } as Awaited<ReturnType<MarketQuoteSource["snapshot"]>>;
    },
  };
  const queued: string[][] = [];
  const pictures = {
    enqueue: (links: readonly string[]) => { queued.push([...links]); },
    lookup: async () => undefined, file: () => undefined, idle: async () => {},
  } as unknown as PictureStore;
  const fake = conversationRoot(() => "");
  const cn = fakeCalendar({ "2026-12-01": { date: "2026-12-01", open: "2026-12-01T01:30:00Z", close: "2026-12-01T07:00:00Z", early: false } }, "fake XSHG", (n) => bjDate(new Date(n)));
  const desk = installDesk(recorder(), {
    enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
    root, route: { provider: "stub", model: "echo" }, installModelSelection: () => () => {}, log: () => {},
    home: h, sessionCtx: fake.ctx, quotes, alertDeadlineMs: 5_000, pictures,
    schedule: { clock: new WallClock("2026-12-01T02:00:00Z"), calendar: fakeCalendar({ "2026-11-30": "closed" }), tickMs: 86_400_000 },
    watchRow: { clock: watchClock, tickMs: 5_000, edgar: null, alive: () => false, calendars: { cn } },
  });
  const handle = await desk.watchRow;
  assert.ok(handle !== undefined);
  await watchClock.advance(0);
  await until("the conversation's start", () => fake.listeners.size === 1);
  desk.conversation?.setOutlet({ send: async () => ({ sent: ["telegram:1"] }) });
  price = 1390;
  await watchClock.advance(10_000);
  await until("the annotation's own agent", () => fake.agents.length === 2);
  const annotation = fake.agents[1];
  const emit = (type: string, data: Record<string, unknown>): void => {
    for (const listener of fake.listeners) (listener as (session: { id: string }, event: EventLike) => void)({ id: annotation.id }, { type, seq: 0, data });
  };
  const reply = "600519 盘中 -1.4% · 跌破观察位\n媒体报道\n· 一个事实\n来源：\n- 证券时报 11-30 21:05 ET · 茅台公告 · https://www.example.com/maotai";
  emit("turn/start", { turn: 1 });
  emit("user/message", { turn: 1, source: { kind: "alert", alert: "a-000000000001", symbol: "600519" } });
  emit("assistant/message", {
    turn: 1, step: 1, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 2 },
    message: { id: "a-sources", role: "assistant", content: [{ type: "text", text: reply }], source: { kind: "model", provider: "stub", model: "echo" } },
  });
  emit("step/end", { turn: 1, step: 1 });
  emit("turn/end", { turn: 1, reason: { kind: "completed" } });
  await until("the annotated line in alerts.jsonl", () => readFileSync(join(deskDir(h), "alerts.jsonl"), "utf8").includes('"kind":"annotated"'));
  const lines = readFileSync(join(deskDir(h), "alerts.jsonl"), "utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as { kind: string; sources?: unknown });
  const annotated = lines.find((l) => l.kind === "annotated");
  assert.deepEqual(annotated?.sources, [{ outlet: "证券时报", time: "11-30 21:05 ET", title: "茅台公告", url: "https://www.example.com/maotai" }]);
  assert.deepEqual(queued, [["https://www.example.com/maotai"]], "the picture store saw the link");
  await desk.dispose(0);
});

test("installDesk hands the watch the news step: watchRow's reads, a judge on the desk's route over the root context's llm, the news budget and the identity's window; the status carries the step's, and watchRow's null makes none", async () => {
  const root = join(TMP, "repo-news");
  await mkdir(join(root, "desk", "journal"), { recursive: true });
  await writeFile(join(root, "desk", "rules.yml"), "- id: news\n  kind: news\n  symbols: [NVDA]\n");
  const timer = fakeTimer();
  const base = {
    enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
    root, route: { provider: "stub", model: "echo" }, installModelSelection: () => () => {}, log: () => {},
  };
  const quotes: MarketQuoteSource = { snapshot: async () => ({ ok: true, generated_at: "2026-11-30T15:20:45Z", quotes: [], providers: [] }) };
  const schedule = () => ({ clock: new WallClock("2026-11-30T15:20:45Z"), calendar: fakeCalendar({ "2026-11-30": "closed" }), tickMs: 86_400_000 });
  const items: BusItem[] = [];
  const asks: number[] = [];
  const bus: NewsBusRead = async (after) => {
    asks.push(after);
    return { epoch: "e1", next: items.at(-1)?.seq ?? 0, items: items.filter((i) => i.seq > after), sources: [] };
  };
  const names: NewsNamesRead = async () => ({ NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] } });
  /* the root context's llm: each judgment pushes every candidate it reads */
  const routes: string[] = [];
  const fake = conversationRoot(() => "");
  (fake.ctx as { llm?: unknown }).llm = {
    async *stream(options: { provider: string; model: string; messages: { content: { text: string }[] }[] }) {
      routes.push(`${options.provider}/${options.model}`);
      const ids = [...options.messages[0]!.content[0]!.text.matchAll(/^candidate (\S+) · /gm)].map((m) => m[1]!);
      yield { type: "text-delta", text: JSON.stringify(ids.map((id) => ({ id, about: "NVDA", decision: "push", story: "new", category: "监管与诉讼", certainty: "媒体报道", line: "L", why: "", fact: "" }))) };
      yield { type: "finish", reason: { kind: "stop" } };
    },
  };
  let identities = 0;
  const watchClock = new WallClock("2026-11-30T15:20:45Z");
  const h = join(TMP, "news-home");
  const rec = recorder();
  const desk = installDesk(rec, {
    ...base, home: h, sessionCtx: fake.ctx, quotes, schedule: schedule(),
    identity: async () => { identities += 1; return { status: 200, body: JSON.stringify({ quiet: null, zone: "America/New_York" }) }; },
    watchRow: { clock: watchClock, tickMs: 5_000, edgar: null, alive: () => false, bus, newsNames: names },
  });
  const handle = await desk.watchRow;
  assert.ok(handle !== undefined);
  await watchClock.advance(0);
  /* the step's first poll waits for the follow store's first answer, which a real read may give after the first tick */
  await until("the follow store's first answer", () => handle.newsStatus()?.follows === "ok");
  await watchClock.advance(5_000);
  await until("the seeding poll", () => asks.length === 1);
  assert.equal(handle.status().state, "watching", "the news rule alone is something to watch");
  await until("the conversation's start", () => fake.listeners.size === 1);
  const phone: string[] = [];
  desk.conversation?.setOutlet({ send: async (text) => { phone.push(text); return { sent: [`telegram:${phone.length}`] }; } });
  await until("the seeding poll's cursor", () => existsSync(join(deskDir(h), "news.cursor")));
  const time = "2026-11-30T15:21:00Z";
  items.push({ seq: 1, id: "cls:1", source: "cls", outlet: "财联社", time, seenAt: time, title: "英伟达遭SEC调查", summary: "", url: null, symbols: [], lang: "zh", importance: null });
  await watchClock.advance(35_000);
  await until("the push on the phone", () => phone.length === 1);
  assert.match(phone[0]!, /监管与诉讼/);
  assert.deepEqual(routes, ["stub/echo"], "one judgment, on the desk's route");
  assert.equal(identities, 1, "the window read once, for the poll that sent");
  const routed = JSON.parse(await rec.call("/data/desk/status")) as { body: DeskStatus };
  assert.deepEqual([routed.body.news?.rule, routed.body.news?.bus, routed.body.news?.budget], [true, "ok", { newsTokens: NEWS_TOKENS_DEFAULT, used: 0, narrowed: false, spent: false }],
    "the route carries the step's status, its budget on the default cap");
  await desk.dispose(0);

  /* watchRow's null: no news step, no news in the status, and the news rule alone is nothing to watch */
  const offClock = new WallClock("2026-11-30T15:20:45Z");
  const offRec = recorder();
  const off = installDesk(offRec, {
    ...base, home: join(TMP, "news-home-off"), sessionCtx: conversationRoot(() => "").ctx, quotes, schedule: schedule(),
    watchRow: { clock: offClock, tickMs: 5_000, edgar: null, alive: () => false, bus: null },
  });
  const offHandle = await off.watchRow;
  assert.ok(offHandle !== undefined);
  await offClock.advance(0);
  assert.equal(offHandle.newsStatus(), undefined);
  assert.equal(offHandle.status().state, "idle");
  const offRouted = JSON.parse(await offRec.call("/data/desk/status")) as { body: DeskStatus };
  assert.equal(Object.hasOwn(offRouted.body, "news"), false);
  await off.dispose(0);
});

test("the desk hands the watch the follows, the Account's symbols and a follow's price: a confirmed follow in the store is judged and its push priced abroad, the Account's US holdings join the rule's, and the status says both are ok", async () => {
  const root = join(TMP, "repo-follows");
  await mkdir(join(root, "desk", "journal"), { recursive: true });
  await writeFile(join(root, "desk", "rules.yml"), "- id: news\n  kind: news\n  symbols: [holdings]\n");
  const h = join(TMP, "follows-home");
  /* a follow confirmed through the store's own acts, as the card's click does: its ids are the store's */
  const ops = followOps({ home: h, now: () => Date.parse("2026-11-30T15:00:00Z"), log: () => {} });
  const proposal = await ops.propose({ name: "腾讯控股", kind: "company", listing: "HK", symbol: "00700", names: ["腾讯", "Tencent"], origin: { kind: "web" } });
  const { follow } = await ops.confirm(proposal.id);
  const timer = fakeTimer();
  const quotes: MarketQuoteSource = { snapshot: async () => ({ ok: true, generated_at: "2026-11-30T15:20:45Z", quotes: [], providers: [] }) };
  const items: BusItem[] = [];
  const asks: { after: number; symbols: string[] }[] = [];
  const bus: NewsBusRead = async (after, symbols) => {
    asks.push({ after, symbols: [...symbols] });
    return { epoch: "e1", next: items.at(-1)?.seq ?? 0, items: items.filter((i) => i.seq > after), sources: [] };
  };
  const names: NewsNamesRead = async () => ({});
  /* the root context's llm: each judgment pushes every candidate it reads, about the key it matched */
  const fake = conversationRoot(() => "");
  (fake.ctx as { llm?: unknown }).llm = {
    async *stream(options: { messages: { content: { text: string }[] }[] }) {
      const text = options.messages[0]!.content[0]!.text;
      const verdicts = [...text.matchAll(/^candidate (\S+) · .*? · (\S+) by (?:name|tag|ticker) /gm)].map((m) => ({
        id: m[1]!, about: m[2]!, decision: "push", story: "new", category: "监管与诉讼", certainty: "媒体报道", line: "L", why: "", fact: "",
      }));
      yield { type: "text-delta", text: JSON.stringify(verdicts) };
      yield { type: "finish", reason: { kind: "stop" } };
    },
  };
  /* the Account: MSFT held on a real venue, nothing on paper, and a seat read with no seat */
  const holdingsAsked: string[] = [];
  const account = {
    holdings: async (query: string) => {
      holdingsAsked.push(query);
      const rows = query === "" ? [{ class: "equity", key: "equity:MSFT", venues: [{ venue: "robinhood", venueName: "Robinhood", amount: 3 }] }] : [];
      return { status: 200, body: JSON.stringify({ rows }) };
    },
    account: { read: async () => ({ status: 200, body: "{}" }) },
  };
  /* the Market: Tencent's quote in Hong Kong */
  const quoteAsks: string[] = [];
  const listing = {
    explore: async () => ({ unreachable: "ECONNREFUSED" }),
    quotes: async (query: string) => {
      quoteAsks.push(query);
      const market = { price: 400, quoteAt: "2026-11-30T08:08:00Z", change24h: 4, changePct24h: 1.01, quoteFrom: "hk" };
      return { status: 200, body: JSON.stringify({ ok: true, quotes: [{ venue: "hk", symbol: "00700", market }] }) };
    },
  };
  const watchClock = new WallClock("2026-11-30T15:20:45Z");
  const rec = recorder();
  const desk = installDesk(rec, {
    enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
    root, route: { provider: "stub", model: "echo" }, installModelSelection: () => () => {}, log: () => {},
    home: h, sessionCtx: fake.ctx, quotes, account, listing,
    schedule: { clock: new WallClock("2026-11-30T15:20:45Z"), calendar: fakeCalendar({ "2026-11-30": "closed" }), tickMs: 86_400_000 },
    watchRow: { clock: watchClock, tickMs: 5_000, edgar: null, alive: () => false, bus, newsNames: names },
  });
  const handle = await desk.watchRow;
  assert.ok(handle !== undefined);
  await watchClock.advance(0);
  /* the step's first poll waits for the follow store's first answer, which a real read may give after the first tick */
  await until("the follow store's first answer", () => handle.newsStatus()?.follows === "ok");
  await watchClock.advance(5_000);
  await until("the seeding poll", () => asks.length === 1);
  await until("the conversation's start", () => fake.listeners.size === 1);
  const phone: string[] = [];
  desk.conversation?.setOutlet({ send: async (text) => { phone.push(text); return { sent: [`telegram:${phone.length}`] }; } });
  await until("the seeding poll's cursor", () => existsSync(join(deskDir(h), "news.cursor")));
  assert.deepEqual(asks[0]?.symbols, ["MSFT"], "the Account's US holding joins the rule's holdings");
  assert.deepEqual(holdingsAsked.sort(), ["", "paper=1"], "the real and the paper holdings, read once");

  const time = "2026-11-30T15:21:00Z";
  items.push({ seq: 1, id: "cls:1", source: "cls", outlet: "财联社", time, seenAt: time, title: "腾讯发布三季度业绩", summary: "", url: null, symbols: [], lang: "zh", importance: null });
  await watchClock.advance(35_000);
  await until("the push on the phone", () => phone.length === 1);
  assert.match(phone[0]!, /^腾讯控股 · 监管与诉讼 · 媒体报道\nL\n来源：财联社 10:21 \(ET\)\n00700\.HK 400 /, "the follow judged, priced in Hong Kong");
  assert.deepEqual(quoteAsks, ["pairs=hk%7C00700"]);
  const routed = JSON.parse(await rec.call("/data/desk/status")) as { body: DeskStatus };
  assert.deepEqual([routed.body.news?.follows, routed.body.news?.holdings], ["ok", "ok"]);
  assert.ok(routed.body.news?.names.some((n) => n.key === follow.id && n.follow === follow.id), JSON.stringify(routed.body.news?.names));
  await desk.dispose(0);
});

test("a news judge that cannot be wired costs the judge alone: the reads stand, the step runs, and one line says so", async () => {
  const root = join(TMP, "repo-news-no-judge");
  await mkdir(join(root, "desk", "journal"), { recursive: true });
  await writeFile(join(root, "desk", "rules.yml"), "- id: news\n  kind: news\n  symbols: [NVDA]\n");
  const timer = fakeTimer();
  const asks: number[] = [];
  const bus: NewsBusRead = async (after) => {
    asks.push(after);
    return { epoch: "e1", next: 0, items: [], sources: [] };
  };
  const names: NewsNamesRead = async () => ({});
  const fake = conversationRoot(() => "");
  /* an llm whose `stream` cannot even be looked at: src/news-judge.ts `hasStream` throws */
  (fake.ctx as { llm?: unknown }).llm = Object.defineProperty({}, "stream", { get: () => { throw new Error("the model registry is torn"); } });
  const logs: string[] = [];
  const watchClock = new WallClock("2026-11-30T15:20:45Z");
  const quotes: MarketQuoteSource = { snapshot: async () => ({ ok: true, generated_at: "2026-11-30T15:20:45Z", quotes: [], providers: [] }) };
  const desk = installDesk(recorder(), {
    enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
    root, route: { provider: "stub", model: "echo" }, installModelSelection: () => () => {}, log: (line) => { logs.push(line); },
    home: join(TMP, "news-home-no-judge"), sessionCtx: fake.ctx, quotes,
    schedule: { clock: new WallClock("2026-11-30T15:20:45Z"), calendar: fakeCalendar({ "2026-11-30": "closed" }), tickMs: 86_400_000 },
    watchRow: { clock: watchClock, tickMs: 5_000, edgar: null, alive: () => false, bus, newsNames: names },
  });
  const handle = await desk.watchRow;
  assert.ok(handle !== undefined);
  await watchClock.advance(0);
  /* the step's first poll waits for the follow store's first answer, which a real read may give after the first tick */
  await until("the follow store's first answer", () => handle.newsStatus()?.follows === "ok");
  await watchClock.advance(5_000);
  await until("the bus read", () => asks.length === 1);
  assert.equal(handle.newsStatus()?.rule, true);
  assert.deepEqual(logs.filter((line) => line.includes("news")), ["gravit-face: desk: the news judge could not be wired: the model registry is torn; the news step runs without it"]);
  await desk.dispose(0);
});

test("a delivered alert reaches the bound conversation's note with its source; unbound, nothing is noted", async () => {
  const run = async (label: string, bind: boolean): Promise<{ notes: DeskLine[]; phone: string[] }> => {
    const h = join(TMP, `note-${label}`);
    const root = join(TMP, `repo-note-${label}`);
    await mkdir(join(root, "desk", "journal"), { recursive: true });
    await writeFile(join(root, "desk", "levels.yml"), "- symbol: \"600519\"\n  kind: watch\n  price: 1400\n  when: cross_down\n  plan: reread the thesis\n  expires: 2027-12-31\n");
    const timer = fakeTimer();
    const watchClock = new WallClock("2026-12-01T02:00:00Z");
    let price: number | undefined;
    const quotes: MarketQuoteSource = {
      snapshot: async (assets) => {
        const at = new Date(watchClock.now()).toISOString();
        const priced = price === undefined ? [] : assets.filter((a) => a.symbol === "600519").map((a) => ({
          ...a, change: null, volume: null, volume_as_of: null, source: "market", feed: "tencent", basis: "previous_close" as const,
          cn: { phase: "trading", lastSession: null }, price: price!, prev_close: 1410, change_pct: null, as_of: at, received_at: at,
          quote_status: "live", market_status: "open", message: "",
        }));
        return { ok: true, generated_at: at, quotes: priced, providers: [] } as Awaited<ReturnType<MarketQuoteSource["snapshot"]>>;
      },
    };
    const cn = fakeCalendar({ "2026-12-01": { date: "2026-12-01", open: "2026-12-01T01:30:00Z", close: "2026-12-01T07:00:00Z", early: false } }, "fake XSHG", (n) => bjDate(new Date(n)));
    const fake = conversationRoot(() => "");
    const desk = installDesk(recorder(), {
      enabled: true, router: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
      root, route: { provider: "stub", model: "echo" }, installModelSelection: () => () => {}, log: () => {},
      home: h, sessionCtx: fake.ctx, quotes, alertDeadlineMs: 40,
      schedule: { clock: new WallClock("2026-12-01T02:00:00Z"), calendar: fakeCalendar({ "2026-11-30": "closed" }), tickMs: 86_400_000 },
      watchRow: { clock: watchClock, tickMs: 5_000, edgar: null, alive: () => false, calendars: { cn } },
    });
    const notes: DeskLine[] = [];
    if (bind) {
      desk.bindRouter({
        post: async () => ({ opened: true, sessionId: "conv-1" }), stop: async () => false, carry: async () => {},
        status: async () => ({ running: 0, waiting: 0 }), note: (line) => { notes.push(line); },
      });
    }
    const phone: string[] = [];
    desk.conversation!.setOutlet({ send: async (text) => { phone.push(text); return { sent: [`telegram:${phone.length}`] }; } });
    const handle = await desk.watchRow;
    assert.ok(handle !== undefined);
    await watchClock.advance(0);
    price = 1390;
    await watchClock.advance(10_000);
    await until("the alert", () => phone.some((t) => t.startsWith("600519")));
    if (bind) await until("the note", () => notes.length >= 1);
    else await new Promise((done) => setTimeout(done, 50));
    await desk.dispose(0);
    await rm(h, { recursive: true, force: true });
    return { notes, phone };
  };
  const bound = await run("bound", true);
  const alertNotes = bound.notes.filter((n) => n.kind === "alert" && n.label !== "annotation");
  assert.equal(alertNotes.length, 1, JSON.stringify(bound));
  const [n] = alertNotes as Extract<DeskLine, { kind: "alert" }>[];
  assert.match(n.alert, /^a-/);
  assert.equal(n.symbol, "600519");
  assert.equal(n.label, "watch");
  assert.equal(n.text, bound.phone.find((t) => t.startsWith("600519")), "the text the phone got");
  const unbound = await run("unbound", false);
  assert.ok(unbound.phone.length >= 1, "the alert still went to the phone");
  assert.deepEqual(unbound.notes, [], "no conversation bound: nothing noted");
});

/* Plan 4 Task 8: the news briefs' lane beside the alerts' lane, and the briefs' runner on the watch's chain. */

/** The wiring the conversation tests use, over a repository of its own under {@link TMP} and the schedule's fake clock. */
async function briefWiring(name: string, fake: ReturnType<typeof conversationRoot>) {
  const root = join(TMP, `repo-${name}`);
  await mkdir(join(root, "desk", "journal"), { recursive: true });
  const timer = fakeTimer();
  return {
    enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval },
    root, route: { provider: "stub", model: "echo" }, sessionCtx: fake.ctx, installModelSelection: () => () => {}, log: () => {},
    schedule: { clock: new WallClock("2026-11-27T17:00:00Z"), calendar: fakeCalendar({ "2026-11-27": "closed" }), tickMs: 86_400_000 },
  };
}

test("an enabled desk has a news-brief lane of its own beside the alerts' lane; a desk with no conversation has neither", async () => {
  const fake = conversationRoot(() => "");
  const desk = installDesk(recorder(), { ...await briefWiring("brief-lane", fake), home: join(TMP, "brief-lane-home") });
  assert.ok(desk.annotator !== undefined, "the alerts' lane");
  assert.ok(desk.newsBriefLane !== undefined, "and the briefs' lane");
  assert.notEqual(desk.newsBriefLane, desk.annotator, "a lane of its own");
  await desk.dispose(0);
  const timer = fakeTimer();
  const bare = installDesk(recorder(), { home: join(TMP, "brief-lane-bare"), enabled: true, watch: { setInterval: timer.setInterval, clearInterval: timer.clearInterval }, log: () => {} });
  assert.deepEqual([bare.annotator, bare.newsBriefLane], [undefined, undefined]);
  await bare.dispose(0);
});

test("the news-brief lane refuses with its own cap's line while the alerts' lane opens on the same ledger", async (t) => {
  const h = join(TMP, "brief-cap-home");
  const now = Date.parse("2026-11-27T17:00:00Z"); // 12:00 ET
  /* today's briefs spent 3,000,000 tokens: their cap, the default (no standing.yml); the day's cap is unset */
  await appendEvent(h, tokenTurn("2026-11-27T15:00:00.000Z", NEWS_BRIEF_SOURCE, [1_000_000, 0, 2_000_000, 0]));
  const fake = conversationRoot(() => "");
  const desk = installDesk(recorder(), { ...await briefWiring("brief-cap", fake), home: h, now: () => now });
  /* disposed whatever the test finds: the alerts' lane's check waits for a turn that never comes */
  t.after(() => desk.dispose(0));
  await until("the conversation's start", () => fake.listeners.size === 1);
  const made = fake.state.creates;
  const post = {
    text: "the brief's post", source: { kind: "alert" as const, symbol: "NVDA", rule: "news" }, replyTo: "telegram:1",
    message: { kind: NEWS_BRIEF_SOURCE, story: "s-000000000001", alert: "a-000000000001", symbol: "NVDA", pass: "p-000000000001" },
  };
  assert.deepEqual(await desk.newsBriefLane!.post(post),
    { refused: "budget", line: newsBriefBudgetLine({ newsBriefTokens: NEWS_BRIEF_TOKENS_DEFAULT, used: 3_000_000, spent: true }) });
  assert.equal(fake.state.creates, made, "a spent cap makes no agent");
  const opened = await desk.annotator!.post({ ...post, message: { kind: "alert", alert: "a-000000000002", symbol: "NVDA", pass: "p-000000000002" } });
  assert.equal("opened" in opened, true, JSON.stringify(opened));
  assert.equal(fake.state.creates, made + 1, "the alerts' lane, on the same ledger, made its agent");
});

test("disposeLanes begins every lane's dispose before any ends, and resolves once all have", async () => {
  const started: string[] = [];
  const release = new Map<string, () => void>();
  const lane = (name: string) => ({
    dispose: () => {
      started.push(name);
      return new Promise<void>((done) => { release.set(name, done); });
    },
  });
  let resolved = false;
  const all = disposeLanes([lane("runner"), undefined, lane("alerts"), lane("briefs")]).then(() => { resolved = true; });
  assert.deepEqual(started, ["runner", "alerts", "briefs"], "each begun at once, before any is released");
  release.get("alerts")!();
  release.get("runner")!();
  await new Promise((done) => setImmediate(done));
  assert.equal(resolved, false, "one still under way");
  release.get("briefs")!();
  await all;
  assert.equal(resolved, true);
  /* a dispose that throws stops none of the others */
  const after: string[] = [];
  await disposeLanes([{ dispose: () => { throw new Error("torn"); } }, { dispose: async () => { after.push("next"); } }]);
  assert.deepEqual(after, ["next"]);
});

/** An enabled desk on a news rule over NVDA, as main.ts wires one: a judge on the root context's llm that pushes every
 * candidate, the watch's news reads over a scripted bus, gravit's one conversation bound (what it is noted), the phone
 * recorded; `ledger`, alerts.jsonl's lines before it starts; `briefsSpent`, today's briefs' token cap spent before it
 * starts (the desk then on the watch's clock, so the cap reads that day). Resolves once the seeding poll wrote its
 * cursor; a bus item pushed then and the clock advanced 35 s is judged and pushed. Monday 2026-11-30, 10:20:45 ET. */
async function newsDesk(name: string, ledger: readonly Record<string, unknown>[] = [], opts: { briefsSpent?: true } = {}) {
  const fake = conversationRoot(() => "");
  const wiring = await briefWiring(name, fake);
  await writeFile(join(wiring.root, "desk", "rules.yml"), "- id: news\n  kind: news\n  symbols: [NVDA]\n");
  (fake.ctx as { llm?: unknown }).llm = {
    async *stream(options: { messages: { content: { text: string }[] }[] }) {
      const ids = [...options.messages[0]!.content[0]!.text.matchAll(/^candidate (\S+) · /gm)].map((m) => m[1]!);
      yield { type: "text-delta", text: JSON.stringify(ids.map((id) => ({ id, about: "NVDA", decision: "push", story: "new", category: "监管与诉讼", certainty: "媒体报道", line: "L", why: "", fact: "" }))) };
      yield { type: "finish", reason: { kind: "stop" } };
    },
  };
  const items: BusItem[] = [];
  const bus: NewsBusRead = async (after) => ({ epoch: "e1", next: items.at(-1)?.seq ?? 0, items: items.filter((i) => i.seq > after), sources: [] });
  const names: NewsNamesRead = async () => ({ NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] } });
  const quotes: MarketQuoteSource = { snapshot: async () => ({ ok: true, generated_at: "2026-11-30T15:20:45Z", quotes: [], providers: [] }) };
  const watchClock = new WallClock("2026-11-30T15:20:45Z");
  const h = join(TMP, `${name}-home`);
  await mkdir(deskDir(h), { recursive: true });
  if (ledger.length > 0) await writeFile(join(deskDir(h), ALERTS_FILE), ledger.map((l) => `${JSON.stringify(l)}\n`).join(""));
  if (opts.briefsSpent === true) await appendEvent(h, tokenTurn("2026-11-30T15:00:00.000Z", NEWS_BRIEF_SOURCE, [1_000_000, 0, 2_000_000, 0]));
  const desk = installDesk(recorder(), {
    ...wiring, home: h, router: true, quotes, ...(opts.briefsSpent === true ? { now: () => watchClock.now() } : {}),
    schedule: { clock: new WallClock("2026-11-30T15:20:45Z"), calendar: fakeCalendar({ "2026-11-30": "closed" }), tickMs: 86_400_000 },
    watchRow: { clock: watchClock, tickMs: 5_000, edgar: null, alive: () => false, bus, newsNames: names },
  });
  const notes: DeskLine[] = [];
  desk.bindRouter({
    post: async () => ({ opened: true, sessionId: "conv-1" }), stop: async () => false, carry: async () => {},
    status: async () => ({ running: 0, waiting: 0 }), note: (line) => { notes.push(line); },
  });
  const phone: { text: string; replyTo?: string }[] = [];
  desk.conversation!.setOutlet({ send: async (text, opts) => { phone.push({ text, ...(opts.replyTo === undefined ? {} : { replyTo: opts.replyTo }) }); return { sent: [`telegram:${phone.length}`] }; } });
  const handle = await desk.watchRow;
  assert.ok(handle !== undefined);
  await watchClock.advance(0);
  await until("the follow store's first answer", () => handle.newsStatus()?.follows === "ok");
  await watchClock.advance(5_000);
  await until("the seeding poll's cursor", () => existsSync(join(deskDir(h), "news.cursor")));
  return { desk, fake, h, items, notes, phone, watchClock };
}

/** A bus item of 财联社's at `time`, its link `url`. */
const clsItem = (seq: number, title: string, time: string, url: string | null = null): BusItem =>
  ({ seq, id: `cls:${seq}`, source: "cls", outlet: "财联社", time, seenAt: time, title, summary: "", url, symbols: [], lang: "zh", importance: null });

test("a news push's brief runs on the briefs' lane: its annotation and annotated lines carry post news-brief and the push's pass, its turn is a news-brief turn, its reply ends with the invitation under the push, and its note starts with the story", async (t) => {
  const { desk, fake, h, items, notes, phone, watchClock } = await newsDesk("brief-run");
  /* disposed whatever the test finds: a brief left waiting on its lane holds the process for its deadline */
  t.after(() => desk.dispose(0));
  items.push(clsItem(1, "英伟达遭SEC调查", "2026-11-30T15:21:00Z", "https://www.cls.cn/detail/1"));
  await watchClock.advance(35_000);
  await until("the push on the phone", () => phone.length === 1);
  assert.equal(phone[0]!.text.split("\n").at(-1), "简报随后", "the push promises its brief");

  /* the brief: a fresh desk agent of the briefs' lane, its message's source the brief's */
  await until("the brief's agent", () => fake.agents.length === 1 && fake.agents[0]!.followups.length === 1);
  const agent = fake.agents[0]!;
  const source = (agent.followups[0] as { source: Record<string, unknown> }).source;
  const lines = (): Record<string, unknown>[] => readFileSync(join(deskDir(h), ALERTS_FILE), "utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Record<string, unknown>);
  const push = lines().find((l) => l.kind === "alert")!;
  assert.deepEqual(source, { kind: NEWS_BRIEF_SOURCE, story: String(push.key).slice("news:".length), alert: push.id, symbol: "NVDA", pass: push.pass });
  const emit = (type: string, data: Record<string, unknown>): void => {
    for (const listener of fake.listeners) (listener as (session: { id: string }, event: EventLike) => void)({ id: agent.id }, { type, seq: 0, data });
  };
  const B = "发生了什么：据路透报道，SEC 调查英伟达的会计处理。";
  emit("turn/start", { turn: 1 });
  emit("user/message", { turn: 1, source });
  emit("assistant/message", {
    turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 120 },
    message: { id: "a-brief", role: "assistant", content: [{ type: "text", text: B }], source: { kind: "model", provider: "stub", model: "echo" } },
  });
  emit("step/end", { turn: 1, step: 1 });
  emit("turn/end", { turn: 1, reason: { kind: "completed" } });
  await until("the brief's annotated line", () => lines().some((l) => l.kind === "annotated"));

  const reply = `${B}\n${NEWS_BRIEF_INVITE}`;
  assert.deepEqual(phone[1], { text: reply, replyTo: "telegram:1" }, "the brief under the push, the invitation its last line");
  assert.deepEqual(lines().filter((l) => l.kind === "annotation").map((l) => [l.pass, l.alerts, l.result, l.sessionId, l.post]),
    [[push.pass, [push.id], "opened", agent.id, NEWS_BRIEF_SOURCE]]);
  assert.deepEqual(lines().filter((l) => l.kind === "annotated").map((l) => [l.pass, l.sessionId, l.outcome, l.text, l.post]),
    [[push.pass, agent.id, "ended", reply, NEWS_BRIEF_SOURCE]], "the lane's own record, marked and under the push's pass");
  const turns = (await readEvents(h)).events.flatMap((e) => (e.kind === "desk-turn" ? [e] : []));
  assert.deepEqual(turns.map((e) => [e.sessionId, e.source]), [[agent.id, NEWS_BRIEF_SOURCE]], "the briefs' cap sums this turn");
  const story = String(push.key).slice("news:".length);
  assert.deepEqual(notes.map((n) => (n.kind === "alert" ? [n.label, n.text] : [n.kind])), [
    ["news", `${phone[0]!.text}\n\nnews story: ${story}\nsources: https://www.cls.cn/detail/1`],
    [NEWS_BRIEF_SOURCE, `news story: ${story}\nsources: https://www.cls.cn/detail/1\nnames in the brief: none\n\n${reply}`],
  ]);
});

test("the desk counts the day's briefs from the watch's first read: eleven words and an orphan found lost, the next push promises the twelfth and the one after is full", async (t) => {
  /* eleven of today's pushes ended 简报随后 and went; a twelfth, raised 30 minutes before the start, never went: the
   * watch finds it lost, though alerts.jsonl alone still reads it as a word given */
  const pushAlert = (id: string, t: string, story: string): Record<string, unknown> => ({
    t, kind: "alert", id, pass: `p-${id}`, date: "2026-11-30", key: `news:${story}`, market: "us", symbol: "NVDA", label: "news",
    gap: false, quote: null, holding: null, plan: null, source: { file: "desk/rules.yml", index: 0 }, decision: "send", annotate: false,
    trigger: {
      type: "news", story, items: [`cls:9${id.slice(2)}`], category: "监管与诉讼", certainty: "媒体报道", about: "NVDA", decision: "push", judged: true,
      label: "NVDA", line: "L", text: "NVDA · 监管与诉讼 · 媒体报道\nL\n简报随后",
    },
  });
  const ledger = [
    ...Array.from({ length: 11 }, (_, i) => {
      const t = new Date(Date.parse("2026-11-30T06:00:00.000Z") + i * 1_800_000).toISOString();
      return [pushAlert(`a-${i}`, t, `s-0000000002${String(i).padStart(2, "0")}`), { t, kind: "delivered", id: `a-${i}`, delivery: { sent: [`telegram:${50 + i}`] }, latency: { tradeMs: null, receivedMs: null } }];
    }).flat(),
    pushAlert("a-orphan", "2026-11-30T14:50:45.000Z", "s-000000000299"),
  ];
  const { desk, items, phone, watchClock } = await newsDesk("brief-count", ledger);
  /* disposed whatever the test finds: a brief left waiting on its lane holds the process for its deadline */
  t.after(() => desk.dispose(0));
  items.push(clsItem(1, "英伟达遭SEC调查", "2026-11-30T15:21:00Z"), clsItem(2, "英伟达CFO辞职", "2026-11-30T15:21:10Z"));
  await watchClock.advance(35_000);
  const pushed = (): (string | undefined)[] => phone.filter((p) => p.text.startsWith("NVDA · ")).map((p) => p.text.split("\n").at(-1));
  await until("the two pushes", () => pushed().length === 2);
  assert.deepEqual(pushed(), ["简报随后", "今日简报已满"], "eleven counted, the orphan not: the first is the twelfth promised");
});

test("with the briefs' cap spent, the first push's brief is refused under it in the cap's line, once, and the pushes after it say 今日简报已满 with nothing under them", async (t) => {
  const { desk, fake, h, items, phone, watchClock } = await newsDesk("brief-spent", [], { briefsSpent: true });
  /* disposed whatever the test finds: a brief left waiting on its lane holds the process for its deadline */
  t.after(() => desk.dispose(0));
  items.push(clsItem(1, "英伟达遭SEC调查", "2026-11-30T15:21:00Z"));
  await watchClock.advance(35_000);
  await until("the push and the line under it", () => phone.length === 2);
  assert.equal(phone[0]!.text.split("\n").at(-1), "简报随后", "the first push promises: the runner learns the cap from the lane's refusal");
  const spent = newsBriefBudgetLine({ newsBriefTokens: NEWS_BRIEF_TOKENS_DEFAULT, used: 3_000_000, spent: true });
  assert.deepEqual(phone[1], { text: `${spent}\n${NEWS_BRIEF_INVITE}`, replyTo: "telegram:1" }, "the cap's line under the headline, the invitation last");
  /* the next poll's two pushes: the day is full, and nothing goes under either */
  items.push(clsItem(2, "英伟达CFO辞职", "2026-11-30T15:21:30Z"), clsItem(3, "英伟达获新订单", "2026-11-30T15:21:40Z"));
  await watchClock.advance(35_000);
  await until("the next two pushes", () => phone.length === 4);
  assert.deepEqual(phone.slice(2).map((p) => [p.text.split("\n").at(-1), p.replyTo]), [["今日简报已满", undefined], ["今日简报已满", undefined]]);
  await desk.dispose(0);
  assert.equal(phone.length, 4, "no second line of the cap's");
  assert.equal(fake.agents.length, 0, "and no brief's agent made");
  const lines = readFileSync(join(deskDir(h), ALERTS_FILE), "utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Record<string, unknown>);
  assert.deepEqual(lines.filter((l) => l.kind === "annotated").map((l) => [l.outcome, l.post]), [["refused", NEWS_BRIEF_SOURCE]], "one refusal recorded");
});

/* P3: the watch's lines (the P3 plan's Task 10), appended by deskStatusLines after P2's. */

const quietToday = (): MarketWatchStatus["today"] => ({ sent: 0, suppressed: { cooldown: 0, cap: 0, muted: 0, off: 0, window: 0 }, repeats: 0 });

/** A watch watching both markets on Monday 2026-11-30: 12 US symbols polled at 10:21 ET, the A shares' Tuesday session ahead. */
function watching(): WatchStatus {
  return {
    state: "watching",
    markets: {
      us: {
        state: "polling", session: { date: "2026-11-30", open: "2026-11-30T14:30:00.000Z", close: "2026-11-30T21:00:00.000Z" }, watched: 12, notWatched: [],
        lastPollAt: "2026-11-30T15:21:00.000Z", today: { sent: 5, suppressed: { cooldown: 0, cap: 2, muted: 1, off: 0, window: 0 }, repeats: 4 },
      },
      cn: {
        state: "waiting", session: { date: "2026-12-01", open: "2026-12-01T01:30:00.000Z", close: "2026-12-01T07:00:00.000Z" }, watched: 3, notWatched: [],
        today: { ...quietToday(), sent: 1 },
      },
    },
    muted: { setAt: "2026-11-30T15:00:00.000Z", by: "telegram", until: "2026-11-30T17:00:00.000Z" },
    files: [
      { file: "desk/levels.yml", kind: "levels", entries: 7, refusals: [{ file: "desk/levels.yml", index: 2, reason: "r" }, { file: "desk/levels.yml", index: 5, reason: "r" }], loadedAt: "2026-11-30T14:00:00.000Z" },
      { file: "desk/holdings.yml", kind: "holdings", entries: 2, refusals: [] },
      { file: "desk/rules.yml", kind: "rules", missing: true, entries: 0, refusals: [] },
    ],
    near: [], marks: [], pending: 2, recent: [],
    filings: { state: "no-contact", symbols: 0, aShares: 0, seeded: 0 },
    rules: [],
    levels: 0,
  };
}

test("watchLines print the watch, each market, today's alerts, the batch, the mute, the filings and the refused files exactly", () => {
  const now = new Date("2026-11-30T15:30:00Z"); // 10:30 ET
  assert.deepEqual(watchLines(watching(), now), [
    "watch: watching",
    "watch US: polling the 2026-11-30 session, 12 symbols, last poll 10:21 ET",
    "watch A shares: the 2026-12-01 session opens at 20:30 ET",
    "alerts today (US): 5 sent, 3 suppressed (cap 2, muted 1), 4 repeats in a cooldown",
    "alerts today (A shares): 1 sent",
    "alerts: 2 held for the next hour's batch",
    "alerts: muted until 12:00 ET (npm run desk -- unmute)",
    "filings: off: set ALPHA_EDGAR_USER_AGENT",
    "watch files refused: desk/levels.yml 2 of 9",
  ]);
});

test("watchLines: each state, each market phase, the filings' phrases, an unreadable alert ledger and a file refused whole", () => {
  const now = new Date("2026-11-30T15:30:00Z");
  const off = (): MarketWatchStatus => ({ state: "off", watched: 0, notWatched: [], today: quietToday() });
  const bare: WatchStatus = { ...watching(), markets: { us: off(), cn: off() }, files: [], pending: 0, filings: { state: "off", symbols: 0, aShares: 0, seeded: 0 } };
  delete bare.muted;
  assert.deepEqual(watchLines({ ...bare, state: "starting" }, now), ["watch: starting", "filings: off"], "a market with no source has no line");
  assert.deepEqual(watchLines({ ...bare, state: "idle" }, now)[0], "watch: nothing to watch");
  assert.deepEqual(watchLines({ ...bare, state: "stopped" }, now)[0], "watch: stopped");
  assert.deepEqual(watchLines({ ...bare, state: "held-elsewhere", holder: { pid: 4242, since: "2026-11-30T13:00:00.000Z" } }, now)[0],
    "watch: another face (pid 4242) holds the watch on this home");
  assert.deepEqual(watchLines({ ...bare, state: "lease-failed", leaseError: "EACCES" }, now)[0], "watch: off today: its lease cannot be written (EACCES)");

  const session = { date: "2026-11-30", open: "2026-11-30T14:30:00.000Z", close: "2026-11-30T21:00:00.000Z" };
  const us = (m: Partial<MarketWatchStatus>): string[] => watchLines({ ...bare, markets: { us: { ...off(), ...m }, cn: off() } }, now).slice(1, -1);
  assert.deepEqual(us({ state: "no-calendar", lastError: "the market calendar failed (exit 1)" }), ["watch US: no calendar today; the market calendar failed (exit 1)"]);
  assert.deepEqual(us({ state: "closed" }), ["watch US: closed today"]);
  assert.deepEqual(us({ state: "polling", session, watched: 40, notWatched: ["ZZ1", "ZZ2"] }), ["watch US: polling the 2026-11-30 session, 40 symbols, no poll yet; not watched: 2"]);
  assert.deepEqual(us({ state: "after-close", session, lastPollAt: "2026-11-29T20:59:00.000Z" }), ["watch US: the 2026-11-30 session has closed"]);
  assert.deepEqual(us({ state: "closed", today: { ...quietToday(), suppressed: { ...quietToday().suppressed, off: 3, window: 1 } } }),
    ["watch US: closed today", "alerts today (US): 0 sent, 4 suppressed (off 3, window 1)"], "a market with a suppressed record today has its count");
  assert.deepEqual(us({ state: "closed", today: { ...quietToday(), repeats: 2 } }), ["watch US: closed today", "alerts today (US): 0 sent, 2 repeats in a cooldown"]);

  const filings = (f: WatchStatus["filings"]): string => watchLines({ ...bare, filings: f }, now).at(-1) as string;
  assert.equal(filings({ state: "polling", symbols: 14, aShares: 2, seeded: 14, lastPollAt: "2026-11-30T15:25:00.000Z" }), "filings: polling, 14 symbols, last poll 10:25 ET");
  assert.equal(filings({ state: "polling", symbols: 14, aShares: 0, seeded: 3 }), "filings: polling, 14 symbols, no poll yet");
  assert.equal(filings({ state: "polling", symbols: 14, aShares: 0, seeded: 13, lastPollAt: "2026-11-30T15:25:00.000Z", lastError: "NVDA: HTTP 500" }),
    "filings: polling, 14 symbols, last poll 10:25 ET; last error NVDA: HTTP 500");
  assert.equal(filings({ state: "refused-today", symbols: 14, aShares: 0, seeded: 0, lastError: "403" }), "filings: off until tomorrow: SEC refused the requests");

  assert.deepEqual(watchLines({ ...bare, muted: { setAt: "2026-11-30T15:00:00.000Z", by: "terminal" }, ledgerError: "EACCES" }, now).slice(1, -1), [
    "alerts: muted until a terminal lifts it (npm run desk -- unmute)",
    "alerts: the ledger cannot be read (EACCES), so the watch sends nothing until it can",
  ]);
  const long = "x".repeat(120);
  assert.deepEqual(watchLines({ ...bare, files: [
    { file: "desk/levels.yml", kind: "levels", entries: 3, refusals: [], error: long, loadedAt: "2026-11-30T14:00:00.000Z" },
    { file: "desk/rules.yml", kind: "rules", entries: 1, refusals: [{ file: "desk/rules.yml", index: 0, reason: "r" }] },
  ] }, now).at(-1), `watch files refused: desk/levels.yml (${"x".repeat(79)}…); desk/rules.yml 1 of 2`);
});

test("deskStatusLines appends the watch's lines after P2's", () => {
  const now = new Date("2026-11-30T15:30:00Z");
  const base: DeskStatus = {
    ok: true, pid: 7, version: "v", bootedAt: "2026-11-30T14:00:00.000Z", uptimeMs: 90 * 60_000, desk: { enabled: true, dir: "/d" },
    asleep: [], runs: [], turnsToday: { count: 0, usage: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } },
    budget: { used: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, total: 0 }, spent: false },
  };
  assert.deepEqual(deskStatusLines({ ...base, watch: watching() }, now), [...deskStatusLines(base, now), ...watchLines(watching(), now)]);
  assert.equal(deskStatusLines({ ...base, watch: watching() }, now).at(-1), "watch files refused: desk/levels.yml 2 of 9");
});

/* ---------- the rail's desk lines (one-entry plan 3 task 5) ---------- */

const RAIL_NOW = Date.parse("2026-11-10T18:00:00.000Z"); /* 13:00 ET */
const railOrder = (id: string, dir: string, extra: Partial<StandingStatus["orders"][number]> = {}): StandingStatus["orders"][number] => ({
  id, dir, file: "x.md", at: "15:30", wake: true, enabled: true, expires: "2027-01-01", expired: false, hash: "ok", ...extra,
});
const railStanding = (over: Partial<StandingStatus> = {}): StandingStatus => ({
  file: { path: "standing.yml", state: "loaded" }, calendar: { clock: "x", state: "ok" }, orders: [], queued: [], recent: [], ...over,
});
const firing = (key: string, over: Partial<FiringSummary> = {}): FiringSummary => {
  const [order, date] = key.split(":") as [string, string];
  return { key, order, date, kind: "finished", outcome: "ended", t: "2026-11-10T15:00:00.000Z", sessionId: "s-" + order, wallMs: 60_000, ...over };
};

test("rail: scheduled lines carry each order's next firing and last outcome", async () => {
  const h = await home();
  const last = firing("preclose:2026-11-09", { t: "2026-11-09T20:30:00.000Z" });
  const standing = railStanding({ orders: [
    railOrder("preclose", "desk", { nextAnchor: "2026-11-10T20:30:00.000Z", last }),
    railOrder("report", "strategies/alpha", { enabled: false, expired: true }),
  ] });
  const got = await deskLines({ home: h, standing: () => standing, now: () => RAIL_NOW });
  assert.deepEqual(got?.scheduled, [
    { order: "preclose", next: "2026-11-10T20:30:00.000Z", last: { outcome: "ended", t: last.t, sessionId: "s-preclose" }, enabled: true, expired: false },
    { order: "report", strategy: "alpha", enabled: false, expired: true },
  ]);
  assert.equal(await deskLines({ home: h, standing: () => undefined, now: () => RAIL_NOW }), undefined, "no standing status: no desk");
});

test("rail: today's firings are lines; yesterday's are not", async () => {
  const h = await home();
  const standing = railStanding({
    running: { key: "preclose:2026-11-10", startedAt: "2026-11-10T17:55:00.000Z", sessionId: "s-run" },
    recent: [firing("report:2026-11-10"), firing("old:2026-11-09", { t: "2026-11-10T04:00:00.000Z" })],
  });
  const got = await deskLines({ home: h, standing: () => standing, now: () => RAIL_NOW });
  assert.deepEqual(got?.lines.map((l) => [l.id, l.title, l.state]), [["preclose:2026-11-10", "preclose", "running"], ["report:2026-11-10", "report", "done"]]);
  assert.equal(got?.lines[1]?.startedAt, "2026-11-10T14:59:00.000Z");
  assert.equal(got?.lines[1]?.endedAt, "2026-11-10T15:00:00.000Z");
  assert.equal(got?.lines[1]?.sessionId, "s-report");
});

test("rail: a failed firing reads failed", async () => {
  const h = await home();
  const standing = railStanding({ recent: [
    firing("a:2026-11-10", { outcome: "timed-out" }), firing("b:2026-11-10", { kind: "refused", outcome: "budget" }), firing("c:2026-11-10", { outcome: "fence" }),
  ] });
  const got = await deskLines({ home: h, standing: () => standing, now: () => RAIL_NOW });
  assert.deepEqual(got?.lines.map((l) => l.state), ["failed", "failed", "failed"]);
});

test("rail: an annotation line carries its text, cut", async () => {
  const h = await home();
  const alert = { t: "2026-11-10T16:00:00.000Z", kind: "alert", id: "a1", pass: "p1", date: "2026-11-10", key: "k", market: "us", symbol: "NVDA", label: "x", trigger: "t", gap: 1, decision: "send" };
  const alert2 = { ...alert, id: "a2", symbol: "AMD" };
  const ann = (pass: string, t: string, text: string, outcome = "ended") => ({ t, kind: "annotated", pass, sessionId: "s-" + pass, outcome, sent: [], text });
  await mkdir(deskDir(h), { recursive: true });
  const lines = [alert, alert2, ann("p1", "2026-11-10T16:05:00.000Z", "x".repeat(900)), ann("p0", "2026-11-09T16:05:00.000Z", "yesterday"), ann("p2", "2026-11-10T17:00:00.000Z", "", "failed")];
  await writeFile(join(deskDir(h), ALERTS_FILE), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const got = await deskLines({ home: h, standing: () => railStanding(), now: () => RAIL_NOW });
  assert.deepEqual(got?.lines.map((l) => [l.id, l.title, l.state, l.kind]), [["annotation:p2", "p2", "failed", "annotation"], ["annotation:p1", "NVDA AMD", "done", "annotation"]]);
  assert.equal(got?.lines[1]?.text?.length, RAIL_TEXT_MAX);
  assert.equal(got?.lines[0]?.text, undefined);
  assert.equal(got?.lines[1]?.sessionId, "s-p1");
});

test("rail: an annotation a restart cut, closed by the watch's record, reads failed", async () => {
  const h = await home();
  const line = "a restart cut the desk's reason for NVDA x 11:00 ET; reply to the alert to ask again";
  await mkdir(deskDir(h), { recursive: true });
  await writeFile(join(deskDir(h), ALERTS_FILE), `${JSON.stringify({ t: "2026-11-10T16:05:00.000Z", kind: "annotated", pass: "p1", sessionId: "", outcome: "restart", sent: [], text: line })}\n`);
  const got = await deskLines({ home: h, standing: () => railStanding(), now: () => RAIL_NOW });
  assert.deepEqual(got?.lines.map((l) => [l.id, l.state, l.text]), [["annotation:p1", "failed", line]]);
});
