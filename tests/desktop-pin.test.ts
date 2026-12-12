// face/tests/desktop-pin.test.ts — the desktop shell (`desktop/`) repeats three facts of the face's: the plist
// `servicePlan` writes, the sign-in link `lastTokenUrl` takes from the log, and the page's ground colours, which
// its status page's stylesheet holds too. Its own tests run on fixtures; this file holds those fixtures and colours
// to the face's code. It boots no face and opens no memory.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { lastTokenUrl, servicePlan } from "../scripts/service.ts";

const FIXTURES = new URL("../../desktop/core/tests/fixtures/", import.meta.url);
const TOKENS = new URL("../client/css/tokens.css", import.meta.url);
const STATUS_CSS = new URL("../../desktop/ui/status.css", import.meta.url);
const fx = (name: string): Promise<string> => readFile(new URL(name, FIXTURES), "utf8");

interface Expect {
  plist: { port: number; home: string; log: string; errLog: string };
  link: string;
  ground: { light: string; dark: string };
}
const expectOf = async (): Promise<Expect> => JSON.parse(await fx("expect.json")) as Expect;

const opts = { root: "/repo", home: "/h/.dsh", homeDir: "/h", node: "/usr/local/bin/node", path: "/usr/local/bin:/opt/homebrew/bin", launchAgentsDir: "/h/Library/LaunchAgents" };

/** The `--bg` declared in the rule whose selector holds `[data-theme="<name>"]`. */
function bgOf(css: string, name: string): string | undefined {
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    if (!m[1]!.includes(`[data-theme="${name}"]`)) continue;
    return /--bg:\s*([^;]+);/.exec(m[2]!)?.[1]?.trim();
  }
  return undefined;
}

test("the plist the desktop shell parses is the one servicePlan writes", async () => {
  const expect = await expectOf();
  const regen = "regenerate desktop/core/tests/fixtures from servicePlan";
  assert.equal(servicePlan(opts).plist, await fx("face.plist"), `face.plist: ${regen}`);
  assert.equal(servicePlan({ ...opts, port: 3555 }).plist, await fx("face-port.plist"), `face-port.plist: ${regen}`);
  assert.deepEqual(expect.plist, { port: 3090, home: opts.home, log: servicePlan(opts).log, errLog: servicePlan(opts).errLog },
    `expect.json's plist: ${regen}`);
});

test("the link the shell takes from the log fixture is the one the service script takes", async () => {
  const expect = await expectOf();
  assert.equal(lastTokenUrl(await fx("face.log")), expect.link,
    "expect.json's link: change desktop/core/tests/fixtures (regenerated) with lastTokenUrl");
});

test("the shell's two ground colours are the page's --bg in cream and in black", async () => {
  const expect = await expectOf();
  const tokens = await readFile(TOKENS, "utf8");
  const other = "change desktop/core/tests/fixtures/expect.json, desktop/core/src/look.rs and desktop/ui/status.css with it";
  assert.equal(bgOf(tokens, "cream"), expect.ground.light, `the cream --bg: ${other}`);
  assert.equal(bgOf(tokens, "black"), expect.ground.dark, `the black --bg: ${other}`);
});

test("the status page's stylesheet holds both ground colours", async () => {
  const expect = await expectOf();
  const css = (await readFile(STATUS_CSS, "utf8")).toLowerCase();
  const other = "change desktop/ui/status.css with desktop/core/tests/fixtures/expect.json";
  assert.ok(css.includes(`--bg: ${expect.ground.light};`), `the light --bg: ${other}`);
  assert.ok(css.includes(`--bg: ${expect.ground.dark};`), `the dark --bg: ${other}`);
});
