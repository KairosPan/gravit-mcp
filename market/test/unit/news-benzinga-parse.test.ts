/** ALPACA'S NEWS ANSWERS (live/news-benzinga.ts): the REST page's request (its URL, the keys in headers only) and the two parsers that
 * turn Alpaca's answers into the bus's items — one REST page with its next token, and one stream message as its frames — over articles
 * built here and over the two answers built from Alpaca's documentation (test/fixtures/news, its README). Nothing leaves the process. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BENZINGA_PAGE,
  BENZINGA_REST_HOSTS,
  BENZINGA_REST_URL,
  BENZINGA_STREAM_URL,
  benzingaHeaders,
  benzingaItem,
  benzingaRestUrl,
  parseBenzingaFrames,
  parseBenzingaRest,
  type BenzingaFrame,
} from "../../src/live/news-benzinga.ts";
import { normalizeItem } from "../../src/live/news-bus.ts";

const KEYS = { keyId: "alpaca-key-fixture", secret: "alpaca-secret-fixture" };
/** Nvidia's SEC probe, as the stream carries it (a REST article is the same, with no T) */
const NV = {
  T: "n",
  id: 49210001,
  headline: "Nvidia Faces SEC Probe Over Accounting, Reuters Says",
  summary: "<p>The SEC is examining Nvidia&#39;s accounting.</p>",
  author: "Benzinga Newsdesk",
  created_at: "2026-11-20T19:02:11Z",
  updated_at: "2026-11-20T19:02:12Z",
  url: "https://www.benzinga.com/news/26/11/49210001/nvidia-faces-sec-probe",
  content: "",
  symbols: ["NVDA"],
  source: "benzinga",
};
const NV_ITEM = {
  id: "benzinga:49210001",
  source: "benzinga",
  outlet: "Benzinga",
  time: "2026-11-20T19:02:11.000Z",
  title: "Nvidia Faces SEC Probe Over Accounting, Reuters Says",
  summary: "The SEC is examining Nvidia's accounting.",
  url: "https://www.benzinga.com/news/26/11/49210001/nvidia-faces-sec-probe",
  symbols: ["NVDA"],
  lang: "en",
  importance: null,
};
const message = (...frames: unknown[]): string => JSON.stringify(frames);
const kinds = (frames: BenzingaFrame[] | null): string[] | null => frames?.map((f) => f.kind) ?? null;

describe("Alpaca's news request", () => {
  it("the hosts, the URLs and the page", () => {
    expect(BENZINGA_REST_HOSTS).toEqual(["data.alpaca.markets"]);
    expect(BENZINGA_REST_URL).toBe("https://data.alpaca.markets/v1beta1/news");
    expect(BENZINGA_STREAM_URL).toBe("wss://stream.data.alpaca.markets/v1beta1/news");
    expect(BENZINGA_PAGE).toBe(50);
  });

  it("asks one page by REST with the keys in headers and none in the URL", () => {
    const url = benzingaRestUrl({ start: "2026-12-05T14:30:00.000Z" });
    expect(url).toBe("https://data.alpaca.markets/v1beta1/news?sort=desc&limit=50&start=2026-12-05T14%3A30%3A00.000Z");
    expect(benzingaRestUrl({ start: "2026-12-05T14:30:00.000Z", pageToken: "MTcz" })).toBe(`${url}&page_token=MTcz`);
    // a token is a query value, never more of the query
    expect(benzingaRestUrl({ start: "2026-12-05T14:30:00.000Z", pageToken: "a=b&c" })).toBe(`${url}&page_token=a%3Db%26c`);
    expect(new URL(url).hostname).toBe(BENZINGA_REST_HOSTS[0]);
    expect(benzingaHeaders(KEYS)).toEqual({ "APCA-API-KEY-ID": "alpaca-key-fixture", "APCA-API-SECRET-KEY": "alpaca-secret-fixture", accept: "application/json" });
    for (const u of [url, benzingaRestUrl({ start: "2026-12-05T14:30:00.000Z", pageToken: "MTcz" })]) {
      expect(u).not.toContain(KEYS.keyId);
      expect(u).not.toContain(KEYS.secret);
    }
  });
});

describe("an Alpaca article", () => {
  it("an article as a bus item", () => {
    expect(benzingaItem(NV)).toEqual(NV_ITEM);
    // REST's article has no T; content and updated_at are never read
    const { T: _t, ...rest } = NV;
    expect(benzingaItem({ ...rest, content: "<p>the whole article</p>", updated_at: "garbled" })).toEqual(NV_ITEM);
    // the bus takes it as it is
    expect(normalizeItem(benzingaItem(NV)!, "benzinga", Date.parse("2026-11-20T19:05:00Z"))).toEqual(NV_ITEM);
  });

  it("an article that does not read is null; a bad link loses the link, not the article", () => {
    for (const change of [{ id: 0 }, { id: "abc" }, { headline: undefined }, { created_at: "yesterday" }]) {
      expect(benzingaItem({ ...NV, ...change }), JSON.stringify(change)).toBeNull();
    }
    expect(benzingaItem({ ...NV, url: "http://x.com/a" })).toEqual({ ...NV_ITEM, url: null });
    expect(benzingaItem({ ...NV, id: "49210001" })?.id).toBe("benzinga:49210001");
  });

  it("an article's symbols stop at twenty", () => {
    const many = Array.from({ length: 25 }, (_, k) => `T${String.fromCharCode(65 + k)}`);
    expect(benzingaItem({ ...NV, symbols: many })?.symbols).toEqual(many.slice(0, 20));
    // what is left out, or a copy, does not count toward the twenty
    expect(benzingaItem({ ...NV, symbols: ["<b>", "TA", "ta", ...many.slice(1)] })?.symbols).toEqual(many.slice(0, 20));
  });

  it("an id is a positive whole number, or a string of its 1 to 20 digits", () => {
    for (const id of [1, Number.MAX_SAFE_INTEGER, "1", "12345678901234567890"]) expect(benzingaItem({ ...NV, id })?.id, String(id)).toBe(`benzinga:${id}`);
    for (const id of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, "0", "007", "123456789012345678901", "-1", "1.5", "1e3", " 1", "1\n", "", null, undefined, true, [1], { id: 1 }]) {
      expect(benzingaItem({ ...NV, id }), String(id)).toBeNull();
    }
  });

  it("a time is an instant that says its offset, a real one, as ISO UTC", () => {
    const at = (created_at: unknown) => benzingaItem({ ...NV, created_at })?.time ?? null;
    expect(at("2026-11-20T14:02:11-05:00")).toBe("2026-11-20T19:02:11.000Z");
    expect(at("2026-11-21T03:02:11.250+08:00")).toBe("2026-11-20T19:02:11.250Z");
    expect(at("2026-11-20T19:02:11.123456789Z")).toBe("2026-11-20T19:02:11.123Z");
    // no offset (it would be read in the Market's own zone), a date alone, an impossible date, a rolled-over hour, epoch seconds: none reads
    for (const t of ["2026-11-20T19:02:11", "2026-11-20", "2026-02-30T00:00:00Z", "2026-11-20T24:00:00Z", "2026-11-20T19:02:60Z", "2026-11-20T19:02:11+99:00", "0099-11-20T19:02:11Z", "2026-11-20 19:02:11Z", 1795201331, null, ""]) {
      expect(at(t), String(t)).toBeNull();
    }
    // the article is null when its time does not read
    expect(benzingaItem({ ...NV, created_at: "2026-11-20" })).toBeNull();
  });

  it("every vendor field is outside text: one plain line of a bounded length, an https link, US tickers", () => {
    const hostile = benzingaItem({
      ...NV,
      // a line break, a NUL, a line separator and a right-to-left override in it
      headline: `<script>alert(1)</script>Nvidia\r\nFaces${String.fromCodePoint(0)} SEC${String.fromCodePoint(0x2028)}Probe${String.fromCodePoint(0x202e)} ${"x".repeat(400)}`,
      summary: `<img src=x onerror=alert(1)><b>Nvidia</b>\n${"y".repeat(2_000)}`,
      url: "javascript:alert(1)",
      symbols: ["NVDA", "nvda", "BRK.B", "<b>", "TOOLONG", "NVDA", 7, null, "AMD\n", "", "TSM"],
    })!;
    expect(hostile.title.startsWith("alert(1) Nvidia Faces SEC Probe x")).toBe(true);
    expect(Array.from(hostile.title)).toHaveLength(200);
    expect(Array.from(hostile.summary).length).toBeLessThanOrEqual(600);
    expect(hostile.summary.startsWith("Nvidia y")).toBe(true);
    for (const text of [hostile.title, hostile.summary]) {
      expect(text).not.toMatch(/[<>]/);
      expect(text).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    }
    expect(hostile.url).toBeNull();
    expect(hostile.symbols).toEqual(["NVDA", "BRK.B", "TSM"]);
    // a link with a user or a port is no link; one over 500 characters neither
    for (const url of ["https://user:pw@www.benzinga.com/a", "https://www.benzinga.com:8443/a", `https://www.benzinga.com/${"a".repeat(500)}`, 42]) {
      expect(benzingaItem({ ...NV, url })?.url, String(url)).toBeNull();
    }
    // fields that are not what they should be: no summary, no symbols, no link; the article stays
    expect(benzingaItem({ ...NV, summary: { p: 1 }, symbols: "NVDA", url: undefined })).toEqual({ ...NV_ITEM, summary: "", symbols: [], url: null });
    // a headline that is only markup or whitespace is no headline
    for (const headline of ["<p></p>", "  \n ", 12]) expect(benzingaItem({ ...NV, headline }), String(headline)).toBeNull();
    // what is not an object is no article
    for (const raw of [null, undefined, "x", 1, [NV], true]) expect(benzingaItem(raw), String(raw)).toBeNull();
  });
});

describe("a REST page", () => {
  it("a REST page: its items and the next token", () => {
    expect(parseBenzingaRest({ news: [NV, { ...NV, id: 0 }], next_page_token: "MTcz" })).toEqual({ items: [benzingaItem(NV)], next: "MTcz", nextRefused: false });
    expect(parseBenzingaRest({ news: [] })).toEqual({ items: [], next: null, nextRefused: false });
    for (const json of [{}, { news: "x" }, null, undefined, [], "x", { news: { 0: NV } }]) expect(parseBenzingaRest(json), JSON.stringify(json)).toBeNull();
  });

  it("the next token: one of 1 to 500 characters with no whitespace, control or format character is taken; one that is not is refused, told apart from none", () => {
    const next = (next_page_token: unknown) => {
      const page = parseBenzingaRest({ news: [NV], next_page_token })!;
      return { next: page.next, refused: page.nextRefused };
    };
    // base64, its URL-safe form, and anything else URLSearchParams encodes as it is
    for (const t of ["MTY0MDk0ODkyMjAwMDAwMDAwMHwyNDg0MzE3MQ==", "a-b_c", "<b>", "a=b&c", "x".repeat(500), "é"]) expect(next(t), t).toEqual({ next: t, refused: false });
    // none: the last page
    for (const t of [null, undefined, ""]) expect(next(t), String(t)).toEqual({ next: null, refused: false });
    // refused: not a string, too long, whitespace, a control or a format character, a lone surrogate
    const refused = [173, true, {}, ["a"], "x".repeat(501), "a b", "a\nb", "a\tb", `a${String.fromCodePoint(0)}b`, `a${String.fromCodePoint(0x7f)}b`, `a${String.fromCodePoint(0xa0)}b`, `a${String.fromCodePoint(0x2028)}b`, `a${String.fromCodePoint(0x200b)}b`, `a${String.fromCodePoint(0x202e)}b`, `a${String.fromCharCode(0xd800)}b`];
    for (const t of refused) expect(next(t), JSON.stringify(t)).toEqual({ next: null, refused: true });
  });
});

describe("the stream's frames", () => {
  it("the stream's frames", () => {
    expect(parseBenzingaFrames(message({ T: "success", msg: "connected" }))).toEqual([{ kind: "connected" }]);
    expect(parseBenzingaFrames(message({ T: "success", msg: "authenticated" }))).toEqual([{ kind: "authenticated" }]);
    expect(parseBenzingaFrames('[{"T":"subscription","news":["*"]}]')).toEqual([{ kind: "subscribed", news: ["*"] }]);
    expect(parseBenzingaFrames('[{"T":"error","code":406,"msg":"connection limit exceeded"}]')).toEqual([{ kind: "error", code: 406, msg: "connection limit exceeded" }]);
    const two = { ...NV, id: 49210002, headline: "AMD Rises", symbols: ["AMD"] };
    expect(parseBenzingaFrames(message(NV, two))).toEqual([{ kind: "news", item: NV_ITEM }, { kind: "news", item: benzingaItem(two) }]);
    expect(parseBenzingaFrames(message({ T: "q" }))).toEqual([{ kind: "other" }]);
    expect(parseBenzingaFrames("not json")).toBeNull();
    expect(parseBenzingaFrames('{"T":"n"}')).toBeNull();
  });

  it("a frame that does not read is other; a message that is not an array is null", () => {
    expect(kinds(parseBenzingaFrames(message(
      { T: "success", msg: "welcome" },
      { ...NV, id: 0 },
      { msg: "no T" },
      { T: 7 },
      1,
      null,
      [NV],
      "n",
    )))).toEqual(Array(8).fill("other"));
    expect(parseBenzingaFrames("[]")).toEqual([]);
    for (const text of ["", "null", "42", '"[]"', "[1,", "{}"]) expect(parseBenzingaFrames(text), text).toBeNull();
    // what is not text is no message
    for (const raw of [undefined, null, 1, new Uint8Array([91, 93])]) expect(parseBenzingaFrames(raw as unknown as string), String(raw)).toBeNull();
  });

  it("a subscription's news: \"*\" and US tickers only, [] when absent; an error's words: one plain line", () => {
    expect(parseBenzingaFrames(message({ T: "subscription" }))).toEqual([{ kind: "subscribed", news: [] }]);
    expect(parseBenzingaFrames(message({ T: "subscription", news: "*" }))).toEqual([{ kind: "subscribed", news: [] }]);
    expect(parseBenzingaFrames(message({ T: "subscription", news: ["*", "NVDA", "<b>", 7, "nvda", "AMD\n", "BRK.B"] }))).toEqual([{ kind: "subscribed", news: ["*", "NVDA", "BRK.B"] }]);
    const [error] = parseBenzingaFrames(message({ T: "error", code: 402, msg: `<b>auth\r\nfailed</b>${"z".repeat(400)}` }))!;
    expect(error).toMatchObject({ kind: "error", code: 402 });
    const msg = (error as { msg: string }).msg;
    expect(msg.startsWith("auth failed z")).toBe(true);
    expect(Array.from(msg)).toHaveLength(200);
    expect(parseBenzingaFrames(message({ T: "error", code: 500 }))).toEqual([{ kind: "error", code: 500, msg: "" }]);
    // a subscription's news stops at twenty too
    const many = Array.from({ length: 25 }, (_, k) => `T${String.fromCharCode(65 + k)}`);
    expect(parseBenzingaFrames(message({ T: "subscription", news: ["*", ...many] }))).toEqual([{ kind: "subscribed", news: ["*", ...many.slice(0, 19)] }]);
  });

  it("an error frame with any code is an error, its code 0 when it is not a whole number: the session ends at once", () => {
    expect(parseBenzingaFrames(message(
      { T: "error", msg: "no code" },
      { T: "error", code: "406", msg: "a code that is not a number" },
      { T: "error", code: 1.5 },
      { T: "error", code: null, msg: 7 },
    ))).toEqual([
      { kind: "error", code: 0, msg: "no code" },
      { kind: "error", code: 0, msg: "a code that is not a number" },
      { kind: "error", code: 0, msg: "" },
      { kind: "error", code: 0, msg: "" },
    ]);
  });
});

describe("the answers built from Alpaca's documentation", () => {
  const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`../fixtures/news/${name}`, import.meta.url), "utf8"));

  it("the fixtures read", () => {
    const rest = fixture("alpaca-rest.json") as { news: unknown[] };
    const page = parseBenzingaRest(rest);
    expect(page).not.toBeNull();
    expect(page!.items.length).toBeGreaterThan(0);
    expect(page!.items).toHaveLength(rest.news.length);
    for (const it of page!.items) expect(it.id.startsWith("benzinga:"), it.id).toBe(true);

    const stream = fixture("alpaca-stream.json") as Array<{ at: unknown; data: unknown }>;
    expect(Array.isArray(stream)).toBe(true);
    const frames: BenzingaFrame[] = [];
    for (const m of stream) {
      expect(typeof m.at, JSON.stringify(m)).toBe("string");
      expect(typeof m.data, JSON.stringify(m)).toBe("string");
      const parsed = parseBenzingaFrames(m.data as string);
      expect(parsed, m.data as string).not.toBeNull();
      frames.push(...parsed!);
    }
    // connected, authenticated, subscribed, then at least one article, in that order
    const order = frames.map((f) => f.kind).filter((k, i, all) => i === 0 || all[i - 1] !== k);
    expect(order).toEqual(["connected", "authenticated", "subscribed", "news"]);
    expect(frames.find((f) => f.kind === "subscribed")).toEqual({ kind: "subscribed", news: ["*"] });
    for (const m of stream) expect(Number.isFinite(Date.parse(m.at as string)), m.at as string).toBe(true);
  });

  it("an article the stream carried and a REST page holds is one item, newest first on the page", () => {
    const page = parseBenzingaRest(fixture("alpaca-rest.json"))!;
    const stream = fixture("alpaca-stream.json") as Array<{ data: string }>;
    const streamed = stream.flatMap((m) => parseBenzingaFrames(m.data)!).flatMap((f) => (f.kind === "news" ? [f.item] : []));
    expect(streamed).toEqual([NV_ITEM]);
    expect(page.items[0]).toEqual(NV_ITEM);
    const times = page.items.map((i) => Date.parse(i.time));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(page.next).toBe("MTc5NTIwMDQyMzAwMDAwMDAwMHw0OTIwOTY1MA==");
  });
});
