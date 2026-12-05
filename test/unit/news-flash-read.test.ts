/** THE FIVE FLASH READERS (live/news-flash.ts): each feed asked once a minute, the five twelve seconds apart, at its own host with
 * AKShare's headers and on its own lane; behind a guard of their own (the five hosts only, GETs only, a 403, 429 or 3xx pausing a host a
 * quarter of an hour); how each poll ends, as the reader's state — over a fake network that answers each host with its feed's recorded
 * answer (test/fixtures/news), under a fake clock. Nothing leaves the process. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";
import { HOST_LIMITS, type Pace } from "../../src/live/history.ts";
import type { BusItemIn, NewsReader } from "../../src/live/news-bus.ts";
import {
  clsUrl,
  EM_URL,
  FLASH_FEEDS,
  FLASH_HOSTS,
  flashHosts,
  flashReaders,
  FUTU_URL,
  parseCls,
  parseFutu,
  SINA_URL,
  THS_URL,
  type FlashId,
} from "../../src/live/news-flash.ts";

const NOW = Date.parse("2026-11-22T01:05:00Z");
const SEC = 1_000;
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

const IDS: readonly FlashId[] = ["cls", "futu", "em", "sina", "ths"];
const HOST: Readonly<Record<FlashId, string>> = {
  cls: "www.cls.cn",
  futu: "news.futunn.com",
  em: "np-weblist.eastmoney.com",
  sina: "zhibo.sina.com.cn",
  ths: "news.10jqka.com.cn",
};
/** each feed's recorded answer, its bytes as received (the fixtures' README) */
const RAW = Object.fromEntries(
  IDS.map((id) => [id, new Uint8Array(readFileSync(new URL(`../fixtures/news/flash-${id}.json`, import.meta.url)))]),
) as Record<FlashId, Uint8Array>;
const answerOf = (id: FlashId): unknown => JSON.parse(new TextDecoder().decode(RAW[id]));
const ok = (id: FlashId): CnReply => ({ status: 200, bytes: RAW[id] });
const reply = (status: number, body = ""): CnReply => ({ status, bytes: new TextEncoder().encode(body) });

/** the user-agents AKShare's functions send, by value: Chrome 114 (akshare/utils/cons.py), Chrome 111 for 富途 */
const CHROME_114 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36";
const CHROME_111 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.0.0 Safari/537.36";

interface Ask { url: string; host: string; headers: Record<string, string> | undefined; body: string | undefined; at: number }
/** a network that keeps every ask it is sent and answers it by its host: the answer a test set for the feed (called with how many asks
 * of that host came before), else 200 and the feed's recorded bytes; a host that is no feed's, 404 */
function fakeNet() {
  const asks: Ask[] = [];
  const answer: Partial<Record<FlashId, (n: number) => CnReply | Promise<CnReply>>> = {};
  const http: CnHttp = async (url, init) => {
    const host = new URL(url).hostname;
    const n = asks.filter((a) => a.host === host).length;
    asks.push({ url, host, headers: init.headers, body: init.body, at: Date.now() });
    const id = IDS.find((k) => HOST[k] === host);
    if (id === undefined) return reply(404);
    const set = answer[id];
    return set ? set(n) : ok(id);
  };
  return { http, asks, answer, of: (id: FlashId) => asks.filter((a) => a.host === HOST[id]) };
}
type Net = ReturnType<typeof fakeNet>;

const started: NewsReader[] = [];
/** the five readers over `net`'s network behind one guard, each started with a sink that keeps every batch it is handed */
function run(net: Net, o: { pace?: Pace } = {}) {
  const readers = flashReaders({ http: net.http, pace: o.pace ?? (async () => undefined), clock: () => Date.now() });
  started.push(...readers);
  const sunk = Object.fromEntries(IDS.map((id) => [id, [] as BusItemIn[][]])) as Record<FlashId, BusItemIn[][]>;
  const reader = (id: FlashId): NewsReader => readers.find((r) => r.id === id)!;
  const start = (id: FlashId): void => reader(id).start((items) => sunk[id].push(items), () => []);
  for (const id of IDS) start(id);
  return { readers, sunk, start, state: (id: FlashId) => reader(id).state() };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  for (const r of started.splice(0)) r.stop();
  vi.useRealTimers();
});

describe("the flash readers", () => {
  it("the hosts, the lanes and the limits", () => {
    expect(FLASH_HOSTS).toEqual(["www.cls.cn", "news.futunn.com", "np-weblist.eastmoney.com", "zhibo.sina.com.cn", "news.10jqka.com.cn"]);
    expect(FLASH_FEEDS.map((f) => f.id)).toEqual(["cls", "futu", "em", "sina", "ths"]);
    expect(FLASH_FEEDS.map((f) => f.outlet)).toEqual(["财联社", "富途", "东方财富", "新浪", "同花顺"]);
    for (const f of FLASH_FEEDS) expect(f.lane).toBe(`news-${f.id}`);
    for (const id of IDS) expect(HOST_LIMITS[`news-${id}`], id).toEqual({ max: 2, perMs: 10_000 });
  });

  it("asks each feed at its host with AKShare's headers, once a minute, the five twelve seconds apart", async () => {
    const net = fakeNet();
    const lanes: string[] = [];
    run(net, { pace: async (host) => void lanes.push(host) });
    await vi.advanceTimersByTimeAsync(59_900);
    expect(net.asks.map((a) => [a.host, a.at - NOW])).toEqual([
      [HOST.cls, 0],
      [HOST.futu, 12 * SEC],
      [HOST.em, 24 * SEC],
      [HOST.sina, 36 * SEC],
      [HOST.ths, 48 * SEC],
    ]);
    // each ask first waits its turn in its own feed's lane
    expect(lanes).toEqual(["news-cls", "news-futu", "news-em", "news-sina", "news-ths"]);
    await vi.advanceTimersByTimeAsync(100);
    expect(net.asks.map((a) => [a.host, a.at - NOW])[5]).toEqual([HOST.cls, MIN]);
    await vi.advanceTimersByTimeAsync(MIN);
    expect(net.asks).toHaveLength(11);

    for (const a of net.asks) {
      expect(a.headers, a.host).toEqual({ accept: "*/*", "user-agent": a.host === HOST.futu ? CHROME_111 : CHROME_114 });
      expect(FLASH_HOSTS).toContain(new URL(a.url).hostname);
      expect(a.body).toBeUndefined();
    }
    // 财联社's request is signed for the time it is sent; the others' are fixed
    const cls = net.of("cls");
    expect(cls.map((a) => a.url)).toEqual(cls.map((a) => clsUrl(a.at)));
    expect(cls[0]!.url).not.toBe(cls[1]!.url);
    expect([net.of("futu")[0]!.url, net.of("em")[0]!.url, net.of("sina")[0]!.url, net.of("ths")[0]!.url]).toEqual([FUTU_URL, EM_URL, SINA_URL, THS_URL]);
  });

  it("a good answer goes to the sink and says ok", async () => {
    const net = fakeNet();
    const r = run(net);
    expect(r.state("cls")).toEqual({ id: "cls", state: "unavailable", reason: "not read yet" });
    await vi.advanceTimersByTimeAsync(0);
    expect(r.sunk.cls).toEqual([parseCls(answerOf("cls"))]);
    expect(r.sunk.cls[0]).toHaveLength(20);
    expect(r.state("cls")).toEqual({ id: "cls", state: "ok", lastOkAt: "2026-11-22T01:05:00.000Z" });
    await vi.advanceTimersByTimeAsync(12 * SEC);
    expect(r.sunk.futu).toEqual([parseFutu(answerOf("futu"))]);
  });

  it("a 429 pauses its host fifteen minutes; the others go on", async () => {
    const net = fakeNet();
    net.answer.cls = (n) => (n === 0 ? reply(429) : ok("cls"));
    const r = run(net);
    const paused = { id: "cls", state: "unavailable", reason: "paused for 15 minutes after HTTP 429" };
    await vi.advanceTimersByTimeAsync(0);
    expect(r.state("cls")).toEqual(paused);
    expect(r.sunk.cls).toEqual([]);

    await vi.advanceTimersByTimeAsync(14 * MIN);
    expect(net.of("cls")).toHaveLength(1);
    expect(r.state("cls")).toEqual(paused);
    expect(net.of("futu")).toHaveLength(14);
    expect(r.state("futu").state).toBe("ok");

    await vi.advanceTimersByTimeAsync(MIN);
    expect(net.of("cls")).toHaveLength(2);
    expect(net.of("cls")[1]!.at).toBe(NOW + 15 * MIN);
    expect(r.state("cls")).toEqual({ id: "cls", state: "ok", lastOkAt: iso(NOW + 15 * MIN) });
    expect(r.sunk.cls).toHaveLength(1);
  });

  it("a timeout is asked once more, never a loop", async () => {
    const net = fakeNet();
    net.answer.em = () => {
      throw new Error("timeout");
    };
    const r = run(net);
    await vi.advanceTimersByTimeAsync(24 * SEC);
    expect(net.of("em")).toHaveLength(2);
    expect(r.state("em")).toEqual({ id: "em", state: "unavailable", reason: "no answer in 8 seconds" });
    await vi.advanceTimersByTimeAsync(MIN);
    expect(net.of("em")).toHaveLength(4);
    expect(r.sunk.em).toEqual([]);
  });

  it("a 200 that is not the feed's JSON is unreadable, unsunk and not asked again before its minute", async () => {
    const net = fakeNet();
    net.answer.sina = (n) => {
      if (n === 0) return reply(200, "<html>请验证</html>");
      if (n === 1) return reply(200, '{"result":{}}');
      throw new Error("too-large");
    };
    const r = run(net);
    const unreadable = { id: "sina", state: "unavailable", reason: "answered in a way this could not read" };
    await vi.advanceTimersByTimeAsync(36 * SEC);
    expect(net.of("sina")).toHaveLength(1);
    expect(r.state("sina")).toEqual(unreadable);
    await vi.advanceTimersByTimeAsync(MIN - 1);
    expect(net.of("sina")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(net.of("sina")).toHaveLength(2);
    expect(r.state("sina")).toEqual(unreadable);

    await vi.advanceTimersByTimeAsync(MIN);
    expect(net.of("sina")).toHaveLength(3);
    expect(r.state("sina")).toEqual({ id: "sina", state: "unavailable", reason: "answered more than 2 MiB" });
    expect(r.sunk.sina).toEqual([]);
    expect(r.state("futu").state).toBe("ok");
    expect(r.sunk.futu).toHaveLength(3);
  });

  it("the other ends of a poll: a status, a 403 or a 3xx, a network error; lastOkAt stays across failures", async () => {
    const net = fakeNet();
    net.answer.cls = (n) => (n === 0 ? ok("cls") : reply(503, "busy"));
    net.answer.futu = () => reply(403);
    net.answer.em = () => reply(302);
    net.answer.sina = () => {
      throw new TypeError("fetch failed");
    };
    const r = run(net);
    await vi.advanceTimersByTimeAsync(MIN);
    expect(r.state("cls")).toEqual({ id: "cls", state: "unavailable", reason: "HTTP 503", lastOkAt: iso(NOW) });
    expect(net.of("cls")).toHaveLength(2);
    expect(r.state("futu")).toEqual({ id: "futu", state: "unavailable", reason: "paused for 15 minutes after HTTP 403" });
    expect(r.state("em")).toEqual({ id: "em", state: "unavailable", reason: "paused for 15 minutes after HTTP 302" });
    // a network error is asked once more, as a timeout is
    expect(r.state("sina")).toEqual({ id: "sina", state: "unavailable", reason: "could not be reached" });
    expect(net.of("sina")).toHaveLength(2);

    // a paused host is not asked, and its reader keeps its pause's words
    await vi.advanceTimersByTimeAsync(MIN);
    expect(net.of("futu")).toHaveLength(1);
    expect(net.of("em")).toHaveLength(1);
    expect(r.state("futu").reason).toBe("paused for 15 minutes after HTTP 403");
    expect(r.state("em").reason).toBe("paused for 15 minutes after HTTP 302");
    expect(r.state("cls")).toEqual({ id: "cls", state: "unavailable", reason: "HTTP 503", lastOkAt: iso(NOW) });
  });

  it("one flight: a poll still out is not doubled", async () => {
    const net = fakeNet();
    net.answer.ths = () => new Promise<CnReply>(() => {});
    const r = run(net);
    await vi.advanceTimersByTimeAsync(3 * MIN);
    expect(net.of("ths")).toHaveLength(1);
    expect(r.state("ths")).toEqual({ id: "ths", state: "unavailable", reason: "not read yet" });
    expect(net.of("cls")).toHaveLength(4);
  });

  it("stop ends the asking; a poll that ends after stop hands nothing on", async () => {
    const net = fakeNet();
    let release: ((r: CnReply) => void) | undefined;
    net.answer.cls = () => new Promise<CnReply>((go) => (release = go));
    const r = run(net);
    await vi.advanceTimersByTimeAsync(0);
    expect(net.asks).toHaveLength(1);
    for (const x of r.readers) x.stop();
    release!(ok("cls"));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.sunk.cls).toEqual([]);
    expect(r.state("cls")).toEqual({ id: "cls", state: "unavailable", reason: "not read yet" });

    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(net.asks).toHaveLength(1);

    r.start("cls");
    expect(r.state("cls")).toEqual({ id: "cls", state: "unavailable", reason: "not read yet" });
    await vi.advanceTimersByTimeAsync(0);
    expect(net.asks).toHaveLength(2);
    expect(r.state("cls")).toEqual({ id: "cls", state: "unavailable", reason: "not read yet" });
    release!(ok("cls"));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.sunk.cls).toEqual([parseCls(answerOf("cls"))]);
    expect(r.state("cls")).toEqual({ id: "cls", state: "ok", lastOkAt: iso(NOW + 10 * MIN) });
    // only the reader started again asks
    await vi.advanceTimersByTimeAsync(MIN);
    expect(net.asks.map((a) => a.host)).toEqual([HOST.cls, HOST.cls, HOST.cls]);
  });

  it("the guard: only the five hosts, only GETs", async () => {
    const net = fakeNet();
    const http = flashHosts(net.http);
    const init = { timeoutMs: 8_000, maxBytes: 2_097_152 };
    await expect(http("https://evil.example/x", init)).rejects.toThrow(/is not asked/);
    await expect(http("https://www.cls.cn/", { ...init, body: "{}" })).rejects.toThrow(/body/);
    await expect(http("http://www.cls.cn/", init)).rejects.toThrow(/is not asked/);
    await expect(http("https://www.cls.cn:8443/", init)).rejects.toThrow(/is not asked/);
    await expect(http("https://user@www.cls.cn/", init)).rejects.toThrow(/is not asked/);
    expect(net.asks).toEqual([]);
    for (const host of FLASH_HOSTS) expect((await http(`https://${host}/`, init)).status, host).toBe(200);
    expect(net.asks.map((a) => a.host)).toEqual(FLASH_HOSTS);
  });
});
