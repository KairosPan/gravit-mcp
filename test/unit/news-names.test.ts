/** A US SHARE'S NAMES (live/news-names.ts, core.ts stocksName, reads.ts): its English name, the US stocks line's or, where that line gives
 * none, Tencent's own; its Chinese name, Tencent's US quote's where Tencent has one; the keep (a day when both halves answered, ten minutes
 * when one did not); a late English name that does not hold the answer; and GET /api/news/names — over a fake line, a fake network and
 * Tencent's answer recorded once (test/fixtures/news/README.md). Nothing leaves the process. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isRefusal } from "../../src/core/errors.ts";
import { createMarketCore, realMarketCore, stocksName } from "../../src/core.ts";
import type { CnHttp } from "../../src/live/cn-http.ts";
import { decodeGbk } from "../../src/live/cn-quotes.ts";
import {
  NAMES_KEEP_MS,
  NAMES_MOST,
  NAMES_RETRY_MS,
  NAMES_WAIT_MS,
  newsNames,
  parseTencentUsEnglish,
  parseTencentUsNames,
  tencentUsUrl,
  type UsName,
} from "../../src/live/news-names.ts";
import type { Listing, PublicSource } from "../../src/live/public-markets.ts";
import { marketReads, mountReads, NEWS_NAMES_NOT_READ } from "../../src/reads.ts";
import { no } from "../../src/refuse.ts";
import { startMarketServer, type MarketServerHandle } from "../../src/server.ts";

const NOW = Date.parse("2026-12-05T14:30:00Z");

/** the bytes of an ASCII text */
const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));
/** NVDA's line with its Chinese name in GBK (the six bytes of 英伟达), then CRWV's with a Latin one */
const REPLY = new Uint8Array([
  ...ascii('v_usNVDA="200~'),
  0xd3, 0xa2, 0xce, 0xb0, 0xb4, 0xef,
  ...ascii('~NVDA.OQ~1~2";\n'),
  ...ascii('v_usCRWV="200~CoreWeave~CRWV.OQ~1";\n'),
]);
/** Tencent's answer for NVDA, INTC and CRWV, read once on 2026-12-05 (GBK) */
const RECORDED = new Uint8Array(readFileSync(new URL("../fixtures/news/tencent-us-names.txt", import.meta.url)));

/** the US stocks line's English names: NVDA's and CRWV's, a refusal for INTC, none for any other; each call counted. A symbol in `never`
 * is never answered */
function fakeEnglish(o: { never?: string[] } = {}) {
  const calls: string[] = [];
  const english: UsName = (symbol) => {
    calls.push(symbol);
    if (o.never?.includes(symbol)) return new Promise(() => undefined);
    if (symbol === "NVDA") return Promise.resolve("NVIDIA Corporation");
    if (symbol === "CRWV") return Promise.resolve("CoreWeave, Inc.");
    if (symbol === "INTC") return Promise.resolve(no("E_VENUE_UNREACHABLE", { venue: "stocks", message: "US stocks did not answer" }));
    return Promise.resolve(undefined);
  };
  return { english, calls, of: (s: string) => calls.filter((c) => c === s).length };
}

/** a network that answers every ask with `reply` (REPLY, a 200, unless said) and keeps each ask */
function fakeHttp(reply: { status: number; bytes: Uint8Array } = { status: 200, bytes: REPLY }) {
  const asks: Array<{ url: string; init: Parameters<CnHttp>[1] }> = [];
  const http: CnHttp = async (url, init) => {
    asks.push({ url, init });
    return reply;
  };
  return { http, asks, urls: () => asks.map((a) => a.url) };
}

/** a US stocks line that lists NVDA and CRWV by their names and ZZZZ by its ticker, and nothing else; each ask kept */
function fakeStocks(line?: PublicSource["line"]) {
  const asked: string[] = [];
  const rows: Record<string, { symbol: string; name: string }> = {
    NVDA: { symbol: "NVDA", name: "NVIDIA Corporation" },
    CRWV: { symbol: "CRWV", name: "CoreWeave, Inc." },
    ZZZZ: { symbol: "ZZZZ", name: "ZZZZ" },
  };
  const source: PublicSource = {
    id: "stocks",
    name: "US stocks",
    kind: "stocks",
    connectTo: "alpaca",
    connector: "live:alpaca",
    listings: async () => [],
    line:
      line ??
      (async (symbol) => {
        asked.push(symbol);
        return (rows[symbol] as Listing | undefined) ?? null;
      }),
  };
  return { source, asked };
}

const servers: MarketServerHandle[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Tencent's US quote", () => {
  it("reads a Chinese name from Tencent's US line, and only a Chinese one", () => {
    expect(parseTencentUsNames(decodeGbk(REPLY))).toEqual(new Map([["NVDA", "英伟达"]]));
    expect(parseTencentUsNames('v_pv_none_match="1";').size).toBe(0);
    // the recorded answer: NVDA's and INTC's Chinese names, CRWV's Latin one left out
    expect(parseTencentUsNames(decodeGbk(RECORDED))).toEqual(new Map([["NVDA", "英伟达"], ["INTC", "英特尔"]]));
    // a class share's key carries an underscore for its dot, read back to the ticker
    expect(parseTencentUsNames('v_usBRK_B="200~伯克希尔哈撒韦~BRK.B.N~1";')).toEqual(new Map([["BRK.B", "伯克希尔哈撒韦"]]));
    expect(tencentUsUrl(["NVDA", "BRK.B"])).toBe("https://qt.gtimg.cn/q=usNVDA,usBRK.B");
  });

  it("reads Tencent's own English name for the share, its 47th field, as plain text", () => {
    expect(parseTencentUsEnglish(decodeGbk(RECORDED))).toEqual(
      new Map([
        ["NVDA", "Nvidia Corporation"],
        ["INTC", "Intel Corporation"],
        ["CRWV", "Coreweave, Inc."],
      ]),
    );
    // lines too short to carry one have none
    expect(parseTencentUsEnglish(decodeGbk(REPLY)).size).toBe(0);
    const fields = Array.from({ length: 73 }, (_, i) => String(i));
    fields[1] = "英伟达";
    fields[46] = "  Nvidia &amp; <b>Co</b> ";
    expect(parseTencentUsEnglish(`v_usNVDA="${fields.join("~")}";`)).toEqual(new Map([["NVDA", "Nvidia & Co"]]));
    fields[46] = "";
    expect(parseTencentUsEnglish(`v_usNVDA="${fields.join("~")}";`).size).toBe(0);
    // a name holds a letter: a figure where the name would be is no name
    for (const figure of ["0.00", "-", "12,345"]) {
      fields[46] = figure;
      expect(parseTencentUsEnglish(`v_usNVDA="${fields.join("~")}";`).size, figure).toBe(0);
    }
  });

  it("a class share's line is read under either key, BRK_B or BRK.B, as the ticker BRK.B", () => {
    const fields = Array.from({ length: 73 }, (_, i) => String(i));
    fields[1] = "伯克希尔哈撒韦B";
    fields[46] = "Berkshire Hathaway Inc. Class B";
    for (const key of ["BRK_B", "BRK.B"]) {
      const line = `v_us${key}="${fields.join("~")}";`;
      expect(parseTencentUsNames(line), key).toEqual(new Map([["BRK.B", "伯克希尔哈撒韦B"]]));
      expect(parseTencentUsEnglish(line), key).toEqual(new Map([["BRK.B", "Berkshire Hathaway Inc. Class B"]]));
    }
    // a key that reads back to no US ticker is left out
    expect(parseTencentUsNames('v_usBRK.B.C="200~伯克希尔~x~1";').size).toBe(0);
  });

  it("a text of repeated line keys reads at once", () => {
    const text = "v_us".repeat(16_384);
    expect(text).toHaveLength(65_536);
    // the fastest of three tries: a busy machine can stall one try past the bound, a quadratic read is slow on every try
    const tries = [0, 1, 2].map(() => {
      const began = performance.now();
      expect(parseTencentUsNames(text).size).toBe(0);
      expect(parseTencentUsEnglish(text).size).toBe(0);
      return performance.now() - began;
    });
    const took = Math.min(...tries);
    expect(took, `took ${took.toFixed(0)} ms`).toBeLessThan(50);
  });
});

describe("newsNames", () => {
  it("keeps an answer a day or ten minutes, waits six seconds for the US line, and names thirty shares an ask at most", () => {
    expect([NAMES_KEEP_MS, NAMES_RETRY_MS, NAMES_WAIT_MS, NAMES_MOST]).toEqual([86_400_000, 600_000, 6_000, 30]);
  });

  it("answers each symbol's English and Chinese names", async () => {
    const e = fakeEnglish();
    const h = fakeHttp();
    const names = newsNames({ english: e.english, http: h.http });
    expect(await names.names(["NVDA", "CRWV"])).toEqual({
      NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] },
      CRWV: { en: "CoreWeave, Inc.", zh: [] },
    });
    // one Tencent GET for both, asked as the brief gives it
    expect(h.asks).toEqual([{ url: "https://qt.gtimg.cn/q=usNVDA,usCRWV", init: { timeoutMs: 7_000, maxBytes: 65_536 } }]);
    expect([...e.calls].sort()).toEqual(["CRWV", "NVDA"]);

    // two asks at once for a symbol not kept are one flight: one English ask and one Tencent GET
    const e2 = fakeEnglish();
    const h2 = fakeHttp();
    const once = newsNames({ english: e2.english, http: h2.http });
    const [a, b] = await Promise.all([once.names(["NVDA"]), once.names(["NVDA"])]);
    expect(a).toEqual({ NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] } });
    expect(b).toEqual(a);
    expect(e2.calls).toEqual(["NVDA"]);
    expect(h2.urls()).toEqual(["https://qt.gtimg.cn/q=usNVDA"]);
  });

  it("asks Tencent once more after a timeout, and a failure answers no Chinese name", async () => {
    let n = 0;
    const flaky: CnHttp = async () => {
      n++;
      if (n === 1) throw new Error("timeout");
      return { status: 200, bytes: REPLY };
    };
    expect(await newsNames({ english: fakeEnglish().english, http: flaky }).names(["NVDA"])).toEqual({ NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] } });
    expect(n).toBe(2);
    // a pause of the host (the core's local guard throws "paused") is no answer, and is not asked again
    let paused = 0;
    const held: CnHttp = async () => {
      paused++;
      throw new Error("paused");
    };
    expect(await newsNames({ english: fakeEnglish().english, http: held }).names(["NVDA"])).toEqual({ NVDA: { en: "NVIDIA Corporation", zh: [] } });
    expect(paused).toBe(1);
  });

  it("keeps an answer a day, a half answer ten minutes", async () => {
    vi.useFakeTimers({ now: NOW });
    const e = fakeEnglish();
    const h = fakeHttp();
    const names = newsNames({ english: e.english, http: h.http });
    expect(await names.names(["NVDA", "INTC"])).toEqual({
      NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] },
      INTC: { en: "", zh: [] },
    });
    expect(h.urls()).toEqual(["https://qt.gtimg.cn/q=usNVDA,usINTC"]);

    // within ten minutes, neither is asked again
    vi.advanceTimersByTime(NAMES_RETRY_MS - 1);
    await names.names(["NVDA", "INTC"]);
    expect([e.of("NVDA"), e.of("INTC"), h.asks.length]).toEqual([1, 1, 1]);

    // INTC's English half did not answer: it is asked again after ten minutes, NVDA is not
    vi.advanceTimersByTime(1);
    expect(await names.names(["NVDA", "INTC"])).toEqual({
      NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] },
      INTC: { en: "", zh: [] },
    });
    expect([e.of("NVDA"), e.of("INTC")]).toEqual([1, 2]);
    expect(h.urls()[1]).toBe("https://qt.gtimg.cn/q=usINTC");

    // NVDA is kept a day from its answer, and asked again once the day has passed
    vi.advanceTimersByTime(NAMES_KEEP_MS - NAMES_RETRY_MS - 1);
    await names.names(["NVDA"]);
    expect(e.of("NVDA")).toBe(1);
    vi.advanceTimersByTime(1);
    await names.names(["NVDA"]);
    expect(e.of("NVDA")).toBe(2);
    expect(h.urls().at(-1)).toBe("https://qt.gtimg.cn/q=usNVDA");

    // Tencent answering 503: no Chinese name, the English one stands, and NVDA is asked again after ten minutes
    const e503 = fakeEnglish();
    const h503 = fakeHttp({ status: 503, bytes: new Uint8Array() });
    const down = newsNames({ english: e503.english, http: h503.http });
    expect(await down.names(["NVDA"])).toEqual({ NVDA: { en: "NVIDIA Corporation", zh: [] } });
    vi.advanceTimersByTime(NAMES_RETRY_MS - 1);
    await down.names(["NVDA"]);
    expect([e503.of("NVDA"), h503.asks.length]).toEqual([1, 1]);
    vi.advanceTimersByTime(1);
    await down.names(["NVDA"]);
    expect([e503.of("NVDA"), h503.asks.length]).toEqual([2, 2]);
  });

  it("a late English name does not hold the answer", async () => {
    vi.useFakeTimers({ now: NOW });
    const e = fakeEnglish({ never: ["CRWV"] });
    const names = newsNames({ english: e.english, http: fakeHttp().http });
    let answer: unknown;
    void names.names(["NVDA", "CRWV"]).then((a) => (answer = a));
    await vi.advanceTimersByTimeAsync(NAMES_WAIT_MS - 1);
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toEqual({
      NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] },
      CRWV: { en: "", zh: [] },
    });
    // a late answer is a half answer: asked again after ten minutes
    vi.advanceTimersByTime(NAMES_RETRY_MS);
    const again = names.names(["CRWV"]);
    await vi.advanceTimersByTimeAsync(NAMES_WAIT_MS);
    expect(await again).toEqual({ CRWV: { en: "", zh: [] } });
    expect(e.of("CRWV")).toBe(2);
  });

  it("Tencent's own English name stands in where the US line gives none, and the line's wins where it gives one", async () => {
    const recorded: CnHttp = async () => ({ status: 200, bytes: RECORDED });
    const none = newsNames({ english: async () => undefined, http: recorded });
    expect(await none.names(["NVDA", "INTC", "CRWV"])).toEqual({
      NVDA: { en: "Nvidia Corporation", zh: ["英伟达"] },
      INTC: { en: "Intel Corporation", zh: ["英特尔"] },
      CRWV: { en: "Coreweave, Inc.", zh: [] },
    });
    const line = newsNames({ english: async (s) => (s === "NVDA" ? "NVIDIA Corporation" : undefined), http: recorded });
    expect((await line.names(["NVDA"])).NVDA).toEqual({ en: "NVIDIA Corporation", zh: ["英伟达"] });

    // a line that refuses: Tencent's English stands in, and the line is asked again after ten minutes (its name would win)
    let t = NOW;
    const e = fakeEnglish();
    const refused = newsNames({ english: e.english, http: recorded, clock: () => t });
    expect((await refused.names(["INTC"])).INTC).toEqual({ en: "Intel Corporation", zh: ["英特尔"] });
    t += NAMES_RETRY_MS;
    await refused.names(["INTC"]);
    expect(e.of("INTC")).toBe(2);
  });

  it("with no network for Tencent, no Chinese name, and nothing to ask again", async () => {
    let t = NOW;
    const e = fakeEnglish();
    const names = newsNames({ english: e.english, clock: () => t });
    expect(await names.names(["NVDA"])).toEqual({ NVDA: { en: "NVIDIA Corporation", zh: [] } });
    t += NAMES_KEEP_MS - 1;
    await names.names(["NVDA"]);
    expect(e.of("NVDA")).toBe(1);
  });

  it("an English name that throws is no answer, and nothing throws into the route", async () => {
    const throwing: UsName = () => {
      throw new Error("boom");
    };
    expect(await newsNames({ english: throwing, http: fakeHttp().http }).names(["NVDA"])).toEqual({ NVDA: { en: "", zh: ["英伟达"] } });
    const rejecting: UsName = async () => {
      throw new Error("boom");
    };
    const broken: CnHttp = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await newsNames({ english: rejecting, http: broken }).names(["NVDA"])).toEqual({ NVDA: { en: "", zh: [] } });
  });
});

describe("the US stocks line's name", () => {
  it("the US stocks line's name", async () => {
    const { source, asked } = fakeStocks();
    const name = stocksName(() => [source]);
    expect(await name("NVDA")).toBe("NVIDIA Corporation");
    expect(await name("ZZZZ")).toBeUndefined();
    expect(await name("QQQQ")).toBeUndefined();
    expect(asked).toEqual(["NVDA", "ZZZZ", "QQQQ"]);
    // with no stocks source, or one without a line, none
    expect(await stocksName(() => [])("NVDA")).toBeUndefined();
    expect(await stocksName(() => [{ ...source, kind: "exchange" }])("NVDA")).toBeUndefined();
    const { line: _line, ...lineless } = source;
    expect(await stocksName(() => [lineless])("NVDA")).toBeUndefined();
  });

  it("a refusal of the line, or a line that throws, is the refusal", async () => {
    const said = no("E_VENUE_UNREACHABLE", { venue: "stocks", message: "US stocks did not answer" });
    expect(await stocksName(() => [fakeStocks(async () => said).source])("NVDA")).toBe(said);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const thrown = await stocksName(() => [
      fakeStocks(async () => {
        throw new Error("boom");
      }).source,
    ])("NVDA");
    expect(isRefusal(thrown)).toBe(true);
    expect(thrown).toMatchObject({ code: "E_VENUE_UNREACHABLE", venue: "stocks" });
    expect(logged).toHaveBeenCalledTimes(1);
  });
});

describe("GET /api/news/names", () => {
  /** a market serving the public reads over a core handed the stocks line and newsNames over `http` (or no newsNames at all) */
  async function market(o: { names: boolean }) {
    const { source } = fakeStocks();
    const h = fakeHttp();
    const core = createMarketCore({ sources: [source], ...(o.names ? { newsNames: (english: UsName) => newsNames({ english, http: h.http }) } : {}) });
    const srv = await startMarketServer({ port: 0, mount: (app) => mountReads(app, core, marketReads(core)), close: () => core.close() });
    servers.push(srv);
    const get = async (path: string) => {
      const r = await fetch(`${srv.url}${path}`);
      return { status: r.status, body: (await r.json()) as Record<string, any> };
    };
    return { get, h };
  }

  it("GET /api/news/names", async () => {
    const { get, h } = await market({ names: true });
    const r = await get("/api/news/names?symbols=NVDA,CRWV,NVDA");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      ok: true,
      names: {
        NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] },
        CRWV: { en: "CoreWeave, Inc.", zh: [] },
      },
    });
    expect(Object.keys(r.body.names)).toHaveLength(2);
    expect(h.urls()).toEqual(["https://qt.gtimg.cn/q=usNVDA,usCRWV"]);

    const tickers = Array.from({ length: NAMES_MOST + 1 }, (_, i) => `T${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
    expect(new Set(tickers).size).toBe(31);
    for (const q of ["", "symbols=", "symbols=nvda", "symbols=NVDA,,X", `symbols=${tickers.join(",")}`, "symbols=NVDA&symbols=INTC", "symbols[x]=NVDA", `symbols=${"ABCDE.F,".repeat(30)}`]) {
      const bad = await get(`/api/news/names?${q}`);
      expect(bad.status, q).toBe(400);
      expect(bad.body.ok, q).toBe(false);
      expect(typeof bad.body.error, q).toBe("string");
    }
    // thirty are as many as one ask names; BRK.B is a US ticker
    expect((await get(`/api/news/names?symbols=${tickers.slice(0, NAMES_MOST).join(",")}`)).status).toBe(200);
    expect((await get("/api/news/names?symbols=BRK.B")).status).toBe(200);
  });

  it("the read refuses a question the route would not ask, in the Market's words", async () => {
    const core = createMarketCore({ newsNames: (english: UsName) => newsNames({ english }) });
    const reads = marketReads(core);
    for (const symbols of [[], ["nvda"], Array.from({ length: NAMES_MOST + 1 }, (_, i) => `T${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`)]) {
      expect(await reads.newsNames(symbols), symbols.join(",")).toMatchObject({ ok: false, code: "E_MARKET_BAD_REQUEST", venue: "news-names" });
    }
    // a repeated symbol is asked once; with no stocks line, no English name
    expect(await reads.newsNames(["NVDA", "NVDA"])).toEqual({ NVDA: { en: "", zh: [] } });
  });

  it("a market with no names refuses", async () => {
    const { get } = await market({ names: false });
    const r = await get("/api/news/names?symbols=NVDA");
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ ok: false, refusal: { code: "E_MARKET_UNKNOWN_SOURCE", message: "this market reads no company names" } });
    expect(NEWS_NAMES_NOT_READ).toBe("this market reads no company names");
  });

  it("the real core reads names, and builds them without asking anything", async () => {
    const core = realMarketCore();
    try {
      expect(core.newsNames).toBeDefined();
    } finally {
      await core.close();
    }
  });
});
