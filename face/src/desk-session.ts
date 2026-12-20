// face/src/desk-session.ts
/** What is left of gravit-agent's desk session (a dsh agent session per desk turn, not in gravit-mcp): the provenance
 * line and the message sources the desk's texts are labelled with, the desk's clock, and the record of a turn - types
 * and one pure function the kept modules (src/watch.ts, src/alert-text.ts, src/news-brief.ts) import from here.
 * @module
 */
import { deskTime, type TurnUsage } from "./desk.ts";
import { etDate } from "./et.ts";

/* ---------- provenance and the desk's message sources ---------- */

/** Where a message the face sends the desk came from, as its provenance line names it. A phone's text
 * carries `at`, when the operator wrote it in ms since the epoch (Telegram's own `date`), when the bridge
 * has it, and `carried` when the boot posts it again after a graceful stop carried it through the ledger
 * (src/desk-conversation.ts, spec §16 H3), and `network`, the network it came through (`slack`, `imessage`), when the bridge has it:
 * the kind stays `telegram` - the ledger, the session logs and the carry read it (plan B2, ruling 12). `alerts` is a batch of `count` alerts the face has already sent at once; `state`, the face's view of
 * the desk injected just before a phone's text (src/desk-conversation.ts `setState`); `routine`, a routine's run
 * (src/routine-run.ts): its name and its slot, `HH:MM` on New York's clock. */
export type DeskSource =
  | { kind: "telegram"; network?: string; at?: number; carried?: true }
  | { kind: "schedule"; order: string; date: string }
  | { kind: "alert"; symbol: string; rule: string }
  | { kind: "alerts"; count: number }
  | { kind: "state" }
  | { kind: "routine"; name: string; slot: string };

/**
 * The bracketed first line of every message the face sends the desk:
 * `[telegram · operator · 14:03 ET]` - `[slack · operator · 14:03 ET]` for a text that came through Slack (`imessage` likewise), the source's
 * `network` when it has one, else `telegram` - `[schedule · <order> · <YYYY-MM-DD>]`, `[alert · <SYMBOL> · <rule>]`,
 * `[alerts · <n> · 09:30 ET]` and `[desk · state · 14:03 ET]`, the last two at `now`, and
 * `[routine · <name> · <YYYY-MM-DD> <HH:MM> ET]`, its slot on `now`'s New York date - every `]` and line break in the
 * name a space, so the line stays one line and one bracket. A phone's time is
 * when the operator wrote it - the source's `at`, else `now` - in America/New_York as src/desk.ts
 * `deskTime` shows it: dated when it falls on another New York date than `now`'s, as a text written before a
 * night the Mac slept through does - and, for a text carried over a restart, `(carried over a restart)` after it:
 * `[telegram · operator · 13:55 ET (carried over a restart)]`. A schedule line carries its firing's own date.
 * `dsh/profile/desk.md` tells the model how to read each form (tests/desk-session.test.ts ties the two).
 * @param source - where the message came from.
 * @param now - when the face sends it.
 */
export function provenanceLine(source: DeskSource, now: Date): string {
  switch (source.kind) {
    case "telegram":
      return `[${source.network ?? "telegram"} · operator · ${deskTime(source.at === undefined ? now : new Date(source.at), now)}${source.carried === true ? " (carried over a restart)" : ""}]`;
    case "schedule":
      return `[schedule · ${source.order} · ${source.date}]`;
    case "alert":
      return `[alert · ${source.symbol} · ${source.rule}]`;
    case "alerts":
      return `[alerts · ${source.count} · ${deskTime(now, now)}]`;
    case "state":
      return `[desk · state · ${deskTime(now, now)}]`;
    case "routine":
      return `[routine · ${source.name.replace(/\r\n|[\]\r\n\u2028\u2029]/g, " ")} · ${etDate(now)} ${source.slot} ET]`;
  }
}

/* `type`, not `interface`, for the reason src/room-rules.ts gives: an interface is not assignable to
 * `Record<string, unknown>`, and `MessageLike.source` is one. */
/** A text from the operator's phone: the network it came through and its id there, `<network>:<id>`, as the account's
 * inbox hands it over (src/phone-bridge.ts) - or, in a desk session an older face wrote, the Telegram sender, the chat
 * and the message's number there (the retired src/telegram.ts). `texts`, when the conversation folded texts that
 * arrived close together into one message (src/conversation.ts THE PHONE): every text in it, in order, the last the
 * one the message's id, network and messageId name. */
export type TelegramMessageSource =
  | { kind: "telegram"; network: string; messageId: string; texts?: readonly FoldedPhoneText[] }
  | { kind: "telegram"; from: number; chat: number; messageId: number };
/** One text of a folded phone message: its delivery key (the message's id when it stood alone), its network and id
 * there, when the operator wrote it (ms since the epoch, when known), and how many of the message's content parts are
 * its - one, or three for a reply to an alert (src/desk-conversation.ts `phoneContent`). */
export type FoldedPhoneText = { key: string; network: string; messageId: string; at?: number; parts: number };
/** A standing order's firing: the order, the firing's key and the trading date it fires for. */
export type ScheduleMessageSource = { kind: "schedule"; order: string; firing: string; date: string };
/** An alert the face has already sent: the alert's id - or the pass's, for several - its symbol or symbols, and its pass. */
export type AlertMessageSource = { kind: "alert"; alert: string; symbol: string; pass?: string };
/** The face's view of the desk, injected before a phone's text: context, never what names a turn. */
export type DeskStateMessageSource = { kind: "desk"; form: "state" };
/** A routine's run (src/routine-run.ts): the routine's id, its slot (`HH:MM`, New York) and the New York date. */
export type RoutineMessageSource = { kind: "routine"; routine: string; slot: string; date: string };
/** A news brief's post (src/news-brief.ts): the story, the push's alert, its label and the pass its records name. */
export type NewsBriefMessageSource = { kind: "news-brief"; story: string; alert: string; symbol: string; pass: string };
/** The `source` of a message the face sends the desk: the log's, the ledger's and the client's record of
 * what {@link provenanceLine} tells the model. */
export type DeskMessageSource =
  | TelegramMessageSource | ScheduleMessageSource | AlertMessageSource | DeskStateMessageSource | RoutineMessageSource | NewsBriefMessageSource;

/** The supervisor's clock, injected as src/room.ts's `RoomClock` is. */
export interface DeskClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
}


/** One supervised turn, as its owner records it. `source` is the kind of the turn's first
 * `user/message` that is not the desk state (`telegram`, `schedule`, `alert`, ...), or `wake` for a
 * background job's notice (`tool-jobs`) and for a turn that claimed no other message; `message`, that
 * message's own `source`, absent when there was none - an alert's id is how its owner answers it as a
 * reply. `outcome` is `timed-out` when the supervisor's deadline cut the turn, or `refused` when its fence check found `violation` (repo-relative) while the
 * turn ran - the supervisor's own cut wins over whatever the turn ended in; else `cancelled` when
 * something else cancelled it - a shutdown, the phone's `/stop`, the browser's stop - `cancel` saying
 * what ({@link cancelOf}); else `failed` when the turn ended on an error or a blocked pre-step, `error`
 * saying which ({@link failureOf}); else `ended`. `finalText` is the turn's final assistant text
 * (src/room-rules.ts `finalTextOf`), empty when it ended on a tool; `interrupted` is there, `true`, when
 * that text ends in the answer a cut interrupted mid-stream (dsh writes it as an `assistant/message`
 * marked `interrupted`). `usage`, its tokens in the ledger's four buckets with every route as
 * `provider/model`, absent when the harness could not account for the turn. `startedAt` is ISO-8601
 * UTC; `wallMs`, from `turn/start` to `turn/end`; `deadlineMs`, the deadline that applied. */
export interface DeskTurnRecord {
  sessionId: string;
  turn: number;
  source: string;
  message?: Record<string, unknown>;
  outcome: "ended" | "timed-out" | "refused" | "cancelled" | "failed";
  finalText: string;
  interrupted?: true;
  usage?: TurnUsage;
  startedAt: string;
  wallMs: number;
  deadlineMs: number;
  violation?: string;
  cancel?: string;
  error?: string;
}
