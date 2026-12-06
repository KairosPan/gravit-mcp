/** THE NEWS BUS IN THE MARKET (core.ts, reads.ts): GET /api/news/bus over the bus the core is handed — its answer from a cursor, a malformed
 * question's 400 and a market with no bus's refusal; the core's close stopping the bus; the real core's bus, built and not started; and
 * the readers built once a core (newsReaders), so that a host paused by a 429 is still not asked after the bus has gone idle and been
 * started again by a read — over fake readers, a fake network and a fake pace. Nothing leaves the process. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Refusal } from "../../src/core/errors.ts";
import { createMarketCore, newsReaders, realMarketCore } from "../../src/core.ts";
import type { CnHttp } from "../../src/live/cn-http.ts";
import { BUS_IDLE_MS, createNewsBus, type BusAnswer, type BusItemIn, type NewsBus, type NewsReader, type NewsSourceId } from "../../src/live/news-bus.ts";
import type { Headline, NewsSource } from "../../src/live/news.ts";
import { publicNo } from "../../src/live/public-markets.ts";
import { marketReads, mountReads, NEWS_BUS_NOT_READ, type MarketReads } from "../../src/reads.ts";
import { startMarketServer, type MarketServerHandle } from "../../src/server.ts";

const NOW = Date.parse("2026-11-22T01:05:00Z");
const SEC = 1_000;
const MIN = 60_000;

interface FakeReader extends NewsReader {
  starts: number;
  stops: number;
  sink: ((items: BusItemIn[]) => void) | undefined;
  followed: () => readonly string[];
}
/** a reader that counts its starts and stops, keeps the sink and the followed function of its last start, and says it is ok */
function fakeReader(id: NewsSourceId): FakeReader {
  const r: FakeReader = {
    id,
    starts: 0,
    stops: 0,
    sink: undefined,
    followed: () => [],
    start(sink, followed) {
      r.starts++;
      r.sink = sink;
      r.followed = followed;
    },
    stop() {
      r.stops++;
    },
    state: () => ({ id, state: "ok" }),
  };
  return r;
}
/** a 财联社 item, timed a minute ago */
const item = (n: number): BusItemIn => ({
  id: `cls:${n}`,
  source: "cls",
  outlet: "财联社",
  time: new Date(Date.now() - MIN).toISOString(),
  title: `标题 ${n}`,
  summary: "",
  url: null,
  symbols: [],
  lang: "zh",
  importance: null,
});
/** a bus over `readers` that logs nowhere */
const quietBus = (...readers: NewsReader[]): NewsBus => {
  const bus = createNewsBus({ readers, log: () => undefined });
  buses.push(bus);
  return bus;
};

const servers: MarketServerHandle[] = [];
const buses: NewsBus[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const b of buses.splice(0)) b.stop();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** a market serving the public reads over a core handed `newsBus` (or none), each newsBus read it is asked kept in `asked` */
async function market(newsBus?: NewsBus) {
  const core = createMarketCore(newsBus ? { newsBus } : {});
  const real = marketReads(core);
  const asked: Array<[number, readonly string[]]> = [];
  const reads: MarketReads = {
    ...real,
    newsBus(after, symbols) {
      asked.push([after, symbols]);
      return real.newsBus(after, symbols);
    },
  };
  const srv = await startMarketServer({ port: 0, mount: (app) => mountReads(app, core, reads), close: () => core.close() });
  servers.push(srv);
  const get = async (path: string) => {
    const r = await fetch(`${srv.url}${path}`);
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  return { core, get, asked };
}

describe("GET /api/news/bus", () => {
  it("GET /api/news/bus answers the bus", async () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    const { get, asked } = await market(bus);
    const first = await get("/api/news/bus");
    expect(first.status).toBe(200);
    expect(Object.keys(first.body).sort()).toEqual(["epoch", "items", "next", "ok", "sources"]);
    expect(first.body).toMatchObject({ ok: true, epoch: bus.epoch, next: 0, items: [] });
    expect(first.body.sources).toHaveLength(8);
    expect(asked).toEqual([[0, []]]);

    r.sink!([item(1), item(2)]);
    const both = await get("/api/news/bus?after=0&symbols=NVDA,INTC");
    expect(both.status).toBe(200);
    expect(both.body.items.map((i: { seq: number; id: string }) => [i.seq, i.id])).toEqual([[1, "cls:1"], [2, "cls:2"]]);
    expect(both.body.next).toBe(2);
    expect(r.followed()).toEqual(["NVDA", "INTC"]);

    const none = await get("/api/news/bus?after=2");
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({ ok: true, next: 2, items: [] });

    // empty is absent; leading zeros are the same seq; a repeated ticker is taken once; BRK.B is a US ticker
    expect((await get("/api/news/bus?after=&symbols=")).status).toBe(200);
    expect((await get("/api/news/bus?after=0001&symbols=NVDA,BRK.B,NVDA")).status).toBe(200);
    expect(asked.slice(3)).toEqual([[0, []], [1, ["NVDA", "BRK.B"]]]);
    // the largest seq there can be is still a seq
    expect((await get("/api/news/bus?after=9007199254740991")).status).toBe(200);
  });

  it("a malformed question is a 400", async () => {
    const { get, asked } = await market(quietBus(fakeReader("cls")));
    const tickers31 = Array.from({ length: 31 }, (_, i) => `T${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
    expect(new Set(tickers31).size).toBe(31);
    for (const q of [
      "after=-1",
      "after=abc",
      "after=1.5",
      "after=12345678901234567",
      "after=9007199254740992",
      "after=1&after=2",
      "after[x]=1",
      "symbols=nvda",
      "symbols=NVDA,,INTC",
      "symbols=600519",
      `symbols=${tickers31.join(",")}`,
      "symbols=NVDA&symbols=INTC",
    ]) {
      const r = await get(`/api/news/bus?${q}`);
      expect(r.status, q).toBe(400);
      expect(r.body.ok, q).toBe(false);
      expect(typeof r.body.error, q).toBe("string");
    }
    // thirty tickers are as many as one read follows
    expect((await get(`/api/news/bus?symbols=${tickers31.slice(0, 30).join(",")}`)).status).toBe(200);
    expect(asked).toHaveLength(1);
  });

  it("a market with no bus refuses", async () => {
    const { get } = await market();
    const r = await get("/api/news/bus");
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ ok: false, refusal: { code: "E_MARKET_UNKNOWN_SOURCE", message: "this market reads no news bus" } });
    expect(NEWS_BUS_NOT_READ).toBe("this market reads no news bus");
  });
});

describe("the news bus in the core", () => {
  it("the core's close stops the bus", async () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    const core = createMarketCore({ newsBus: bus });
    expect(core.newsBus).toBe(bus);
    await marketReads(core).newsBus(0, []);
    expect(bus.running()).toBe(true);
    await core.close();
    expect(bus.running()).toBe(false);
    expect(r.stops).toBe(1);
  });

  it("the real core's bus holds the six keyless readers and has not started", async () => {
    // no news key, whatever the shell running the tests exports: the keyed two have no reader (news-keyed-core.test.ts has them)
    for (const name of ["NEWS_ALPACA_KEY_ID", "NEWS_ALPACA_SECRET_KEY", "NEWS_FINNHUB_KEY"]) vi.stubEnv(name, "");
    const core = realMarketCore();
    try {
      expect(core.newsBus).toBeDefined();
      expect(core.newsBus!.running()).toBe(false);
      expect(core.newsBus!.states()).toEqual({ benzinga: "off", finnhub: "off", nasdaq: "unavailable", cls: "unavailable", futu: "unavailable", em: "unavailable", sina: "unavailable", ths: "unavailable" });
    } finally {
      await core.close();
    }
    const urls: string[] = [];
    const symbols: string[] = [];
    const fakeHttp: CnHttp = async (url) => {
      urls.push(url);
      return { status: 404, bytes: new Uint8Array() };
    };
    const fakeNews: NewsSource = {
      async headlines(symbol) {
        symbols.push(symbol);
        return [];
      },
    };
    expect(newsReaders({ news: fakeNews, flashHttp: fakeHttp }).map((r) => r.id)).toEqual(["nasdaq", "cls", "futu", "em", "sina", "ths"]);
    expect(urls).toEqual([]);
    expect(symbols).toEqual([]);
  });

  it("a host paused by a 429 is still not asked after the bus has gone idle, stopped and been started again by a read", async () => {
    vi.useFakeTimers({ now: NOW });
    // the flash hosts: 财联社's first ask is a 429; 富途 answers its feed with no items; every other ask is a 404 (which holds its reader)
    const asks: Array<[string, number]> = [];
    const at = (host: string) => asks.filter(([h]) => h === host).map(([, ms]) => ms);
    const flashHttp: CnHttp = async (url) => {
      const host = new URL(url).hostname;
      const first = at(host).length === 0;
      asks.push([host, Date.now() - NOW]);
      if (host === "news.futunn.com") return { status: 200, bytes: new TextEncoder().encode('{"data":{"data":{"news":[]}}}') };
      return { status: host === "www.cls.cn" && first ? 429 : 404, bytes: new Uint8Array() };
    };
    // Nasdaq's headlines: the first ask a 429, every other none
    const headlinesAt: number[] = [];
    const news: NewsSource = {
      async headlines(): Promise<Headline[] | Refusal> {
        headlinesAt.push(Date.now() - NOW);
        return headlinesAt.length === 1 ? publicNo("nasdaq-news", "Nasdaq's news feed", { status: 429, body: undefined, text: "" }) : [];
      },
    };
    const bus = quietBus(...newsReaders({ news, flashHttp, pace: async () => undefined }));
    const reads = marketReads(createMarketCore({ newsBus: bus }));
    const sourceOf = async (id: NewsSourceId) => ((await reads.newsBus(0, ["NVDA"])) as BusAnswer).sources.find((s) => s.id === id);
    const paused = { state: "unavailable", reason: "paused for 15 minutes after HTTP 429" };

    await reads.newsBus(0, ["NVDA"]);
    await vi.advanceTimersByTimeAsync(10 * SEC);
    // 财联社 asked at once and Nasdaq at its first tick: both answered 429, and both are paused a quarter of an hour
    expect(at("www.cls.cn")).toEqual([0]);
    expect(headlinesAt).toEqual([6 * SEC]);

    await vi.advanceTimersByTimeAsync(BUS_IDLE_MS);
    expect(bus.running()).toBe(false);
    const futu = at("news.futunn.com").length;

    // a read starts the same readers again, inside the quarter hour: neither paused host is asked
    await reads.newsBus(0, ["NVDA"]);
    expect(bus.running()).toBe(true);
    await vi.advanceTimersByTimeAsync(MIN);
    expect(at("www.cls.cn")).toEqual([0]);
    expect(headlinesAt).toEqual([6 * SEC]);
    // the readers did start again: 富途's host, never paused, is asked
    expect(at("news.futunn.com").length).toBeGreaterThan(futu);
    expect(await sourceOf("cls")).toMatchObject(paused);
    expect(await sourceOf("nasdaq")).toMatchObject(paused);

    // the quarter hour out, both are asked again
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(at("www.cls.cn")[1]).toBeGreaterThanOrEqual(15 * MIN);
    expect(headlinesAt[1]).toBeGreaterThanOrEqual(6 * SEC + 15 * MIN);
  });
});
