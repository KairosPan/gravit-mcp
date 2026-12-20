/** src/desk-outlet.ts: the desk's way out to the phone with no session behind it - the pause read, the outlet, the
 * account's hold, a send that fails or hangs - and the one line every text from the phone gets back. */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { createDeskOutlet, NO_AGENT } from "../src/desk-outlet.ts";
import { writeOff } from "../src/desk.ts";
import { WallClock } from "./desk-fakes.ts";

const homes: string[] = [];
after(() => Promise.all(homes.map((h) => rm(h, { recursive: true, force: true }))));
async function home(): Promise<string> {
  const h = await mkdtemp(join(tmpdir(), "desk-outlet-"));
  homes.push(h);
  return h;
}
const ALERT = { kind: "alert" as const };

describe("createDeskOutlet", () => {
  it("sends through the outlet and answers what it sent", async () => {
    const out = createDeskOutlet({ home: await home(), clock: new WallClock("2026-11-30T15:00:00Z") });
    const sent: string[] = [];
    out.setOutlet({ send: async (text) => { sent.push(text); return { sent: ["telegram:1"] }; } });
    assert.deepEqual(await out.deliver("hi", ALERT), { sent: ["telegram:1"] });
    assert.deepEqual(sent, ["hi"]);
  });

  it("with the pause in force nothing is sent", async () => {
    const h = await home();
    const clock = new WallClock("2026-11-30T15:00:00Z");
    await writeOff(h, { by: "terminal" }, () => clock.now());
    const out = createDeskOutlet({ home: h, clock });
    let sends = 0;
    out.setOutlet({ send: async () => { sends += 1; return { sent: ["telegram:1"] }; } });
    assert.deepEqual(await out.deliver("hi", ALERT), { undelivered: "paused" });
    assert.equal(sends, 0);
  });

  it("no outlet is no phone; the account's hold is its reason; a throw is send failed", async () => {
    const out = createDeskOutlet({ home: await home(), clock: new WallClock("2026-11-30T15:00:00Z"), log: () => {} });
    assert.deepEqual(await out.deliver("hi", ALERT), { undelivered: "no phone" });
    out.setOutlet({ send: async () => ({ held: "quiet hours" }) });
    assert.deepEqual(await out.deliver("hi", ALERT), { undelivered: "quiet hours" });
    out.setOutlet({ send: async () => { throw new Error("the account could not be asked"); } });
    assert.deepEqual(await out.deliver("hi", ALERT), { undelivered: "send failed: the account could not be asked" });
  });

  it("an outlet that does not answer in deliveryMs is given up on", async () => {
    const out = createDeskOutlet({ home: await home(), clock: new WallClock("2026-11-30T15:00:00Z"), deliveryMs: 20, log: () => {} });
    out.setOutlet({ send: () => new Promise(() => {}) });
    assert.deepEqual(await out.deliver("hi", ALERT), { undelivered: "the outlet did not answer in 0.02 s" });
  });

  it("a text from the phone is answered NO_AGENT; /new is refused with it; /stop has nothing to stop", async () => {
    const out = createDeskOutlet({ home: await home(), clock: new WallClock("2026-11-30T15:00:00Z") });
    assert.deepEqual(await out.post({ text: "NVDA?", source: { kind: "telegram" }, message: { kind: "telegram" } }), { refused: "error", line: NO_AGENT });
    await assert.rejects(out.renew(), (e: unknown) => e instanceof Error && e.message === NO_AGENT);
    assert.equal(await out.stop("phone"), false);
    assert.equal(NO_AGENT, "no agent answers on this desk: /status, /pause and /mute are answered here");
  });
});
