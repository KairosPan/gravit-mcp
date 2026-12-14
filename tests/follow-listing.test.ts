// face/tests/follow-listing.test.ts
/** A follow's listing (src/follow-listing.ts; spec §5.3b and §5.7, plan 3's decision 4): the forms a source writes a
 * listed name in and the label its price line calls it, the Market's check of a proposed symbol, a foreign listing's
 * price, and the module's weight. The Market's two reads are fakes answering `{ status, body }` by query and recording
 * each query asked; a query they were not given is a 404 with no JSON. Offline. */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { checkListing, listingForms, listingLabel, listingPrice, type ListingReads } from "../src/follow-listing.ts";
import type { UpstreamAnswer } from "../src/upstream-proxy.ts";

const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The Market's two reads, each answering from its own table by query, and the queries each was asked. */
function market(answers: { explore?: Record<string, UpstreamAnswer>; quotes?: Record<string, UpstreamAnswer> } = {}): {
  reads: ListingReads; explore: string[]; quotes: string[];
} {
  const explore: string[] = [];
  const quotes: string[] = [];
  const NONE: UpstreamAnswer = { status: 404, body: "not found" };
  return {
    explore, quotes,
    reads: {
      explore: async (query) => { explore.push(query); return answers.explore?.[query] ?? NONE; },
      quotes: async (query) => { quotes.push(query); return answers.quotes?.[query] ?? NONE; },
    },
  };
}

/** A 200 answer with `{ ok: true, ...body }`. */
const ok = (body: Record<string, unknown>): UpstreamAnswer => ({ status: 200, body: JSON.stringify({ ok: true, ...body }) });
/** A `quotes` answer of one row. */
const rows = (...quotes: Record<string, unknown>[]): UpstreamAnswer => ok({ quotes });
/** A Market refusal as a `quotes` row carries it. */
const refusal = (code: string, message: string): Record<string, unknown> => ({ ok: false, code, layer: code.split("_")[1], message });

const NVDA_ASK = "q=NVDA&key=stock%3ANVDA&limit=1";
const TENCENT_ASK = "pairs=hk%7C00700";
/** Tencent's market as the Market's Hong Kong quote gives it. */
const TENCENT = { symbol: "00700", name: "TENCENT", kind: "stock", base: "00700", quote: "HKD", open: false, price: 512.5, change24h: -6.22, changePct24h: -1.2, quoteAt: "2026-12-04T07:59:00Z", quoteFrom: "Tencent" };

test("the forms a source writes and the label a price line uses", () => {
  assert.deepEqual(listingForms("HK", "00700"), ["00700.HK", "0700.HK"]);
  assert.equal(listingLabel("HK", "00700"), "00700.HK");
  assert.deepEqual(listingForms("HK", "09988"), ["09988.HK", "9988.HK"]);
  assert.deepEqual(listingForms("HK", "700"), ["00700.HK", "0700.HK"], "a code typed short is the Market's, padded to five");
  assert.deepEqual(listingForms("HK", "00007"), ["00007.HK", "0007.HK"], "one leading zero less, no more");
  assert.deepEqual(listingForms("HK", "12345"), ["12345.HK"], "no leading zero: one form");
  assert.deepEqual(listingForms("KR", "005930"), ["005930.KS"]);
  assert.equal(listingLabel("KR", "005930"), "005930.KS");
  assert.deepEqual(listingForms("TW", "2330"), ["2330.TW"]);
  assert.equal(listingLabel("TW", "2330"), "2330.TW");
  assert.deepEqual(listingForms("CN", "600519"), ["600519.SH", "600519.SS"], "Shanghai's two written forms");
  assert.deepEqual(listingForms("CN", "000001"), ["000001.SZ"]);
  assert.deepEqual(listingForms("CN", "830799"), ["830799.BJ"]);
  assert.equal(listingLabel("CN", "600519"), "600519.SH", "a Shanghai share's label is its .SH form");
  /* the exchange by the first digit, as the Market's own A-share read has it: Shanghai 6, Shenzhen 0, 2 and 3,
   * Beijing 4, 8 and 9 (its codes are 920xxx) */
  assert.deepEqual(["200002", "300750", "430047", "873223", "920185"].map((code) => listingForms("CN", code)),
    [["200002.SZ"], ["300750.SZ"], ["430047.BJ"], ["873223.BJ"], ["920185.BJ"]]);
  assert.equal(listingLabel("CN", "920185"), "920185.BJ");
  assert.deepEqual(listingForms("CN", "510300"), [], "a first digit no exchange is named for: no form");
  assert.equal(listingLabel("CN", "510300"), "510300", "and the label is the code");
  assert.deepEqual(listingForms("index", "jp:n225"), []);
  assert.equal(listingLabel("index", "jp:n225"), "N225.JP");
  assert.equal(listingLabel("index", "HK:HSTECH"), "HSTECH.HK", "an index as typed, in the Market's form first");
  assert.deepEqual(listingForms("US", "NVDA"), [], "a US share's forms are plan 2's tickerForms");
  assert.equal(listingLabel("US", "NVDA"), "NVDA");
  assert.equal(listingLabel("US", "nvda"), "NVDA");
  /* a symbol not of its listing's shape has no form, and its label is the symbol as given */
  assert.deepEqual(listingForms("HK", "TENCENT"), []);
  assert.equal(listingLabel("HK", " TENCENT "), "TENCENT");
});

test("the Market's check, by listing", async () => {
  /* a US share: explore's row keyed stock:<SYM>, named by the Market */
  const us = market({ explore: { [NVDA_ASK]: ok({ items: [{ key: "stock:NVDA", name: "NVIDIA Corporation", price: 132.61 }], missing: [] }) } });
  assert.deepEqual(await checkListing(us.reads, "US", "NVDA"), { found: true, symbol: "NVDA", name: "NVIDIA Corporation" });
  assert.deepEqual(us.explore, [NVDA_ASK]);
  assert.deepEqual(us.quotes, [], "a US share is never asked of quotes");
  assert.deepEqual(await checkListing(us.reads, "US", "nvda"), { found: true, symbol: "NVDA", name: "NVIDIA Corporation" }, "asked in the Market's form");
  assert.deepEqual(us.explore, [NVDA_ASK, NVDA_ASK]);

  const elsewhere = market({ explore: { "q=NVDQ&key=stock%3ANVDQ&limit=1": ok({ items: [{ key: "stock:NVDA", name: "NVIDIA Corporation" }], missing: [] }) } });
  assert.deepEqual(await checkListing(elsewhere.reads, "US", "NVDQ"), { found: false, refusal: "the Market's list has no US share NVDQ" });
  assert.deepEqual(await checkListing(market({ explore: { [NVDA_ASK]: { unreachable: "ECONNREFUSED" } } }).reads, "US", "NVDA"),
    { found: false, unreachable: "ECONNREFUSED" });
  assert.deepEqual(await checkListing(market({ explore: { [NVDA_ASK]: ok({ items: [{ key: "stock:NVDA" }], missing: [] }) } }).reads, "US", "NVDA"),
    { found: true, symbol: "NVDA", name: "" }, "a row with no name: found, named by nothing");
  assert.deepEqual(await checkListing(market({ explore: { [NVDA_ASK]: { status: 200, body: JSON.stringify({ ok: false, items: [] }) } } }).reads, "US", "NVDA"),
    { found: false, unreachable: "the Market answered 200" }, "a 200 that does not say ok");

  /* the US share source (the Market's id `cboe`, "US stocks") not read: explore still answers 200, naming it in `missing` */
  const usDown = { venue: "cboe", venueName: "US stocks", connected: false, why: "Nasdaq did not answer in time", code: "E_VENUE_UNREACHABLE" };
  assert.deepEqual(await checkListing(market({ explore: { [NVDA_ASK]: ok({ items: [], missing: [usDown] }) } }).reads, "US", "NVDA"),
    { found: false, unreachable: "the Market's US list is not answering" });
  assert.deepEqual(await checkListing(market({ explore: { [NVDA_ASK]: ok({ items: [], missing: [{ ...usDown, part: "markets" }] }) } }).reads, "US", "NVDA"),
    { found: false, unreachable: "the Market's US list is not answering" }, "its listing's own part");
  /* what does not say the list went unread: another source missing, a part of the list that answered, a row left out */
  for (const missing of [[{ ...usDown, venue: "binance", venueName: "Binance" }], [{ ...usDown, part: "stats" }], [{ ...usDown, symbol: "NVDA" }]]) {
    assert.deepEqual(await checkListing(market({ explore: { [NVDA_ASK]: ok({ items: [], missing }) } }).reads, "US", "NVDA"),
      { found: false, refusal: "the Market's list has no US share NVDA" }, JSON.stringify(missing));
  }
  assert.deepEqual(await checkListing(market({ explore: { [NVDA_ASK]: ok({ items: [{ key: "stock:NVDA", name: "NVIDIA Corporation" }], missing: [usDown] }) } }).reads, "US", "NVDA"),
    { found: true, symbol: "NVDA", name: "NVIDIA Corporation" }, "a row is found whatever else is missing");

  /* a Hong Kong share: quotes' one row, its market named by the Market */
  const hk = market({ quotes: { [TENCENT_ASK]: rows({ venue: "hk", symbol: "00700", market: TENCENT }) } });
  assert.deepEqual(await checkListing(hk.reads, "HK", "00700"), { found: true, symbol: "00700", name: "TENCENT" });
  assert.deepEqual(hk.quotes, [TENCENT_ASK]);
  assert.deepEqual(hk.explore, []);
  assert.deepEqual(await checkListing(hk.reads, "HK", "700"), { found: true, symbol: "00700", name: "TENCENT" }, "a code typed short is asked padded");
  assert.deepEqual(hk.quotes, [TENCENT_ASK, TENCENT_ASK]);

  const unknown = market({ quotes: { "pairs=hk%7C99999": rows({ venue: "hk", symbol: "99999", refusal: refusal("E_MARKET_BAD_REQUEST", "no Hong Kong quote for 99999") }) } });
  assert.deepEqual(await checkListing(unknown.reads, "HK", "99999"), { found: false, refusal: "no Hong Kong quote for 99999" });

  const venueDown = market({ quotes: { [TENCENT_ASK]: rows({ venue: "hk", symbol: "00700", refusal: refusal("E_VENUE_UNREACHABLE", "Hong Kong is not answering: no quote could be read now") }) } });
  assert.deepEqual(await checkListing(venueDown.reads, "HK", "00700"), { found: false, unreachable: "the venue is not answering" });
  assert.deepEqual(await checkListing(market({ quotes: { [TENCENT_ASK]: { unreachable: "ECONNREFUSED" } } }).reads, "HK", "00700"),
    { found: false, unreachable: "ECONNREFUSED" });
  assert.deepEqual(await checkListing(market({ quotes: { [TENCENT_ASK]: { status: 429, body: JSON.stringify({ ok: false }) } } }).reads, "HK", "00700"),
    { found: false, unreachable: "busy" });
  assert.deepEqual(await checkListing(market({ quotes: { [TENCENT_ASK]: { status: 503, body: "<html>" } } }).reads, "HK", "00700"),
    { found: false, unreachable: "the Market answered 503" });
  assert.deepEqual(await checkListing(market({ quotes: { [TENCENT_ASK]: { status: 200, body: "not json" } } }).reads, "HK", "00700"),
    { found: false, unreachable: "the Market answered 200" }, "no JSON");
  assert.deepEqual(await checkListing(market({ quotes: { [TENCENT_ASK]: { status: 200, body: JSON.stringify({ ok: false, quotes: [] }) } } }).reads, "HK", "00700"),
    { found: false, unreachable: "the Market answered 200" }, "a 200 that does not say ok");
  assert.deepEqual(await checkListing(market({ quotes: { [TENCENT_ASK]: ok({ quotes: [] }) } }).reads, "HK", "00700"),
    { found: false, refusal: "the Market named no quote for 00700.HK" }, "an answer without the row");
  assert.deepEqual(await checkListing(market({ quotes: { [TENCENT_ASK]: rows({ venue: "hk", symbol: "00700", refusal: { ok: false, code: "E_MARKET_BAD_REQUEST" } }) } }).reads, "HK", "00700"),
    { found: false, refusal: "the Market refused 00700.HK" }, "a refused row with no message");
  const { name: _name, ...nameless } = TENCENT;
  assert.deepEqual(await checkListing(market({ quotes: { [TENCENT_ASK]: rows({ venue: "hk", symbol: "00700", market: nameless }) } }).reads, "HK", "00700"),
    { found: true, symbol: "00700", name: "" }, "a market with no name: found, named by nothing");

  const long = "x".repeat(250);
  assert.deepEqual(await checkListing(market({ quotes: { [TENCENT_ASK]: rows({ venue: "hk", symbol: "00700", refusal: refusal("E_MARKET_BAD_REQUEST", long) }) } }).reads, "HK", "00700"),
    { found: false, refusal: "x".repeat(200) }, "a refusal's words, 200 characters at most");

  /* each other listing's venue */
  const venues = market({
    quotes: {
      "pairs=kr%7C005930": rows({ venue: "kr", symbol: "005930", market: { name: "Samsung Electronics", price: 55_000 } }),
      "pairs=tw%7C2330": rows({ venue: "tw", symbol: "2330", market: { name: "TSMC", price: 1_000 } }),
      "pairs=china%7C600519": rows({ venue: "china", symbol: "600519", market: { name: "贵州茅台", price: 1_500 } }),
      "pairs=ix%7Cjp%3An225": rows({ venue: "ix", symbol: "jp:n225", market: { name: "Nikkei 225", price: 39_000 } }),
    },
  });
  assert.deepEqual(await checkListing(venues.reads, "KR", "005930"), { found: true, symbol: "005930", name: "Samsung Electronics" });
  assert.deepEqual(await checkListing(venues.reads, "TW", "2330"), { found: true, symbol: "2330", name: "TSMC" });
  assert.deepEqual(await checkListing(venues.reads, "CN", "600519"), { found: true, symbol: "600519", name: "贵州茅台" });
  assert.deepEqual(await checkListing(venues.reads, "index", "jp:n225"), { found: true, symbol: "jp:n225", name: "Nikkei 225" });
  assert.deepEqual(venues.quotes, ["pairs=kr%7C005930", "pairs=tw%7C2330", "pairs=china%7C600519", "pairs=ix%7Cjp%3An225"]);

  /* a symbol not of its listing's shape is refused without asking */
  const asked = market();
  assert.deepEqual(await checkListing(asked.reads, "HK", "TENCENT"), { found: false, refusal: "TENCENT is not a symbol on HK" });
  assert.deepEqual([asked.explore, asked.quotes], [[], []]);
});

test("a foreign listing's price", async () => {
  const hk = market({ quotes: { [TENCENT_ASK]: rows({ venue: "hk", symbol: "00700", market: TENCENT }) } });
  assert.deepEqual(await listingPrice(hk.reads, "HK", "00700"), {
    quote: { price: 512.5, change: -6.22, change_pct: -1.2, prev_close: 518.72, as_of: "2026-12-04T07:59:00Z", feed: "tencent" },
  });
  assert.deepEqual(hk.quotes, [TENCENT_ASK]);

  const priced = async (over: Record<string, unknown>) =>
    listingPrice(market({ quotes: { [TENCENT_ASK]: rows({ venue: "hk", symbol: "00700", market: { ...TENCENT, ...over } }) } }).reads, "HK", "00700");
  const { quoteAt: _at, ...untimed } = TENCENT;
  /* the line already begins with the label: the reason does not say it again */
  assert.deepEqual(await listingPrice(market({ quotes: { [TENCENT_ASK]: rows({ venue: "hk", symbol: "00700", market: untimed }) } }).reads, "HK", "00700"),
    { unavailable: "the Market has no timed price" });
  assert.deepEqual(await priced({ price: 0 }), { unavailable: "the Market has no timed price" }, "a price above 0 alone");
  assert.deepEqual(await priced({ quoteAt: "not a time" }), { unavailable: "the Market has no timed price" });
  for (const change24h of [512.5, 600]) {
    assert.deepEqual(await priced({ change24h }), {
      quote: { price: 512.5, change: change24h, change_pct: -1.2, prev_close: null, as_of: "2026-12-04T07:59:00Z", feed: "tencent" },
    }, `price less change ${512.5 - change24h}: no previous close`);
  }
  assert.deepEqual(await priced({ change24h: undefined, changePct24h: undefined, quoteFrom: undefined }), {
    quote: { price: 512.5, change: null, change_pct: null, prev_close: null, as_of: "2026-12-04T07:59:00Z", feed: "" },
  }, "no change: none read from it, no previous close, and no feed word without a quoteFrom");
  assert.deepEqual(await priced({ changePct24h: undefined }), {
    quote: { price: 512.5, change: -6.22, change_pct: null, prev_close: 518.72, as_of: "2026-12-04T07:59:00Z", feed: "tencent" },
  });

  assert.deepEqual(await listingPrice(market({ quotes: { [TENCENT_ASK]: { unreachable: "ECONNREFUSED" } } }).reads, "HK", "00700"),
    { unavailable: "the Market did not answer: ECONNREFUSED" });
  assert.deepEqual(await listingPrice(market({ quotes: { [TENCENT_ASK]: { status: 429, body: "" } } }).reads, "HK", "00700"), { unavailable: "busy" });
  assert.deepEqual(await listingPrice(market({ quotes: { [TENCENT_ASK]: { status: 503, body: "<html>" } } }).reads, "HK", "00700"),
    { unavailable: "the Market answered 503" });
  assert.deepEqual(await listingPrice(market({
    quotes: { [TENCENT_ASK]: rows({ venue: "hk", symbol: "00700", refusal: refusal("E_VENUE_UNREACHABLE", "Hong Kong is not answering: no quote could be read now") }) },
  }).reads, "HK", "00700"), { unavailable: "Hong Kong is not answering: no quote could be read now" }, "a refusal in its own words");

  assert.deepEqual(await listingPrice(market({ quotes: { [TENCENT_ASK]: { status: 200, body: JSON.stringify({ ok: false, quotes: [] }) } } }).reads, "HK", "00700"),
    { unavailable: "the Market answered 200" }, "a 200 that does not say ok");
  assert.deepEqual(await listingPrice(market({ quotes: { [TENCENT_ASK]: rows({ venue: "hk", symbol: "00700", refusal: { ok: false, code: "E_MARKET_BAD_REQUEST" } }) } }).reads, "HK", "00700"),
    { unavailable: "the Market refused 00700.HK" }, "a refused row with no message");

  /* an index's level */
  const level = { name: "Nikkei 225", price: 39_120.5, change24h: -210.5, changePct24h: -0.54, quoteAt: "2026-12-04T06:15:00Z", quoteFrom: "Naver" };
  const ix = market({ quotes: { "pairs=ix%7Cjp%3An225": rows({ venue: "ix", symbol: "jp:n225", market: level }) } });
  assert.deepEqual(await listingPrice(ix.reads, "index", "jp:n225"), {
    quote: { price: 39_120.5, change: -210.5, change_pct: -0.54, prev_close: 39_331, as_of: "2026-12-04T06:15:00Z", feed: "naver" },
  });
  assert.deepEqual(ix.quotes, ["pairs=ix%7Cjp%3An225"]);

  const asked = market();
  assert.deepEqual(await listingPrice(asked.reads, "KR", "SAMSUNG"), { unavailable: "SAMSUNG is not a symbol on KR" });
  assert.deepEqual(asked.quotes, [], "a symbol not of its listing's shape is never asked");
});

/* ---------- the module's weight ---------- */

/** Every URL a fresh node resolves while it imports `file` (a path under face/), as tests/desk-weight.test.ts probes. */
async function resolvedBy(file: string): Promise<string[]> {
  const code = [
    'import { registerHooks } from "node:module";',
    'import { pathToFileURL } from "node:url";',
    "const seen = [];",
    "registerHooks({ resolve(specifier, context, next) { const resolved = next(specifier, context); seen.push(resolved.url); return resolved; } });",
    `await import(pathToFileURL(${JSON.stringify(`${FACE}/${file}`)}).href);`,
    'process.stdout.write(seen.join("\\n"));',
  ].join("\n");
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { cwd: FACE, timeout: 60_000 });
  return stdout.split("\n").filter((line) => line !== "");
}

test("follow-listing.ts stays light: alone it loads no desk.ts, no follows.ts and no news-text.ts", async () => {
  const src = `${pathToFileURL(join(FACE, "src")).href}/`;
  const urls = await resolvedBy("src/follow-listing.ts");
  assert.ok(urls.some((url) => url.endsWith("/src/follow-listing.ts")), "the probe saw the module load");
  const ours = [...new Set(urls.filter((url) => url.startsWith(src)).map((url) => url.slice(src.length)))].sort();
  for (const heavy of ["desk.ts", "follows.ts", "news-text.ts"]) assert.ok(!ours.includes(heavy), `${heavy} is not loaded`);
  assert.deepEqual(ours, ["follow-listing.ts", "follow-shape.ts", "http.ts", "market-quotes.ts", "symbols.ts"]);
});
