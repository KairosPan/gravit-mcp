// face/src/conversation.ts
/** Two types from gravit-agent's conversation (gravit's one router session, which ran on dsh and is not in gravit-mcp):
 * what the desk notes as a line, and where a turn came from. The modules that kept them import them from here, so this
 * file keeps its name for the next merge from gravit-agent.
 * @module
 */
import type { PhoneNetwork } from "./phone.ts";

/** What the desk sent the phone, as a line: a standing order's firing - its order's id, the firing's key and its date -
 * or an alert - its id (the pass's, for several), its symbol or symbols, and, for an annotation's reply, its pass;
 * `label`, the third part of the line's head (an alert's rule, ...); `lessons`, for the owner's lessons the memory gave
 * on that alert (src/memory-alert.ts), its own line beside the alert's. `text` is what the phone was sent. A `routine`
 * line is a routine run's report. In gravit-mcp nothing receives these lines: the desk's `note` is a no-op. */
export type DeskLine =
  | { kind: "schedule"; order: string; firing: string; date: string; text: string }
  | { kind: "alert"; alert: string; symbol: string; pass?: string; label?: string; lessons?: true; text: string }
  | { kind: "routine"; routine: string; name: string; key: string; date: string; text: string };

/** Where a proposal came from: the phone - with the network the text came through - or the web (anything else, an MCP
 * client's call included). */
export type TaskOrigin = { kind: "web" } | { kind: "phone"; network: PhoneNetwork };
