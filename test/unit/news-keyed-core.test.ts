/** THE KEYED NEWS READERS IN THE CORE (core.ts newsReaders and realMarketCore, server.ts startLines): Benzinga's reader (through Alpaca)
 * and Finnhub's join the news bus only with their keys (.env.news's three names, live/news-keys.ts newsKeys), in NEWS_SOURCE_IDS' order;
 * with no usable key the Market answers as it did before them (the six keyless readers, both keyed sources `off` with the variables to
 * set, the same start lines but the keys' own); a served market says each keyed source's word on its routes and never a key; the real
 * core reads its keys from its environment, opens nothing until the bus is read, and then asks through realCnHttp behind each reader's
 * own guard (a redirect neither followed nor quoted). Over a stand-in of Alpaca's stream and a fake or stubbed network, with made-up
 * keys: nothing leaves the process. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMarketCore, newsReaders, realMarketCore } from "../../src/core.ts";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";
import type { Pace } from "../../src/live/history.ts";
import { BENZINGA_REST_URL, BENZINGA_STREAM_URL, BENZINGA_WORDS, benzingaHeaders } from "../../src/live/news-benzinga.ts";
import { KEY_REASONS, NEWS_SOURCE_IDS, createNewsBus, type BusAnswer, type BusItem, type NewsBus, type SourceState } from "../../src/live/news-bus.ts";
import { FLASH_WORDS } from "../../src/live/news-flash.ts";
import { FINNHUB_BASE, FINNHUB_KEY_HEADER } from "../../src/live/news-finnhub.ts";
import { KEYED_WORDS, newsKeys, newsKeysLine, newsOffReasons } from "../../src/live/news-keys.ts";
import type { NewsSource } from "../../src/live/news.ts";
import type { WebSocketLike, WebSocketMaker } from "../../src/live/stream-hub.ts";
import { mountProtocol } from "../../src/protocol.ts";
import { marketReads, mountReads } from "../../src/reads.ts";
import { startLines, startMarketServer, type MarketServerHandle } from "../../src/server.ts";

/** made-up keys, under the three names the Market reads */
const KEYS: Readonly<Record<string, string>> = {
  NEWS_ALPACA_KEY_ID: "alpaca-key-fixture",
  NEWS_ALPACA_SECRET_KEY: "alpaca-secret-fixture",
  NEWS_FINNHUB_KEY: "finnhub-key-fixture",
};
const VALUES = Object.values(KEYS);
const KEYLESS = ["nasdaq", "cls", "futu", "em", "sina", "ths"];
const KEYED_HOSTS = ["api.finnhub.io", "data.alpaca.markets"];

/** Nasdaq's headlines, each share asked kept in `asked` */
const asked: string[] = [];
const fakeNews: NewsSource = {
  async headlines(symbol) {
    asked.push(symbol);
    return [];
  },
};
/** the flash feeds' network: it never answers, and keeps each URL it is asked */
const neverAsked: string[] = [];
const never: CnHttp = (url) => {
  neverAsked.push(url);
  return new Promise<CnReply>(() => undefined);
};
/** no rate line: each turn at once */
const noPace: Pace = async () => undefined;

/** Task 5's general news, built from Finnhub's SDK's fields (test/fixtures/news/finnhub-general.json) */
const GENERAL = JSON.parse(readFileSync(new URL("../fixtures/news/finnhub-general.json", import.meta.url), "utf8")) as Array<Record<string, unknown> & { id: number; datetime: number }>;
/** an article whose link carries Finnhub's key */
const LEAK = {
  category: "general",
  headline: "Futures edge higher before the open",
  id: 7469200,
  image: "",
  related: "",
  source: "Reuters",
  summary: "Stock futures rose in early trading.",
  url: `https://news.example/finnhub/futures?token=${KEYS.NEWS_FINNHUB_KEY}`,
};
/** general news as Finnhub would answer it now: LEAK a minute ago, then the fixture's articles written in the hour before (the bus keeps a
 * day, by the wall clock these tests run under) */
function generalNow(): unknown[] {
  const now = Math.floor(Date.now() / 1_000);
  const newest = Math.max(...GENERAL.map((a) => a.datetime));
  return [{ ...LEAK, datetime: now - 60 }, ...GENERAL.map((a) => ({ ...a, datetime: now - 120 - (newest - a.datetime) }))];
}
const json = (body: unknown): CnReply => ({ status: 200, bytes: new TextEncoder().encode(JSON.stringify(body)) });

/** Alpaca's news stream as a stand-in: each socket opens on a microtask and says `connected`; the auth message is answered with the
 * stream's refusal of the keys (402) or with `authenticated`, the subscription with all news. Each socket made, with what was sent on it,
 * is kept */
function alpacaStream(auth: "refuse" | "accept") {
  class ScriptedWs implements WebSocketLike {
    readyState = 0;
    readonly sent: string[] = [];
    closed = false;
    private readonly on = new Map<string, Array<(ev: { data?: unknown }) => void>>();
    constructor(readonly url: string) {
      made.push(this);
      queueMicrotask(() => {
        if (this.closed) return;
        this.readyState = 1;
        this.emit("open");
        this.say({ T: "success", msg: "connected" });
      });
    }
    addEventListener(type: string, fn: (ev: { data?: unknown }) => void): void {
      this.on.set(type, [...(this.on.get(type) ?? []), fn]);
    }
    send(data: string): void {
      this.sent.push(data);
      const action = (JSON.parse(data) as { action?: unknown }).action;
      if (action === "auth") queueMicrotask(() => this.say(auth === "refuse" ? { T: "error", code: 402, msg: "auth failed" } : { T: "success", msg: "authenticated" }));
      else if (action === "subscribe") queueMicrotask(() => this.say({ T: "subscription", news: ["*"] }));
    }
    close(): void {
      if (this.closed) return;
      this.closed = true;
      this.readyState = 3;
      this.emit("close");
    }
    private say(frame: unknown): void {
      if (!this.closed) this.emit("message", { data: JSON.stringify([frame]) });
    }
    private emit(type: string, ev: { data?: unknown } = {}): void {
      for (const fn of this.on.get(type) ?? []) fn(ev);
    }
  }
  const made: ScriptedWs[] = [];
  return { made, WebSocket: ScriptedWs as WebSocketMaker };
}
/** a WebSocket that must not be made: each URL asked is kept, and the making throws */
function noSocket() {
  const made: string[] = [];
  const WebSocket = class {
    constructor(url: string) {
      made.push(url);
      throw new Error("no socket is opened in this test");
    }
  } as unknown as WebSocketMaker;
  return { made, WebSocket };
}

const servers: MarketServerHandle[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** a market over a core holding `bus`, mounted as server.ts mounts the core's routes: its health, and the public reads */
async function served(bus: NewsBus) {
  const core = createMarketCore({ newsBus: bus });
  const srv = await startMarketServer({
    port: 0,
    mount: (app) => {
      mountProtocol(app, core);
      mountReads(app, core, marketReads(core));
    },
    close: () => core.close(),
  });
  servers.push(srv);
  return async (path: string) => {
    const r = await fetch(`${srv.url}${path}`);
    const text = await r.text();
    return { status: r.status, text, body: JSON.parse(text) as Record<string, any> };
  };
}

describe("the keyed news readers in the core", () => {
  it("the keyed readers join the list only with their keys", () => {
    const socket = noSocket();
    const before = { news: asked.length, flash: neverAsked.length };
    const ids = (env?: Record<string, string>) =>
      newsReaders({ news: fakeNews, flashHttp: never, ...(env !== undefined ? { env } : {}), WebSocket: socket.WebSocket }).map((r) => r.id);
    expect(ids()).toEqual(KEYLESS);
    expect(ids({})).toEqual(KEYLESS);
    expect(ids(KEYS)).toEqual(["benzinga", "finnhub", ...KEYLESS]);
    expect(ids(KEYS)).toEqual([...NEWS_SOURCE_IDS]);
    // each source with its own key alone
    expect(ids({ NEWS_ALPACA_KEY_ID: KEYS.NEWS_ALPACA_KEY_ID!, NEWS_ALPACA_SECRET_KEY: KEYS.NEWS_ALPACA_SECRET_KEY! })).toEqual(["benzinga", ...KEYLESS]);
    expect(ids({ NEWS_FINNHUB_KEY: KEYS.NEWS_FINNHUB_KEY! })).toEqual(["finnhub", ...KEYLESS]);
    // half of Alpaca's pair, or a key set but not usable, is no key: no reader
    expect(ids({ NEWS_ALPACA_KEY_ID: KEYS.NEWS_ALPACA_KEY_ID! })).toEqual(KEYLESS);
    expect(ids({ NEWS_ALPACA_SECRET_KEY: KEYS.NEWS_ALPACA_SECRET_KEY! })).toEqual(KEYLESS);
    expect(ids({ NEWS_FINNHUB_KEY: "abc def ghi" })).toEqual(KEYLESS);
    expect(ids({ NEWS_FINNHUB_KEY: "", NEWS_ALPACA_KEY_ID: " ", NEWS_ALPACA_SECRET_KEY: "" })).toEqual(KEYLESS);
    // building them opens nothing and asks nothing
    expect(socket.made).toEqual([]);
    expect(asked.length).toBe(before.news);
    expect(neverAsked.length).toBe(before.flash);
  });

  it("Benzinga's own fixed lines go to the log the readers are handed, and hold no key", async () => {
    const lines: string[] = [];
    // the backfill's page names a next page token this reader does not take: its one line
    const keyedHttp: CnHttp = async () => json({ news: [], next_page_token: "a token with spaces" });
    const stream = alpacaStream("accept");
    const readers = newsReaders({ news: fakeNews, flashHttp: never, env: KEYS, keyedHttp, WebSocket: stream.WebSocket, pace: noPace, log: (line) => void lines.push(line) });
    const benzinga = readers.find((r) => r.id === "benzinga")!;
    benzinga.start(() => undefined, () => []);
    try {
      await vi.waitFor(() => expect(lines).toEqual([expect.stringContaining("news benzinga: a REST page's next page token was not one this reader takes")]), { timeout: 5_000, interval: 20 });
    } finally {
      benzinga.stop();
    }
    for (const v of VALUES) for (const line of lines) expect(line).not.toContain(v);
  });

  it("with no usable key a served market answers as it did before the keyed readers: both `off`, saying what to set or why the key set is not usable, nothing opened", async () => {
    // no key at all: what to set, as before; keys set but not usable (half of Alpaca's pair, a Finnhub key with spaces): which and why,
    // as the start line says it (below), never a value
    const unusable = { NEWS_ALPACA_KEY_ID: KEYS.NEWS_ALPACA_KEY_ID!, NEWS_FINNHUB_KEY: "abc def ghi" };
    const offs: Array<[Record<string, string>, string, string]> = [
      [{}, KEY_REASONS.benzinga, KEY_REASONS.finnhub],
      [
        unusable,
        "set but not usable in .env.news: NEWS_ALPACA_SECRET_KEY is not set, and the pair is used only whole",
        "set but not usable in .env.news: NEWS_FINNHUB_KEY holds a space, a quote or a character outside printable ASCII",
      ],
    ];
    for (const [env, benzingaOff, finnhubOff] of offs) {
      const socket = noSocket();
      const keyedAsks: string[] = [];
      const keyedHttp: CnHttp = async (url) => {
        keyedAsks.push(url);
        return { status: 404, bytes: new Uint8Array() };
      };
      const lines: string[] = [];
      const log = (line: string): void => void lines.push(line);
      // as realMarketCore builds it
      const readers = newsReaders({ news: fakeNews, flashHttp: never, env, keyedHttp, WebSocket: socket.WebSocket, pace: noPace, log });
      const bus = createNewsBus({ readers, offReasons: newsOffReasons(newsKeys(env)), log });
      const get = await served(bus);
      // health before any read: plan 1's words
      const idle = await get("/api/health");
      expect(idle.body.news).toEqual({ benzinga: "off", finnhub: "off", nasdaq: "unavailable", cls: "unavailable", futu: "unavailable", em: "unavailable", sina: "unavailable", ths: "unavailable" });
      const read = await get("/api/news/bus?after=0");
      expect(read.status).toBe(200);
      expect(read.body.sources.map((s: SourceState) => s.id)).toEqual([...NEWS_SOURCE_IDS]);
      expect(read.body.sources.slice(0, 2)).toEqual([
        { id: "benzinga", state: "off", reason: benzingaOff },
        { id: "finnhub", state: "off", reason: finnhubOff },
      ]);
      const health = await get("/api/health");
      expect(health.body.news).toMatchObject({ benzinga: "off", finnhub: "off" });
      expect(socket.made).toEqual([]);
      expect(keyedAsks).toEqual([]);
      for (const v of VALUES) for (const text of [idle.text, read.text, health.text, ...lines]) expect(text).not.toContain(v);
      expect(read.text).not.toContain("abc def ghi");
    }
  });

  it("a served market says each keyed source's word, and no key anywhere", async () => {
    const lines: string[] = [];
    const log = (line: string): void => void lines.push(line);
    const asks: Array<{ url: string; headers: Record<string, string> | undefined }> = [];
    const fake: CnHttp = async (url, init) => {
      asks.push({ url, headers: init.headers });
      const u = new URL(url);
      return u.hostname === "api.finnhub.io" && u.pathname === "/api/v1/news" ? json(generalNow()) : { status: 404, bytes: new Uint8Array() };
    };
    const stream = alpacaStream("refuse");
    const bus = createNewsBus({ readers: newsReaders({ news: fakeNews, flashHttp: never, env: KEYS, keyedHttp: fake, WebSocket: stream.WebSocket, pace: noPace, log }), log });
    const get = await served(bus);

    // the first read starts the bus
    const first = await get("/api/news/bus?after=0");
    expect(first.status).toBe(200);
    let later = first;
    await vi.waitFor(
      async () => {
        later = await get("/api/news/bus?after=0");
        expect(later.body.sources[0]).toEqual({ id: "benzinga", state: "refused", reason: KEYED_WORDS.refused("Alpaca", "stream") });
        expect(later.body.sources[1].state).toBe("ok");
        expect(later.body.items.find((i: BusItem) => i.id === `finnhub:${LEAK.id}`)).toMatchObject({ url: null });
      },
      { timeout: 5_000, interval: 50 },
    );
    // Finnhub's articles came through, the fixture's with their links; only the one whose link held the key lost it
    const finnhub = (later.body.items as BusItem[]).filter((i) => i.source === "finnhub");
    expect(finnhub.map((i) => i.id)).toEqual([LEAK, ...GENERAL].map((a) => `finnhub:${a.id}`));
    expect(finnhub.filter((i) => i.url === null).map((i) => i.id)).toEqual([`finnhub:${LEAK.id}`]);
    const health = await get("/api/health");
    expect(health.body.news).toMatchObject({ benzinga: "refused", finnhub: "ok" });

    // no key in an answer or a log line, and health names no token and no variable
    expect(lines.some((l) => l.includes("news benzinga: unavailable -> refused"))).toBe(true);
    for (const v of VALUES) for (const text of [first.text, later.text, health.text, ...lines]) expect(text).not.toContain(v);
    expect(health.text.toLowerCase()).not.toContain("token");
    expect(health.text.toLowerCase()).not.toContain("news_");

    // the keys went out where they belong, once each: Alpaca's in the stream's one auth message, Finnhub's in its header
    expect(stream.made.map((w) => w.url)).toEqual([BENZINGA_STREAM_URL]);
    expect(stream.made[0]!.sent.map((s) => JSON.parse(s) as unknown)).toEqual([{ action: "auth", key: KEYS.NEWS_ALPACA_KEY_ID, secret: KEYS.NEWS_ALPACA_SECRET_KEY }]);
    expect(stream.made[0]!.closed).toBe(true);
    // refused before any subscription, Benzinga asked no REST: every ask was Finnhub's general news
    expect(asks.map((a) => a.url)).toEqual([`${FINNHUB_BASE}/news?category=general`]);
    expect(asks[0]!.headers?.[FINNHUB_KEY_HEADER]).toBe(KEYS.NEWS_FINNHUB_KEY);
    expect(Object.values(asks[0]!.headers ?? {}).filter((h) => VALUES.includes(h))).toEqual([KEYS.NEWS_FINNHUB_KEY]);
  });
});

describe("the keyed news readers in the real core", () => {
  it("the real core reads its keys from the environment and opens nothing until asked", async () => {
    for (const [name, value] of Object.entries(KEYS)) vi.stubEnv(name, value);
    const socket = noSocket();
    const fetched: string[] = [];
    vi.stubGlobal("WebSocket", socket.WebSocket);
    vi.stubGlobal("fetch", async (url: unknown) => {
      fetched.push(String(url));
      throw new Error("nothing is fetched in this test");
    });
    const core = realMarketCore();
    try {
      expect(core.newsBus!.running()).toBe(false);
      // a reader each, idle: unavailable, never off
      expect(core.newsBus!.states()).toEqual({ benzinga: "unavailable", finnhub: "unavailable", nasdaq: "unavailable", cls: "unavailable", futu: "unavailable", em: "unavailable", sina: "unavailable", ths: "unavailable" });
    } finally {
      await core.close();
    }
    expect(socket.made).toEqual([]);
    expect(fetched).toEqual([]);
  });

  it("the real core's bus says why a key that is set is not usable, as the start line does; with none set, what to set", async () => {
    vi.stubGlobal("WebSocket", noSocket().WebSocket);
    vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
    // a .env.news saved with a byte-order mark: its first name arrives with the mark glued to it
    const mark = String.fromCodePoint(0xfeff);
    const sides: Array<[Record<string, string>, SourceState[]]> = [
      [
        { [`${mark}NEWS_ALPACA_KEY_ID`]: KEYS.NEWS_ALPACA_KEY_ID!, NEWS_ALPACA_SECRET_KEY: KEYS.NEWS_ALPACA_SECRET_KEY!, NEWS_FINNHUB_KEY: "k3y-zz" },
        [
          { id: "benzinga", state: "off", reason: "set but not usable in .env.news: NEWS_ALPACA_KEY_ID is lost to a byte-order mark: save as UTF-8 without one" },
          { id: "finnhub", state: "off", reason: "set but not usable in .env.news: NEWS_FINNHUB_KEY is under 8 or over 200 characters" },
        ],
      ],
      [
        {},
        [
          { id: "benzinga", state: "off", reason: KEY_REASONS.benzinga },
          { id: "finnhub", state: "off", reason: KEY_REASONS.finnhub },
        ],
      ],
    ];
    for (const [env, off] of sides) {
      vi.unstubAllEnvs();
      for (const name of [...Object.keys(KEYS), ...Object.keys(KEYS).map((n) => `${mark}${n}`)]) vi.stubEnv(name, undefined);
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      const core = realMarketCore();
      try {
        const said = JSON.stringify(core.newsBus!.read(0, []));
        expect(core.newsBus!.read(0, []).sources.slice(0, 2)).toEqual(off);
        for (const v of [...VALUES, "k3y-zz"]) expect(said).not.toContain(v);
      } finally {
        await core.close();
      }
    }
  });

  it("asked, the real core's keyed readers go out through realCnHttp behind their own guards: a redirect neither followed nor quoted", async () => {
    for (const [name, value] of Object.entries(KEYS)) vi.stubEnv(name, value);
    const stream = alpacaStream("accept");
    vi.stubGlobal("WebSocket", stream.WebSocket);
    // both keyed hosts answer a redirect elsewhere, its location holding the keys; every other host a 404
    const away = `https://elsewhere.example/news?token=${KEYS.NEWS_FINNHUB_KEY}&secret=${KEYS.NEWS_ALPACA_SECRET_KEY}`;
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return KEYED_HOSTS.includes(new URL(String(url)).hostname) ? new Response(null, { status: 302, headers: { location: away } }) : new Response(null, { status: 404 });
    });
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...said: unknown[]) => void lines.push(said.map(String).join(" ")));
    const core = realMarketCore();
    const bus = core.newsBus!;
    try {
      bus.read(0, []);
      let answer!: BusAnswer;
      await vi.waitFor(
        () => {
          answer = bus.read(0, []);
          // Finnhub held a quarter of an hour by the redirect; Benzinga's stream up, its backfill held the same way, said beside `ok`
          expect(answer.sources[1]).toMatchObject({ id: "finnhub", state: "unavailable", reason: FLASH_WORDS.paused(302) });
          expect(answer.sources[0]).toEqual({ id: "benzinga", state: "ok", reason: BENZINGA_WORDS.restDown(FLASH_WORDS.paused(302)) });
          expect(calls.filter((c) => new URL(c.url).hostname === "data.alpaca.markets")).toHaveLength(1);
        },
        { timeout: 5_000, interval: 50 },
      );
      // one ask of each keyed host, as realCnHttp asks: a GET with no body, no redirect followed, the keys in their headers alone
      const keyed = calls.filter((c) => KEYED_HOSTS.includes(new URL(c.url).hostname));
      expect(keyed.map((c) => new URL(c.url).hostname).sort()).toEqual(KEYED_HOSTS);
      for (const c of keyed) {
        expect(c.init).toMatchObject({ method: "GET", redirect: "manual" });
        expect(c.init?.body).toBeUndefined();
        for (const v of VALUES) expect(c.url).not.toContain(v);
      }
      const finnhubAsk = keyed.find((c) => c.url.startsWith(FINNHUB_BASE))!;
      expect(finnhubAsk.url).toBe(`${FINNHUB_BASE}/news?category=general`);
      expect(finnhubAsk.init?.headers).toMatchObject({ [FINNHUB_KEY_HEADER]: KEYS.NEWS_FINNHUB_KEY });
      const alpacaAsk = keyed.find((c) => c.url.startsWith(BENZINGA_REST_URL))!;
      expect(alpacaAsk.init?.headers).toEqual(benzingaHeaders({ keyId: KEYS.NEWS_ALPACA_KEY_ID!, secret: KEYS.NEWS_ALPACA_SECRET_KEY! }));
      // the stream got the keys in its auth message, then the subscription
      expect(stream.made.map((w) => w.url)).toEqual([BENZINGA_STREAM_URL]);
      expect(stream.made[0]!.sent.map((s) => (JSON.parse(s) as { action: string }).action)).toEqual(["auth", "subscribe"]);
      // nothing went where the redirect pointed, and nothing the Market says quotes it or a key
      expect(calls.filter((c) => c.url.includes("elsewhere"))).toEqual([]);
      const said = [JSON.stringify(answer), ...lines].join("\n");
      expect(said).not.toContain("elsewhere");
      for (const v of VALUES) expect(said).not.toContain(v);
    } finally {
      await core.close();
    }
    expect(stream.made[0]!.closed).toBe(true);
  });
});

describe("the Market's start lines", () => {
  it("with no usable key they are as before the keyed readers but for the keys' own; with keys the first says so, and none holds a value", () => {
    const url = "http://127.0.0.1:4821";
    const env = { MARKET_AKSHARE_BIN: "/opt/akshare/bin/akshare-mcp" };
    const core = createMarketCore({});
    // what the Market printed before the keyed readers (server.ts at 95d9834f), the news keys' line since put fourth
    const before = [
      `market at ${url} · keyless public data · Ctrl-C to stop`,
      "Lunhui's reach: /api/cn/relay (Tencent, Eastmoney) · iFinD not configured (IFIND_REFRESH_TOKEN or IFIND_ACCESS_TOKEN in this process's environment)",
      "问财: off (MARKET_WENCAI_PER_DAY=0, or iFinD not configured)",
      "AKShare: /opt/akshare/bin/akshare-mcp · started on first use (/api/akshare/tools, /api/akshare/call)",
    ];
    const withKeysLine = (keysLine: string) => [...before.slice(0, 3), keysLine, ...before.slice(3)];
    expect(startLines(url, core, env)).toEqual(withKeysLine(newsKeysLine({})));
    expect(startLines(url, core, env)[3]).toBe("news keys: Benzinga (Alpaca) not set (NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in ../.env.news) · Finnhub not set (NEWS_FINNHUB_KEY in ../.env.news)");
    // keys set but not usable read no source: the first line stays keyless, the keys' line says why
    const unusable = startLines(url, core, { ...env, NEWS_ALPACA_KEY_ID: KEYS.NEWS_ALPACA_KEY_ID!, NEWS_FINNHUB_KEY: "abc def ghi" });
    expect(unusable[0]).toBe(before[0]);
    expect(unusable[3]).toContain("Benzinga (Alpaca) set but not usable (NEWS_ALPACA_SECRET_KEY in ../.env.news: not set, and the pair is used only whole)");
    expect(unusable[3]).toContain("Finnhub set but not usable (NEWS_FINNHUB_KEY in ../.env.news: not a key: it holds a space, a quote or a character outside printable ASCII)");
    // with keys: the first line names keyed news, the keys' line says both set, and no line holds a value
    const keyed = startLines(url, core, { ...env, ...KEYS });
    expect(keyed).toEqual([`market at ${url} · public data and keyed news · Ctrl-C to stop`, ...before.slice(1, 3), "news keys: Benzinga (Alpaca) set · Finnhub set", before[3]]);
    expect(startLines(url, core, { ...env, NEWS_FINNHUB_KEY: KEYS.NEWS_FINNHUB_KEY! })[0]).toBe(keyed[0]);
    for (const v of VALUES) for (const line of [...keyed, ...unusable]) expect(line).not.toContain(v);
  });
});
