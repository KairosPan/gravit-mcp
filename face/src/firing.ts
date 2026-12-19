// face/src/firing.ts
/** What is left of gravit-agent's standing-order firing (a clock row that ran a producer and woke a desk agent; the
 * wake is a model turn, not in gravit-mcp): the firing ledger's record shapes and {@link isFiringRecord}, which the
 * pre-close brief reads (src/brief.ts: the alerts and filings since the last brief). gravit-mcp's `desk_brief` tool writes
 * a `started` record each time it is read, so "since the last brief" means since the last time it was asked.
 * @module
 */
import type { BudgetState, TurnUsage } from "./desk.ts";
import type { DeliverResult } from "./desk-conversation.ts";
import type { VerifiedLevels } from "./producer.ts";

/** A firing's key, `<id>:<session date>`. */
export function firingKey(id: string, date: string): string {
  return `${id}:${date}`;
}

/** A file a firing turn added, modified or removed, by its path relative to the turn's cwd, `/`-joined. */
export type FileChange = { path: string; change: "added" | "modified" | "removed" };

/** A `hash` or `producer-hash` detail for a file now past the size it was armed under: changed, never read whole. */
export const OVERSIZED = "oversized";

/** Why {@link checkFiring} refused a firing. A `hash` or `producer-hash` detail is the sha the file holds now,
 * `missing`, or {@link OVERSIZED}; a `hash` refusal's `producerDetail`, the script producer's, when its pin moved too;
 * a `fence` detail is the violation's path, relative to the repository root; a `levels-hash` detail, a strategy's
 * `levels.yml` against its pin: the sha it holds now, `<n> bytes` past the desk file limit, `missing`, or
 * `unreadable (<reason>)`. */
export type Refusal =
  | { reason: "off" }
  | { reason: "budget"; state: BudgetState }
  | { reason: "hash"; detail: string; producerDetail?: string }
  | { reason: "producer-hash"; detail: string }
  | { reason: "fence"; detail: string }
  | { reason: "levels-hash"; detail: string };

/** What {@link checkFiring} let through: the turn's cwd, and the order's text as the bytes it hashed, decoded as UTF-8,
 * with their sha - a script producer's sha, and for an order that pins its strategy's `levels.yml` the bytes checked
 * against that pin (src/producer.ts `VerifiedLevels`), which the producer is handed, never the file again. */
export interface Verified {
  cwd: string;
  standingText: string;
  standingSha: string;
  producerSha?: string;
  levels?: VerifiedLevels;
}

/** The clock row's record that a firing began: the one record that consumes its key. `cwd` is repo-relative, `anchor`
 * the anchor's instant, `deadlineMs` the turn's. */
export type StartedRecord = {
  t: string; kind: "started"; key: string; order: string; date: string; dir: string; cwd: string; at: string; anchor: string;
  standingSha: string; producer?: string; producerSha?: string; levelsSha?: string; wake: boolean; deadlineMs: number;
};
/** A producer's run: how it ended - its error, a script's exit code, whether its deadline stopped it - its wall time,
 * and how many characters it wrote, counted before the cut. */
export type ProducerRecord = {
  t: string; kind: "producer"; key: string; producer: string; ok: boolean; error?: string; code?: number | null; timedOut?: true;
  wallMs: number; chars: number;
};
/** The session a firing woke, and its route as `provider/model`. */
export type WokeRecord = { t: string; kind: "woke"; key: string; sessionId: string; route: string };
/** A firing's turn as its `finished` record keeps it. `no-turn` and `timed-out` without a `wallMs` are the watchdog's;
 * `error` is a session that could not be made or woken, `error` saying why. */
export type FiringTurn = {
  sessionId?: string;
  outcome: "ended" | "timed-out" | "failed" | "cancelled" | "refused" | "no-turn" | "error";
  cancel?: string;
  deadlineMs: number;
  wallMs?: number;
  usage?: TurnUsage;
  error?: string;
};
/** A firing's end: its wall time, its producer, its turn, the files the turn changed (the first
 * {@link FILES_RECORD_MAX}, `filesTruncated` when there were more or a walk was cut), the fence violation found after
 * the turn, whether its text was held back, what the delivery answered and how long the final text was. */
export type FinishedRecord = {
  t: string; kind: "finished"; key: string; order: string; date: string; wallMs: number;
  producer?: { spec: string; ok: boolean; error?: string };
  turn?: FiringTurn;
  files?: FileChange[];
  filesTruncated?: true;
  violation?: string;
  withheld?: "after the close" | "after the open";
  delivery?: DeliverResult;
  chars?: number;
};
/** A refusal, as the clock row records it: `reported` when its phone line went out. */
export type RefusedRecord = {
  t: string; kind: "refused"; key: string; order: string; date: string; reason: Refusal["reason"]; detail?: string; producerDetail?: string;
  reported: boolean;
};
/** An anchor found past its grace: why - the face `asleep` across it (the gap), `down` when it came, or found `late` -
 * and when it was found; or a firing still queued when its market moment came (`cutoff`, src/firing.ts
 * {@link cutoffOf}), `moment` naming which, never started. `held` when its line was held back by the pause as it was
 * written (P4 ruling 7): a `phoned` record follows it once the line reaches the phone, after a restart too. */
export type MissedRecord = {
  t: string; kind: "missed"; key: string; order: string; date: string; anchor: string; why: "asleep" | "down" | "late" | "cutoff";
  asleep?: { from: string; to: string }; moment?: "open" | "close"; foundAt: string; held?: true;
};
/** A `started` the last run left without a `finished`, found at boot; `held` as a {@link MissedRecord}'s. */
export type InterruptedRecord = { t: string; kind: "interrupted"; key: string; order: string; date: string; startedAt: string; held?: true };
/** An order past its `expires`, once per expiry: its key is `<id>:<expires>`, its `date` the expiry; `held` as a
 * {@link MissedRecord}'s. */
export type ExpiredRecord = { t: string; kind: "expired"; key: string; order: string; date: string; expires: string; held?: true };
/** A held line whose send resolved final (P4 ruling 7) - any answer but `paused`, a `deliver` that throws included,
 * as P2 reads it; not proof the phone showed it: the line of the `of` record for `key` - a `held` miss, cut-off or
 * interrupted firing or expiry, or a refusal recorded `reported: false`, then named by its `reason` and its `detail`
 * as the schedule's dedupe compares it (the text's, and the script's when its pin moved too), so it matches that
 * refusal and no other of the key - so a restart does not hold it again. */
export type PhonedRecord = {
  t: string; kind: "phoned"; key: string; of: "refused" | "missed" | "interrupted" | "expired"; reason?: Refusal["reason"]; detail?: string;
};

/** One line of `firings.jsonl`. Every record carries `t`, when the face wrote it (ISO-8601 UTC), and its `kind`. */
export type FiringRecord =
  | StartedRecord
  | ProducerRecord
  | WokeRecord
  | FinishedRecord
  | RefusedRecord
  | MissedRecord
  | InterruptedRecord
  | ExpiredRecord
  | PhonedRecord;

/** Every kind {@link FiringRecord} has, and only those: a record over the union, so a kind added to the type and not
 * here fails to compile. */
const FIRING_KINDS: Readonly<Record<FiringRecord["kind"], true>> = {
  started: true,
  producer: true,
  woke: true,
  finished: true,
  refused: true,
  missed: true,
  interrupted: true,
  expired: true,
  phoned: true,
};

/** Whether a line's object is a firing record: a string `t` and a known `kind`, as src/desk.ts reads an event. The
 * face is the file's one writer; the rest of the shape is the writer's to keep. */
export function isFiringRecord(x: unknown): x is FiringRecord {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return false;
  const { t, kind } = x as { t?: unknown; kind?: unknown };
  return typeof t === "string" && typeof kind === "string" && Object.hasOwn(FIRING_KINDS, kind);
}

