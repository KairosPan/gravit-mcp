// face/src/desk-outlet.ts
/** The desk's way out to the phone in gravit-mcp, where no agent answers: the part of src/desk-conversation.ts's
 * `DeskConversation` the watch and the phone bridge use, with no session behind it.
 *
 * `deliver` is gravit-agent's `sendOut`, step for step: the pause read (never lifted) - in force, nothing is sent; no
 * outlet is `no phone`; the account's hold is its reason; a send that throws is `send failed: <why>`; an outlet that does
 * not answer in `deliveryMs` (60 s) is given up on. `post` - a text from the phone - is refused with {@link NO_AGENT},
 * which the bridge sends back; `renew` (`/new`) rejects with the same words, and `stop` (`/stop`) has nothing to stop.
 * @module
 */
import { readOffState } from "./desk.ts";
import { DELIVERY_MS, type DeliverOpts, type DeliverResult, type DeskConversation, type DeskOutlet, type PostResult } from "./desk-conversation.ts";
import type { DeskClock } from "./desk-session.ts";

/** What a text from the phone gets back: no agent reads it here. */
export const NO_AGENT = "no agent answers on this desk: /status, /pause and /mute are answered here";

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The desk's outlet over `home`'s pause, on `clock`. */
export function createDeskOutlet(o: {
  home: string;
  clock: DeskClock;
  log?: (line: string) => void;
  deliveryMs?: number;
}): Pick<DeskConversation, "deliver" | "setOutlet" | "post" | "renew" | "stop"> {
  const log = o.log ?? ((line: string): void => { console.error(line); });
  const deliveryMs = o.deliveryMs ?? DELIVERY_MS;
  let outlet: DeskOutlet | undefined;

  async function deliver(text: string, opts: DeliverOpts): Promise<DeliverResult> {
    let paused: boolean;
    try {
      const { state, expired } = await readOffState(o.home, () => o.clock.now());
      paused = state !== undefined && !expired;
    } catch (err) {
      log(`gravit-face: desk: a text was held back: the pause could not be read: ${errText(err)}`);
      return { undelivered: `the pause could not be read: ${errText(err)}` };
    }
    if (paused) return { undelivered: "paused" };
    const to = outlet;
    if (to === undefined) return { undelivered: "no phone" };
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<"late">((done) => { timer = setTimeout(() => done("late"), deliveryMs); });
    try {
      const sent = await Promise.race([Promise.resolve().then(() => to.send(text, opts)), late]);
      if (sent === "late") {
        const line = `the outlet did not answer in ${deliveryMs / 1000} s`;
        log(`gravit-face: desk: a text was not sent: ${line}`);
        return { undelivered: line };
      }
      return "held" in sent ? { undelivered: sent.held } : sent;
    } catch (err) {
      log(`gravit-face: desk: a text was not sent: ${errText(err)}`);
      return { undelivered: `send failed: ${errText(err)}` };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    deliver,
    setOutlet(next) { outlet = next; },
    async post(): Promise<PostResult> { return { refused: "error", line: NO_AGENT }; },
    async renew() { throw new Error(NO_AGENT); },
    async stop() { return false; },
  };
}
