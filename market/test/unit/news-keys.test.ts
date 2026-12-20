/** THE NEWS KEYS (live/news-keys.ts): the three names read from the Market's environment, trimmed, and nothing malformed; the start line
 * that says which keys are set, which are set but not usable and why, and never a value; the keyed hosts' guard (its hosts, https, GETs
 * only, a pause after a 403, a 429 or a redirect, whose location is not handed on); the New York date; the credential hold, until the next
 * New York date, its reason built from the status alone; an item carrying a key; and the two keyed lanes. Every key here is made up, and
 * none of them appears in what the module says or throws; the module prints nothing. Nothing leaves the process: the network and the
 * clock are fakes. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";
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
  newsOffReasons,
  withoutKeys,
  type KeyRefusal,
} from "../../src/live/news-keys.ts";

/** the made-up keys: none of them may be said or thrown */
const KEY_ID = "alpaca-key-fixture";
const SECRET = "alpaca-secret-fixture";
const FINNHUB = "finnhub-key-fixture";
const PK = "PKTESTFIXTURE01";
/** made-up values a key is refused for: too short, a space inside, a quote inside */
const SHORT = "abc1234";
const SPACED = "finnhub key-fixture";
const QUOTED = `alpaca"secret-fixture`;
const VALUES = [KEY_ID, SECRET, FINNHUB, PK, SHORT, SPACED, QUOTED];
const ALL = { NEWS_ALPACA_KEY_ID: KEY_ID, NEWS_ALPACA_SECRET_KEY: SECRET, NEWS_FINNHUB_KEY: FINNHUB };
const ch = (codePoint: number) => String.fromCodePoint(codePoint);
const at = (iso: string) => Date.parse(iso);

const NOT_SET_ALPACA = "Benzinga (Alpaca) not set (NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in ../.env.news)";
const NOT_SET_FINNHUB = "Finnhub not set (NEWS_FINNHUB_KEY in ../.env.news)";
const GUARD_ONLY = "a keyed news reader asks its own hosts only, over https, at the default port, with no user";

/** a network that keeps every URL it is sent and answers each with `reply` */
function fakeNet(reply: CnReply) {
  const asks: string[] = [];
  const http: CnHttp = async (url) => {
    asks.push(url);
    return reply;
  };
  return { http, asks };
}
const status = (n: number, extra: Partial<CnReply> = {}): CnReply => ({ status: n, bytes: new Uint8Array(), ...extra });
const INIT = { timeoutMs: 8_000, maxBytes: 65_536 };
const thrownBy = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => null,
    (e: unknown) => e,
  );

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
  try {
    // the module never prints: the server prints its start line, the bus its changes
    for (const p of printed) expect(p).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});

describe("the news keys", () => {
  it("reads the three names, trimmed, and nothing malformed", () => {
    expect(NEWS_ENV_FILE).toBe(".env.news");
    expect(NEWS_KEY_NAMES).toEqual(["NEWS_ALPACA_KEY_ID", "NEWS_ALPACA_SECRET_KEY", "NEWS_FINNHUB_KEY"]);
    expect(newsKeys({ NEWS_ALPACA_KEY_ID: ` ${PK} \r\n`, NEWS_ALPACA_SECRET_KEY: SECRET, NEWS_FINNHUB_KEY: FINNHUB })).toStrictEqual({
      alpaca: { keyId: PK, secret: SECRET },
      finnhub: FINNHUB,
    });
    expect(newsKeys({})).toStrictEqual({});
    // Alpaca's pair only whole: a half set alone names the other half
    expect(newsKeys({ NEWS_ALPACA_KEY_ID: PK })).toStrictEqual({ rejected: [{ name: "NEWS_ALPACA_SECRET_KEY", fault: "pair" }] });
    expect(newsKeys({ NEWS_ALPACA_SECRET_KEY: SECRET })).toStrictEqual({ rejected: [{ name: "NEWS_ALPACA_KEY_ID", fault: "pair" }] });
    expect(newsKeys({ NEWS_ALPACA_KEY_ID: PK, NEWS_ALPACA_SECRET_KEY: "two words here" })).toStrictEqual({
      rejected: [{ name: "NEWS_ALPACA_SECRET_KEY", fault: "characters" }],
    });
    expect(newsKeys({ NEWS_ALPACA_KEY_ID: SHORT, NEWS_ALPACA_SECRET_KEY: QUOTED, NEWS_FINNHUB_KEY: FINNHUB })).toStrictEqual({
      finnhub: FINNHUB,
      rejected: [
        { name: "NEWS_ALPACA_KEY_ID", fault: "length" },
        { name: "NEWS_ALPACA_SECRET_KEY", fault: "characters" },
      ],
    });
    expect(newsKeys({ NEWS_ALPACA_KEY_ID: SHORT })).toStrictEqual({
      rejected: [
        { name: "NEWS_ALPACA_KEY_ID", fault: "length" },
        { name: "NEWS_ALPACA_SECRET_KEY", fault: "pair" },
      ],
    });
    // blank is not set; too short or too long is a length; anything inside but printable ASCII without a quote is a character
    for (const blank of ["", "   ", "\r\n"]) expect(newsKeys({ NEWS_FINNHUB_KEY: blank }), JSON.stringify(blank)).toStrictEqual({});
    for (const bad of ["short", SHORT, "k".repeat(201)])
      expect(newsKeys({ NEWS_FINNHUB_KEY: bad }), bad.slice(0, 10)).toStrictEqual({ rejected: [{ name: "NEWS_FINNHUB_KEY", fault: "length" }] });
    for (const inside of [" ", ch(9), ch(0), "\n", ch(0x7f), ch(0xa0), ch(0xe9), ch(0x2014), ch(0x1f600), '"', "'", "`"])
      expect(newsKeys({ NEWS_FINNHUB_KEY: `finnhub${inside}key-fixture` }), `U+${inside.codePointAt(0)!.toString(16)}`).toStrictEqual({
        rejected: [{ name: "NEWS_FINNHUB_KEY", fault: "characters" }],
      });
    // every printable ASCII character but the three quotes is a key's
    const printable = Array.from({ length: 0x7e - 0x21 + 1 }, (_, i) => ch(0x21 + i))
      .filter((c) => c !== '"' && c !== "'" && c !== "`")
      .join("");
    expect(newsKeys({ NEWS_FINNHUB_KEY: printable })).toStrictEqual({ finnhub: printable });
    // eight and two hundred characters are taken, seven is not; a trailing CR or newline is trimmed
    expect(newsKeys({ NEWS_FINNHUB_KEY: "k".repeat(8) })).toStrictEqual({ finnhub: "k".repeat(8) });
    expect(newsKeys({ NEWS_FINNHUB_KEY: "k".repeat(200) })).toStrictEqual({ finnhub: "k".repeat(200) });
    expect(newsKeys({ NEWS_FINNHUB_KEY: `${FINNHUB}\r\n` })).toStrictEqual({ finnhub: FINNHUB });
    // no other name is read
    expect(newsKeys({ FINNHUB_KEY: FINNHUB, ALPACA_KEY_ID: KEY_ID, ALPACA_SECRET_KEY: SECRET, news_finnhub_key: FINNHUB })).toStrictEqual({});
    // and what is rejected carries names and faults, never a value
    expect(JSON.stringify(newsKeys({ NEWS_ALPACA_KEY_ID: SHORT, NEWS_ALPACA_SECRET_KEY: QUOTED, NEWS_FINNHUB_KEY: SPACED }))).not.toMatch(
      /abc1234|alpaca"|finnhub key/,
    );
  });

  it("the start line names which keys are set, never a value", () => {
    expect(newsKeysLine({})).toBe(
      "news keys: Benzinga (Alpaca) not set (NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in ../.env.news) · Finnhub not set (NEWS_FINNHUB_KEY in ../.env.news)",
    );
    expect(newsKeysLine(newsKeys({}))).toBe(newsKeysLine({}));
    const lines = [
      newsKeysLine(newsKeys(ALL)),
      newsKeysLine(newsKeys({ NEWS_FINNHUB_KEY: FINNHUB })),
      newsKeysLine(newsKeys({ NEWS_ALPACA_KEY_ID: PK, NEWS_ALPACA_SECRET_KEY: SECRET })),
    ];
    expect(lines).toEqual([
      "news keys: Benzinga (Alpaca) set · Finnhub set",
      `news keys: ${NOT_SET_ALPACA} · Finnhub set`,
      `news keys: Benzinga (Alpaca) set · ${NOT_SET_FINNHUB}`,
    ]);
    for (const line of lines) for (const v of VALUES) expect(line).not.toContain(v);
  });

  it("the start line says a key set but not usable, and why, never its value", () => {
    const rejected = [
      newsKeysLine(newsKeys({ ...ALL, NEWS_FINNHUB_KEY: SHORT })),
      newsKeysLine(newsKeys({ NEWS_FINNHUB_KEY: SPACED })),
      newsKeysLine(newsKeys({ NEWS_ALPACA_KEY_ID: KEY_ID, NEWS_FINNHUB_KEY: FINNHUB })),
      newsKeysLine(newsKeys({ NEWS_ALPACA_SECRET_KEY: SECRET })),
      newsKeysLine(newsKeys({ NEWS_ALPACA_KEY_ID: SHORT, NEWS_ALPACA_SECRET_KEY: QUOTED })),
    ];
    expect(rejected).toEqual([
      "news keys: Benzinga (Alpaca) set · Finnhub set but not usable (NEWS_FINNHUB_KEY in ../.env.news: not a key: under 8 or over 200 characters)",
      `news keys: ${NOT_SET_ALPACA} · Finnhub set but not usable (NEWS_FINNHUB_KEY in ../.env.news: not a key: it holds a space, a quote or a character outside printable ASCII)`,
      "news keys: Benzinga (Alpaca) set but not usable (NEWS_ALPACA_SECRET_KEY in ../.env.news: not set, and the pair is used only whole) · Finnhub set",
      `news keys: Benzinga (Alpaca) set but not usable (NEWS_ALPACA_KEY_ID in ../.env.news: not set, and the pair is used only whole) · ${NOT_SET_FINNHUB}`,
      "news keys: Benzinga (Alpaca) set but not usable (NEWS_ALPACA_KEY_ID in ../.env.news: not a key: under 8 or over 200 characters; " +
        `NEWS_ALPACA_SECRET_KEY in ../.env.news: not a key: it holds a space, a quote or a character outside printable ASCII) · ${NOT_SET_FINNHUB}`,
    ]);
    for (const line of rejected) for (const v of VALUES) expect(line).not.toContain(v);
  });

  it("a name read with a byte-order mark glued to it (a .env.news saved with one) is set but not usable, said in fixed words", () => {
    // node reads a file that begins with the mark (U+FEFF) as it is: its first name arrives with the mark before it, and is not that name
    const BOM = ch(0xfeff);
    const first = newsKeys({ [`${BOM}NEWS_ALPACA_KEY_ID`]: KEY_ID, NEWS_ALPACA_SECRET_KEY: SECRET, NEWS_FINNHUB_KEY: FINNHUB });
    expect(first).toStrictEqual({ finnhub: FINNHUB, rejected: [{ name: "NEWS_ALPACA_KEY_ID", fault: "bom" }] });
    expect(newsKeysLine(first)).toBe(
      "news keys: Benzinga (Alpaca) set but not usable (NEWS_ALPACA_KEY_ID in ../.env.news: the file begins with a byte-order mark: save it as UTF-8 without one) · Finnhub set",
    );
    expect(newsKeys({ [`${BOM}NEWS_FINNHUB_KEY`]: FINNHUB })).toStrictEqual({ rejected: [{ name: "NEWS_FINNHUB_KEY", fault: "bom" }] });
    // the mark is said before any fault of the value; a blank value under it is not set; the name itself, set, wins
    expect(newsKeys({ [`${BOM}NEWS_FINNHUB_KEY`]: SPACED })).toStrictEqual({ rejected: [{ name: "NEWS_FINNHUB_KEY", fault: "bom" }] });
    expect(newsKeys({ [`${BOM}NEWS_FINNHUB_KEY`]: "  " })).toStrictEqual({});
    expect(newsKeys({ [`${BOM}NEWS_FINNHUB_KEY`]: SHORT, NEWS_FINNHUB_KEY: FINNHUB })).toStrictEqual({ finnhub: FINNHUB });
    for (const v of VALUES) expect(newsKeysLine(first)).not.toContain(v);
  });

  it("the bus's reason for a keyed source whose key is set but not usable: the names and their faults, never a value", () => {
    expect(newsOffReasons(newsKeys({}))).toStrictEqual({});
    expect(newsOffReasons(newsKeys(ALL))).toStrictEqual({});
    const reasons = [
      newsOffReasons(newsKeys({ NEWS_FINNHUB_KEY: SHORT })),
      newsOffReasons(newsKeys({ NEWS_FINNHUB_KEY: SPACED, NEWS_ALPACA_KEY_ID: KEY_ID })),
      newsOffReasons(newsKeys({ NEWS_ALPACA_KEY_ID: SHORT, NEWS_ALPACA_SECRET_KEY: QUOTED, NEWS_FINNHUB_KEY: FINNHUB })),
      newsOffReasons(newsKeys({ [`${ch(0xfeff)}NEWS_ALPACA_SECRET_KEY`]: SECRET, NEWS_ALPACA_KEY_ID: KEY_ID })),
    ];
    expect(reasons).toStrictEqual([
      { finnhub: "set but not usable in .env.news: NEWS_FINNHUB_KEY is under 8 or over 200 characters" },
      {
        benzinga: "set but not usable in .env.news: NEWS_ALPACA_SECRET_KEY is not set, and the pair is used only whole",
        finnhub: "set but not usable in .env.news: NEWS_FINNHUB_KEY holds a space, a quote or a character outside printable ASCII",
      },
      {
        benzinga:
          "set but not usable in .env.news: NEWS_ALPACA_KEY_ID is under 8 or over 200 characters; NEWS_ALPACA_SECRET_KEY holds a space, a quote or a character outside printable ASCII",
      },
      { benzinga: "set but not usable in .env.news: NEWS_ALPACA_SECRET_KEY is lost to a byte-order mark: save as UTF-8 without one" },
    ]);
    for (const r of reasons) for (const v of VALUES) expect(JSON.stringify(r)).not.toContain(v);
    // two faults of a pair fit a reason's 200 characters, whichever two
    const faults = ["length", "characters", "pair", "bom"] as const;
    for (const a of faults)
      for (const b of faults) {
        const said = newsOffReasons({ rejected: [{ name: "NEWS_ALPACA_KEY_ID", fault: a }, { name: "NEWS_ALPACA_SECRET_KEY", fault: b }] }).benzinga!;
        expect(said.length, `${a} ${b}`).toBeLessThanOrEqual(200);
      }
  });

  it("the Market says its keys at its start, after the China line (问财 and iFinD's)", () => {
    // server.ts's startLines, which its main prints in order (news-keyed-core.test.ts pins the lines themselves)
    const src = readFileSync(new URL("../../src/server.ts", import.meta.url), "utf8");
    const said = src.indexOf("newsKeysLine(keys),");
    expect(said).toBeGreaterThan(src.indexOf("`China: Tencent's reads (/api/china/…) · 问财: "));
    expect(said).toBeLessThan(src.indexOf("`AKShare: "));
    expect(src.indexOf("`China: Tencent's reads (/api/china/…) · 问财: ")).toBeGreaterThan(0);
    expect(src).toContain("for (const line of startLines(srv.url, core, process.env)) console.log(line);");
  });

  it("the keyed guard: its hosts, https, GETs only, a pause after 429", async () => {
    let now = at("2026-12-05T15:00:00Z");
    const net = fakeNet(status(429));
    const guard = keyedHosts(net.http, ["data.alpaca.markets"], { clock: () => now });
    const refused: Array<[string, string]> = [
      ["https://evil.example/x", "https://evil.example"],
      ["http://data.alpaca.markets/", "http://data.alpaca.markets"],
      ["https://data.alpaca.markets:8443/", "https://data.alpaca.markets:8443"],
      ["https://u@data.alpaca.markets/", "https://data.alpaca.markets"],
      ["https://:pw@data.alpaca.markets/", "https://data.alpaca.markets"],
      [`https://${KEY_ID}:${SECRET}@data.alpaca.markets/`, "https://data.alpaca.markets"],
      ["https://data.alpaca.markets./", "https://data.alpaca.markets."],
      ["https://evildata.alpaca.markets/", "https://evildata.alpaca.markets"],
      ["https://news.data.alpaca.markets/", "https://news.data.alpaca.markets"],
      ["https://data.alpaca.markets.evil.example/", "https://data.alpaca.markets.evil.example"],
      [`https://evil.example/x?token=${FINNHUB}`, "https://evil.example"],
    ];
    for (const [url, named] of refused) {
      const thrown = await thrownBy(guard(url, INIT));
      expect(thrown, url).toBeInstanceOf(Error);
      expect((thrown as Error).message, url).toBe(`${named} is not asked: ${GUARD_ONLY}`);
      for (const v of VALUES) expect((thrown as Error).message, url).not.toContain(v);
    }
    const unreadable = await thrownBy(guard(`not a url ${FINNHUB}`, INIT));
    expect((unreadable as Error).message).toBe(`a URL that cannot be read is not asked: ${GUARD_ONLY}`);
    const url = "https://data.alpaca.markets/v1beta1/news";
    // a GET only: a body, even an empty one, throws, and nothing is sent
    await expect(guard(url, { ...INIT, body: "{}" })).rejects.toThrow(/GET only/);
    await expect(guard(url, { ...INIT, body: "" })).rejects.toThrow(/GET only/);
    expect(net.asks).toEqual([]);
    // the 429 is handed back; then the host is paused PAUSE_MS, an ask of it rejected "paused" with nothing sent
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

  it("the keyed guard pauses a host after a 403 or a redirect, and hands a redirect on without its location", async () => {
    for (const [answer, location] of [
      [403, undefined],
      [302, `https://elsewhere.example/?token=${FINNHUB}`],
      [301, "https://api.finnhub.io/api/v1/news"],
    ] as const) {
      let now = at("2026-12-05T15:00:00Z");
      const net = fakeNet(status(answer, location !== undefined ? { location, contentType: "text/html" } : {}));
      const guard = keyedHosts(net.http, ["api.finnhub.io"], { clock: () => now });
      const url = "https://api.finnhub.io/api/v1/news?category=general";
      const reply = await guard(url, INIT);
      expect(reply.status).toBe(answer);
      expect(reply).not.toHaveProperty("location");
      expect(JSON.stringify(reply)).not.toContain(FINNHUB);
      await expect(guard(url, INIT), String(answer)).rejects.toThrow("paused");
      now += PAUSE_MS;
      await guard(url, INIT);
      expect(net.asks, String(answer)).toEqual([url, url]);
    }
  });

  it("the guard hands a listed host's GET through, its headers as given", async () => {
    const seen: Array<Record<string, string> | undefined> = [];
    const http: CnHttp = async (_url, init) => {
      seen.push(init.headers);
      return { status: 200, bytes: new TextEncoder().encode("[]"), contentType: "application/json" };
    };
    const guard = keyedHosts(http, ["api.finnhub.io"]);
    const reply = await guard("https://api.finnhub.io/api/v1/news?category=general", { ...INIT, headers: { "x-finnhub-token": FINNHUB } });
    expect(reply).toEqual({ status: 200, bytes: new TextEncoder().encode("[]"), contentType: "application/json" });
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
    hold.refuse(401);
    expect(hold.held()).toBe(true);
    expect(hold.reason()).toBe("Alpaca refused the keys in .env.news (HTTP 401); asked again on the next New York day or at a restart");
    now = at("2026-12-05T04:59:59Z");
    expect(hold.held()).toBe(true);
    now = at("2026-12-05T05:00:00Z");
    // the reason goes with the hold, whichever is asked first
    expect(hold.reason()).toBeUndefined();
    expect(hold.held()).toBe(false);
    // refused again later that day, by the stream: held to the next midnight in New York, not 24 hours
    now = at("2026-12-05T15:00:00Z");
    hold.refuse("stream");
    expect(hold.reason()).toBe(
      "Alpaca refused the keys in .env.news (the stream's authentication); asked again on the next New York day or at a restart",
    );
    now = at("2026-12-06T04:59:59Z");
    expect(hold.held()).toBe(true);
    now = at("2026-12-06T05:00:00Z");
    expect(hold.held()).toBe(false);
  });

  it("a refusal's reason is built from its status alone: no vendor text reaches it", () => {
    expect(KEYED_WORDS.refused("Finnhub", 401)).toBe("Finnhub refused the key in .env.news (HTTP 401); asked again on the next New York day or at a restart");
    expect(KEYED_WORDS.refused("Alpaca", 403)).toBe("Alpaca refused the keys in .env.news (HTTP 403); asked again on the next New York day or at a restart");
    const hold = credentialHold("Finnhub", () => at("2026-12-05T15:00:00Z"));
    hold.refuse(403);
    expect(hold.reason()).toBe("Finnhub refused the key in .env.news (HTTP 403); asked again on the next New York day or at a restart");
    // a caller that slips a vendor's words past the type still gets the fixed words
    const words = `invalid API key ${FINNHUB}` as unknown as KeyRefusal;
    hold.refuse(words);
    expect(hold.reason()).toBe(KEYED_WORDS.refused("Finnhub", "stream"));
    expect(hold.reason()).not.toContain(FINNHUB);
  });

  it("an item carrying a key loses its link, or is dropped", () => {
    const linked = item({ url: `https://finnhub.io/api/news?id=1&token=${FINNHUB}` });
    const titled = item({ id: "finnhub:2", title: `A headline ${FINNHUB}` });
    const summarised = item({ id: "finnhub:3", summary: `the link was https://finnhub.io/api/news?token=${FINNHUB}` });
    const named = item({ id: `finnhub:${FINNHUB}` });
    const sourced = item({ id: "finnhub:4", outlet: `Finnhub/${FINNHUB}` });
    const clean = item({ id: "finnhub:5" });
    const all = [linked, titled, summarised, named, sourced, clean];
    const before = JSON.stringify(all);
    const out = withoutKeys(all, [FINNHUB]);
    expect(out).toEqual([{ ...linked, url: null }, clean]);
    expect(out[1]).toEqual(item({ id: "finnhub:5" }));
    expect(JSON.stringify(out)).not.toContain(FINNHUB);
    // the items handed in are not changed
    expect(JSON.stringify(all)).toBe(before);
    // a key written into a query is encoded: that form is a key too, in a link or in a text
    const odd = "finnhub+key&fixture";
    expect(withoutKeys([item({ url: `https://finnhub.io/api/news?id=1&token=${encodeURIComponent(odd)}` })], [odd])).toEqual([item({ url: null })]);
    expect(withoutKeys([item({ summary: `see https://finnhub.io/api/news?token=${encodeURIComponent(odd)}` })], [odd])).toEqual([]);
    // Alpaca's two keys alike
    expect(withoutKeys([item({ url: `https://data.alpaca.markets/x?k=${KEY_ID}` }), item({ title: SECRET })], [KEY_ID, SECRET])).toEqual([item({ url: null })]);
    // a key one decoding step away is a key too: written with character references (the bus's own plain text decodes them once more),
    // or with letters percent-encoded in a link
    const marked = "key&<1>fixture";
    expect(withoutKeys([item({ title: "A headline key&amp;&lt;1&gt;fixture" }), item({ summary: "key&#38;&#60;1&#62;fixture" }), clean], [marked])).toEqual([clean]);
    expect(withoutKeys([item({ url: "https://finnhub.io/api/news?token=%66innhub-key-fixture" })], [FINNHUB])).toEqual([item({ url: null })]);
    expect(withoutKeys([item({ title: "A headline %66innhub-key-fixture" })], [FINNHUB])).toEqual([]);
    // a text that does not decode is read as written
    expect(withoutKeys([item({ title: "100% of the %E0 stake" }), clean], [FINNHUB])).toHaveLength(2);
    // a secret shorter than a key is no secret: it takes nothing away
    for (const none of ["", "AAPL", SHORT]) expect(withoutKeys([clean, item({ title: `${SHORT} AAPL` })], [none]), JSON.stringify(none)).toHaveLength(2);
    expect(withoutKeys([clean], [])).toEqual([clean]);
  });

  it("the keyed lanes", () => {
    expect(HOST_LIMITS["alpaca-news"]).toEqual({ max: 10, perMs: 60_000 });
    expect(HOST_LIMITS.finnhub).toEqual({ max: 30, perMs: 60_000 });
  });
});
