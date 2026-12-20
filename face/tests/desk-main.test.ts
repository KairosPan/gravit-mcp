/** src/desk-main.ts: gravit-mcp's always-on desk - the watch with no model, the phone bridge with no agent - over a
 * scratch home and repository, a fake quote source and a fake Account's phone. Nothing reaches a real service. */
import "./helpers/no-market.ts";
import "./helpers/no-memory.ts";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { deskDir, readEvents, writeOff, WATCH_LEASE_FILE } from "../src/desk.ts";
import { deskArgsRefusal, deskEnv, startDesk, type DeskRun } from "../src/desk-main.ts";
import type { MarketQuote, MarketQuoteIdentity, MarketQuotePayload, MarketQuoteSource } from "../src/market-quotes.ts";
import type { MarketSession } from "../src/market-clock.ts";
import { createPhoneClient } from "../src/phone.ts";
import { fakeCalendar, WallClock } from "./desk-fakes.ts";
import { fakePhoneAccount, type FakePhoneAccount } from "./fake-phone-account.ts";

const US_1130: MarketSession = { date: "2026-11-30", open: "2026-11-30T14:30:00Z", close: "2026-11-30T21:00:00Z", early: false };
const START = "2026-11-30T15:20:45Z";
const LEVEL = "- symbol: NVDA\n  kind: stop\n  price: 170\n  when: cross_down\n  plan: sell half at the next open, key sk-test-1234567890abcdef\n  expires: 2026-12-31\n";
const DEAD = "http://127.0.0.1:9";

const dirs: string[] = [];
const accounts: FakePhoneAccount[] = [];
after(async () => {
  for (const a of accounts) await a.close();
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});

/** One price per US symbol, set by the test. */
class Prices implements MarketQuoteSource {
  readonly table = new Map<string, number>();
  unavailable: string | undefined;
  constructor(private readonly now: () => number) {}
  async snapshot(assets: MarketQuoteIdentity[]): Promise<MarketQuotePayload> {
    const at = new Date(this.now() - 1_000).toISOString();
    return {
      ok: true, generated_at: at, providers: [],
      quotes: assets.map((a): MarketQuote => {
        const price = this.table.get(a.symbol) ?? null;
        return {
          ...a, price, prev_close: 175, change: price === null ? null : price - 175, change_pct: price === null ? null : ((price - 175) / 175) * 100,
          volume: null, as_of: price === null ? null : at, received_at: at, volume_as_of: null, source: "market", feed: "robinhood", basis: "previous_close",
          quote_status: price === null ? "unavailable" : "live", market_status: "unknown", message: price === null ? "none" : "",
        };
      }),
    };
  }
}

async function scene(o: { off?: true; secret?: string } = {}) {
  const base = await mkdtemp(join(tmpdir(), "desk-main-"));
  dirs.push(base);
  const home = join(base, "home");
  const root = join(base, "repo");
  await mkdir(join(root, "desk"), { recursive: true });
  await writeFile(join(root, "desk", "levels.yml"), LEVEL);
  const account = await fakePhoneAccount();
  accounts.push(account);
  const wall = new WallClock(START);
  if (o.off === true) await writeOff(home, { by: "terminal" }, () => wall.now());
  const prices = new Prices(() => wall.now());
  const phone = createPhoneClient({ url: account.url, secrets: o.secret === undefined ? [] : [o.secret] });
  const run = await startDesk({
    home, root, phone, quotes: prices, clock: wall, now: () => wall.now(),
    calendars: { us: fakeCalendar({ "2026-11-30": US_1130 }), cn: fakeCalendar({ "2026-11-30": "closed" }) },
    marketUrl: DEAD, accountUrl: DEAD, news: false, edgar: false, log: () => {},
  });
  return { home, root, account, wall, prices, run };
}

/** Let the watch poll: two US polls 20 s apart, the price set before each. */
async function cross(s: Awaited<ReturnType<typeof scene>>): Promise<void> {
  s.prices.table.set("NVDA", 171);
  await s.wall.advance(0);
  await s.wall.advance(20_000);
  s.prices.table.set("NVDA", 169);
  await s.wall.advance(20_000);
  await s.wall.advance(5_000);
}
async function until(what: string, ok: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const running = (run: DeskRun | { refused: string }): DeskRun => {
  if ("refused" in run) throw new Error(run.refused);
  return run;
};
const alerts = (a: FakePhoneAccount) => a.sends.filter((s) => s.kind === "alert");

describe("startDesk", () => {
  it("a level crossed sends one alert, with no note promised, and the boot is on the ledger", async () => {
    const s = await scene();
    const run = running(s.run);
    try {
      await cross(s);
      await until("the alert", () => alerts(s.account).length === 1);
      const text = String(alerts(s.account)[0]!.text);
      assert.match(text, /NVDA/);
      for (const note of ["follows", "no annotation"]) assert.ok(!text.includes(note), text);
      assert.ok((await readEvents(s.home)).events.some((e) => e.kind === "boot"));
    } finally {
      await run.dispose(0);
    }
    assert.ok((await readEvents(s.home)).events.some((e) => e.kind === "shutdown"));
  });

  it("with the pause in force nothing is sent", async () => {
    const s = await scene({ off: true });
    const run = running(s.run);
    try {
      await cross(s);
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(alerts(s.account).length, 0);
    } finally {
      await run.dispose(0);
    }
  });

  it("a secret of the environment never reaches the phone", async () => {
    const s = await scene({ secret: "sk-test-1234567890abcdef" });
    const run = running(s.run);
    try {
      await cross(s);
      await until("the alert", () => alerts(s.account).length === 1);
      assert.ok(!s.account.sends.some((x) => String(x.text).includes("sk-test-1234567890abcdef")));
    } finally {
      await run.dispose(0);
    }
  });

  it("a second desk on a home a live desk holds is refused, and reads no inbox", async () => {
    const s = await scene();
    const run = running(s.run);
    try {
      await s.wall.advance(0);
      await until("the lease", () => existsSync(join(deskDir(s.home), WATCH_LEASE_FILE)));
      const other = await fakePhoneAccount();
      accounts.push(other);
      const second = await startDesk({
        home: s.home, root: s.root, phone: createPhoneClient({ url: other.url, secrets: [] }), quotes: s.prices, clock: s.wall, now: () => s.wall.now(),
        marketUrl: DEAD, accountUrl: DEAD, news: false, edgar: false, log: () => {},
      });
      assert.ok("refused" in second, "refused");
      assert.match(second.refused, /already/);
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(other.reads.length, 0, "no bridge was installed");
    } finally {
      await run.dispose(0);
    }
  });
});

describe("the desk's command line", () => {
  it("any argument is refused with the switch's spelling, so a habit never starts a second desk", () => {
    assert.equal(deskArgsRefusal([]), undefined);
    assert.match(deskArgsRefusal(["pause", "2h"])!, /npm run desk:ctl -- pause 2h/);
    assert.match(deskArgsRefusal(["--help"])!, /desk:ctl/);
  });

  it("reads the hub's GRAVIT_* names when the face's own are unset, and the face's first", () => {
    const tmp = "/tmp/x";
    const e = deskEnv({ GRAVIT_HOME: tmp, GRAVIT_MARKET_URL: "http://127.0.0.1:9", GRAVIT_ACCOUNT_URL: "http://127.0.0.1:8", GRAVIT_ROOT: "/r", GRAVIT_MEMORY_DIR: "/m", GRAVIT_MEMORY_HOME: "/mh" });
    assert.deepEqual(e, { home: tmp, root: "/r", marketUrl: "http://127.0.0.1:9", accountUrl: "http://127.0.0.1:8", memory: { dir: "/m", home: "/mh" } });
    const f = deskEnv({ GRAVIT_HOME: tmp, FACE_ACCOUNT_URL: "http://127.0.0.1:7", GRAVIT_ACCOUNT_URL: "http://127.0.0.1:8", FACE_MEMORY_DIR: "/m2" });
    assert.equal(f.accountUrl, "http://127.0.0.1:7");
    assert.equal(f.marketUrl, "http://127.0.0.1:4821");
    assert.equal(f.memory, undefined, "a memory needs both its install and its home");
  });
});
