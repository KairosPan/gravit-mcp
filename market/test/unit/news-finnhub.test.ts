/** FINNHUB'S NEWS (live/news-finnhub.ts): the two requests (market-wide news after the highest id read, a followed share's company news
 * over the last two UTC dates), the key in the X-Finnhub-Token header and never in a URL, one article as a bus item, and the reader that
 * asks them for the bus — general news each minute, each followed symbol every three minutes, at most one ask a tick, so at most thirty a
 * minute with their retries; a refusal held until the New York date changes, a redirect or any other 4xx a quarter of an hour, five reads
 * in a row not ok slowed — over a fake network under a fake clock, and over the two answers built from Finnhub's SDK's fields
 * (test/fixtures/news, its README). Nothing leaves the process. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";
import { HOST_LIMITS, type Pace } from "../../src/live/history.ts";
import { normalizeItem, type BusItemIn, type NewsReader } from "../../src/live/news-bus.ts";
import { FLASH_WORDS } from "../../src/live/news-flash.ts";
import {
  FINNHUB_BASE,
  FINNHUB_GENERAL_MS,
  FINNHUB_HOSTS,
  FINNHUB_KEY_HEADER,
  FINNHUB_SYMBOL_MS,
  FINNHUB_TICK_MS,
  finnhubAsk,
  finnhubCompanyUrl,
  finnhubGeneralUrl,
  finnhubItem,
  finnhubReader,
  parseFinnhub,
} from "../../src/live/news-finnhub.ts";
import { KEYED_WORDS } from "../../src/live/news-keys.ts";

const KEY = "finnhub-key-fixture";
/** a key that a URL's query would have to encode: what the reader never puts in a URL in either form */
const ODD_KEY = "a+b&c=d/key9";
const NOW = Date.parse("2026-12-05T15:00:00Z");
const SEC = 1_000;
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** the plan's sample article */
const FH = {
  category: "top news",
  datetime: 1795309457,
  headline: "Fed's Waller says no rush to cut rates",
  id: 7461234,
  image: "https://image.example/x.jpg",
  related: "",
  source: "Reuters",
  summary: "Federal Reserve Governor Christopher Waller said …",
  url: "https://www.reuters.com/markets/us/fed-waller-2026-11-22/",
};
const FH_ITEM = {
  id: "finnhub:7461234",
  source: "finnhub",
  outlet: "Finnhub/Reuters",
  time: "2026-11-22T01:04:17.000Z",
  title: "Fed's Waller says no rush to cut rates",
  summary: FH.summary,
  url: FH.url,
  symbols: [],
  lang: "en",
  importance: null,
};
/** the sample with `id`, written `agoMs` before the fake clock's now, and any field changed */
const art = (id: number, agoMs = MIN, change: Record<string, unknown> = {}) => ({ ...FH, id, datetime: Math.floor((Date.now() - agoMs) / 1_000), ...change });
const json = (body: unknown): CnReply => ({ status: 200, bytes: new TextEncoder().encode(JSON.stringify(body)) });
const reply = (status: number, body = ""): CnReply => ({ status, bytes: new TextEncoder().encode(body) });

interface Ask { url: string; general: boolean; symbol: string | null; minId: string | null; headers: Record<string, string> | undefined; body: string | undefined; timeoutMs: number; maxBytes: number; at: number }
/** a network that keeps every ask it is sent and answers it by `answer` (called with the ask and how many asks came before), by default
 * 200 and an empty list */
function fakeNet() {
  const asks: Ask[] = [];
  const net = {
    asks,
    answer: (_a: Ask, _n: number): CnReply | Promise<CnReply> => json([]),
    http: (async (url, init) => {
      const u = new URL(url);
      const a: Ask = {
        url,
        general: u.pathname === "/api/v1/news",
        symbol: u.searchParams.get("symbol"),
        minId: u.searchParams.get("minId"),
        headers: init.headers,
        body: init.body,
        timeoutMs: init.timeoutMs,
        maxBytes: init.maxBytes,
        at: Date.now(),
      };
      const n = asks.length;
      asks.push(a);
      return net.answer(a, n);
    }) as CnHttp,
    generalAsks: () => asks.filter((a) => a.general),
    of: (symbol: string) => asks.filter((a) => a.symbol === symbol),
  };
  return net;
}
type Net = ReturnType<typeof fakeNet>;
const secs = (asks: readonly Ask[]) => asks.map((a) => (a.at - NOW) / SEC);

const started: NewsReader[] = [];
/** the reader over `net`, started with a sink that keeps every batch it is handed */
function run(net: Net, o: { followed?: () => readonly string[]; key?: string; pace?: Pace } = {}) {
  const reader = finnhubReader({ key: o.key ?? KEY, http: net.http, pace: o.pace ?? (async () => undefined), clock: () => Date.now() });
  started.push(reader);
  const sunk: BusItemIn[][] = [];
  const start = (): void => reader.start((items) => void sunk.push(items), o.followed ?? (() => []));
  start();
  return { reader, sunk, start, state: () => reader.state() };
}

/** the most asks any minute holds, a minute being [t, t + 60 s) from any ask's t: the window of history.ts's lanes */
const mostInAMinute = (asks: readonly Ask[]): number => Math.max(0, ...asks.map((a) => asks.filter((b) => b.at >= a.at && b.at < a.at + MIN).length));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  for (const r of started.splice(0)) r.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Finnhub's requests", () => {
  it("the host, the base, the paces and the lane", () => {
    expect(FINNHUB_HOSTS).toEqual(["api.finnhub.io"]);
    expect(FINNHUB_BASE).toBe("https://api.finnhub.io/api/v1");
    expect(FINNHUB_KEY_HEADER).toBe("X-Finnhub-Token");
    expect([FINNHUB_GENERAL_MS, FINNHUB_SYMBOL_MS, FINNHUB_TICK_MS]).toEqual([60_000, 180_000, 4_000]);
    expect(HOST_LIMITS.finnhub).toEqual({ max: 30, perMs: 60_000 });
  });

  it("the requests, with the key only where it is meant to go", () => {
    expect(finnhubGeneralUrl(null)).toBe("https://api.finnhub.io/api/v1/news?category=general");
    expect(finnhubGeneralUrl(7461234)).toBe("https://api.finnhub.io/api/v1/news?category=general&minId=7461234");
    // an id that is no positive whole number asks from the start
    for (const minId of [0, -1, 1.5, Number.NaN]) expect(finnhubGeneralUrl(minId), String(minId)).toBe("https://api.finnhub.io/api/v1/news?category=general");
    expect(finnhubCompanyUrl("NVDA", Date.parse("2026-12-05T03:00:00Z"))).toBe("https://api.finnhub.io/api/v1/company-news?symbol=NVDA&from=2026-12-04&to=2026-12-05");
    // the UTC dates, whatever the hour; a month's end; a symbol is a query value
    expect(finnhubCompanyUrl("NVDA", Date.parse("2026-12-05T00:00:00Z"))).toBe("https://api.finnhub.io/api/v1/company-news?symbol=NVDA&from=2026-12-04&to=2026-12-05");
    expect(finnhubCompanyUrl("BRK.B", Date.parse("2026-03-01T23:59:59Z"))).toBe("https://api.finnhub.io/api/v1/company-news?symbol=BRK.B&from=2026-02-28&to=2026-03-01");
    expect(new URL(finnhubCompanyUrl("A&B=C", NOW)).searchParams.get("symbol")).toBe("A&B=C");

    const u = finnhubCompanyUrl("NVDA", NOW);
    expect(finnhubAsk(u, KEY)).toEqual({ url: u, headers: { "X-Finnhub-Token": "finnhub-key-fixture" } });
    // a key a query would have to encode goes in the header as it is, and the URL is the URL asked
    expect(finnhubAsk(u, ODD_KEY)).toEqual({ url: u, headers: { "X-Finnhub-Token": "a+b&c=d/key9" } });
    for (const url of [finnhubGeneralUrl(null), finnhubGeneralUrl(7461234), u]) {
      expect(new URL(url).hostname).toBe(FINNHUB_HOSTS[0]);
      for (const key of [KEY, ODD_KEY]) {
        const asked = finnhubAsk(url, key).url;
        expect(asked).not.toContain(key);
        expect(asked).not.toContain(encodeURIComponent(key));
        expect(asked).not.toContain("token");
      }
    }
  });
});

describe("a Finnhub article", () => {
  it("an article as a bus item", () => {
    expect(finnhubItem(FH)).toEqual(FH_ITEM);
    // category and image are never read
    expect(finnhubItem({ ...FH, category: { x: 1 }, image: "javascript:alert(1)" })).toEqual(FH_ITEM);
    // the bus takes it as it is
    expect(normalizeItem(finnhubItem(FH)!, "finnhub", Date.parse("2026-11-22T01:05:00Z"))).toEqual(FH_ITEM);
    // a string of epoch seconds reads too (news-text.ts epochIso)
    expect(finnhubItem({ ...FH, datetime: "1795309457" })?.time).toBe("2026-11-22T01:04:17.000Z");
  });

  it("its symbols: the US tickers in related, and the share it was asked for", () => {
    expect(finnhubItem({ ...FH, related: "NVDA, AMD,600519" })?.symbols).toEqual(["NVDA", "AMD"]);
    expect(finnhubItem({ ...FH, related: "" }, "NVDA")?.symbols).toEqual(["NVDA"]);
    // the share asked first, each once, upper-cased, junk left out
    expect(finnhubItem({ ...FH, related: "AMD,NVDA,nvda, tsm ,<b>,TOOLONG,,BRK.B,AMD\n" }, "NVDA")?.symbols).toEqual(["NVDA", "AMD", "TSM", "BRK.B"]);
    // an asked symbol that is no US ticker is not added; a related that is not text adds nothing
    expect(finnhubItem({ ...FH, related: "AMD" }, "600519")?.symbols).toEqual(["AMD"]);
    for (const related of [["NVDA"], 7, null, undefined]) expect(finnhubItem({ ...FH, related }, "NVDA")?.symbols, String(related)).toEqual(["NVDA"]);
    // at most twenty, the share asked among them
    const many = Array.from({ length: 30 }, (_, i) => `S${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`).join(",");
    const symbols = finnhubItem({ ...FH, related: many }, "NVDA")!.symbols;
    expect(symbols).toHaveLength(20);
    expect(symbols[0]).toBe("NVDA");
  });

  it("its outlet: Finnhub/<source>, the source one plain short name with no separator of its own", () => {
    const outlet = (source: unknown) => finnhubItem({ ...FH, source })?.outlet;
    expect(outlet("Reuters")).toBe("Finnhub/Reuters");
    for (const source of ["", "   ", "<p></p>", undefined, null, 7, ["Reuters"]]) expect(outlet(source), String(source)).toBe("Finnhub");
    // the face's own separators, a slash, a line break: each a space, so the phone's sources line reads one source
    expect(outlet("Reuters/AP")).toBe("Finnhub/Reuters AP");
    expect(outlet("Reuters · AP")).toBe("Finnhub/Reuters AP");
    expect(outlet("Reuters\r\nAP")).toBe("Finnhub/Reuters AP");
    expect(outlet("Reuters&middot;AP")).toBe("Finnhub/Reuters AP");
    expect(outlet("<b>CNBC</b>")).toBe("Finnhub/CNBC");
    // look-alike dots and slashes too: a bullet, the katakana middle dot, the fullwidth solidus, the division slash
    for (const sep of [0x2022, 0x30fb, 0xff0f, 0x2215, 0x2027, 0x0387]) expect(outlet(`Reuters${String.fromCodePoint(sep)}AP`), sep.toString(16)).toBe("Finnhub/Reuters AP");
    // letters that look like them: the Latin letter sinological dot, the Canadian syllabics final middle dot, the Latin letter dental click
    for (const sep of [0xa78f, 0x1427, 0x01c0]) expect(outlet(`Reuters${String.fromCodePoint(sep)}AP`), sep.toString(16)).toBe("Finnhub/Reuters AP");
    // a combining mark that draws a slash or a bar over a letter is dropped, the letter kept (the reverse solidus overlay, the double
    // vertical stroke overlay and the long double solidus overlay among them)
    for (const mark of [0x334, 0x335, 0x336, 0x337, 0x338, 0x20d2, 0x20d3, 0x20e5, 0x20e6, 0x20eb]) {
      expect(outlet(`Reuters${String.fromCodePoint(mark)}AP`), mark.toString(16)).toBe("Finnhub/ReutersAP");
    }
    // as a character reference too: decoded first, then dropped
    expect(outlet("Reuters&#824;AP")).toBe("Finnhub/ReutersAP");
    // other combining marks stay: an accent is part of a name
    expect(outlet(`Cafe${String.fromCodePoint(0x301)} News`)).toBe(`Finnhub/Cafe${String.fromCodePoint(0x301)} News`);
    // a name's own words stay: letters of any script, digits, and . , ' & ( ) + -
    expect(outlet("Investing.com")).toBe("Finnhub/Investing.com");
    expect(outlet("S&P Global (Market-Intelligence)")).toBe("Finnhub/S&P Global (Market-Intelligence)");
    expect(outlet("华尔街见闻")).toBe("Finnhub/华尔街见闻");
    // forty code points of the source at most
    expect(outlet("x".repeat(100))).toBe(`Finnhub/${"x".repeat(40)}`);
    expect(Array.from(outlet("界".repeat(100))!)).toHaveLength(48);
    // nothing the bus's own plain text would read as a separator or markup again: an entity left encoded stays text
    const twice = { "&amp;middot;": "Finnhub/&middot", "&amp;#47;": "Finnhub/& 47", "&amp;lt;b&amp;gt;": "Finnhub/&lt b&gt", "&#38;#183;": "Finnhub/& 183" };
    for (const [source, written] of Object.entries(twice)) {
      const it = finnhubItem({ ...FH, source })!;
      expect(it.outlet, source).toBe(written);
      expect(normalizeItem(it, "finnhub", Date.parse("2026-11-22T01:05:00Z"))!.outlet, source).toBe(written);
    }
  });

  it("an article that does not read is null; a bad link loses the link, not the article", () => {
    for (const change of [{ id: -1 }, { headline: undefined }, { datetime: "x" }]) expect(finnhubItem({ ...FH, ...change }), JSON.stringify(change)).toBeNull();
    // an id is a positive safe integer, or a string of its 1 to 20 digits with no leading 0
    for (const id of [1, Number.MAX_SAFE_INTEGER, "1", "7461234", "12345678901234567890"]) expect(finnhubItem({ ...FH, id })?.id, String(id)).toBe(`finnhub:${id}`);
    for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, Number.NaN, "0", "007", "123456789012345678901", "-1", "1.5", "1e3", " 1", "1\n", "", null, undefined, true, [1], { id: 1 }]) {
      expect(finnhubItem({ ...FH, id }), String(id)).toBeNull();
    }
    // a share's company news takes its ids in a space of their own
    expect(finnhubItem(FH, "NVDA")?.id).toBe("finnhub:c7461234");
    expect(finnhubItem({ ...FH, id: "7461234" }, "NVDA")?.id).toBe("finnhub:c7461234");
    expect(normalizeItem(finnhubItem(FH, "NVDA")!, "finnhub", Date.parse("2026-11-22T01:05:00Z"))?.id).toBe("finnhub:c7461234");
    // a time is whole epoch seconds
    for (const datetime of [null, undefined, "", "2026-11-22", "2026-11-22T01:04:17Z", 1795309457.5, 1795309457000, -1, 0]) {
      expect(finnhubItem({ ...FH, datetime }), String(datetime)).toBeNull();
    }
    expect(finnhubItem({ ...FH, url: "http://www.reuters.com/a" })).toEqual({ ...FH_ITEM, url: null });
  });

  it("every vendor field is outside text: one plain line of a bounded length, an https link", () => {
    const hostile = finnhubItem({
      ...FH,
      // a line break, a NUL, a line separator and a right-to-left override in it
      headline: `<script>alert(1)</script>Fed\r\nsays${String.fromCodePoint(0)} no${String.fromCodePoint(0x2028)}rush${String.fromCodePoint(0x202e)} ${"x".repeat(400)}`,
      summary: `<img src=x onerror=alert(1)><b>Waller</b>\n${"y".repeat(2_000)}`,
      url: "javascript:alert(1)",
    })!;
    expect(hostile.title.startsWith("alert(1) Fed says no rush x")).toBe(true);
    expect(Array.from(hostile.title)).toHaveLength(200);
    expect(Array.from(hostile.summary).length).toBeLessThanOrEqual(600);
    expect(hostile.summary.startsWith("Waller y")).toBe(true);
    for (const text of [hostile.title, hostile.summary]) {
      expect(text).not.toMatch(/[<>]/);
      expect(text).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    }
    expect(hostile.url).toBeNull();
    for (const url of ["https://user:pw@www.reuters.com/a", "https://www.reuters.com:8443/a", `https://www.reuters.com/${"a".repeat(500)}`, 42]) {
      expect(finnhubItem({ ...FH, url })?.url, String(url)).toBeNull();
    }
    // fields that are not what they should be: no summary, no link; the article stays
    expect(finnhubItem({ ...FH, summary: { p: 1 }, url: undefined })).toEqual({ ...FH_ITEM, summary: "", url: null });
    // a headline that is only markup or whitespace is no headline
    for (const headline of ["<p></p>", "  \n ", 12]) expect(finnhubItem({ ...FH, headline }), String(headline)).toBeNull();
    // what is not an object is no article
    for (const raw of [null, undefined, "x", 1, [FH], true]) expect(finnhubItem(raw), String(raw)).toBeNull();
  });

  it("an answer: its articles that read, in its order; null when it is not a list", () => {
    expect(parseFinnhub([FH, { ...FH, id: -1 }, 7, { ...FH, id: 7461233, headline: "Two" }])).toEqual([FH_ITEM, { ...FH_ITEM, id: "finnhub:7461233", title: "Two" }]);
    expect(parseFinnhub([])).toEqual([]);
    expect(parseFinnhub([FH], "NVDA")).toEqual([{ ...FH_ITEM, id: "finnhub:c7461234", symbols: ["NVDA"] }]);
    for (const answer of [{ error: "x" }, {}, null, undefined, "x", 1, { 0: FH }]) expect(parseFinnhub(answer), JSON.stringify(answer)).toBeNull();
    // a list that holds articles of which none reads is no answer either
    for (const answer of [[{ ...FH, id: -1 }], [7, null, "x"], [{ ...FH, headline: "" }, { ...FH, datetime: "x" }]]) {
      expect(parseFinnhub(answer), JSON.stringify(answer)).toBeNull();
      expect(parseFinnhub(answer, "NVDA"), JSON.stringify(answer)).toBeNull();
    }
  });
});

describe("the Finnhub reader", () => {
  it("general every minute, each followed symbol every three, one ask a tick", async () => {
    const net = fakeNet();
    let general = 0;
    net.answer = (a) => (a.general ? json([art(1000 + general++)]) : json([art(2000 + net.asks.length, MIN, { related: "" })]));
    const lanes: string[] = [];
    const r = run(net, { followed: () => ["NVDA", "INTC"], pace: async (host) => void lanes.push(host) });
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: "not read yet" });
    await vi.advanceTimersByTimeAsync(190 * SEC);

    expect(net.generalAsks().map((a) => [(a.at - NOW) / SEC, a.minId])).toEqual([[0, null], [60, "1000"], [120, "1001"], [180, "1002"]]);
    expect(secs(net.of("NVDA"))).toEqual([4, 184]);
    expect(secs(net.of("INTC"))).toEqual([8, 188]);
    expect(net.asks).toHaveLength(8);
    // each read waits its turn in Finnhub's lane
    expect(lanes).toEqual(Array(8).fill("finnhub"));
    for (const a of net.asks) {
      expect(a.url).toBe(a.general ? finnhubGeneralUrl(a.minId === null ? null : Number(a.minId)) : finnhubCompanyUrl(a.symbol!, a.at));
      expect(a.headers).toEqual({ accept: "application/json", "X-Finnhub-Token": KEY });
      expect(a.body).toBeUndefined();
      expect([a.timeoutMs, a.maxBytes]).toEqual([8_000, 2_097_152]);
    }
    // every answer went to the sink; a company answer's items carry the share asked
    expect(r.sunk).toHaveLength(8);
    expect(r.sunk[1]!.map((i) => i.symbols)).toEqual([["NVDA"]]);
    expect(r.sunk[0]!.map((i) => i.id)).toEqual(["finnhub:1000"]);
    // a company answer's ids are in their own space, and never move minId
    expect(r.sunk[1]!.map((i) => i.id)).toEqual(["finnhub:c2002"]);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: iso(NOW + 188 * SEC) });
  });

  it("never more than thirty asks a minute", async () => {
    const thirty = Array.from({ length: 30 }, (_, i) => `S${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
    // every ask a timeout: each read asked twice, the shares' failures their own, then five general reads not ok slow the reader
    const failing = fakeNet();
    failing.answer = () => {
      throw new Error("timeout");
    };
    const slowed = run(failing, { followed: () => thirty });
    // every read's first ask a timeout and its retry answered: two asks a tick, every tick, each in the lane
    const retried = fakeNet();
    retried.answer = (_a, n) => {
      if (n % 2 === 0) throw new Error("timeout");
      return json([]);
    };
    const lanes: string[] = [];
    const paced = run(retried, { followed: () => thirty, pace: async (host) => void lanes.push(host) });
    await vi.advanceTimersByTimeAsync(10 * MIN);

    expect(mostInAMinute(failing.asks)).toBeLessThanOrEqual(30);
    expect(secs(failing.generalAsks())).toEqual([0, 0, 60, 60, 120, 120, 180, 180, 240, 240]);
    expect(secs(failing.asks).at(-1)).toBe(240);
    expect(slowed.state()).toEqual({ id: "finnhub", state: "unavailable", reason: `${FLASH_WORDS.timeout}; asking once every 15 minutes` });

    expect(mostInAMinute(retried.asks)).toBe(30);
    // the lane is waited in before every ask, the retry too: it holds the thirty itself
    expect(lanes).toHaveLength(retried.asks.length);
    expect(paced.state().state).toBe("ok");
    // general each minute, then the thirty in turn, each every three minutes
    expect(secs(retried.generalAsks())).toEqual([0, 0, 60, 60, 120, 120, 180, 180, 240, 240, 300, 300, 360, 360, 420, 420, 480, 480, 540, 540, 600, 600]);
    for (const s of thirty) expect(retried.of(s).length, s).toBeGreaterThanOrEqual(2 * 3);
  });

  it("a symbol no longer followed is asked no more, and a list that flickers never moves it up", async () => {
    const net = fakeNet();
    let followed = ["NVDA", "INTC"];
    run(net, { followed: () => followed });
    await vi.advanceTimersByTimeAsync(4 * SEC);
    expect(secs(net.of("NVDA"))).toEqual([4]);
    followed = ["INTC"];
    await vi.advanceTimersByTimeAsync(4 * SEC);
    expect(secs(net.asks)).toEqual([0, 4, 8]);
    // followed again four seconds on: its last ask is kept, so it waits its three minutes, not a share never read
    followed = ["INTC", "NVDA"];
    await vi.advanceTimersByTimeAsync(4 * SEC);
    expect(secs(net.asks)).toEqual([0, 4, 8]);
    await vi.advanceTimersByTimeAsync(172 * SEC);
    expect(secs(net.of("NVDA"))).toEqual([4, 184]);
    // dropped for good: not asked while it is not followed, and forgotten three minutes after its last ask
    followed = ["INTC"];
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(secs(net.of("NVDA"))).toEqual([4, 184]);
    expect(secs(net.of("INTC"))).toEqual([8, 188, 368, 548, 728]);
    // followed again then, it is a share never read: asked at the next tick general news does not take
    followed = ["INTC", "NVDA"];
    await vi.advanceTimersByTimeAsync(4 * SEC);
    expect(secs(net.of("NVDA"))).toEqual([4, 184, 788]);
  });

  it("a 401 refuses the key until the New York date changes; the refusal leaves no word behind", async () => {
    // 23:58 in New York on 4 December
    vi.setSystemTime(Date.parse("2026-12-05T04:58:00Z"));
    const net = fakeNet();
    net.answer = (_a, n) => (n === 0 ? reply(401, '{"error":"Invalid API key"}') : json([art(1)]));
    const r = run(net, { followed: () => ["NVDA"] });
    await vi.advanceTimersByTimeAsync(0);
    const refused = { id: "finnhub", state: "refused", reason: KEYED_WORDS.refused("Finnhub", 401) };
    expect(refused.reason).toBe("Finnhub refused the key in .env.news (HTTP 401); asked again on the next New York day or at a restart");
    expect(r.state()).toEqual(refused);

    await vi.advanceTimersByTimeAsync(MIN);
    expect(net.asks).toHaveLength(1);
    expect(r.state()).toEqual(refused);
    // stopped and started the same New York day: refused throughout, nothing asked
    r.reader.stop();
    expect(r.state()).toEqual(refused);
    r.start();
    expect(r.state()).toEqual(refused);
    await vi.advanceTimersByTimeAsync(MIN - 1);
    expect(net.asks).toHaveLength(1);
    expect(r.state()).toEqual(refused);
    // stopped across 00:00 in New York, no tick running: refused no more, and nothing read yet, not the refusal's sentence
    r.reader.stop();
    await vi.advanceTimersByTimeAsync(1);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: "not read yet" });
    // started: one ask at once
    r.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(net.asks.map((a) => iso(a.at))).toEqual(["2026-12-05T04:58:00.000Z", "2026-12-05T05:00:00.000Z"]);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: "2026-12-05T05:00:00.000Z" });
  });

  it("a 401 on a share's company news refuses the key too; after an ok read it keeps lastOkAt, and from 00:00 New York time says its last word", async () => {
    vi.setSystemTime(Date.parse("2026-12-05T04:57:00Z"));
    const net = fakeNet();
    net.answer = (a) => (a.general ? json([art(1)]) : reply(401));
    const r = run(net, { followed: () => ["NVDA"] });
    await vi.advanceTimersByTimeAsync(4 * SEC);
    expect(net.asks.map((a) => iso(a.at))).toEqual(["2026-12-05T04:57:00.000Z", "2026-12-05T04:57:04.000Z"]);
    const refused = { id: "finnhub", state: "refused", reason: KEYED_WORDS.refused("Finnhub", 401), lastOkAt: "2026-12-05T04:57:00.000Z" };
    expect(r.state()).toEqual(refused);
    r.reader.stop();
    await vi.advanceTimersByTimeAsync(3 * MIN - 4 * SEC - 1);
    expect(r.state()).toEqual(refused);
    // 00:00 in New York, no tick running: the last word that was not the refusal, general news's ok
    await vi.advanceTimersByTimeAsync(1);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: "2026-12-05T04:57:00.000Z" });
    r.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(net.asks.map((a) => iso(a.at)).at(-1)).toBe("2026-12-05T05:00:00.000Z");
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: "2026-12-05T05:00:00.000Z" });
  });

  it("a 403 on general news is refused until the next New York date, and holds its quarter of an hour as the guard holds the host", async () => {
    // at 15:00Z: refused until 05:00Z the next morning
    const day = fakeNet();
    day.answer = (_a, n) => (n === 0 ? reply(403) : json([]));
    const r = run(day, { followed: () => ["NVDA"] });
    await vi.advanceTimersByTimeAsync(0);
    const refused = { id: "finnhub", state: "refused", reason: KEYED_WORDS.refused("Finnhub", 403) };
    expect(refused.reason).toBe("Finnhub refused the key in .env.news (HTTP 403); asked again on the next New York day or at a restart");
    expect(r.state()).toEqual(refused);
    r.reader.stop();
    r.start();
    expect(r.state()).toEqual(refused);
    await vi.advanceTimersByTimeAsync(14 * 60 * MIN - 1);
    expect(day.asks).toHaveLength(1);
    expect(r.state().state).toBe("refused");
    await vi.advanceTimersByTimeAsync(1);
    expect(day.asks.map((a) => iso(a.at))).toEqual(["2026-12-05T15:00:00.000Z", "2026-12-06T05:00:00.000Z"]);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: "2026-12-06T05:00:00.000Z" });
  });

  it("a 403 on general news two minutes before the date changes: past it, paused until its quarter of an hour ends", async () => {
    vi.setSystemTime(Date.parse("2026-12-05T04:58:00Z"));
    const net = fakeNet();
    net.answer = (_a, n) => (n === 0 ? reply(403) : json([]));
    const r = run(net, { followed: () => ["NVDA"] });
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(net.asks).toHaveLength(1);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: FLASH_WORDS.paused(403) });
    await vi.advanceTimersByTimeAsync(13 * MIN - 1);
    expect(net.asks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(net.asks.map((a) => iso(a.at))).toEqual(["2026-12-05T04:58:00.000Z", "2026-12-05T05:13:00.000Z"]);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: "2026-12-05T05:13:00.000Z" });
  });

  it("a 403 on a share's company news holds that share for the New York date, never refuses the key; general news reads on", async () => {
    // NVDA answers 403 once, then its news; INTC answers its news
    const net = fakeNet();
    let nvda = 0;
    net.answer = (a) => (a.symbol === "NVDA" && nvda++ === 0 ? reply(403) : json([]));
    const r = run(net, { followed: () => ["NVDA", "INTC"] });
    await vi.advanceTimersByTimeAsync(4 * SEC);
    // the guard pauses the host a quarter of an hour after any 403, and the reader with it: unavailable, never refused
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: FLASH_WORDS.paused(403), lastOkAt: iso(NOW) });
    await vi.advanceTimersByTimeAsync(15 * MIN - 1);
    expect(secs(net.asks)).toEqual([0, 4]);
    await vi.advanceTimersByTimeAsync(4 * SEC + 1);
    // then general news, then INTC; NVDA held, said in counts and fixed words
    expect(secs(net.asks)).toEqual([0, 4, 904, 908]);
    const nvdaHeld = "1 of 2 symbols not read: HTTP 403 for its company news; asked again on the next New York day";
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", reason: nvdaHeld, lastOkAt: iso(NOW + 908 * SEC) });
    // until 00:00 in New York (05:00Z the next morning): general news every minute, INTC every three, NVDA never, the word never refused
    const words = new Set<string>();
    for (let t = 908; t < 50_396; t += 4) {
      await vi.advanceTimersByTimeAsync(4 * SEC);
      words.add(r.state().state);
    }
    expect([...words]).toEqual(["ok"]);
    const general = secs(net.generalAsks());
    expect(general.slice(0, 3)).toEqual([0, 904, 964]);
    expect(general.slice(1).every((t, i, all) => i === 0 || t - all[i - 1]! === 60)).toBe(true);
    expect(general.at(-1)).toBe(50_344);
    expect(secs(net.of("NVDA"))).toEqual([4]);
    expect(secs(net.of("INTC")).slice(0, 3)).toEqual([908, 1088, 1268]);
    // the New York date changes: NVDA asked again, at once
    await vi.advanceTimersByTimeAsync(4 * SEC);
    expect(iso(net.asks.at(-1)!.at)).toBe("2026-12-06T05:00:00.000Z");
    expect(secs(net.of("NVDA"))).toEqual([4, 50_400]);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: "2026-12-06T05:00:00.000Z" });
  });

  it("three shares each answering 403: three quarter-hours without general news, then general news every minute and the three held until 00:00 New York time", async () => {
    const net = fakeNet();
    net.answer = (a) => (a.general ? json([]) : reply(403));
    const r = run(net, { followed: () => ["NVDA", "INTC", "AMD"] });
    await vi.advanceTimersByTimeAsync(3_600 * SEC);
    // each 403 pauses the host, and the reader, a quarter of an hour: general news at 0, 904, 1808 and 2712, then every minute
    expect(secs(net.generalAsks()).slice(0, 6)).toEqual([0, 904, 1808, 2712, 2772, 2832]);
    expect([secs(net.of("NVDA")), secs(net.of("INTC")), secs(net.of("AMD"))]).toEqual([[4], [908], [1812]]);
    // every followed share's last read failed: unavailable in counts and fixed words, never refused
    const all = { id: "finnhub", state: "unavailable", reason: "3 of 3 symbols not read: HTTP 403 for its company news; asked again on the next New York day", lastOkAt: iso(NOW + 3_552 * SEC) };
    expect(r.state()).toEqual(all);
    // and so until 00:00 in New York: no share asked, general news every minute
    await vi.advanceTimersByTimeAsync(50_400 * SEC - 3_600 * SEC - 1);
    expect(net.asks.filter((a) => !a.general)).toHaveLength(3);
    expect(r.state().state).toBe("unavailable");
    const general = secs(net.generalAsks());
    expect(general.slice(3).every((t, i, list) => i === 0 || t - list[i - 1]! === 60)).toBe(true);
    // the next New York day, the three are asked again, the one asked longest ago first
    await vi.advanceTimersByTimeAsync(1);
    expect(iso(net.asks.at(-1)!.at)).toBe("2026-12-06T05:00:00.000Z");
    expect(net.asks.at(-1)!.symbol).toBe("NVDA");
  });

  it("a share answering 403 again on the next New York date holds the others whose last answer was a 403 for that date, unasked: one quarter of an hour a night", async () => {
    const net = fakeNet();
    net.answer = (a) => (a.general ? json([]) : reply(403));
    const r = run(net, { followed: () => ["NVDA", "INTC", "AMD"] });
    // the first day: each share's 403 costs its quarter of an hour (the test above)
    await vi.advanceTimersByTimeAsync(50_000 * SEC);
    expect([secs(net.of("NVDA")), secs(net.of("INTC")), secs(net.of("AMD"))]).toEqual([[4], [908], [1812]]);
    // a start in the night (the bus's idle stop and a read): the holds outlive it, this start's outcomes begin empty
    r.reader.stop();
    r.start();
    // 00:00 New York time: NVDA, asked longest ago, answers 403 again; INTC and AMD are held for the new date without an ask
    await vi.advanceTimersByTimeAsync(400 * SEC);
    expect(iso(net.asks.at(-1)!.at)).toBe("2026-12-06T05:00:00.000Z");
    expect(net.asks.at(-1)!.symbol).toBe("NVDA");
    await vi.advanceTimersByTimeAsync(3_600 * SEC);
    expect([secs(net.of("NVDA")), secs(net.of("INTC")), secs(net.of("AMD"))]).toEqual([[4, 50_400], [908], [1812]]);
    // one quarter of an hour without general news that night, then general news every minute
    const night = secs(net.generalAsks()).filter((t) => t > 50_400);
    expect(night[0]).toBe(51_300);
    expect(night.every((t, i) => i === 0 || t - night[i - 1]! === 60)).toBe(true);
    // the three said as the first day said them, in this start's count too, never refused
    const all = "3 of 3 symbols not read: HTTP 403 for its company news; asked again on the next New York day";
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: all, lastOkAt: iso(NOW + night.at(-1)! * SEC) });
  });

  it("one share's failures move only that share: a 404 holds it alone, a 500 never changes the word", async () => {
    // NVDA answers 404, MU 500, INTC its news; in two readers, so each case is seen alone
    const held = fakeNet();
    held.answer = (a) => (a.symbol === "NVDA" ? reply(404) : json([]));
    const r404 = run(held, { followed: () => ["NVDA", "INTC"] });
    const failing = fakeNet();
    failing.answer = (a) => (a.symbol === "MU" ? reply(500) : json([]));
    const r500 = run(failing, { followed: () => ["MU", "INTC"] });
    const words = new Set<string>();
    await vi.advanceTimersByTimeAsync(0);
    for (let t = 0; t < 1_810; t += 4) {
      await vi.advanceTimersByTimeAsync(4 * SEC);
      words.add(r500.state().state);
    }
    // general news every minute in both
    const minutes = Array.from({ length: 31 }, (_, i) => i * 60);
    expect(secs(held.generalAsks())).toEqual(minutes);
    expect(secs(failing.generalAsks())).toEqual(minutes);
    // the 404 holds NVDA alone a quarter of an hour; INTC every three minutes
    expect(secs(held.of("NVDA"))).toEqual([4, 904, 1804]);
    expect(secs(held.of("INTC"))).toEqual([8, 188, 368, 548, 728, 908, 1088, 1268, 1448, 1628, 1808]);
    expect(r404.state()).toEqual({ id: "finnhub", state: "ok", reason: "1 of 2 symbols not read: paused for 15 minutes after HTTP 404", lastOkAt: iso(NOW + 1_808 * SEC) });
    // the 500 is MU's alone: asked at its pace, no slow-down, and the word ok throughout
    expect(secs(failing.of("MU"))).toEqual([4, 184, 364, 544, 724, 904, 1084, 1264, 1444, 1624, 1804]);
    expect([...words]).toEqual(["ok"]);
    expect(r500.state()).toEqual({ id: "finnhub", state: "ok", reason: "1 of 2 symbols not read: HTTP 500", lastOkAt: iso(NOW + 1_808 * SEC) });
  });

  it("general news ok but every followed share failing: unavailable, in counts; ok again once one is read", async () => {
    const net = fakeNet();
    let mu = 0;
    net.answer = (a) => (a.symbol === "MU" && mu++ === 0 ? reply(500) : json([]));
    const r = run(net, { followed: () => ["MU"] });
    await vi.advanceTimersByTimeAsync(4 * SEC);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: "1 of 1 symbols not read: HTTP 500", lastOkAt: iso(NOW) });
    // general news is read on meanwhile
    await vi.advanceTimersByTimeAsync(176 * SEC);
    expect(secs(net.generalAsks())).toEqual([0, 60, 120, 180]);
    expect(r.state().state).toBe("unavailable");
    await vi.advanceTimersByTimeAsync(4 * SEC);
    expect(secs(net.of("MU"))).toEqual([4, 184]);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: iso(NOW + 184 * SEC) });
  });

  it("a minId that brings nothing back is forgotten: a garbled id never stops general news", async () => {
    // a page that holds an id as large as a safe integer goes, and a new article comes at 100 s; asked after a minId, only those after it
    const poisoned = fakeNet();
    const page = () => [art(5), art(Number.MAX_SAFE_INTEGER), ...(Date.now() >= NOW + 100 * SEC ? [art(6)] : [])];
    poisoned.answer = (a) => (a.general ? json(page().filter((x) => a.minId === null || x.id > Number(a.minId))) : json([]));
    const r = run(poisoned);
    await vi.advanceTimersByTimeAsync(4 * MIN);
    expect(poisoned.generalAsks().map((a) => [(a.at - NOW) / SEC, a.minId])).toEqual([
      [0, null],
      [60, String(Number.MAX_SAFE_INTEGER)],
      [120, null],
      [180, String(Number.MAX_SAFE_INTEGER)],
      [240, null],
    ]);
    // the new article came within two asks of the poisoned answer; the word ok throughout
    expect(r.sunk.map((b) => b.map((i) => i.id))).toEqual([
      ["finnhub:5", `finnhub:${Number.MAX_SAFE_INTEGER}`],
      [],
      ["finnhub:5", `finnhub:${Number.MAX_SAFE_INTEGER}`, "finnhub:6"],
      [],
      ["finnhub:5", `finnhub:${Number.MAX_SAFE_INTEGER}`, "finnhub:6"],
    ]);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: iso(NOW + 4 * MIN) });

    // an id that is no safe integer never becomes minId
    const huge = fakeNet();
    huge.answer = (a) => (a.general ? json([art(7, MIN, { id: "99999999999999999999" }), art(7)]) : json([]));
    run(huge);
    await vi.advanceTimersByTimeAsync(MIN);
    expect(huge.generalAsks().map((a) => a.minId)).toEqual([null, "7"]);
  });

  it("a 429 pauses, a 200 that is not its JSON is unreadable", async () => {
    const net = fakeNet();
    net.answer = (_a, n) => (n === 0 ? reply(429) : n === 1 ? reply(200, "<html>") : json({ error: "x" }));
    const r = run(net, { followed: () => ["NVDA"] });
    await vi.advanceTimersByTimeAsync(0);
    const paused = { id: "finnhub", state: "unavailable", reason: FLASH_WORDS.paused(429) };
    expect(paused.reason).toBe("paused for 15 minutes after HTTP 429");
    expect(r.state()).toEqual(paused);
    await vi.advanceTimersByTimeAsync(15 * MIN - 1);
    expect(net.asks).toHaveLength(1);
    expect(r.state()).toEqual(paused);
    await vi.advanceTimersByTimeAsync(1);
    expect(secs(net.asks)).toEqual([0, 900]);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: FLASH_WORDS.unreadable });
    // an answer that is JSON but not a list is unreadable too
    await vi.advanceTimersByTimeAsync(4 * SEC);
    expect(secs(net.asks)).toEqual([0, 900, 904]);
    expect(net.asks[2]!.symbol).toBe("NVDA");
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: FLASH_WORDS.unreadable });
    expect(r.sunk).toEqual([]);
  });

  it("a redirect or any other 4xx on general news, and a redirect or a 429 on a share's, hold the whole reader a quarter of an hour", async () => {
    const general = [302, 404, 418, 422].map((status) => {
      const net = fakeNet();
      net.answer = (_a, n) => (n === 0 ? reply(status, '{"error":"x"}') : json([]));
      return { net, r: run(net, { followed: () => ["NVDA"] }), status };
    });
    await vi.advanceTimersByTimeAsync(0);
    for (const { net, r, status } of general) {
      expect(net.asks, String(status)).toHaveLength(1);
      expect(r.state(), String(status)).toEqual({ id: "finnhub", state: "unavailable", reason: `paused for 15 minutes after HTTP ${status}` });
    }
    await vi.advanceTimersByTimeAsync(15 * MIN - 1);
    for (const { net, status } of general) expect(net.asks, String(status)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4 * SEC + 1);
    for (const { net, r, status } of general) {
      // general first, then the share it held back
      expect(secs(net.asks), String(status)).toEqual([0, 900, 904]);
      expect(r.state(), String(status)).toEqual({ id: "finnhub", state: "ok", lastOkAt: iso(NOW + 904 * SEC) });
    }

    // on a share: the guard pauses the host after a redirect or a 429, so general news waits too
    const start = Date.now();
    const share = [301, 429].map((status) => {
      const net = fakeNet();
      let first = true;
      net.answer = (a) => {
        if (a.symbol !== "NVDA" || !first) return json([]);
        first = false;
        return reply(status);
      };
      return { net, r: run(net, { followed: () => ["NVDA"] }), status };
    });
    await vi.advanceTimersByTimeAsync(4 * SEC);
    for (const { r, status } of share) {
      expect(r.state(), String(status)).toEqual({ id: "finnhub", state: "unavailable", reason: `paused for 15 minutes after HTTP ${status}`, lastOkAt: iso(start) });
    }
    await vi.advanceTimersByTimeAsync(15 * MIN + 4 * SEC);
    for (const { net, r, status } of share) {
      expect(net.asks.map((a) => [(a.at - start) / SEC, a.symbol]), String(status)).toEqual([[0, null], [4, "NVDA"], [904, null], [908, "NVDA"]]);
      expect(r.state(), String(status)).toEqual({ id: "finnhub", state: "ok", lastOkAt: iso(start + 908 * SEC) });
    }
  });

  it("five general reads in a row that do not end ok slow the reader to one ask a quarter of an hour, until one ends ok", async () => {
    const net = fakeNet();
    let general = 0;
    net.answer = (a) => (a.general && general++ < 6 ? reply(503) : json([]));
    const r = run(net, { followed: () => ["NVDA"] });
    // the shares are read meanwhile, and their reads ok do not end the count: the word follows general news
    await vi.advanceTimersByTimeAsync(236 * SEC);
    expect(secs(net.generalAsks())).toEqual([0, 60, 120, 180]);
    expect(secs(net.of("NVDA"))).toEqual([4, 184]);
    const since = { lastOkAt: iso(NOW + 184 * SEC) };
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: "HTTP 503", ...since });
    // the fifth slows it, and it says so; nothing at all is asked for a quarter of an hour
    await vi.advanceTimersByTimeAsync(4 * SEC);
    const slowed = { id: "finnhub", state: "unavailable", reason: "HTTP 503; asking once every 15 minutes", ...since };
    expect(r.state()).toEqual(slowed);
    await vi.advanceTimersByTimeAsync(15 * MIN - 1);
    expect(secs(net.asks).at(-1)).toBe(240);
    expect(r.state()).toEqual(slowed);
    // asked once at the quarter's end: not ok again, another quarter
    await vi.advanceTimersByTimeAsync(1);
    expect(secs(net.generalAsks())).toEqual([0, 60, 120, 180, 240, 1140]);
    expect(r.state()).toEqual(slowed);
    await vi.advanceTimersByTimeAsync(15 * MIN);
    expect(secs(net.generalAsks())).toEqual([0, 60, 120, 180, 240, 1140, 2040]);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: iso(NOW + 2040 * SEC) });
    // then the pace is back
    await vi.advanceTimersByTimeAsync(4 * SEC);
    expect(secs(net.of("NVDA"))).toEqual([4, 184, 2044]);
  });

  it("the other ends of a read: a status, a network error, too large, articles none of which reads; lastOkAt stays across failures", async () => {
    const net = fakeNet();
    net.answer = (_a, n) => {
      if (n === 0) return json([art(1)]);
      if (n === 1) return reply(503, "busy");
      if (n === 2 || n === 3) throw new TypeError("fetch failed");
      if (n === 4) throw new Error("too-large");
      if (n === 5) return json([art(2, MIN, { id: -1 }), art(3, MIN, { headline: "" })]);
      return json([]);
    };
    const r = run(net);
    const since = { lastOkAt: iso(NOW) };
    await vi.advanceTimersByTimeAsync(0);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", ...since });
    await vi.advanceTimersByTimeAsync(MIN);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: FLASH_WORDS.status(503), ...since });
    // a network error is asked once more, as a timeout is
    await vi.advanceTimersByTimeAsync(MIN);
    expect(secs(net.asks)).toEqual([0, 60, 120, 120]);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: FLASH_WORDS.unreachable, ...since });
    await vi.advanceTimersByTimeAsync(MIN);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: FLASH_WORDS.tooLarge, ...since });
    // a list of articles none of which reads is no answer: unreadable, not ok
    await vi.advanceTimersByTimeAsync(MIN);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: FLASH_WORDS.unreadable, ...since });
    await vi.advanceTimersByTimeAsync(MIN);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: iso(NOW + 5 * MIN) });
    expect(r.sunk.map((b) => b.length)).toEqual([1, 0]);
  });

  it("the state is ok only once the sink has taken the items, and the next general asks after none it did not take", async () => {
    const net = fakeNet();
    let id = 500;
    net.answer = (a) => (a.general ? json([art(id++)]) : json([]));
    const reader = finnhubReader({ key: KEY, http: net.http, pace: async () => undefined, clock: () => Date.now() });
    started.push(reader);
    const during: string[] = [];
    let full = true;
    reader.start(() => {
      during.push(reader.state().state);
      if (full) throw new Error("full");
    }, () => []);
    await vi.advanceTimersByTimeAsync(0);
    expect(during).toEqual(["unavailable"]);
    expect(reader.state()).toEqual({ id: "finnhub", state: "unavailable", reason: "not read yet" });
    full = false;
    await vi.advanceTimersByTimeAsync(MIN);
    expect(reader.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: iso(NOW + MIN) });
    await vi.advanceTimersByTimeAsync(MIN);
    // 500 was not taken: the second general asked from the start; 501 was, and the third asks after it
    expect(net.generalAsks().map((a) => a.minId)).toEqual([null, null, "501"]);
  });

  it("one ask out at a time", async () => {
    const net = fakeNet();
    net.answer = () => new Promise<CnReply>(() => {});
    const r = run(net, { followed: () => ["NVDA", "INTC"] });
    await vi.advanceTimersByTimeAsync(3 * MIN);
    expect(net.asks).toHaveLength(1);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: "not read yet" });
  });

  it("stop ends the asking; an ask ending after stop hands nothing on; the hold, minId and the last asks stay", async () => {
    const net = fakeNet();
    let release: ((r: CnReply) => void) | undefined;
    net.answer = (a, n) => (n === 0 ? new Promise<CnReply>((go) => (release = go)) : json([art(10 + n)]));
    const r = run(net);
    await vi.advanceTimersByTimeAsync(0);
    expect(net.asks).toHaveLength(1);
    r.reader.stop();
    expect(vi.getTimerCount()).toBe(0);
    release!(json([art(9)]));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.sunk).toEqual([]);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: "not read yet" });

    // started 32 s on: general was asked at 0, so not before 60 s; then from the start, the answer at 0 not taken
    await vi.advanceTimersByTimeAsync(32 * SEC);
    r.start();
    await vi.advanceTimersByTimeAsync(28 * SEC - 1);
    expect(net.asks).toHaveLength(1);
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: "not read yet" });
    await vi.advanceTimersByTimeAsync(1);
    expect(net.generalAsks().map((a) => [(a.at - NOW) / SEC, a.minId])).toEqual([[0, null], [60, null]]);
    expect(r.state()).toEqual({ id: "finnhub", state: "ok", lastOkAt: iso(NOW + MIN) });

    // stopped and started again: the next general asks after the id it took
    r.reader.stop();
    await vi.advanceTimersByTimeAsync(20 * SEC);
    r.start();
    expect(r.state()).toEqual({ id: "finnhub", state: "unavailable", reason: "not read yet", lastOkAt: iso(NOW + MIN) });
    await vi.advanceTimersByTimeAsync(40 * SEC);
    expect(net.generalAsks().map((a) => [(a.at - NOW) / SEC, a.minId])).toEqual([[0, null], [60, null], [120, "11"]]);
    r.reader.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("the key placed as said, and nowhere a reader sees", async () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "info")];
    for (const key of [KEY, ODD_KEY]) {
      const forms = [key, encodeURIComponent(key)];
      const net = fakeNet();
      net.answer = (a, n) => {
        if (n === 0) {
          return json([
            art(1, MIN, { url: `https://www.reuters.com/a?token=${encodeURIComponent(key)}` }),
            art(2, MIN, { headline: `the key ${key} in a headline` }),
            art(3, MIN, { summary: `the key ${encodeURIComponent(key)} in a summary` }),
            // a source holding the key as written (the outlet keeps only some of ODD_KEY's characters)
            ...(key === KEY ? [art(4, MIN, { source: key })] : []),
            art(5),
          ]);
        }
        // an error whose words hold the key: never said
        if (a.symbol === "NVDA") throw new Error(`timeout at ${a.url} with ${key}`);
        if (a.symbol === "INTC") return reply(500, key);
        return reply(401, `{"error":"${key} is not a key"}`);
      };
      const r = run(net, { key, followed: () => ["NVDA", "INTC", "AMD"] });
      const states: unknown[] = [r.state()];
      for (let t = 0; t < 4; t++) {
        await vi.advanceTimersByTimeAsync(t === 0 ? 0 : 4 * SEC);
        states.push(r.state());
      }
      // the shares' failures are theirs, said in counts and the reader's own words; the 401 on AMD refuses the key
      expect(states.map((s) => (s as { state: string }).state), key).toEqual(["unavailable", "ok", "ok", "ok", "refused"]);
      expect((states[2] as { reason: string }).reason).toBe(`1 of 1 symbols not read: ${FLASH_WORDS.unreachable}`);
      expect((states[3] as { reason: string }).reason).toBe(`2 of 2 symbols not read: ${FLASH_WORDS.status(500)}`);
      for (const a of net.asks) {
        expect(a.headers?.[FINNHUB_KEY_HEADER], key).toBe(key);
        for (const f of forms) expect(a.url, key).not.toContain(f);
        expect(a.url, key).not.toContain("token");
      }
      // the link holding the key is no link; the item whose words hold it is not handed on
      expect(r.sunk, key).toHaveLength(1);
      expect(r.sunk[0]!.map((i) => [i.id, i.url]), key).toEqual([["finnhub:1", null], ["finnhub:5", FH.url]]);
      const seen = JSON.stringify([states, r.sunk]);
      for (const f of forms) expect(seen, key).not.toContain(f);
      r.reader.stop();
    }
    // a reader never logs
    for (const spy of logs) expect(spy).not.toHaveBeenCalled();
  });
});

describe("the answers built from Finnhub's SDK's fields", () => {
  const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`../fixtures/news/${name}`, import.meta.url), "utf8"));

  it("the built fixtures read", () => {
    const general = fixture("finnhub-general.json") as unknown[];
    const items = parseFinnhub(general);
    expect(items).not.toBeNull();
    expect(items!.length).toBeGreaterThan(0);
    // every article reads, newest first
    expect(items).toHaveLength(general.length);
    for (const it of items!) expect(it.id.startsWith("finnhub:"), it.id).toBe(true);
    const times = items!.map((i) => Date.parse(i.time));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    // the bus takes each as it is, on the day they were written
    for (const it of items!) expect(normalizeItem(it, "finnhub", Date.parse("2026-12-05T15:00:00Z")), it.id).toEqual(it);

    const company = fixture("finnhub-company.json") as unknown[];
    const nvda = parseFinnhub(company, "NVDA");
    expect(nvda!.length).toBeGreaterThan(0);
    expect(nvda).toHaveLength(company.length);
    for (const it of nvda!) expect(it.symbols, it.id).toContain("NVDA");
    for (const it of nvda!) expect(it.id.startsWith("finnhub:c"), it.id).toBe(true);
  });
});
