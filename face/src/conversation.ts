// face/src/conversation.ts
/** The conversation: gravit's one router session, the operator's one entry (docs/superpowers/specs/
 * 2026-11-08-one-entry-router-design.md §5.2, §5.10).
 *
 * WHERE IT LIVES. A runtime-root session of the `gravit-router` preset (src/router-preset.ts) whose cwd is
 * `$DSH_HOME/face/conversation/` ({@link conversationDir}) - outside the repository, so no `GRAVIT.md` or skill root a
 * worker writes there can steer it, and a renamed repository cannot strand it - with `workspace-write` pinned inside
 * creation setup, as the desk's session is (src/desk-session.ts `createDeskAgent`).
 *
 * FOUND BY RECORD. The face records the session's id as a `conversation` line in the desk's ledger (src/desk.ts) and
 * resumes the last one at boot ({@link ensureConversation}). What the ledger names is checked, never trusted: a session
 * on another preset, or one dsh will not resume, gives a new conversation, recorded `new`, with one line. A folder never
 * does: a missing folder is made again, and a header that names another folder is pointed here with the working-
 * directory service's `set`.
 *
 * THE FENCE. Every turn's start makes the folder again if it went, then is checked as the desk journal's is
 * ({@link conversationFence}): no instruction file,
 * skill root or symlink in the folder, and no `.git` in any directory above it - a project root above would make dsh
 * read `GRAVIT.md` along the chain down to the folder. A violation cuts the turn and keeps its inbox.
 *
 * SUPERVISION. {@link installConversation} runs src/desk-session.ts `superviseDeskTurns` over the session with the
 * desk's 300 s cut ({@link CONVERSATION_DEADLINE_MS}): the router runs no shell, so a turn that long is stuck. Its turns'
 * ends write no `desk-turn` and count against no budget; an abnormal end is one log line. The supervision is also how the
 * task tools know whose turn is running ({@link ConversationHandle.operatorTurn}).
 *
 * THE PHONE (plan 3). A text from the phone reaches the conversation through {@link ConversationHandle.post}, the desk
 * conversation's post (src/desk-conversation.ts) without its budget and its desk state: one at a time, the pause first
 * (a paused post refuses with the paused line), then the fence, then the key - the message's id - checked against the
 * conversation's log, its inbox and what this handle sent, so a text the bridge sends twice opens one turn; then the
 * message, its provenance line first, and the log flushed. Texts close together are one turn's: a text posted while
 * an earlier phone text still waits on the inbox's next-turn list - a turn runs and has not claimed it, or one failed
 * and left it there - is folded with the latest such message ({@link phoneTexts}): that message taken off the inbox
 * and one followed up in its stead, at the end of the list, so it wakes an idle conversation as any followup does -
 * one message under the newest text's key, its content each text's own parts in order - its provenance line, with its
 * time and network, and an alert reply's context - and its source the newest text's network and id with `texts`,
 * every text's key, network, id, time and count of parts. A text for an idle conversation with nothing waiting still
 * opens its turn at once, and one whose predecessor a turn has claimed is a message of its own; no timer waits for
 * more. Every folded key is checked as a message's id is (the log, the inbox, `sent`), the
 * requeue and `/stop` move the folded message whole, and a carry names each text. Its turn's answer goes to the newest
 * text's network alone, when the texts came through several. A phone text's turn is the operator's, as the browser's is
 * ({@link OPERATOR_SOURCES}); a schedule, alert or routine line injected into the conversation ({@link INJECTED_KINDS}) never
 * names a turn and never makes one someone else's.
 *
 * THE DESK'S LINES (plan 3). What a firing, an annotation or a watch alert sent the phone is noted in the conversation
 * ({@link ConversationHandle.note}, through src/desk.ts once the conversation is bound): one `user` message with a
 * fixed id, its body quoted as data in a `desk-data` fence ({@link noteMessage}), injected to the next step - it wakes
 * nothing, and the next turn claims it as context. Never into a turn under way: dsh does not end a turn while its
 * next-step list holds a message, so a line injected mid-turn would add a model step and the turn's answer - a phone's
 * reply - could become the reaction to the alert. A line noted while the conversation is busy is held, by its id, and
 * injected at the conversation's next `agent/status` idle, before the relay's pump, so the next relay or operator turn
 * claims it. Its id is checked as a phone text's key is, so a line noted twice is one message. Nothing sent, nothing
 * noted: a paused desk notes nothing; and with no conversation held - before the boot's ensure, or after dispose - a
 * line is not noted (a note never opens the conversation). A line held, or injected on an idle conversation and never
 * claimed, is dropped at shutdown: dsh's teardown clears the inbox, no carry names it, and the phone already has it.
 * The relay (src/task-relay.ts) does not wait for such a line.
 *
 * ANSWERS (plan 3). At a turn's end the conversation answers the phone through `deps.deliver` - the desk
 * conversation's `deliver`, the pause's choke point (src/desk-conversation.ts), absent with the desk off, when nothing
 * is sent: a turn that logged a phone text - whatever message named it, a parked browser steer claimed first included -
 * sends its reply (src/desk-conversation.ts `replyOf`: the answer, the cut line, the
 * refusal; its failure line saying gravit, not the desk) as `chat` to the network the last such text came through; a task report's turn sends it to the network of the
 * phone that asked for the task (its brief's `origin`, src/task-view.ts `briefOrigin`); every other turn - the
 * browser's, a web task's report - sends nothing. Deliveries go in turn order. Still no `desk-turn` is written (a turn
 * a crash cut is the one exception, A RESTART).
 *
 * A RESTART (plan 3). The phone's `/stop` ({@link ConversationHandle.stop}) cuts the work under way and keeps the queue
 * behind it (src/desk-session.ts `cancelKeepingQueue`). dsh's teardown clears the inbox, so at dispose the phone's part
 * is one `desk-carry` in the ledger, as the desk's is (src/desk-conversation.ts WHAT A GRACEFUL STOP CARRIED): the
 * phone texts dsh claimed for the open turn and has not logged (`deps.onClaimed`), then those waiting on the inbox - at
 * most {@link CARRY_MAX}, each cut at {@link CARRY_TEXT_MAX} characters - and, when the open turn holds a phone text,
 * that turn as the carry's `cut`. {@link ConversationHandle.carry} - which src/desk.ts calls once the conversation is
 * bound to the phone and the outlet is set - answers every carry no `desk-carried` names, oldest first, a desk's from
 * before the one entry included: each text posted again as a phone post with its own key - one the log already holds
 * is skipped - its provenance line saying `(carried over a restart)`; then the cut turn's restart line
 * (src/desk-session.ts `cutPhoneTurnLine`) to the network its key names, unless that turn's line was already sent (a
 * `desk-turn` cancelled by `restart`: the desk's boot's, or a crash's below); then the `desk-carried`. A refused post
 * (the pause, the fence) stops the carrying for a later boot, with one line. A crash leaves the inbox's durable
 * projection instead: a resumed conversation sends its phone texts again, as it does its task messages. And no carry
 * names the turn the crash cut, so the first open of a handle that resumes the conversation reads its log as the
 * restart left it - flushed, before anything is sent again - for it: the tail turn, when it logged a phone text,
 * whatever message named it, and never ended or was closed `interrupted` by the resume or `disposed` by a stop
 * (src/desk-session.ts `cutPhoneTurn` with `anyText`) - a turn a `desk-carry` names excepted, whose line is the carry's. The
 * carry pass answers it before the carries, as the desk's boot answers its own (src/desk-conversation.ts AFTER A
 * RESTART), with the restart line to the network its last phone text came through and a `desk-turn` cancelled by
 * `restart`, wall time 0 - once per session and turn, that record in the ledger doing neither again. Unlike the desk's,
 * the record follows the line: it is written once the outlet took the line, or a deliberate hold (the pause, no phone,
 * the account's) or the account's own refusal kept it back - never while a send fails in transport (an Account still
 * down at the boot, or one that did not answer: {@link TRANSPORT_FAILURE}), which leaves the turn owed: tried again
 * every {@link LINE_RETRY_MS} until {@link LINE_OWED_MS} after the boot, then given up with one line, unrecorded, so a
 * later boot over the same log tail sends it. The desk writes its record first because there it is the cut turn's
 * outcome, as every desk turn has one; the conversation's turns have none, so this record says only that the phone
 * was told (`answerCrash`). A carry's cut line that fails in transport is tried again the same way, in this boot only.
 * A log that cannot be read is one line, and the turn goes unanswered.
 * @module
 */
import { isPhoneNetwork, type PhoneNetwork } from "./phone.ts";
import { randomUUID } from "node:crypto";
import { lstat, mkdir } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { installModelSelection as installDshModelSelection } from "@deepseek-ai/dsh-agent";
import { MessageId, freezeMessage, type MessageSource } from "@deepseek-ai/dsh-llm";
import { appendEvent, clearOff, deskTime, lastConversation, readEvents, readOffState, type DeskEvent } from "./desk.ts";
import {
  CARRY_MAX, CARRY_TEXT_MAX, busy, loggedId, operatorText, pauseInForce, pausedLine, pendingCarries, phoneContent, replyOf, waiting,
  type Carry, type ClaimsOn, type DeliverOpts, type DeliverResult, type PhonePost, type PostResult, type ReplyLines,
} from "./desk-conversation.ts";
import { CONVERSATION_PRESET, INJECTED_KINDS } from "./desk-names.ts";
import {
  cancelKeepingQueue, cutOffLine, cutPhoneTurn, cutPhoneTurnLine, findFenceViolation, formatDuration, provenanceLine, readSessionEvents, superviseDeskTurns,
  type DeskSessionCtxLike, type DeskTurnRecord, type FoldedPhoneText, type OpenTurnView, type SessionEventsOn,
} from "./desk-session.ts";
import type { AgentLike, MemberSetup, RoomDeps, SessionLike } from "./room.ts";
import type { EventLike, MessageLike } from "./room-rules.ts";
import { fenceData } from "./task-relay.ts";
import { briefOrigin } from "./task-view.ts";

const BIN = "gravit-face";
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const codeOf = (err: unknown): unknown => (err as { code?: unknown } | null | undefined)?.code;
const defaultLog = (line: string): void => { console.error(line); };
const WORKSPACE_WRITE = "workspace-write";

/** Every conversation turn's deadline: the desk's 300 s (spec §5.6). */
export const CONVERSATION_DEADLINE_MS = 300_000;
/** The longest {@link ConversationHandle.dispose} waits for the answers still being delivered: five seconds. */
export const ANSWER_WAIT_MS = 5_000;
/** How often a restart line whose send failed in transport is tried again: once a minute. */
export const LINE_RETRY_MS = 60_000;
/** How long after the boot - the handle's install - a restart line that keeps failing in transport is still tried: an
 * hour. Past it, one line, and it is given up, unrecorded. */
export const LINE_OWED_MS = 3_600_000;
/** The most tries of a restart line the account did not answer: each may have reached the phone, so a line met with
 * three such answers is given up rather than sent a fourth time. */
export const LINE_UNANSWERED_MAX = 3;

/** The message source kinds whose turn is the operator's - the only turns that may start, steer or stop a task
 * (spec §5.2). The browser's prompt is `user`; the phone's text is `telegram`, for both networks (plan 3). */
export const OPERATOR_SOURCES: ReadonlySet<string> = new Set(["user", "telegram"]);

/** The source kinds of the lines the face injects into the conversation - a standing order's firing (`schedule`), an
 * alert (`alert`) and a routine's report (`routine`): context claimed at a turn's next step, never a turn's name and never another speaker in it. */
export { INJECTED_KINDS };

/** What the desk sent the phone, as a line in the conversation ({@link ConversationHandle.note}): a standing order's
 * firing - its order's id, the firing's key and its date - or an alert - its id (the pass's, for several), its symbol
 * or symbols, and, for an annotation's reply, its pass; `label`, the third part of the line's head (an alert's rule,
 * `annotation`, ...); `lessons`, for the owner's lessons the memory gave on that alert (src/memory-alert.ts), its own
 * line beside the alert's. `text` is what the phone was sent. A `routine` line is a routine run's report, which goes to the
 * Desk page, never the phone (src/routine-run.ts): its routine's id and name, the run's key and New York date, and
 * `text` its headline, a blank line and its body. */
export type DeskLine =
  | { kind: "schedule"; order: string; firing: string; date: string; text: string }
  | { kind: "alert"; alert: string; symbol: string; pass?: string; label?: string; lessons?: true; text: string }
  | { kind: "routine"; routine: string; name: string; key: string; date: string; text: string };

/** The longest text a {@link DeskLine} carries into the conversation; past it, cut with an ellipsis. */
export const NOTE_TEXT_MAX = 4_000;

/** A {@link DeskLine} as the message the conversation is injected: its fixed id - `note-schedule:<firing key>`,
 * `note-annotation:<pass>` for an annotation's reply, `note-routine:<run key>` for a routine's,
 * `note-lessons:<alert id>` for an alert's lessons (its head's label `lessons` unless one is given), else
 * `note-alert:<alert id>` - its source (the client's shapes: `schedule` with `order`, `firing`, `date`; `alert` with
 * `alert`, `symbol` and the `pass` when there is one; `routine` with `routine`, `key`, `date`), and its text: the desk's
 * bracketed head - `[schedule · <order> · <date>]`, `[alert · <symbol> · <label>]`, `[routine · <name> · <date>]`, every `]` and line
 * break in a part a space - then the text sent, cut at {@link NOTE_TEXT_MAX} and quoted as data between
 * `<<<desk-data NONCE>>>` and `<<<end NONCE>>>` (src/task-relay.ts `fenceData`, a fresh nonce per line): an
 * annotation's reply can carry what a web page said, so no line of it may close the quote or forge a head - a line
 * starting `<<<` or `[` gets a leading space. `undefined` for a line with an empty or non-string field.
 * @param line - the line.
 * @param nonce - the fence's nonce; a fresh one when omitted (tests pass their own).
 */
export function noteMessage(line: DeskLine, nonce?: string): { id: string; source: Record<string, string>; text: string } | undefined {
  const ok = (v: unknown): v is string => typeof v === "string" && v !== "";
  if (line === null || typeof line !== "object" || typeof line.text !== "string") return undefined;
  const part = (v: string): string => v.replace(/\r\n|[\]\r\n\u2028\u2029]/g, " ");
  const cut = line.text.length > NOTE_TEXT_MAX ? `${line.text.slice(0, NOTE_TEXT_MAX - 1)}…` : line.text;
  const body = fenceData(cut, { tag: "desk-data", heads: ["["], ...(nonce === undefined ? {} : { nonce }) });
  if (line.kind === "schedule") {
    if (!ok(line.order) || !ok(line.firing) || !ok(line.date)) return undefined;
    return {
      id: `note-schedule:${line.firing}`,
      source: { kind: "schedule", order: line.order, firing: line.firing, date: line.date },
      text: `[schedule · ${part(line.order)} · ${part(line.date)}]\n${body}`,
    };
  }
  if (line.kind === "alert") {
    if (!ok(line.alert) || !ok(line.symbol)) return undefined;
    const lessons = line.lessons === true;
    const pass = !lessons && ok(line.pass) ? line.pass : undefined;
    const label = ok(line.label) ? line.label : lessons ? "lessons" : pass === undefined ? "alert" : "annotation";
    return {
      id: lessons ? `note-lessons:${line.alert}` : pass === undefined ? `note-alert:${line.alert}` : `note-annotation:${pass}`,
      source: { kind: "alert", alert: line.alert, symbol: line.symbol, ...(pass === undefined ? {} : { pass }) },
      text: `[alert · ${part(line.symbol)} · ${part(label)}]\n${body}`,
    };
  }
  if (line.kind === "routine") {
    if (!ok(line.routine) || !ok(line.name) || !ok(line.key) || !ok(line.date)) return undefined;
    return {
      id: `note-routine:${line.key}`,
      source: { kind: "routine", routine: line.routine, key: line.key, date: line.date },
      text: `[routine · ${part(line.name)} · ${part(line.date)}]\n${body}`,
    };
  }
  return undefined;
}

/** How many note ids a handle remembers it injected, so a second note of one id is skipped before any log read. */
const NOTED_KEPT = 512;
/** The most desk lines held for the conversation's idle at once: past it the oldest is dropped, with one line. */
export const HELD_MAX = 64;

/** Where the open turn came from, as a task it starts records it: the phone - with the network the text came
 * through - or the web (the browser, and every turn that is not a phone text's). */
export type TaskOrigin = { kind: "web" } | { kind: "phone"; network: PhoneNetwork };

/** The conversation's folder under the harness home `home`: `<home>/face/conversation`. */
export function conversationDir(home: string): string {
  return join(home, "face", "conversation");
}

/**
 * What would steer the conversation from its folder: the first entry in `dir` that src/desk-session.ts
 * `findFenceViolation` names (relative to `dir`); else the nearest directory above `dir` that holds a `.git` entry - a
 * directory or a worktree's file - as its absolute path; else `undefined`. It fails closed: an ancestor whose `.git`
 * cannot be looked at for any reason but its absence counts as holding one. Never rejects.
 * @param dir - the conversation's folder ({@link conversationDir}).
 */
export async function conversationFence(dir: string): Promise<string | undefined> {
  const inside = await findFenceViolation(dir);
  if (inside !== undefined) return inside;
  let at = resolve(dir);
  for (;;) {
    const up = dirname(at);
    if (up === at) return undefined;
    at = up;
    try {
      await lstat(join(at, ".git"));
      return at;
    } catch (err) {
      const code = codeOf(err);
      if (code !== "ENOENT" && code !== "ENOTDIR") return at;
    }
  }
}

/**
 * The phone's line for a text the conversation's fence refused, naming what to remove: for a violation inside the
 * folder ({@link conversationFence}'s relative path), that entry in the conversation's folder; for a repository above
 * it (an absolute path, the directory holding the `.git`), that `.git` - the folder must not sit inside a repository,
 * and nothing tells the operator to remove the directory itself.
 * @param path - what {@link conversationFence} found.
 */
export function conversationFenceRefusalLine(path: string): string {
  if (isAbsolute(path)) {
    return `refused: the conversation's folder sits inside a repository (${join(path, ".git")}); its instruction files would steer every turn. Move the harness home out of the repository, then write again.`;
  }
  return `refused: ${path} is in the conversation's folder; it would steer every turn. Remove ${path} from the conversation's folder, then write again.`;
}

/** The booted ROOT context as the conversation reads it: the desk session's slice, the root bus, and dsh's working-
 * directory service, whose `set` points a session at another folder. */
export type ConversationCtxLike = DeskSessionCtxLike & {
  on: SessionEventsOn;
  workingDirectory: { set(agent: unknown, path: string): Promise<string> };
};

/** What the conversation needs. `home` is the harness home (the ledger's and the folder's); `route`, the conversation's
 * model route; `installModelSelection`, dsh-agent's, injected as src/room.ts's is (its own import when `undefined`);
 * `now`, the clock a ledger line is stamped with (`Date.now`); `log`, where a line goes (stderr). */
export interface ConversationDeps {
  ctx: ConversationCtxLike;
  home: string;
  route: { provider: string; model: string };
  installModelSelection: RoomDeps["installModelSelection"];
  now?: () => number;
  log?: (line: string) => void;
  /** How an answer reaches the phone: the desk conversation's `deliver` (src/desk-conversation.ts), absent with the
   * desk off (`FACE_DESK=0`) - then no turn sends anything. Never rejects. */
  deliver?: (text: string, opts: DeliverOpts) => Promise<DeliverResult>;
  /** dsh-agent's `agent/inbox/claimed` on the root context (src/desk.ts `claimsOf`): what a turn has claimed and not
   * yet logged, for the carry at dispose. Without it, such a text is not carried. */
  onClaimed?: ClaimsOn;
}

/** The label a fence check that rejects names: the turn is cut as a violation here. */
const FENCE_LABEL = "the conversation's folder";

/** The lines a conversation turn's reply is written with ({@link replyOf}): its own fence's refusal line. */
const CONVERSATION_LINES: ReplyLines = {
  fenceRefusalLine: (path) => (path === FENCE_LABEL
    ? "refused: the conversation's folder could not be checked, so the turn was cut. Write again; if it goes on, look at the face's log."
    : conversationFenceRefusalLine(path)),
  cutOffLine,
  formatDuration,
  notAnsweredLine: (error) => `gravit could not answer: ${error}; nothing was done - send it again later`,
};

/** The conversation's composition, the desk's three steps (src/desk-session.ts `deskSetup`): the model selection, the
 * `gravit-router` join and, for a new session only, the `workspace-write` pin on setup's own agent. */
function conversationSetup(deps: ConversationDeps, pin: boolean): MemberSetup {
  const route = { provider: deps.route.provider, model: deps.route.model };
  const install = deps.installModelSelection ?? ((agentCtx, ref) => installDshModelSelection(agentCtx as unknown as Context, ref));
  return async (agentCtx, agent) => {
    install(agentCtx, { current: route, assembled: undefined });
    await deps.ctx.agentPresets.mount(agentCtx, CONVERSATION_PRESET);
    if (pin) deps.ctx.permissionPresets.set(agent.session, WORKSPACE_WRITE);
  };
}

/** A handle the face holds: the disposer only its holder has. */
type Held = { dispose(): Promise<void> };

/** What {@link openConversation} answers: {@link ensureConversation}'s result; when this call created or resumed the
 * agent, the handle to dispose it by - a live agent is someone else's and has none; and `ledger`, the ledger's events as
 * this call read them, before it opened anything. */
interface Opened {
  agent: AgentLike;
  sessionId: string;
  created: boolean;
  handle?: Held;
  ledger: readonly DeskEvent[];
}

/**
 * The conversation: the one the ledger names last, live or resumed, while it is a `gravit-router` session; else a new
 * one.
 *
 * In order: makes the folder (`mkdir -p`); reads the ledger's {@link lastConversation} - a ledger that cannot be read
 * rejects, so a conversation the face could not find again is never opened beside it; reopens it (`agents.get`, else
 * `agents.resume` on `deps.route` with the conversation's setup, never re-pinned). A reopened session whose header's
 * preset is not `gravit-router`, or one the resume refuses, gives a new conversation, recorded with reason `new`, and
 * one line naming the old id and why; what this call resumed and does not use is disposed. A reopened one whose
 * header's folder is not {@link conversationDir} is pointed there with `ctx.workingDirectory.set`, with one line; one
 * that does not run `workspace-write` is refused - what this call resumed is disposed and it rejects. With
 * no id it creates one - `session-<uuid>`, `gravit-router`, `workspace-write` pinned and checked after publication -
 * and records it `created`.
 *
 * ONE CALLER AT A TIME: two calls at once would both find nothing and both create. {@link installConversation}
 * serialises its own.
 * @param deps - see {@link ConversationDeps}.
 * @throws when the ledger cannot be read, when creation fails or the pin does not hold (the agent is disposed first),
 *   when a reopened conversation does not run `workspace-write`, and when `workingDirectory.set` rejects.
 */
export async function ensureConversation(deps: ConversationDeps): Promise<{ agent: AgentLike; sessionId: string; created: boolean }> {
  const { agent, sessionId, created } = await openConversation(deps);
  return { agent, sessionId, created };
}

async function openConversation(deps: ConversationDeps): Promise<Opened> {
  const dir = conversationDir(deps.home);
  await mkdir(dir, { recursive: true });
  const log = deps.log ?? defaultLog;
  const ledger = (await readEvents(deps.home)).events;
  const id = lastConversation(ledger);
  if (id !== undefined) {
    const found = await reopen(deps, id, dir, log);
    if (found !== undefined) return { ...found, ledger };
  }
  const sessionId = `session-${randomUUID()}`;
  const handle = await deps.ctx.agents.create({
    sessionId,
    meta: { cwd: dir, agentPreset: CONVERSATION_PRESET },
    agentOptions: { provider: deps.route.provider, model: deps.route.model },
    setup: conversationSetup(deps, true),
  });
  const effective = deps.ctx.permissionPresets.current(handle.agent.session);
  if (effective !== WORKSPACE_WRITE) {
    await disposeQuietly(handle, sessionId, log);
    throw new Error(`the conversation ${sessionId} is "${effective}", not ${WORKSPACE_WRITE}; the face will not prompt it`);
  }
  const t = new Date((deps.now ?? Date.now)()).toISOString();
  await appendEvent(deps.home, { t, kind: "conversation", sessionId, reason: id === undefined ? "created" : "new" }, { log });
  return { agent: handle.agent, sessionId, created: true, handle, ledger };
}

/** The ledger's conversation `id`, live or resumed and pointed at `dir`, or `undefined`, with its line, when it cannot
 * be had or is not a `gravit-router` session; a rejection, after disposing what it resumed, when it does not run
 * `workspace-write`. */
async function reopen(deps: ConversationDeps, id: string, dir: string, log: (line: string) => void): Promise<Omit<Opened, "ledger"> | undefined> {
  const live = deps.ctx.agents.get(id);
  let resumed: { agent: AgentLike; dispose(): Promise<void> } | undefined;
  if (live === undefined) {
    try {
      resumed = await deps.ctx.agents.resume({
        resumeSessionId: id,
        agentOptions: { provider: deps.route.provider, model: deps.route.model },
        setup: conversationSetup(deps, false),
      });
    } catch (err) {
      log(`${BIN}: conversation: session ${id}, the ledger's conversation, could not be resumed (${errText(err)}); opening a new one`);
      return undefined;
    }
  }
  const agent = live ?? resumed!.agent;
  const header: SessionLike["header"] = agent.session.header;
  if (header.agentPreset !== CONVERSATION_PRESET) {
    log(`${BIN}: conversation: session ${id}, the ledger's conversation, is not one: its preset is ${quoted(header.agentPreset)}, not ${CONVERSATION_PRESET}; opening a new one`);
    if (resumed !== undefined) await disposeQuietly(resumed, id, log);
    return undefined;
  }
  if (header.cwd === undefined || resolve(header.cwd) !== resolve(dir)) {
    log(`${BIN}: conversation: session ${id} names the folder ${quoted(header.cwd)}; pointing it at ${dir}`);
    try {
      await deps.ctx.workingDirectory.set(agent, dir);
    } catch (err) {
      if (resumed !== undefined) await disposeQuietly(resumed, id, log);
      throw err;
    }
  }
  /* as the desk's reopen does: a conversation that does not run workspace-write is refused, never prompted */
  const effective = deps.ctx.permissionPresets.current(agent.session);
  if (effective !== WORKSPACE_WRITE) {
    if (resumed !== undefined) await disposeQuietly(resumed, id, log);
    throw new Error(`the conversation ${id} is "${effective}", not ${WORKSPACE_WRITE}; the face will not prompt it`);
  }
  return { agent, sessionId: id, created: false, ...(resumed === undefined ? {} : { handle: resumed }) };
}

/** A header value as a line quotes it: `"gravit"`, or `unset`. */
const quoted = (value: string | undefined): string => (value === undefined ? "unset" : JSON.stringify(value));

/** Dispose a handle the face holds; a failure is one line, never a rejection. */
async function disposeQuietly(handle: Held, id: string, log: (line: string) => void): Promise<void> {
  try {
    await handle.dispose();
  } catch (err) {
    log(`${BIN}: conversation: session ${id} could not be disposed: ${errText(err)}`);
  }
}

/** The conversation as the face holds it. */
export interface ConversationHandle {
  /** The conversation, opened once ({@link ensureConversation}) and supervised; later calls answer the one held, its
   * folder made again if it went (every turn's fence check makes it again too, before it looks). A conversation the
   * handle's first open resumed has its log read first for a phone turn a crash cut, which {@link carry} answers (the
   * module header's A RESTART); then one this call resumed, idle with `task` messages a restart left on its inbox,
   * sends them again, with one line. Calls run one at a time. Rejects when the open does, and once disposed. */
  ensure(): Promise<{ agent: AgentLike; sessionId: string }>;
  /** The conversation held now, or `undefined` before the first ensure settles and after dispose. */
  current(): { agent: AgentLike; sessionId: string } | undefined;
  /** Whether the turn running now on the conversation is the operator's: one whose first message's source kind is in
   * {@link OPERATOR_SOURCES} and which has logged no message of any other kind since (a `task` message, a wake; the
   * desk's state note and dsh's own context messages excepted - see NOT_A_SPEAKER). False with no turn, before a
   * message names it, and for a task's or a wake's turn. */
  operatorTurn(): boolean;
  /** The open turn's origin: `{ kind: "phone", network }` once the running turn has logged a phone text - whatever
   * message named the turn - with the last such text's network, `telegram` when it names none it knows; else
   * `{ kind: "web" }`. */
  turnOrigin(): TaskOrigin;
  /** Post a phone text (the module header's THE PHONE): `{ opened, sessionId }` - the text followed up, or folded into
   * a phone message still waiting for a turn - `duplicate` when its key was already there and nothing was sent; else
   * the refusal and the line the phone gets - `paused`, `fence` (with the
   * violation's path), or `error` (disposed, no session persistence, the log unreadable, the open or followup
   * failing). Posts run one at a time. Never rejects. */
  post(input: PhonePost): Promise<PostResult>;
  /** Note what the desk sent the phone as a line in the conversation (the module header's THE DESK'S LINES): injected
   * with its fixed id ({@link noteMessage}) to the inbox's next step - it starts no turn; the next turn claims it - at
   * once on an idle conversation, else held until its next idle; skipped when that id is already in the log, on the
   * inbox, or noted by this handle, and when no conversation is held. Runs on the posts' chain; a line that cannot be
   * noted is one log line. Never throws. */
  note(line: DeskLine): void;
  /** The phone's `/stop`: when the conversation's agent has work under way - a turn running, or one latched behind
   * maintenance (src/desk-conversation.ts `busy`) - cut it with `reason`, keeping the messages queued behind it
   * (src/desk-session.ts `cancelKeepingQueue`) - `true`; else `false`. Rejects when the cancel throws. */
  stop(reason: string): Promise<boolean>;
  /** Answer the phone turn a crash cut, then what a graceful stop carried (the module header's A RESTART), once per
   * handle - later calls answer the first's promise - after any post under way; a crash's cut the first open finds only
   * after this ran is answered then. A restart line a transport failure leaves owed is tried again after it settles,
   * every {@link LINE_RETRY_MS}. Called once the phone is bound to the conversation and its outlet set
   * (src/desk.ts), never at a first open: a conversation that turns out not to be installed leaves its carries to the
   * desk session's fallback, so a carry is never posted twice. Never rejects. */
  carry(): Promise<void>;
  /** Ends the supervision, writes the phone texts still on the inbox as one `desk-carry` (the module header's A
   * RESTART), and disposes the agent this handle created or resumed; waits for an ensure and a post under way, and
   * for the answers still being delivered and a restart line's try under way - at most {@link ANSWER_WAIT_MS} - so a
   * turn that ended just before a shutdown reaches the phone before its owner takes the outlet away. A restart line
   * still owed is tried no more, one line each. Runs once: a later call answers the first's promise. */
  dispose(): Promise<void>;
}

/** Source kinds that never make a turn someone else's: the desk's state note and dsh's own context - the
 * working-directory notice, dsh-agent-loop's runtime-context snapshot (the cwd and file policy, logged after the turn's
 * first message in every turn), dsh-agent-instructions' context, dsh-agent's model-selection notice, and three that
 * dsh logs mid-turn: dsh-compaction's `compact-checkpoint` (an automatic compaction under context pressure),
 * dsh-repeat-tool-reminder's `repeat-tool-reminder` (its REMINDER_SOURCE) and dsh-plan-mode's `plan-mode` notice. */
const NOT_A_SPEAKER: ReadonlySet<string> = new Set([
  "desk", "working-directory", "runtime-context", "agent-instructions", "model-selection",
  "compact-checkpoint", "repeat-tool-reminder", "plan-mode", ...INJECTED_KINDS,
]);

/** The kinds the conversation's supervisor skips when it names a turn: the desk state, and the injected lines. */
const SKIPPED: ReadonlySet<string> = new Set(["desk", ...INJECTED_KINDS]);

/** `text` cut to at most `max` UTF-16 code units, never between the two halves of a surrogate pair (as src/watch.ts
 * `cutAt`, which this module does not load). */
function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}


/** How many turns' phone texts a supervision remembers before their ends are heard. */
const PHONES_KEPT = 16;

/** The message source kind of a task's relay, report or note (src/task-relay.ts). */
const TASK_KIND = "task";
/** The message source kinds {@link requeueTasks} sends again: a task's message and the phone's text. */
const REQUEUED: ReadonlySet<string> = new Set([TASK_KIND, "telegram"]);

/** The root bus's `agent/status`, which {@link ConversationCtxLike}'s `on` (typed for `session/event`) also carries: an
 * agent's id and its status. The payload is checked, never trusted: a bus that hands it something else is ignored. */
type StatusOn = (name: "agent/status", listener: (payload: unknown) => void) => () => unknown;

/** dsh-agent's `Agent.inbox`, its two lists and its `remove`, as src/desk-session.ts reads it. */
type InboxAware = { inbox?: { readonly nextTurn: readonly MessageLike[]; readonly nextStep?: readonly MessageLike[]; remove(id: string): boolean } };

/** Whether `t` is a {@link FoldedPhoneText} as the face writes one. */
function isFoldedText(t: unknown): t is FoldedPhoneText {
  const x = t as Partial<Record<keyof FoldedPhoneText, unknown>> | null;
  return x !== null && typeof x === "object" && typeof x.key === "string" && typeof x.network === "string" && typeof x.messageId === "string"
    && (x.at === undefined || (typeof x.at === "number" && Number.isFinite(x.at))) && typeof x.parts === "number" && Number.isSafeInteger(x.parts) && x.parts > 0;
}

/** The phone texts `message` carries (the module header's THE PHONE): its source's `texts` when it is a fold the face
 * wrote - every entry well formed, their parts adding up to its content - else the message alone, its key its id, when
 * its source is the account inbox's (a `network` and a string `messageId`); `undefined` for any other message, the
 * retired Telegram bridge's included. */
export function phoneTexts(message: MessageLike): FoldedPhoneText[] | undefined {
  const source = message.source as { kind?: unknown; network?: unknown; messageId?: unknown; texts?: unknown } | undefined;
  if (source?.kind !== "telegram" || typeof source.network !== "string" || typeof source.messageId !== "string") return undefined;
  const parts = (message.content ?? []).length;
  const texts = source.texts;
  if (Array.isArray(texts) && texts.length > 0 && texts.every(isFoldedText) && texts.reduce((n, t) => n + t.parts, 0) === parts) return [...texts];
  return [{ key: message.id, network: source.network, messageId: source.messageId, parts }];
}

/** Every delivery key `message` answers for: each folded text's ({@link phoneTexts}), else its id. */
function keysOf(message: MessageLike): string[] {
  return phoneTexts(message)?.map((t) => t.key) ?? [message.id];
}

/** The delivery keys a session log event holds: a `user/message`'s ({@link keysOf}); none for any other event. */
function loggedKeys(event: EventLike): string[] {
  const id = loggedId(event);
  return id === undefined ? [] : keysOf(event.data as unknown as MessageLike);
}

/** Whether a message waiting on `agent`'s inbox - either list - answers for delivery key `key`. */
function pendingKey(agent: AgentLike, key: string): boolean {
  const inbox = (agent as AgentLike & InboxAware).inbox;
  return [...(inbox?.nextTurn ?? []), ...(inbox?.nextStep ?? [])].some((message) => keysOf(message).includes(key));
}

/** A phone message's texts one by one, for a carry: each text's key, the operator's own words (its content parts
 * read as src/desk-conversation.ts `operatorText` reads a message's) and, when the fold kept it, when it was written. A
 * message no {@link phoneTexts} reads is one text under its id. */
function unfold(message: MessageLike): { key: string; words: string; at?: number }[] {
  const texts = phoneTexts(message);
  if (texts === undefined) return [{ key: message.id, words: operatorText(message) }];
  let from = 0;
  return texts.map((t) => {
    const own = { ...message, content: (message.content ?? []).slice(from, from + t.parts) } as MessageLike;
    from += t.parts;
    return { key: t.key, words: operatorText(own), ...(t.at === undefined ? {} : { at: t.at }) };
  });
}

/**
 * The resume's wake for the conversation: when `agent` is idle, take each `task` message and phone text waiting on its
 * inbox's next-turn list out and send it again with `followup`, oldest first, with one line. dsh opens no turn on a
 * resume for a message already on that list (src/desk-session.ts `requeuePending`), and the relay (src/task-relay.ts)
 * waits for an empty inbox, so a relay left there across a restart would block every relay after it; a phone text
 * left there would never be answered. Any other source - the browser's - stays where it is. A message `remove` says is gone was taken by a turn since: skipped, never sent twice.
 * @returns how many it sent again.
 */
function requeueTasks(agent: AgentLike, sessionId: string, log: (line: string) => void): number {
  const inbox = (agent as AgentLike & InboxAware).inbox;
  if (inbox === undefined || agent.status !== "idle") return 0;
  const waiting = inbox.nextTurn.filter((message) => REQUEUED.has(message.source?.kind as string));
  if (waiting.length === 0) return 0;
  let sent = 0;
  for (const message of waiting) {
    if (!inbox.remove(message.id)) continue;
    try {
      agent.followup(message);
      sent += 1;
    } catch (err) {
      log(`${BIN}: conversation: message ${message.id} on session ${sessionId} could not be queued again, and is lost: ${errText(err)}`);
    }
  }
  log(`${BIN}: conversation: session ${sessionId} was resumed idle with ${waiting.length} task message(s) or phone text(s) on its inbox; ${sent} sent again`);
  return sent;
}

/** One supervised session: its supervision and the note of who has spoken in the open turn. */
interface Watch {
  /** Ends the supervision and the note; idempotent. */
  end(): void;
  /** Whether the open turn is the operator's: opened by an operator source, and no other speaker logged in it since. */
  operatorTurn(): boolean;
  /** The open turn's origin. */
  turnOrigin(): TaskOrigin;
  /** The open turn and, when it logged a phone text, that text's network and id - read for a shutdown's carry. */
  openPhoneTurn(): { open: OpenTurnView; phone?: { network?: PhoneNetwork; id?: string } } | undefined;
}

/** One line for a turn that did not simply end; nothing for one that did. */
function turnEndLine(r: DeskTurnRecord): string | undefined {
  const head = `${BIN}: conversation: turn ${r.turn} (${r.source}) on ${r.sessionId}`;
  switch (r.outcome) {
    case "ended": return undefined;
    case "timed-out": return `${head} timed out after ${r.deadlineMs} ms and was cut`;
    case "refused": return `${head} was refused: the fence found ${r.violation ?? "the conversation's folder"}`;
    case "cancelled": return `${head} was cancelled${r.cancel === undefined ? "" : ` (${r.cancel})`}`;
    case "failed": return `${head} failed${r.error === undefined ? "" : `: ${r.error}`}`;
  }
}

/** A phone turn a crash cut (the module header's A RESTART): its session and turn, when its last phone text was logged
 * (ISO-8601 UTC), and that text's network when its source names one. */
type CrashCut = { sessionId: string; turn: number; at: string; network?: string };

/** The turns of session `sessionId` that a `desk-carry` in the ledger's `events` names as cut: their restart line is
 * the carry's. */
function carriedCuts(events: readonly DeskEvent[], sessionId: string): Set<number> {
  return new Set(events.flatMap((e) => {
    const cut = e.kind === "desk-carry" && e.sessionId === sessionId ? (e.cut as { turn?: unknown } | null | undefined) : undefined;
    return typeof cut?.turn === "number" ? [cut.turn] : [];
  }));
}

/** A restart line to send ({@link installConversation}'s `tryLine`): the turn as a log line names it, when the cut text
 * was written, how it goes, the record its settling writes (a crash's cut: its `desk-turn`; a carry's: none - its
 * `desk-carried` is the carry's), what a shutdown that finds it still owed leaves of it, as its line says, and, once a
 * try failed in transport, the last failure's reason and how many tries the account did not answer. */
type OwedLine = { where: string; at: Date; opts: DeliverOpts; record?: () => Promise<void>; left: string; failed?: string; unanswered?: number };

/** The answers of src/desk-conversation.ts `sendOut` that are its transport's: a send the account never answered -
 * `send failed: the account could not be asked: …` (src/phone.ts: the request failed, timed out or lost its socket) -
 * and the outlet's minute passing with no answer. Every answer the account gave is final, its refusals among them
 * (`send failed: <its error>`, `send failed: the account answered HTTP <status> with no send's answer`): the same
 * words would come back. The reading src/watch-eval.ts `transportFailureOf` gives the watch's alerts, kept here as
 * two patterns so this module does not load the watch's. */
const TRANSPORT_FAILURE = /^(?:send failed: the account could not be asked: |the outlet did not answer in )/;
/** Of the {@link TRANSPORT_FAILURE}s, a request that never reached the account - a connection its port refused
 * (`ECONNREFUSED`), as while the Account restarts, so nothing was sent - which may be tried again for the whole hour.
 * Any other - the account's 30 s or the outlet's minute passing, a connection closed under the request, a throw - may
 * have reached the phone (a send carries nothing that makes it once), so it is tried at most
 * {@link LINE_UNANSWERED_MAX} times. */
const UNREACHED = /^send failed: the account could not be asked: .*\bECONNREFUSED\b/;

/** Whether the ledger's `events` hold a `desk-turn` of turn `turn` on session `sessionId` cancelled by `restart`: the
 * record that its restart line was sent - the desk's boot's (src/desk-conversation.ts AFTER A RESTART), or this
 * conversation's for a phone turn a crash cut. A carry's cut and a crash's both read it, so a turn gets one line. */
function restartAnswered(events: readonly DeskEvent[], sessionId: string, turn: number): boolean {
  return events.some((e) => e.kind === "desk-turn" && e.sessionId === sessionId && e.turn === turn && e.cancel === "restart");
}

/**
 * The face's hold on the conversation: {@link ensureConversation} serialised, and, once the agent is had, src/desk-
 * session.ts `superviseDeskTurns` over it - the {@link CONVERSATION_DEADLINE_MS} cut, {@link conversationFence} at every
 * turn's start (a check that rejects counts as a violation at "the conversation's folder"), and an `onTurnEnd` that logs
 * and answers the phone (the module header's ANSWERS): its turns write no `desk-turn` and count against no budget.
 * @param deps - see {@link ConversationDeps}.
 */
export function installConversation(deps: ConversationDeps): ConversationHandle {
  const log = deps.log ?? defaultLog;
  const dir = conversationDir(deps.home);
  let tail: Promise<unknown> = Promise.resolve();
  let held: { agent: AgentLike; sessionId: string; handle?: Held; watch: Watch } | undefined;
  let disposed = false;
  let disposal: Promise<void> | undefined;
  /** Whether no open has had the conversation yet: only the first - the boot's - looks for a phone turn a crash cut. A
   * later open that resumes the session again (one disposed under the face) follows a turn this handle's supervision
   * saw end, and answered. */
  let firstOpen = true;
  /** The phone turn a crash cut, found by the first open, until the carry pass answers it ({@link answerCrash}). */
  let crashCut: CrashCut | undefined;
  /** `<session> <turn>` of every restart line this handle sent or owes, so neither a record the ledger failed to take
   * nor a line still owed lets a second go. */
  const lined = new Set<string>();
  const nowMs = deps.now ?? Date.now;
  /** The boot, as the restart lines' hour counts it: this handle's install. */
  const bootAt = nowMs();

  /** Supervise `agent` as session `sessionId`, and note, per turn, whether the turn has logged a message that is not
   * the operator's: once it has, the turn is not the operator's any more, whoever opened it. */
  const watch = (agent: AgentLike, sessionId: string): Watch => {
    /* the phone texts each turn logged, by turn: a parked browser steer claimed first names the turn `user`, and a
     * phone text that follows it in the same turn must still be answered (and a task it starts is the phone's) */
    const phones = new Map<number, { network?: PhoneNetwork; id?: string }>();
    const supervision = superviseDeskTurns({
      on: deps.ctx.on,
      sessionId,
      agent,
      deadlineMs: CONVERSATION_DEADLINE_MS,
      /* a folder deleted while the face runs is made again first, so the turn's working directory is there */
      fence: async () => {
        await mkdir(dir, { recursive: true });
        return conversationFence(dir);
      },
      fenceLabel: FENCE_LABEL,
      skipKinds: SKIPPED,
      onTurnEnd: (record) => {
        const line = turnEndLine(record);
        if (line !== undefined) log(line);
        answer(record, phones.get(record.turn));
        phones.delete(record.turn);
      },
      log,
    });
    const state: { turn?: number; foreign: boolean } = { foreign: false };
    /* only notes: nothing here calls into the agent, so the session's own append is never re-entered */
    const off = deps.ctx.on("session/event", (session, event) => {
      if (session.id !== sessionId) return;
      const data = event.data as { turn?: unknown; source?: unknown } | undefined;
      if (event.type === "turn/start") {
        state.turn = typeof data?.turn === "number" ? data.turn : undefined;
        state.foreign = false;
        return;
      }
      if (event.type !== "user/message") return;
      const source = data?.source;
      const kind = typeof source === "object" && source !== null ? (source as { kind?: unknown }).kind : undefined;
      if (kind === "telegram" && state.turn !== undefined) {
        const network = (source as { network?: unknown }).network;
        const id = (data as { id?: unknown }).id;
        phones.set(state.turn, { ...(isPhoneNetwork(network) ? { network } : {}), ...(typeof id === "string" ? { id } : {}) });
        /* a turn whose end was never heard leaves its entry: keep the newest few */
        if (phones.size > PHONES_KEPT) phones.delete(phones.keys().next().value as number);
      }
      if (typeof kind === "string" && (OPERATOR_SOURCES.has(kind) || NOT_A_SPEAKER.has(kind))) return;
      state.foreign = true;
    });
    let ended = false;
    return {
      end: () => {
        if (ended) return;
        ended = true;
        supervision();
        off();
      },
      operatorTurn: () => {
        if (ended) return false;
        const open = supervision.openTurn();
        if (open?.source === undefined || !OPERATOR_SOURCES.has(open.source)) return false;
        return !(state.foreign && state.turn === open.turn);
      },
      openPhoneTurn: () => {
        const open = ended ? undefined : supervision.openTurn();
        if (open === undefined) return undefined;
        const phone = phones.get(open.turn);
        return { open, ...(phone === undefined ? {} : { phone }) };
      },
      turnOrigin: () => {
        const open = ended ? undefined : supervision.openTurn();
        const phone = open === undefined ? undefined : phones.get(open.turn);
        return phone === undefined ? { kind: "web" } : { kind: "phone", network: phone.network ?? "telegram" };
      },
    };
  };

  /** Where task `task`'s report goes: its phone's network when its brief says a phone on this conversation
   * (`conversationId`) asked for it; else `undefined`. The live log first, the stored one when it holds no brief. */
  const taskNetwork = async (task: string, conversationId: string): Promise<PhoneNetwork | undefined> => {
    let found = briefOrigin((deps.ctx.agents.get(task)?.session.snapshotEvents() ?? []) as readonly EventLike[]);
    if (found === undefined) {
      try {
        found = briefOrigin(await readSessionEvents(deps.ctx, task));
      } catch (err) {
        log(`${BIN}: conversation: task ${task}'s log could not be read (${errText(err)}); its report goes to no phone`);
        return undefined;
      }
    }
    return found?.origin === "phone" && found.conversation === conversationId ? found.network : undefined;
  };

  /** How turn `r`'s answer goes ({@link ConversationDeps.deliver}): a turn that logged a phone text (`phone`, the last
   * one's network) - whatever message named it - to that network; a phone task's report to that task's, told as a
   * `report` (src/phone.ts `PhoneWhat`; every other send of this module is an answer, as main.ts wires it, or a
   * restart line, `line`); else `undefined`. */
  const answerOpts = async (r: DeskTurnRecord, phone: { network?: PhoneNetwork } | undefined): Promise<DeliverOpts | undefined> => {
    if (phone !== undefined || r.source === "telegram") {
      const network = phone !== undefined ? phone.network : r.message?.network;
      return isPhoneNetwork(network) ? { kind: "chat", network } : { kind: "chat" };
    }
    if (r.source !== TASK_KIND || r.message?.form !== "report" || typeof r.message.task !== "string") return undefined;
    const network = await taskNetwork(r.message.task, r.sessionId);
    return network === undefined ? undefined : { kind: "chat", network, what: "report" };
  };

  /* a turn's answer, in turn order; the chain never rejects */
  let answering: Promise<void> = Promise.resolve();
  const answer = (r: DeskTurnRecord, phone: { network?: PhoneNetwork; id?: string } | undefined): void => {
    const deliver = deps.deliver;
    if (deliver === undefined) return;
    answering = answering.then(async () => {
      const opts = await answerOpts(r, phone);
      if (opts === undefined) return;
      const text = replyOf(r, CONVERSATION_LINES, FENCE_LABEL);
      if (text === "") return; // it ended on a tool: there is nothing to say
      await deliver(text, opts);
    }).catch((err: unknown) => {
      log(`${BIN}: conversation: the answer to turn ${r.turn} on ${r.sessionId} could not be delivered: ${errText(err)}`);
    });
  };

  /** The phone turn a crash cut in session `sessionId`, just resumed (the module header's A RESTART): src/desk-session.ts
   * `cutPhoneTurn` by the conversation's rule - a turn that logged a phone text, whatever message named it - over the
   * session's log as the restart left it, flushed and then read, past the turns a `desk-carry` in `ledger` names, whose
   * line is the carry's. `undefined`, with one line, when the log cannot be read. Never rejects. */
  const findCrashCut = async (sessionId: string, ledger: readonly DeskEvent[]): Promise<CrashCut | undefined> => {
    try {
      await deps.ctx.sessionPersistence?.flush();
      const cut = cutPhoneTurn(await readSessionEvents(deps.ctx, sessionId), carriedCuts(ledger, sessionId), { anyText: true });
      return cut === undefined ? undefined : { sessionId, ...cut };
    } catch (err) {
      log(`${BIN}: conversation: session ${sessionId}'s log could not be read (${errText(err)}); a phone turn a restart cut there goes unanswered`);
      return undefined;
    }
  };

  const open = async (): Promise<{ agent: AgentLike; sessionId: string }> => {
    if (disposed) throw new Error("the conversation is disposed");
    if (held !== undefined) {
      const live = deps.ctx.agents.get(held.sessionId);
      if (live !== undefined) {
        await mkdir(dir, { recursive: true });
        if (live !== held.agent) {
          /* the registry holds another object for the session now: supervise that one, not the one it replaced */
          log(`${BIN}: conversation: session ${held.sessionId} has a new agent object; supervising it`);
          held.watch.end();
          /* the lines held for the old object wait for the new one's idle */
          for (const entry of heldLines.values()) if (entry.agent === held.agent) entry.agent = live;
          held.agent = live;
          held.watch = watch(live, held.sessionId);
        }
        return { agent: held.agent, sessionId: held.sessionId };
      }
      /* disposed under the face: let go of it and open it again */
      log(`${BIN}: conversation: session ${held.sessionId} is no longer live; opening it again`);
      held.watch.end();
      held = undefined;
    }
    const opened = await openConversation(deps);
    if (disposed) {
      if (opened.handle !== undefined) await disposeQuietly(opened.handle, opened.sessionId, log);
      throw new Error("the conversation is disposed");
    }
    /* Spent by the first open even when it finds the session live (`opened.handle` undefined, no read): in the face that
     * cannot be the boot's open. Its first ensure is main.ts's `installRouter`, before `commitReady` lets a browser
     * stream in, and nothing else resumes this session before it - src/desk-session.ts resumes the desk's sessions,
     * src/room.ts its members, src/tasks.ts its workers, and that only after this ensure. And were it live, its log's
     * tail could be a turn running now, which `cutPhoneTurn` would read as cut. */
    const boot = firstOpen;
    firstOpen = false;
    held = { agent: opened.agent, sessionId: opened.sessionId, watch: watch(opened.agent, opened.sessionId), ...(opened.handle === undefined ? {} : { handle: opened.handle }) };
    if (!opened.created && opened.handle !== undefined) {
      /* resumed here at the boot, under supervision: the log as the restart left it, read before anything is woken -
       * a turn the requeue opens is no cut. The carry pass answers it; one that already ran has it answered now. */
      const cut = boot ? await findCrashCut(opened.sessionId, opened.ledger) : undefined;
      if (cut !== undefined) {
        crashCut = cut;
        if (carrying !== undefined) {
          const run = posting.then(answerCrash);
          posting = run.catch(() => undefined);
        }
      }
      /* what a restart left on its inbox, sent again - unless a shutdown began during the read: nothing is woken after
       * a dispose has begun, and its carry holds the phone texts still on the inbox */
      if (!disposed) requeueTasks(opened.agent, opened.sessionId, log);
    }
    hearClaims();
    return { agent: opened.agent, sessionId: opened.sessionId };
  };

  const ensure = (): Promise<{ agent: AgentLike; sessionId: string }> => {
    const next = tail.then(open, open);
    tail = next.catch(() => undefined);
    return next;
  };

  /** Keys this handle has followed up: a text dsh has claimed from the inbox and not yet logged is in neither. */
  const sent = new Set<string>();
  /** When the operator wrote each phone text this handle sent, by key - the newest {@link CARRY_MAX} times ten - for a
   * `desk-carry` to name: the message keeps it only in its provenance line. */
  const atOf = new Map<string, number>();
  /** The carry pass, once {@link ConversationHandle.carry} asked for it. */
  let carrying: Promise<void> | undefined;
  /** The phone texts dsh claimed for each agent's latest turn, by agent id: what a turn holds before it logs it. */
  const claims = new Map<string, { turn: number; messages: MessageLike[] }>();
  let unclaim: (() => void) | undefined;
  const hearClaims = (): void => {
    if (unclaim !== undefined || deps.onClaimed === undefined || disposed) return;
    try {
      unclaim = deps.onClaimed(({ agent, message, turn }) => {
        if (message?.source?.kind !== "telegram" || typeof agent?.id !== "string") return;
        const entry = claims.get(agent.id);
        if (entry === undefined || entry.turn !== turn) claims.set(agent.id, { turn, messages: [message] });
        else entry.messages.push(message);
      });
    } catch (err) {
      log(`${BIN}: conversation: dsh's inbox claims could not be heard (${errText(err)}); a text claimed but not yet logged at a shutdown is not carried`);
    }
  };
  const failed = (reason: string): PostResult => {
    const line = `the conversation could not open a turn: ${reason}`;
    log(`${BIN}: conversation: ${line}`);
    return { refused: "error", line };
  };
  const flush = async (what: string): Promise<void> => {
    try {
      await deps.ctx.sessionPersistence?.flush();
    } catch (err) {
      log(`${BIN}: conversation: the log could not be flushed ${what} (${errText(err)}); a crash before the next flush may lose a phone text`);
    }
  };

  /** Fold a phone text - its `content`, its logged `source`, its {@link FoldedPhoneText} `text` - with the latest phone
   * message still waiting on `agent`'s next-turn list (the module header's THE PHONE): that message taken off the
   * inbox (`remove`) and one message followed up in its stead - under the text's key, the waiting one's content then
   * this one's, its source this text's with `texts`, the waiting message's texts, their times from {@link atOf} when it
   * stood alone, then this one. A followup, not dsh-agent's bare `Inbox.replace`: it wakes an idle conversation - one a
   * failed turn left with the text still waiting - and latches the wake behind a turn a cut aborted, so the fold is
   * never stranded; and it lands at the end of the list, behind whatever was queued after the waiting text. `false`,
   * and nothing changed, when no phone message waits there or the one found was taken by a turn first; a followup that
   * throws, once the waiting text is off the inbox, is one line naming the texts lost, and throws on. Synchronous: no
   * turn claims between the look and the followup. */
  const foldInto = (agent: AgentLike, content: readonly { type: "text"; text: string }[], logged: object, text: FoldedPhoneText): boolean => {
    const inbox = (agent as AgentLike & InboxAware).inbox;
    if (inbox === undefined) return false;
    const into = [...inbox.nextTurn].reverse().find((message) => phoneTexts(message) !== undefined);
    if (into === undefined) return false;
    const earlier = phoneTexts(into)!.map((t) => {
      const at = t.at ?? atOf.get(t.key);
      return at === undefined ? t : { ...t, at };
    });
    const merged = freezeMessage({
      id: MessageId(text.key), role: "user",
      content: [...((into.content ?? []) as { type: "text"; text: string }[]), ...content],
      source: { ...logged, texts: [...earlier, text] } as unknown as MessageSource,
    }) as unknown as MessageLike;
    if (!inbox.remove(into.id)) return false;
    try {
      agent.followup(merged);
    } catch (err) {
      log(`${BIN}: conversation: the phone text(s) ${earlier.map((t) => t.key).join(", ")}, taken off the inbox to fold ${text.key} in, could not be queued again, and are lost: ${errText(err)}`);
      throw err;
    }
    return true;
  };

  /** {@link ConversationHandle.post}'s work, in its turn. */
  const postNow = async (input: PhonePost): Promise<PostResult> => {
    if (disposed) return failed("the conversation is disposed");
    /* checked, never cast: only a phone text's two sources open a phone turn */
    const msg = input?.message as { kind?: unknown; network?: unknown; messageId?: unknown } | undefined;
    if (input?.source?.kind !== "telegram" || msg?.kind !== "telegram" || !isPhoneNetwork(msg.network) || typeof msg.messageId !== "string" || typeof input.key !== "string") {
      return failed("the post is not a phone text (telegram, slack or imessage)");
    }
    const network = input.source.network;
    const source = {
      kind: "telegram" as const,
      ...(isPhoneNetwork(network) ? { network } : {}),
      ...(input.source.at === undefined ? {} : { at: input.source.at }),
      ...(input.source.carried === true ? { carried: true as const } : {}),
    };
    const logged = { kind: "telegram" as const, network: msg.network, messageId: msg.messageId };
    try {
      const clock = deps.now ?? Date.now;
      const paused = await pauseInForce({ readOffState, clearOff }, deps.home, clock, log);
      if (paused !== undefined) return { refused: "paused", line: pausedLine(paused, new Date(clock()), deskTime) };
      await mkdir(dir, { recursive: true });
      const path = await conversationFence(dir);
      if (path !== undefined) {
        log(`${BIN}: conversation: a phone text was refused: the fence found ${path}`);
        return { refused: "fence", path, line: conversationFenceRefusalLine(path) };
      }
      const persistence = deps.ctx.sessionPersistence;
      if (persistence === undefined) return failed("this face has no session persistence, so a phone text cannot be checked against the conversation's log");
      const { agent, sessionId } = await ensure();
      await persistence.flush();
      const seen = new Set<string>(sent);
      for (const event of await readSessionEvents(deps.ctx, sessionId)) {
        for (const key of loggedKeys(event)) seen.add(key);
      }
      if (disposed) return failed("the conversation is disposed");
      if (seen.has(input.key) || pendingKey(agent, input.key)) return { opened: true, sessionId, duplicate: true };
      const content = phoneContent(provenanceLine(source, new Date(clock())), input.text, input.context);
      const text: FoldedPhoneText = {
        key: input.key, network: msg.network, messageId: msg.messageId, ...(input.source.at === undefined ? {} : { at: input.source.at }), parts: content.length,
      };
      /* from the duplicate check to the fold or the followup, no await: the inbox read is the one acted on */
      if (!foldInto(agent, content, logged, text)) {
        agent.followup(freezeMessage({ id: MessageId(input.key), role: "user", content, source: logged as MessageSource }) as unknown as MessageLike);
      }
      sent.add(input.key);
      if (input.source.at !== undefined) {
        atOf.delete(input.key);
        atOf.set(input.key, input.source.at);
        if (atOf.size > CARRY_MAX * 10) atOf.delete(atOf.keys().next().value as string);
      }
      await flush(`after the phone text ${input.key}`);
      return { opened: true, sessionId };
    } catch (err) {
      return failed(errText(err));
    }
  };
  let posting: Promise<unknown> = Promise.resolve();

  /** The note ids this handle injected or holds, the newest {@link NOTED_KEPT}. */
  const noted = new Set<string>();
  /** The lines noted while the conversation was busy, by id, in order, with the agent they wait for: injected at its
   * next `agent/status` idle ({@link injectHeld}) - never into a turn under way, which dsh would not let end while its
   * next-step list holds one (the module header's THE DESK'S LINES). At most {@link HELD_MAX}, the oldest dropped past
   * it; an ensure that finds a new agent object for the session moves them to it ({@link open}). */
  const heldLines = new Map<string, { agent: AgentLike; message: MessageLike }>();
  const remember = (id: string): void => {
    noted.add(id);
    if (noted.size > NOTED_KEPT) noted.delete(noted.values().next().value as string);
  };
  /** Inject `message` into `agent`'s next step; `false`, with one line, when it cannot be. */
  const injectInto = (agent: AgentLike, message: MessageLike): boolean => {
    const inject = (agent as AgentLike & { inject?: (m: MessageLike) => void }).inject;
    if (typeof inject !== "function") {
      log(`${BIN}: conversation: the desk line ${message.id} was not noted: the conversation's agent takes no injected message`);
      return false;
    }
    try {
      inject.call(agent, message);
      return true;
    } catch (err) {
      log(`${BIN}: conversation: the desk line ${message.id} could not be noted: ${errText(err)}`);
      return false;
    }
  };
  /** The held lines for `agentId`, injected in the order noted - synchronously, inside the `agent/status` idle
   * listener, so they are on the inbox before the relay's pump (src/tasks.ts, a microtask later) looks. A line already
   * on the inbox is skipped; lines held for an agent the conversation no longer holds are dropped. */
  const injectHeld = (agentId: string): void => {
    for (const [id, entry] of [...heldLines]) {
      if (entry.agent.id !== agentId) continue;
      heldLines.delete(id);
      if (disposed || held?.agent !== entry.agent || waiting(entry.agent, id)) continue;
      injectInto(entry.agent, entry.message);
    }
  };
  let offStatus: (() => unknown) | undefined;
  try {
    offStatus = (deps.ctx.on as unknown as StatusOn)("agent/status", (payload) => {
      const p = payload as { agent?: { id?: unknown }; status?: unknown } | undefined;
      if (p?.status !== "idle" || typeof p.agent?.id !== "string") return;
      injectHeld(p.agent.id);
    });
  } catch (err) {
    log(`${BIN}: conversation: the conversation's idle could not be heard (${errText(err)}); a desk line noted mid-turn waits for the next note at idle`);
  }
  /** {@link ConversationHandle.note}'s work, in its turn. Never rejects. */
  const noteNow = async (line: DeskLine): Promise<void> => {
    const made = noteMessage(line);
    if (made === undefined) {
      log(`${BIN}: conversation: a desk line was not noted: it names no ${line?.kind === "schedule" ? "order, firing or date" : "alert or symbol"}`);
      return;
    }
    /* no conversation held - before the boot's ensure, or after dispose - and the line is not noted: a note never
     * opens the conversation just to hold a line */
    if (disposed || held === undefined || noted.has(made.id)) return;
    const { agent, sessionId } = held;
    try {
      const persistence = deps.ctx.sessionPersistence;
      if (persistence !== undefined) {
        await persistence.flush();
        for (const event of await readSessionEvents(deps.ctx, sessionId)) {
          if (loggedId(event) === made.id) return;
        }
      }
      /* from here to the injection, no await: the status read is the one the injection acts on */
      if (disposed || held?.agent !== agent || noted.has(made.id) || waiting(agent, made.id)) return;
      const message = freezeMessage({ id: MessageId(made.id), role: "user", content: [{ type: "text", text: made.text }], source: made.source as unknown as MessageSource }) as unknown as MessageLike;
      if (agent.status !== "idle") {
        heldLines.set(made.id, { agent, message });
        remember(made.id);
        if (heldLines.size > HELD_MAX) {
          const oldest = heldLines.keys().next().value as string;
          heldLines.delete(oldest);
          noted.delete(oldest);
          log(`${BIN}: conversation: more than ${HELD_MAX} desk lines waited for the conversation's idle; the oldest, ${oldest}, was dropped`);
        }
        return;
      }
      /* earlier lines held for this agent go first: an idle missed while the log was read */
      injectHeld(agent.id);
      if (injectInto(agent, message)) remember(made.id);
    } catch (err) {
      log(`${BIN}: conversation: the desk line ${made.id} could not be noted: ${errText(err)}`);
    }
  };

  /** One try of the restart line `o` (src/desk-session.ts `cutPhoneTurnLine`) through `deps.deliver`. `true` once it is
   * settled: the outlet took it, or a deliberate hold or an answer the account gave kept it back for good - the pause,
   * no phone, the account's hold (quiet hours, not routed, nothing connected) or refusal, the pause or the desk that
   * could not be read - then its `record`, and one line for a hold but the pause's, which holds it by design; or it
   * was given up, with one line and no record: failing past {@link LINE_OWED_MS} from the boot, or met by
   * {@link LINE_UNANSWERED_MAX} answers that may have reached the phone (all but {@link UNREACHED}). `false` while a
   * transport failure ({@link TRANSPORT_FAILURE}) or a throw leaves it owed - its first failure one line. Never
   * rejects. */
  const tryLine = async (o: OwedLine): Promise<boolean> => {
    const deliver = deps.deliver;
    if (deliver === undefined) return true;
    let failed: string | undefined;
    let kept: string | undefined;
    try {
      const result = await deliver(cutPhoneTurnLine(o.at, new Date(nowMs())), o.opts);
      const undelivered = (result as { undelivered?: unknown } | undefined)?.undelivered;
      if (typeof undelivered === "string") {
        if (TRANSPORT_FAILURE.test(undelivered)) failed = undelivered;
        else kept = undelivered;
      }
    } catch (err) {
      failed = errText(err);
    }
    if (failed === undefined) {
      if (kept !== undefined && kept !== "paused") log(`${BIN}: conversation: the restart line for ${o.where} could not be delivered: ${kept}`);
      await o.record?.();
      return true;
    }
    if (!UNREACHED.test(failed)) o.unanswered = (o.unanswered ?? 0) + 1;
    if ((o.unanswered ?? 0) >= LINE_UNANSWERED_MAX) {
      log(`${BIN}: conversation: the restart line for ${o.where} went unanswered ${LINE_UNANSWERED_MAX} times (${failed}); it may have reached the phone, and it is given up`);
      return true;
    }
    if (nowMs() >= bootAt + LINE_OWED_MS) {
      log(`${BIN}: conversation: the restart line for ${o.where} was not delivered within an hour of the boot (${failed}); it is given up`);
      return true;
    }
    if (o.failed === undefined) {
      log(`${BIN}: conversation: the restart line for ${o.where} could not be delivered (${failed}); it is tried again every minute, until an hour after the boot at most`);
    }
    o.failed = failed;
    return false;
  };

  /** The restart lines owed, by `<session> <turn>`: tried again every {@link LINE_RETRY_MS} on a chain of their own -
   * never the posts', which a failing outlet would hold up - until each is settled ({@link tryLine}) or the face shuts
   * down. */
  const owed = new Map<string, OwedLine>();
  let owedTimer: ReturnType<typeof setTimeout> | undefined;
  let owing: Promise<void> = Promise.resolve();
  const retryLater = (): void => {
    if (owedTimer !== undefined || owed.size === 0 || disposed) return;
    owedTimer = setTimeout(() => {
      owedTimer = undefined;
      owing = owing.then(async () => {
        for (const [key, o] of [...owed]) {
          if (disposed) return;
          if (await tryLine(o)) owed.delete(key);
        }
        retryLater();
      }).catch((err: unknown) => {
        log(`${BIN}: conversation: the restart lines owed could not be tried again: ${errText(err)}`);
      });
    }, LINE_RETRY_MS);
    owedTimer.unref?.();
  };
  /** Restart line `o` of `key` tried now; owed, and tried again later, while it is not settled. Never rejects. */
  const sendLine = async (key: string, o: OwedLine): Promise<void> => {
    if (await tryLine(o)) return;
    owed.set(key, o);
    retryLater();
  };

  /** The restart line for a carry's `cut` - a phone turn a graceful stop cut, the conversation's or a desk's from before
   * the one entry - to the network its key names (`telegram` when it names none), through `deps.deliver`: unless that
   * turn's line was already sent or is owed - by this handle, or as the ledger's {@link restartAnswered} record says
   * (the desk's boot, or a crash's cut answered just before) - and none with no `deliver`. `false` when the ledger
   * cannot be read - nothing sent, one line, and the carry left for a later boot (as the desk's src/desk-conversation.ts
   * `carryOver`); else `true`, the line tried ({@link sendLine}). A line a transport failure leaves owed is tried again
   * in this boot only: the carry's `desk-carried` is written all the same, so its texts are never posted twice, and no
   * later boot reads the carry again. Never rejects. */
  const answerCut = async (carry: Carry): Promise<boolean> => {
    const cut = carry.cut!;
    const key = `${carry.sessionId} ${cut.turn}`;
    if (deps.deliver === undefined || lined.has(key)) return true;
    try {
      if (restartAnswered((await readEvents(deps.home)).events, carry.sessionId, cut.turn)) return true;
    } catch (err) {
      log(`${BIN}: conversation: the ledger could not be read for turn ${cut.turn} on ${carry.sessionId}, which a graceful stop cut (${errText(err)}); a later boot tries again`);
      return false;
    }
    const prefix = cut.key === undefined ? "" : cut.key.slice(0, Math.max(0, cut.key.indexOf(":")));
    const network = isPhoneNetwork(prefix) ? prefix : "telegram";
    const at = [cut.at, carry.t].map((x) => (x === undefined ? NaN : Date.parse(x))).find(Number.isFinite) ?? nowMs();
    lined.add(key);
    await sendLine(key, { where: `turn ${cut.turn} on ${carry.sessionId}`, at: new Date(at), opts: { kind: "chat", network, what: "line" }, left: "it is not sent" });
    return true;
  };

  /** The phone turn a crash cut ({@link crashCut}, taken: once per handle), answered (the module header's A RESTART):
   * unless the ledger already holds its {@link restartAnswered} record, its restart line to the network its text came
   * through (every network the Chat row ticks when it names none it knows), then that record - a `desk-turn` of source
   * `telegram`, cancelled by `restart`, wall time 0 - once the line is settled: taken, or kept back by a deliberate
   * hold or the account's own answer. A line a transport failure leaves owed is tried again ({@link sendLine}) with no
   * record, so a later boot over
   * the same log tail still owes it; given up, it is never recorded. The desk's boot writes its record first, because
   * there it is the cut turn's outcome - every desk turn has one, and every turn's answer follows its record - and a
   * desk turn's answer is not tried again; the conversation's turns have no record, so this one says only that the
   * phone was told, and is written when it was: a face that boots before the Account answers keeps the turn owed
   * rather than calling it answered. None with no `deliver` and after dispose: nothing is recorded. A ledger that cannot
   * be read is one line, and the turn goes unanswered. Never rejects. */
  const answerCrash = async (): Promise<void> => {
    const cut = crashCut;
    crashCut = undefined;
    if (cut === undefined || deps.deliver === undefined || disposed) return;
    const where = `turn ${cut.turn} on ${cut.sessionId}`;
    try {
      if (restartAnswered((await readEvents(deps.home)).events, cut.sessionId, cut.turn)) return;
    } catch (err) {
      log(`${BIN}: conversation: the ledger could not be read for ${where}, which a restart cut (${errText(err)}); it goes unanswered`);
      return;
    }
    const key = `${cut.sessionId} ${cut.turn}`;
    /* claimed before the first try: a carry that names the turn sends no line of its own, owed or not */
    lined.add(key);
    await sendLine(key, {
      where,
      at: new Date(cut.at),
      opts: isPhoneNetwork(cut.network) ? { kind: "chat", network: cut.network, what: "line" } : { kind: "chat", what: "line" },
      left: "a later boot sends it while the log still ends on that turn",
      record: () => appendEvent(deps.home, {
        t: new Date(nowMs()).toISOString(), kind: "desk-turn", sessionId: cut.sessionId, source: "telegram", turn: cut.turn,
        outcome: "cancelled", wallMs: 0, cancel: "restart",
      }, { log }),
    });
  };

  /** One carry answered: each text posted again in order, as carried; then its cut turn's restart line; then its
   * `desk-carried`. `false`, with one line, when a post was refused or the ledger could not be read for the cut: that
   * carry and every later one wait for a later boot. */
  const carryOne = async (carry: Carry): Promise<boolean> => {
    let posted = 0;
    let skipped = 0;
    for (const text of carry.queued) {
      const at = text.at === undefined ? NaN : Date.parse(text.at);
      /* the key is the bridge's (src/phone-bridge.ts `deliveryKey`): `<network>:<id>#<inbox>@<at>` */
      const hash = text.key.indexOf("#");
      const messageId = hash < 0 ? text.key : text.key.slice(0, hash);
      const prefix = messageId.slice(0, Math.max(0, messageId.indexOf(":")));
      const network = isPhoneNetwork(prefix) ? prefix : "telegram";
      const result = await postNow({
        text: text.text, key: text.key,
        source: { kind: "telegram", network, ...(Number.isFinite(at) ? { at } : {}), carried: true },
        message: { kind: "telegram", network, messageId },
      });
      if ("refused" in result) {
        log(`${BIN}: conversation: the texts a graceful stop carried could not all be posted again (${result.line}); a later boot tries again`);
        return false;
      }
      if (result.duplicate === true) skipped += 1;
      else posted += 1;
    }
    if (carry.cut !== undefined && !(await answerCut(carry))) return false;
    await appendEvent(deps.home, { t: new Date((deps.now ?? Date.now)()).toISOString(), kind: "desk-carried", of: carry.t, posted, skipped }, { log });
    return true;
  };

  /** The phone turn a crash cut, then every carry no boot has answered, oldest first (the module header's A RESTART).
   * Never rejects. */
  const carryAll = async (): Promise<void> => {
    await answerCrash();
    let carries: Carry[];
    try {
      carries = pendingCarries((await readEvents(deps.home)).events, log, "conversation");
    } catch (err) {
      log(`${BIN}: conversation: the ledger could not be read at boot (${errText(err)}); what a graceful stop carried waits for a later boot`);
      return;
    }
    for (const carry of carries) {
      if (disposed) return;
      try {
        if (!(await carryOne(carry))) return;
      } catch (err) {
        log(`${BIN}: conversation: the desk-carry of ${carry.t} could not be answered (${errText(err)}); a later boot tries again`);
        return;
      }
    }
  };

  /** The phone's part of the held conversation, as one `desk-carry` of session `sessionId`, or `undefined` when there is
   * none (the module header's A RESTART): the phone texts claimed for the open turn and not yet logged, then those
   * waiting on the inbox's two lists, and the open turn as `cut` when it logged a phone text. Synchronous: read in the
   * tick before the agent is disposed. */
  const carryEvent = (agent: AgentLike, sessionId: string, w: Watch): Carry | undefined => {
    const inbox = (agent as AgentLike & InboxAware).inbox;
    const turn = w.openPhoneTurn();
    const claim = claims.get(agent.id);
    const held = turn !== undefined && claim?.turn === turn.open.turn
      ? claim.messages.filter((message) => !turn.open.logged.includes(message.id))
      : [];
    const queued: { key: string; text: string; at?: string }[] = [];
    const seenHere = new Set<string>();
    let dropped = 0;
    for (const message of [...held, ...(inbox?.nextTurn ?? []), ...(inbox?.nextStep ?? [])]) {
      if (message.source?.kind !== "telegram") continue;
      /* a folded message is carried text by text, each under its own key */
      for (const one of unfold(message)) {
        if (seenHere.has(one.key)) continue;
        seenHere.add(one.key);
        if (queued.length >= CARRY_MAX) {
          dropped += 1;
          continue;
        }
        const at = one.at ?? atOf.get(one.key);
        queued.push({
          key: one.key,
          text: cutText(one.words, CARRY_TEXT_MAX),
          ...(at === undefined ? {} : { at: new Date(at).toISOString() }),
        });
      }
    }
    if (dropped > 0) log(`${BIN}: conversation: ${dropped} phone text(s) queued past the first ${CARRY_MAX} are not carried over the shutdown`);
    let cut: Carry["cut"];
    if (turn?.phone !== undefined) {
      const key = turn.phone.id;
      const at = (key === undefined ? undefined : atOf.get(key)) ?? turn.open.at;
      cut = { turn: turn.open.turn, ...(key === undefined ? {} : { key }), ...(at === undefined ? {} : { at: new Date(at).toISOString() }) };
    }
    if (queued.length === 0 && cut === undefined) return undefined;
    return { t: new Date((deps.now ?? Date.now)()).toISOString(), kind: "desk-carry", sessionId, queued, ...(cut === undefined ? {} : { cut }) };
  };

  return {
    ensure,
    post(input) {
      const run = posting.then(() => postNow(input));
      posting = run.catch(() => undefined);
      return run;
    },
    note(line) {
      const run = posting.then(() => noteNow(line));
      posting = run.catch(() => undefined);
    },
    turnOrigin() {
      return held?.watch.turnOrigin() ?? { kind: "web" };
    },
    current() {
      return held === undefined ? undefined : { agent: held.agent, sessionId: held.sessionId };
    },
    operatorTurn() {
      return held?.watch.operatorTurn() ?? false;
    },
    async stop(reason) {
      const agent = held?.agent;
      if (agent === undefined || !(await busy(agent))) return false;
      cancelKeepingQueue(agent, { kind: "hook", reason }, log);
      return true;
    },
    carry() {
      if (carrying === undefined) {
        const run = posting.then(carryAll);
        posting = run.catch(() => undefined);
        carrying = run.then(() => undefined, () => undefined);
      }
      return carrying;
    },
    dispose() {
      /* once: a second call answers the first's promise */
      disposal ??= (async () => {
        disposed = true;
        /* no restart line is tried again from here: a try under way is waited for with the answers */
        clearTimeout(owedTimer);
        owedTimer = undefined;
        await posting;
        await tail;
        /* the answers under way, bounded: a delivery that hangs must not hold the shutdown */
        let timer: ReturnType<typeof setTimeout> | undefined;
        const waited = await Promise.race([
          Promise.all([answering, owing]).then(() => true),
          new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), ANSWER_WAIT_MS); timer.unref?.(); }),
        ]);
        clearTimeout(timer);
        if (!waited) log(`${BIN}: conversation: an answer was still being delivered after ${ANSWER_WAIT_MS / 1000} s at shutdown; it may not reach the phone`);
        for (const o of owed.values()) log(`${BIN}: conversation: the restart line for ${o.where} was still owed at the shutdown (${o.failed}); ${o.left}`);
        owed.clear();
        offStatus?.();
        offStatus = undefined;
        heldLines.clear();
        const was = held;
        held = undefined;
        if (was === undefined) {
          unclaim?.();
          return;
        }
        /* the snapshot before the supervision ends: the open turn is still known */
        let event: ReturnType<typeof carryEvent>;
        try {
          event = carryEvent(was.agent, was.sessionId, was.watch);
        } catch (err) {
          log(`${BIN}: conversation: the phone's texts could not be carried over the shutdown: ${errText(err)}`);
        }
        was.watch.end();
        unclaim?.();
        unclaim = undefined;
        claims.clear();
        /* the snapshot, then the teardown that clears the inbox; the write after it */
        const disposing = was.handle === undefined ? Promise.resolve() : disposeQuietly(was.handle, was.sessionId, log);
        if (event !== undefined) await appendEvent(deps.home, event, { log });
        await disposing;
      })();
      return disposal;
    },
  };
}
