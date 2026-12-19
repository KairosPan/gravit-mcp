import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Hub } from "../src/hub.ts";
import { baseEnv, defaultServices, ROOT, type ServiceSpec } from "../src/services.ts";

const FAKE = join(ROOT, "test", "fixtures", "fake-service.mjs");

function fake(name: string, env: Record<string, string> = {}): ServiceSpec {
  return {
    name,
    about: name,
    command: process.execPath,
    args: [FAKE],
    cwd: ROOT,
    env: { ...baseEnv(), FAKE_PREFIX: name, ...env },
    timeoutMs: 10_000,
    hint: `start ${name}`,
  };
}

const text = (r: { content: unknown }) => JSON.parse((r.content as { text: string }[])[0]!.text);

let hub: Hub | undefined;
afterEach(async () => {
  await hub?.close();
  hub = undefined;
});

describe("the hub", () => {
  it("serves every service's reads under their own names, writes hidden by default", async () => {
    hub = new Hub({ services: [fake("alpha"), fake("beta")] });
    await hub.start();
    expect(hub.listTools().map((t) => t.name)).toEqual(["gravit_status", "alpha_read", "beta_read"]);
    const r = await hub.call("beta_read", { x: "hi" });
    expect(text(r)).toMatchObject({ ok: true, echo: "hi" });
    const w = await hub.call("alpha_write", {});
    expect(w.isError).toBe(true);
  });

  it("serves writes only when asked", async () => {
    hub = new Hub({ services: [fake("alpha")], writes: true });
    await hub.start();
    expect(hub.listTools().map((t) => t.name)).toContain("alpha_write");
    expect((await hub.call("alpha_write", {})).content).toEqual([{ type: "text", text: "wrote" }]);
    expect(text(await hub.call("gravit_status", {})).writes).toBe(true);
  });

  it("keeps serving when one service cannot start, and says why", async () => {
    hub = new Hub({ services: [fake("alpha"), fake("broken", { FAKE_CRASH: "1" })], startMs: 10_000 });
    await hub.start();
    expect(hub.listTools().map((t) => t.name)).toEqual(["gravit_status", "alpha_read"]);
    const s = text(await hub.call("gravit_status", {}));
    const broken = s.services.find((x: { name: string }) => x.name === "broken");
    expect(broken.up).toBe(false);
    expect(broken.hint).toBe("start broken");
    expect(broken.error).toMatch(/refusing to start|closed/i);
    const miss = text(await hub.call("broken_read", { x: "y" }));
    expect(miss.error).toMatch(/down: broken/);
  });

  it("the first service keeps a name two services share", async () => {
    hub = new Hub({ services: [fake("same"), { ...fake("same"), name: "other" }] });
    await hub.start();
    expect(hub.listTools().map((t) => t.name)).toEqual(["gravit_status", "same_read"]);
  });

  it("forwards each child's prompts and resources under their own names, and refuses one it does not have", async () => {
    hub = new Hub({ services: [fake("alpha", { FAKE_TEXTS: "1" }), fake("beta")] });
    await hub.start();
    expect((await hub.listPrompts()).map((p) => p.name)).toEqual(["alpha_prompt"]);
    const got = await hub.getPrompt("alpha_prompt", { who: "you" });
    expect((got.messages[0]!.content as { text: string }).text).toBe("hello you from alpha");
    expect((await hub.listResources()).map((r) => r.uri)).toEqual(["fake://alpha/doc"]);
    const read = await hub.readResource("fake://alpha/doc");
    expect((read.contents[0] as { text: string }).text).toBe("# alpha's doc");
    await expect(hub.getPrompt("nope", {})).rejects.toThrow(/no prompt nope/);
    await expect(hub.readResource("fake://nope")).rejects.toThrow(/no resource fake:\/\/nope/);
  });

  it("hands the face GRAVIT_ROOT when it is set, else this repository", () => {
    const face = (env: Record<string, string>) => defaultServices({ ...env, GRAVIT_MARKET: "0", GRAVIT_ACCOUNT: "0" }).find((s) => s.name === "face")!;
    expect(face({ GRAVIT_ROOT: "/elsewhere/gravit-agent" }).env.GRAVIT_ROOT).toBe("/elsewhere/gravit-agent");
    expect(face({}).env.GRAVIT_ROOT).toBe(ROOT);
  });

  it("passes no key from the agent's shell to a service", async () => {
    process.env.SOME_API_KEY = "sk-should-not-pass";
    try {
      hub = new Hub({ services: [fake("alpha")] });
      await hub.start();
      expect(text(await hub.call("alpha_read", { x: "1" })).secret).toBeNull();
    } finally {
      delete process.env.SOME_API_KEY;
    }
  });
});

describe("the real services", () => {
  const dead = "http://127.0.0.1:9";

  it("mounts the market's reads, the seat's reads and the face's, with nothing running behind them", async () => {
    const home = mkdtempSync(join(tmpdir(), "gravit-mcp-"));
    const services = defaultServices({
      ...process.env,
      HOME: home,
      GRAVIT_HOME: join(home, "gravit-home"),
      GRAVIT_MARKET_URL: dead,
      GRAVIT_ACCOUNT_URL: dead,
      PORTFOLIO_SEAT_KEYS: "sim",
      GRAVIT_MEMORY_DIR: "",
      GRAVIT_MEMORY_HOME: join(home, "memory"),
    });
    expect(services.map((s) => s.name)).toEqual(["market", "account", "face"]);
    const face = services.find((s) => s.name === "face")!;
    expect(face.env).toMatchObject({ GRAVIT_HOME: join(home, "gravit-home"), FACE_MARKET_URL: dead, FACE_ACCOUNT_URL: dead, GRAVIT_SEAT: "gravit-mcp" });
    expect("FACE_MEMORY_DIR" in face.env).toBe(false);
    hub = new Hub({ services, startMs: 90_000 });
    await hub.start();
    const s = text(await hub.call("gravit_status", {}));
    expect(s.services.every((x: { up: boolean }) => x.up)).toBe(true);
    const names = hub.listTools().map((t) => t.name);
    for (const n of ["market_explore", "market_quotes", "market_candles", "market_book", "market_option_chain", "market_akshare", "market_wencai"]) {
      expect(names).toContain(n);
    }
    expect(names).toContain("portfolio_account");
    for (const n of ["analog_events", "desk_quotes", "desk_brief", "gravit_guide"]) expect(names).toContain(n);
    expect(names).not.toContain("follow_propose"); // the face's one write, off by default
    const gravit = await hub.getPrompt("gravit", {});
    expect((gravit.messages[0]!.content as { text: string }).text).toMatch(/You are gravit/);
    expect((await hub.listResources()).some((r) => r.uri === "gravit://profile/workspace")).toBe(true);
    expect(names.filter((n) => n.startsWith("portfolio_live_order"))).toEqual([]); // a write, off by default
    const q = await hub.call("market_quotes", { pairs: ["us|AAPL"] });
    expect(q.isError).toBe(true); // the market is not running: its own sentence, not a crash
  }, 120_000);
});
