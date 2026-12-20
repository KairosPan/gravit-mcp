// face/src/desk-conversation.ts
/** What is left of gravit-agent's desk conversation (the dsh session that answered the phone and owned every desk
 * send, not in gravit-mcp): the types of a send and its answer, the outlet, the phone's post, and the interface the
 * phone bridge and the watch call - which src/desk-outlet.ts implements here without a session. Kept under its name for
 * the next merge from gravit-agent.
 * @module
 */
import type { OffState } from "./desk.ts";
import type { DeskSource } from "./desk-session.ts";
import type { PhoneKind, PhoneWhat } from "./phone.ts";
import { fenceData } from "./data-fence.ts";

/** Diagnostic label, the one every `${BIN}:`-prefixed line in the face uses; desk lines add `desk:`. */
const BIN = "gravit-face";
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The line a phone reply's context opens with, in its own part of the message (spec §16 H1b). */
export const CONTEXT_HEAD = "the message this replies to:";
/** The longest a delivery waits on the outlet before the next one goes ahead (src/desk-outlet.ts). */
export const DELIVERY_MS = 60_000;

/** How a desk text is sent: its `kind` (src/phone.ts - the account routes by it, so each caller names its own), the
 * message it replies to (`<network>:<id>`), for a `chat` reply the network the operator's text came from, and `what`,
 * the face's own word for it (src/phone.ts `PhoneWhat`), which the desk counts when the account takes it and the
 * account never sees - set by each sender's wiring (src/desk.ts `deliverAs`), or by the sender itself for a finer one. */
export type DeliverOpts = { kind: PhoneKind; replyTo?: string; network?: string; what?: PhoneWhat };

/** Where a turn's answer goes when it should leave the face: the phone bridge. `send` resolves the ids of the messages
 * it sent, each `<network>:<id>` - with `queued: true` when some of it waits to go - `{ queued: true }` when all of it
 * does, or `{ held: <reason> }` when the account kept it back (`quiet hours`, `not routed`, `nothing connected`). */
export interface DeskOutlet {
  send(text: string, opts: DeliverOpts): Promise<{ sent: string[]; queued?: true } | { queued: true } | { held: string }>;
}

/** What {@link DeskConversation.deliver} answers: the outlet's answer, or why the text did not reach it - `paused`,
 * `no phone`, the account's hold (`quiet hours`, `not routed`, `nothing connected`), `send failed: <reason>`,
 * `the outlet did not answer in 60 s`, `the pause could not be read: <reason>`, or `the desk could not load: <reason>`. */
export type DeliverResult = { sent: string[]; queued?: true } | { queued: true } | { undelivered: string };

/** A text from the phone as the bridge posts it (src/phone-bridge.ts): the operator's `text`, the provenance `source`, the
 * logged `message` source (`<network>:<id>`), its delivery `key` - the message's id - and, for a reply to an alert or its
 * annotation, the `context`. The desk conversation's {@link DeskConversation.post} takes it, and so does the router
 * conversation's (src/conversation.ts `ConversationHandle.post`). */
export type PhonePost = {
  text: string;
  source: { kind: "telegram"; network?: string; at?: number; carried?: true };
  message: { kind: "telegram"; network: string; messageId: string };
  key: string;
  context?: string;
};

/** A phone message's content: one text part, the provenance line then `text`; or, with `context` (spec §16 H1b), three -
 * the provenance line, the context headed {@link CONTEXT_HEAD} and quoted as data between `<<<desk-data NONCE>>>` and
 * `<<<end NONCE>>>` (src/data-fence.ts `fenceData`, every line starting `[` or `<<<` given a leading space), then `text`.
 * The context is the alert and the annotator's reply, which can carry what a web page said, and it lands in a turn the
 * operator's words opened: fenced here, so both the conversation's post and the desk's (`FACE_ROUTER=0`) quote it.
 * @param nonce - the fence's nonce; a fresh one when omitted (tests pass their own). */
export function phoneContent(provenance: string, text: string, context?: string, nonce?: string): { type: "text"; text: string }[] {
  return context === undefined
    ? [{ type: "text", text: `${provenance}\n${text}` }]
    : [
      { type: "text", text: provenance },
      { type: "text", text: `${CONTEXT_HEAD}\n${fenceData(context, { tag: "desk-data", heads: ["["], ...(nonce === undefined ? {} : { nonce }) })}` },
      { type: "text", text },
    ];
}

/** The pause as a post reads it: an `OFF` past its `until` is lifted (a failure to lift is one line, and the post goes
 * on), then the switch is read again - a pause set since stands. The one in force, or `undefined`. Rejects when the
 * switch cannot be read: a post fails closed. `desk` is src/desk.ts, loaded by the caller.
 * @param desk - src/desk.ts's `readOffState` and `clearOff`.
 * @param home - the harness home, the switch's.
 * @param now - the clock.
 * @param log - where the line goes. */
export async function pauseInForce(
  desk: { readOffState: (typeof import("./desk.ts"))["readOffState"]; clearOff: (typeof import("./desk.ts"))["clearOff"] },
  home: string,
  now: () => number,
  log: (line: string) => void,
): Promise<OffState | undefined> {
  let off = await desk.readOffState(home, now);
  if (off.state !== undefined && off.expired) {
    try {
      await desk.clearOff(home, "expiry", now);
    } catch (err) {
      log(`${BIN}: desk: the expired pause could not be lifted (${errText(err)}); the desk goes on`);
    }
    off = await desk.readOffState(home, now);
  }
  return off.state !== undefined && !off.expired ? off.state : undefined;
}

/** What {@link DeskConversation.post} answers: the turn opened on `sessionId` - `duplicate` when its key was already
 * there, and nothing was sent - or why not, with the line the phone gets. */
export type PostResult =
  | { opened: true; sessionId: string; duplicate?: true }
  | { refused: "paused"; line: string }
  | { refused: "budget"; line: string }
  | { refused: "fence"; path: string; line: string }
  | { refused: "error"; line: string };

/** The desk session's one owner. See the module header; each member's own comment says what it does. */
export interface DeskConversation {
  /** Ensure the desk session and supervise it, so a turn opened from the browser is supervised before any
   * post; when the ensure resumed a cold session, deal with what a restart left in it (the module header's AFTER A
   * RESTART), and answer what a graceful stop carried through the ledger (WHAT A GRACEFUL STOP CARRIED). Never
   * rejects: a failure is one line, and the next post tries again. */
  start(): Promise<void>;
  /** Open a turn: `text` after the provenance line for `source`, sent with `message` as its source - or the
   * reason it was not, as {@link PostResult}. `replyTo` is the annotation lane's (src/annotator.ts, which shares this
   * signature): the conversation answers no turn as a reply. A phone's (`source.kind` `telegram`) carries the desk state
   * ahead of it when one is ready and nothing is under way. With `key`, the message's id is the key, a key the
   * session already holds answers `duplicate`, and the post answers once the session's log is flushed (the module
   * header's ONE TEXT, ONE MESSAGE). With `context` - the bridge's, for a phone reply to an alert or its annotation
   * (spec §16 H1b, src/watch.ts `contextFor`) - the message is three text parts: the provenance line, the context
   * headed `the message this replies to:`, then `text`. `urgent` is the annotation lane's too: its reply goes `urgent`
   * rather than `alert`; the conversation ignores it. Never rejects. */
  post(input: {
    text: string; source: DeskSource; message: { kind: string } & Record<string, unknown>; replyTo?: string; key?: string; context?: string; urgent?: boolean;
  }): Promise<PostResult>;
  /** Open another desk conversation (the phone's `/new`), recorded as `new`, and supervise it; resolves its id.
   * Rejects when the ensure does, and when the conversation is disposed before or while it runs. */
  renew(): Promise<{ sessionId: string }>;
  /** Cancel the work under way - on the current conversation and on any it retired - with `{ kind: "hook",
   * reason }`, and only it: the messages queued behind it are kept and answered, each in its own turn
   * (src/desk-session.ts `cancelKeepingQueue`); `true` when there was some, `false` when nothing was under way. */
  stop(reason: string): Promise<boolean>;
  /** Send `text` to the outlet as `opts.kind` - the first part as a reply to `opts.replyTo` when given - and answer
   * what the outlet answered, or why the text did not reach it ({@link DeliverResult}): `paused` while the pause is in
   * force (a pause past its `until` is not; the switch is read, never lifted, and a switch that cannot be read holds
   * the text back too, with one line), `no phone` with no outlet, the account's reason, with no line, for a send it
   * held back (`{ held }` becomes `{ undelivered: <reason> }`), `send failed: <reason>` with one line
   * when the send throws or rejects, and, with one line, an outlet that has not answered in a minute. The way
   * every desk text leaves the face - each turn's answer, a firing's, an alert, an annotation's. Never rejects. */
  deliver(text: string, opts: DeliverOpts): Promise<DeliverResult>;
  /** Where answers go from now on: read at each delivery, so `undefined` stops them while records go on. */
  setOutlet(outlet: DeskOutlet | undefined): void;
  /** The desk state from now on: what a phone's post asks for, waited for {@link STATE_WAIT_MS} at most - a
   * throw or lateness is one line, and the message goes without it, as it does on `undefined`. Read at each
   * post; `undefined` asks nothing. */
  setState(provider: (() => Promise<string | undefined>) | undefined): void;
  /** The conversation supervised now, and whether a supervised agent's status reads `running` - a snapshot:
   * maintenance with a followup latched behind it reads idle here, which {@link stop} does not go by. */
  current(): { sessionId?: string; running: boolean };
  /** Shut the conversation down (see the module header's SHUTDOWN). Once: a second call settles with the
   * first. Afterwards a post refuses and a renew rejects. Never rejects. */
  dispose(): Promise<void>;
}
