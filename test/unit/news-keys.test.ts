/** THE NEWS KEYS (live/news-keys.ts): the three names read from the Market's environment, trimmed, and nothing malformed; the start line
 * that says which keys are set and never a value; the keyed hosts' guard (its hosts, https, GETs only, a pause after 429); the New York
 * date; the credential hold, until the next New York date; an item carrying a key; and the two keyed lanes. Every key here is made up, and
 * none of them appears in what the module says or throws; the module prints nothing. Nothing leaves the process: the network and the
 * clock are fakes. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { CnHttp } from "../../src/live/cn-http.ts";
import { HOST_LIMITS } from "../../src/live/history.ts";
import { PAUSE_MS } from "../../src/live/local-http.ts";
import type { BusItemIn } from "../../src/live/news-bus.ts";
import {
  credentialHold,
  etDay,
  KEYED_WORDS,
  keyedHosts,
  NEWS_ENV_FILE,
  NEWS_KEY_NAMES,
  newsKeys,
  newsKeysLine,
  withoutKeys,
} from "../../src/live/news-keys.ts";

/** the made-up keys: none of them may be said or thrown */
const KEY_ID = "alpaca-key-fixture";
const SECRET = "alpaca-secret-fixture";
const FINNHUB = "finnhub-key-fixture";
const PK = "PKTESTFIXTURE01";
const VALUES = [KEY_ID, SECRET, FINNHUB, PK];
const ALL = { NEWS_ALPACA_KEY_ID: KEY_ID, NEWS_ALPACA_SECRET_KEY: SECRET, NEWS_FINNHUB_KEY: FINNHUB };
const TAB = String.fromCodePoint(9);
const NUL = String.fromCodePoint(0);
const at = (iso: string) => Date.parse(iso);

const NOT_SET_ALPACA = "Benzinga (Alpaca) not set (NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in ../.env.news)";
const NOT_SET_FINNHUB = "Finnhub not set (NEWS_FINNHUB_KEY in ../.env.news)";

/** a network that keeps every URL it is sent and answers each with `status` */
function fakeNet(status: number) {
  const asks: string[] = [];
  const http: CnHttp = async (url) => {
    asks.push(url);
    return { status, bytes: new Uint8Array() };
  };
  return { http, asks };
}
const INIT = { timeoutMs: 8_000, maxBytes: 65_536 };

const item = (over: Partial<BusItemIn> = {}): BusItemIn => ({
  id: "finnhub:1",
  source: "finnhub",
  outlet: "Finnhub/Reuters",
  time: "2026-12-05T15:00:00.000Z",
  title: "A headline",
  summary: "A summary of the story",
  url: "https://www.reuters.com/markets/a-story",
  symbols: ["AAPL"],
  lang: "en",
  importance: null,
  ...over,
});

let printed: MockInstance[] = [];
beforeEach(() => {
  printed = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  // the module never prints: the server prints its start line, the bus its changes
  for (const p of printed) expect(p).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe("the news keys", () => {
  it("reads the three names, trimmed, and nothing malformed", () => {
    expect(NEWS_ENV_FILE).toBe(".env.news");
    expect(NEWS_KEY_NAMES).toEqual(["NEWS_ALPACA_KEY_ID", "NEWS_ALPACA_SECRET_KEY", "NEWS_FINNHUB_KEY"]);
    expect(newsKeys({ NEWS_ALPACA_KEY_ID: ` ${PK} \r\n`, NEWS_ALPACA_SECRET_KEY: SECRET, NEWS_FINNHUB_KEY: FINNHUB })).toStrictEqual({
      alpaca: { keyId: PK, secret: SECRET },
      finnhub: FINNHUB,
    });
    // Alpaca's pair only whole: the key id alone, or with a malformed secret, is no key
    expect(newsKeys({ NEWS_ALPACA_KEY_ID: PK })).toStrictEqual({});
    expect(newsKeys({ NEWS_ALPACA_SECRET_KEY: SECRET })).toStrictEqual({});
    expect(newsKeys({ NEWS_ALPACA_KEY_ID: PK, NEWS_ALPACA_SECRET_KEY: "two words here" })).toStrictEqual({});
    for (const bad of ["abc def ghi", "", "   ", "short", "k".repeat(201), `finnhub${TAB}key-fixture`, `finnhub${NUL}key-fixture`, "finnhub\nkey-fixture"])
      expect(newsKeys({ NEWS_FINNHUB_KEY: bad }), JSON.stringify(bad)).toStrictEqual({});
    // eight and two hundred characters are taken, seven is not; a trailing CR or newline is trimmed
    expect(newsKeys({ NEWS_FINNHUB_KEY: "k".repeat(8) })).toStrictEqual({ finnhub: "k".repeat(8) });
    expect(newsKeys({ NEWS_FINNHUB_KEY: "k".repeat(200) })).toStrictEqual({ finnhub: "k".repeat(200) });
    expect(newsKeys({ NEWS_FINNHUB_KEY: "k".repeat(7) })).toStrictEqual({});
    expect(newsKeys({ NEWS_FINNHUB_KEY: `${FINNHUB}\r\n` })).toStrictEqual({ finnhub: FINNHUB });
    // no other name is read
    expect(newsKeys({ FINNHUB_KEY: FINNHUB, ALPACA_KEY_ID: KEY_ID, ALPACA_SECRET_KEY: SECRET, news_finnhub_key: FINNHUB })).toStrictEqual({});
  });

  it("the start line names which keys are set, never a value", () => {
    expect(newsKeysLine({})).toBe(
      "news keys: Benzinga (Alpaca) not set (NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in ../.env.news) · Finnhub not set (NEWS_FINNHUB_KEY in ../.env.news)",
    );
    const set = newsKeysLine(newsKeys(ALL));
    expect(set).toBe("news keys: Benzinga (Alpaca) set · Finnhub set");
    expect(newsKeysLine(newsKeys({ NEWS_FINNHUB_KEY: FINNHUB }))).toBe(`news keys: ${NOT_SET_ALPACA} · Finnhub set`);
    expect(newsKeysLine(newsKeys({ NEWS_ALPACA_KEY_ID: PK, NEWS_ALPACA_SECRET_KEY: SECRET }))).toBe(`news keys: Benzinga (Alpaca) set · ${NOT_SET_FINNHUB}`);
    for (const line of [set, newsKeysLine(newsKeys({ ...ALL, NEWS_ALPACA_KEY_ID: PK }))]) for (const v of VALUES) expect(line).not.toContain(v);
  });

  it("the Market says its keys at its start, after the 问财 line", () => {
    const src = readFileSync(new URL("../../src/server.ts", import.meta.url), "utf8");
    const said = src.indexOf("console.log(newsKeysLine(newsKeys(process.env)));");
    expect(said).toBeGreaterThan(src.indexOf("console.log(`问财: "));
    expect(said).toBeLessThan(src.indexOf("console.log(`AKShare: "));
    expect(src.indexOf("console.log(`问财: ")).toBeGreaterThan(0);
  });

  it("the keyed guard: its hosts, https, GETs only, a pause after 429", async () => {
    let now = at("2026-12-05T15:00:00Z");
    const net = fakeNet(429);
    const guard = keyedHosts(net.http, ["data.alpaca.markets"], { clock: () => now });
    for (const url of [
      "https://evil.example/x",
      "http://data.alpaca.markets/",
      "https://data.alpaca.markets:8443/",
      "https://u@data.alpaca.markets/",
      `https://evil.example/x?token=${FINNHUB}`,
      `https://${KEY_ID}:${SECRET}@data.alpaca.markets/`,
      "not a url",
    ]) {
      const thrown = await guard(url, INIT).then(
        () => null,
        (e: unknown) => e,
      );
      expect(thrown, url).toBeInstanceOf(Error);
      for (const v of VALUES) expect((thrown as Error).message, url).not.toContain(v);
    }
    const url = "https://data.alpaca.markets/v1beta1/news";
    // a GET only: a body throws, and nothing is sent
    await expect(guard(url, { ...INIT, body: "{}" })).rejects.toThrow(/GET only/);
    expect(net.asks).toEqual([]);
    // the 429 is handed back as it came; then the host is paused PAUSE_MS, an ask of it rejected "paused" with nothing sent
    expect((await guard(url, { ...INIT, headers: { "x-test": "1" } })).status).toBe(429);
    expect(net.asks).toEqual([url]);
    await expect(guard(url, INIT)).rejects.toThrow("paused");
    now += PAUSE_MS - 1;
    await expect(guard(url, INIT)).rejects.toThrow("paused");
    expect(net.asks).toEqual([url]);
    now += 1;
    expect((await guard(url, INIT)).status).toBe(429);
    expect(net.asks).toEqual([url, url]);
  });

  it("the guard hands a listed host's GET through, its headers as given", async () => {
    const seen: Array<Record<string, string> | undefined> = [];
    const http: CnHttp = async (_url, init) => {
      seen.push(init.headers);
      return { status: 200, bytes: new Uint8Array() };
    };
    const guard = keyedHosts(http, ["api.finnhub.io"]);
    expect((await guard("https://api.finnhub.io/api/v1/news?category=general", { ...INIT, headers: { "x-finnhub-token": FINNHUB } })).status).toBe(200);
    expect(seen).toEqual([{ "x-finnhub-token": FINNHUB }]);
  });

  it("the New York date", () => {
    expect(etDay(at("2026-12-05T04:59:00Z"))).toBe("2026-12-04");
    expect(etDay(at("2026-12-05T05:00:00Z"))).toBe("2026-12-05");
    // around both changes of the clock in 2026: midnight in New York is 05:00Z in winter, 04:00Z in summer
    expect(etDay(at("2026-03-08T04:59:00Z"))).toBe("2026-03-07");
    expect(etDay(at("2026-03-08T05:00:00Z"))).toBe("2026-03-08");
    expect(etDay(at("2026-11-01T03:59:00Z"))).toBe("2026-10-31");
    expect(etDay(at("2026-11-01T04:00:00Z"))).toBe("2026-11-01");
  });

  it("a refusal holds until the next New York date", () => {
    let now = at("2026-12-05T04:58:00Z");
    const hold = credentialHold("Alpaca", () => now);
    expect(hold.held()).toBe(false);
    expect(hold.reason()).toBeUndefined();
    hold.refuse("HTTP 401");
    expect(hold.held()).toBe(true);
    expect(hold.reason()).toBe("Alpaca refused the keys in .env.news (HTTP 401); asked again on the next New York day or at a restart");
    now = at("2026-12-05T04:59:59Z");
    expect(hold.held()).toBe(true);
    now = at("2026-12-05T05:00:00Z");
    // the reason goes with the hold, whichever is asked first
    expect(hold.reason()).toBeUndefined();
    expect(hold.held()).toBe(false);
    // refused again later that day: held to the next midnight in New York, not 24 hours
    now = at("2026-12-05T15:00:00Z");
    hold.refuse("HTTP 403");
    expect(hold.reason()).toBe(KEYED_WORDS.refused("Alpaca", "HTTP 403"));
    now = at("2026-12-06T04:59:59Z");
    expect(hold.held()).toBe(true);
    now = at("2026-12-06T05:00:00Z");
    expect(hold.held()).toBe(false);
  });

  it("Finnhub's refusal names its one key", () => {
    expect(KEYED_WORDS.refused("Finnhub", "HTTP 401")).toBe("Finnhub refused the key in .env.news (HTTP 401); asked again on the next New York day or at a restart");
    const now = at("2026-12-05T15:00:00Z");
    const hold = credentialHold("Finnhub", () => now);
    hold.refuse("HTTP 403");
    expect(hold.reason()).toBe("Finnhub refused the key in .env.news (HTTP 403); asked again on the next New York day or at a restart");
  });

  it("an item carrying a key loses its link, or is dropped", () => {
    const linked = item({ url: `https://finnhub.io/api/news?id=1&token=${FINNHUB}` });
    const titled = item({ id: "finnhub:2", title: `A headline ${FINNHUB}` });
    const summarised = item({ id: "finnhub:3", summary: `the link was https://finnhub.io/api/news?token=${FINNHUB}` });
    const named = item({ id: `finnhub:${FINNHUB}` });
    const clean = item({ id: "finnhub:5" });
    const before = JSON.stringify([linked, titled, summarised, named, clean]);
    const out = withoutKeys([linked, titled, summarised, named, clean], [FINNHUB]);
    expect(out).toEqual([{ ...linked, url: null }, clean]);
    expect(out[1]).toEqual(item({ id: "finnhub:5" }));
    expect(JSON.stringify(out)).not.toContain(FINNHUB);
    // the items handed in are not changed
    expect(JSON.stringify([linked, titled, summarised, named, clean])).toBe(before);
    // a key written into a link as a query encodes it: that form is a key too
    const odd = "finnhub+key&fixture";
    expect(withoutKeys([item({ url: `https://finnhub.io/api/news?id=1&token=${encodeURIComponent(odd)}` })], [odd])).toEqual([item({ url: null })]);
    // Alpaca's two keys alike; an empty secret takes nothing away
    expect(withoutKeys([item({ url: `https://data.alpaca.markets/x?k=${KEY_ID}` }), item({ title: SECRET })], [KEY_ID, SECRET])).toEqual([item({ url: null })]);
    expect(withoutKeys([clean], [""])).toEqual([clean]);
    expect(withoutKeys([clean], [])).toEqual([clean]);
  });

  it("the keyed lanes", () => {
    expect(HOST_LIMITS["alpaca-news"]).toEqual({ max: 10, perMs: 60_000 });
    expect(HOST_LIMITS.finnhub).toEqual({ max: 30, perMs: 60_000 });
  });
});
