// The page reader and its guard (plan 1 Task 4): every hop of a link's page and picture through a stand-in network,
// never a real one. Fixtures are example.com links on public addresses; market source is read as text, never imported.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HEADER_MAX_BYTES, MARKET_PUBLIC_HOSTS, PAGE_MAX_BYTES, PICTURE_MAX_BYTES, PREVIEW_UA, READ_TIMEOUT_MS, REDIRECTS_MAX,
  TEXT_MAX, isNeverReadHost, isPublicAddress, metaOf, pictureTypeOf, readPreview, requestOptions,
  type PinnedRequest, type PreviewDeps, type RawResponse,
} from "../src/link-preview.ts";
import { EDGAR_SUBMISSIONS, EDGAR_TICKERS_URL } from "../src/edgar.ts";

const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");
const MARKET_SRC = join(FACE, "..", "market", "src");
const enc = new TextEncoder();

interface PageSpec {
  status?: number;
  headers?: Record<string, string | string[] | undefined>;
  body?: string | Uint8Array;
  chunks?: Uint8Array[];
  /** The request never answers, whatever its signal says. */
  hang?: boolean;
  /** After its chunks, the body waits until its signal aborts. */
  stall?: boolean;
  /** The request rejects with this. */
  reject?: Error & { code?: string };
}

/** A stand-in network: `dns` maps a name to its addresses, `pages` a URL to its answer. It records each lookup, each
 * request and every byte a body yields. */
function net(dns: Record<string, string[]>, pages: Record<string, PageSpec>) {
  const lookups: string[] = [];
  const asked: { url: string; init: PinnedRequest }[] = [];
  const consumed: Record<string, number> = {};
  const deps: PreviewDeps = {
    lookup: async (hostname) => {
      lookups.push(hostname);
      return (dns[hostname] ?? []).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }) as const);
    },
    request: (url, init) => {
      asked.push({ url: url.href, init });
      const page = pages[url.href];
      if (!page) return Promise.reject(Object.assign(new Error("no such page"), { code: "ENOPAGE" }));
      if (page.hang) return new Promise<RawResponse>(() => {});
      if (page.reject) return Promise.reject(page.reject);
      const chunks = page.chunks ?? (page.body === undefined ? [] : [typeof page.body === "string" ? enc.encode(page.body) : page.body]);
      consumed[url.href] = 0;
      async function* body(): AsyncGenerator<Uint8Array> {
        for (const chunk of chunks) {
          if (init.signal.aborted) throw Object.assign(new Error("aborted"), { code: "ABORT_ERR" });
          consumed[url.href] += chunk.length;
          yield chunk;
        }
        if (page!.stall) {
          await new Promise((_, reject) =>
            init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { code: "ABORT_ERR" })), { once: true }));
        }
      }
      return Promise.resolve({ status: page.status ?? 200, headers: page.headers ?? {}, body: body() });
    },
  };
  return { deps, lookups, asked, consumed };
}

const PUBLIC = "93.184.216.34";
const html = (head: string, body = "") => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const og = (image: string) => `<meta property="og:image" content="${image}">`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const GIF = enc.encode("GIF89a....");
const WEBP = new Uint8Array([...enc.encode("RIFF"), 1, 2, 3, 4, ...enc.encode("WEBPVP8 ")]);

test("isPublicAddress", () => {
  for (const ip of ["8.8.8.8", "1.1.1.1", "100.128.0.1", "172.15.255.255", "93.184.216.34", "2606:4700::1111", "64:ff9b::808:808"]) {
    assert.equal(isPublicAddress(ip), true, ip);
  }
  for (const ip of ["127.0.0.1", "10.1.2.3", "100.64.0.1", "169.254.169.254", "172.16.0.0", "192.168.1.1", "0.0.0.0",
    "255.255.255.255", "224.0.0.1", "192.0.2.1", "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1",
    "2002:c0a8:101::1", "fd12::1", "fe80::1%en0", "ff02::1", "2001:db8::1", "not an ip", "::ffff:0:7f00:1", "64:ff9b:1::a00:1"]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
});

test("isNeverReadHost: the Market's hosts exactly and by subdomain, all of nasdaq.com and sec.gov", () => {
  for (const host of ["www.nasdaq.com", "NASDAQ.com", "m.nasdaq.com", "www.nasdaq.com.", "data.sec.gov", "qt.gtimg.cn",
    "x.api.robinhood.com", "finance.eastmoney.com"]) {
    assert.equal(isNeverReadHost(host), true, host);
  }
  for (const host of ["nasdaq.com.evil.example", "notnasdaq.com", "www.cnbc.com"]) assert.equal(isNeverReadHost(host), false, host);
});

test("isNeverReadHost: the Market's five flash hosts exactly, never 财联社's article host", () => {
  // np-weblist.eastmoney.com is under the eastmoney.com entry
  for (const host of ["www.cls.cn", "news.futunn.com", "np-weblist.eastmoney.com", "zhibo.sina.com.cn", "news.10jqka.com.cn"]) {
    assert.equal(isNeverReadHost(host), true, host);
  }
  // the hosts themselves, not their parent domains: 财联社's article links are on api3.cls.cn
  assert.equal(isNeverReadHost("api3.cls.cn"), false, "api3.cls.cn");
});

test("isNeverReadHost: the Market's keyed news hosts and their subdomains, never the articles they link to", () => {
  // stream.data.alpaca.markets is under the data.alpaca.markets entry
  for (const host of ["data.alpaca.markets", "stream.data.alpaca.markets", "STREAM.Data.Alpaca.Markets.", "api.finnhub.io",
    "x.api.finnhub.io", "API.FINNHUB.IO."]) {
    assert.equal(isNeverReadHost(host), true, host);
  }
  // Benzinga's and Finnhub's article links, Alpaca's own pages, and hosts that only look like the keyed ones
  for (const host of ["www.benzinga.com", "benzinga.com", "finnhub.io", "www.finnhub.io", "alpaca.markets", "docs.alpaca.markets",
    "xdata.alpaca.markets", "data.alpaca.markets.evil.example", "myapi.finnhub.io", "api.finnhub.io.evil.example"]) {
    assert.equal(isNeverReadHost(host), false, host);
  }
});

test("MARKET_PUBLIC_HOSTS is the Market's PUBLIC_HOSTS, entry for entry", () => {
  const text = readFileSync(join(MARKET_SRC, "live", "public-markets.ts"), "utf8");
  const m = /export const PUBLIC_HOSTS: readonly string\[\] = \[([^\]]*)\]/.exec(text);
  assert.ok(m, "the Market's PUBLIC_HOSTS");
  const entries = [...m[1].matchAll(/"([^"]+)"/g)].map((e) => e[1]);
  assert.ok(entries.length > 10);
  assert.deepEqual([...MARKET_PUBLIC_HOSTS], entries);
});

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== "node_modules") out.push(...tsFiles(path)); }
    else if (entry.name.endsWith(".ts")) out.push(path);
  }
  return out;
}

/** The hosts one line of Market source names: on a code line, every https or wss host, and on a `const …_HOSTS` line,
 * every quoted host too. */
function hostsOnLine(line: string): string[] {
  const t = line.trimStart();
  if (t.startsWith("*") || t.startsWith("//") || t.startsWith("/*")) return [];
  const hosts = [...line.matchAll(/(?:https|wss):\/\/([a-z0-9.-]+)/gi)].map((m) => m[1].toLowerCase());
  if (/const [A-Z0-9_]*_HOSTS?\b/.test(line)) {
    for (const m of line.matchAll(/["'`]([a-z0-9-]+(?:\.[a-z0-9-]+)+)["'`]/gi)) hosts.push(m[1].toLowerCase());
  }
  return hosts;
}

test("every host the Market's source reads, and SEC's, is never read", () => {
  const hosts = new Set<string>();
  for (const file of tsFiles(MARKET_SRC)) {
    for (const line of readFileSync(file, "utf8").split("\n")) for (const host of hostsOnLine(line)) hosts.add(host);
  }
  assert.ok(hosts.size >= 40, `found ${hosts.size}`);
  for (const host of hosts) assert.equal(isNeverReadHost(host), true, host);
  for (const url of [EDGAR_TICKERS_URL, EDGAR_SUBMISSIONS(1)]) assert.equal(isNeverReadHost(new URL(url).hostname), true, url);
});

test("the keyed news readers' host lines, as the walk reads them, are never read", () => {
  // The lines plan 5 gives news-benzinga.ts and news-finnhub.ts: the walk above passes once they are in market/src.
  const lines = [
    `export const BENZINGA_REST_HOSTS: readonly string[] = ["data.alpaca.markets"];`,
    `export const BENZINGA_REST_URL = "https://data.alpaca.markets/v1beta1/news";`,
    `export const BENZINGA_STREAM_URL = "wss://stream.data.alpaca.markets/v1beta1/news";`,
    `export const FINNHUB_HOSTS: readonly string[] = ["api.finnhub.io"];`,
    `export const FINNHUB_BASE = "https://api.finnhub.io/api/v1";`,
  ];
  const hosts = lines.flatMap(hostsOnLine);
  assert.deepEqual(hosts, ["data.alpaca.markets", "data.alpaca.markets", "stream.data.alpaca.markets", "api.finnhub.io", "api.finnhub.io"]);
  for (const host of hosts) assert.equal(isNeverReadHost(host), true, host);
});

test("requestOptions pins the checked address in both of node's lookup forms", () => {
  const signal = new AbortController().signal;
  const headers = { accept: "text/html", "accept-encoding": "identity", "user-agent": PREVIEW_UA };
  const o = requestOptions({ address: PUBLIC, family: 4, headers, maxHeaderSize: HEADER_MAX_BYTES, signal });
  assert.equal(o.method, "GET");
  assert.equal(o.agent, false);
  assert.equal(o.maxHeaderSize, 16_384);
  assert.equal(o.headers, headers);
  assert.equal(o.signal, signal);
  const lookup = o.lookup as unknown as (h: string, opts: object, cb: (...a: unknown[]) => void) => void;
  let all: unknown[] = [];
  lookup("www.example.com", { all: true }, (...a) => { all = a; });
  assert.deepEqual(all, [null, [{ address: PUBLIC, family: 4 }]]);
  let one: unknown[] = [];
  lookup("www.example.com", {}, (...a) => { one = a; });
  assert.deepEqual(one, [null, PUBLIC, 4]);
});

test("refused before any lookup: http, user:pass, a port, a never-read host, a non-public IP literal", async () => {
  const cases: [string, string][] = [
    ["http://www.example.com/a", "not https"],
    ["https://u:p@www.example.com/a", "a link with a user name or password"],
    ["https://www.example.com:8443/a", "a link naming a port"],
    ["https://www.nasdaq.com/articles/x", "a host the Market or the watch reads"],
    ["https://data.alpaca.markets/v1beta1/news", "a host the Market or the watch reads"],
    ["https://stream.data.alpaca.markets/v1beta1/news", "a host the Market or the watch reads"],
    ["https://api.finnhub.io/api/v1/news?category=general", "a host the Market or the watch reads"],
    ["https://127.0.0.1/", "a non-public address: 127.0.0.1"],
    ["https://2130706433/", "a non-public address: 127.0.0.1"],
    ["https://[::1]/", "a non-public address: ::1"],
    ["https://[::ffff:7f00:1]/", "a non-public address: ::ffff:7f00:1"],
  ];
  for (const [url, reason] of cases) {
    const n = net({ "www.example.com": [PUBLIC] }, {});
    assert.deepEqual(await readPreview(url, n.deps), { ok: false, reason }, url);
    assert.deepEqual(n.lookups, [], url);
    assert.deepEqual(n.asked, [], url);
  }
});

test("a name with any non-public address is refused before any request", async () => {
  const cases: [string[], string][] = [
    [[PUBLIC, "192.168.1.1"], "a non-public address: 192.168.1.1"],
    [["10.0.0.5"], "a non-public address: 10.0.0.5"],
    [["::ffff:192.168.1.1"], "a non-public address: ::ffff:192.168.1.1"],
    [[], "no address for www.example.com"],
  ];
  for (const [addresses, reason] of cases) {
    const n = net({ "www.example.com": addresses }, {});
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: false, reason });
    assert.deepEqual(n.lookups, ["www.example.com"]);
    assert.deepEqual(n.asked, []);
  }
});

test("the request goes to the checked address, with three headers and nothing else", async () => {
  const n = net({ "www.example.com": [PUBLIC] }, {
    "https://www.example.com/a": { headers: { "content-type": "text/html", "set-cookie": "a=b" }, body: html("<title>x</title>") },
  });
  const r = await readPreview("https://www.example.com/a", n.deps);
  assert.deepEqual(r, { ok: true, preview: { noPicture: "no picture named" } });
  assert.equal(n.asked.length, 1);
  const { init } = n.asked[0];
  assert.equal(init.address, "93.184.216.34");
  assert.equal(init.family, 4);
  assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "accept-encoding", "user-agent"]);
  assert.deepEqual(init.headers, { accept: "text/html,application/xhtml+xml", "accept-encoding": "identity", "user-agent": PREVIEW_UA });
});

const dnsAll = { "www.example.com": [PUBLIC], "b.example.com": [PUBLIC], "c.example.com": [PUBLIC], "img.example.com": [PUBLIC], "intranet.example.com": ["10.0.0.5"] };
const moved = (location?: string, status = 302): PageSpec => ({ status, headers: location === undefined ? {} : { location } });
const page = (head: string): PageSpec => ({ headers: { "content-type": "text/html; charset=utf-8" }, body: html(head) });

test("redirects: each checked again, at most three", async () => {
  {
    const n = net(dnsAll, {
      "https://www.example.com/a": moved("/b", 301),
      "https://www.example.com/b": moved("https://b.example.com/c", 307),
      "https://b.example.com/c": moved("https://c.example.com/d", 308),
      "https://c.example.com/d": page('<meta property="og:title" content="D">'),
    });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: true, preview: { title: "D", noPicture: "no picture named" } });
    assert.deepEqual(n.lookups, ["www.example.com", "www.example.com", "b.example.com", "c.example.com"]);
  }
  {
    const n = net(dnsAll, {
      "https://www.example.com/1": moved("/2"), "https://www.example.com/2": moved("/3"), "https://www.example.com/3": moved("/4", 303),
      "https://www.example.com/4": moved("/5"), "https://www.example.com/5": page(""),
    });
    assert.deepEqual(await readPreview("https://www.example.com/1", n.deps), { ok: false, reason: "more than 3 redirects" });
    assert.equal(n.asked.length, 4);
  }
  {
    const n = net(dnsAll, { "https://www.example.com/a": moved("https://intranet.example.com/"), "https://intranet.example.com/": page("") });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: false, reason: "a non-public address: 10.0.0.5" });
    assert.deepEqual(n.asked.map((a) => a.url), ["https://www.example.com/a"]);
  }
  for (const [location, reason] of [["http://www.example.com/b", "not https"], ["https://www.nasdaq.com/x", "a host the Market or the watch reads"],
    ["https://data.alpaca.markets/v1beta1/news", "a host the Market or the watch reads"],
    ["https://api.finnhub.io/api/v1/news", "a host the Market or the watch reads"]]) {
    const n = net(dnsAll, { "https://www.example.com/a": moved(location) });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: false, reason });
    assert.equal(n.asked.length, 1);
  }
  {
    const n = net(dnsAll, { "https://www.example.com/a": moved(undefined) });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: false, reason: "a redirect with no location" });
  }
  assert.equal(REDIRECTS_MAX, 3);
});

test("only a 200 counts", async () => {
  {
    const n = net(dnsAll, {
      "https://www.example.com/a": { ...page(og("https://img.example.com/a.png")), status: 404 },
      "https://img.example.com/a.png": { body: PNG },
    });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: false, reason: "status 404" });
    assert.deepEqual(n.asked.map((a) => a.url), ["https://www.example.com/a"]);
  }
  for (const status of [403, 304]) {
    const n = net(dnsAll, { "https://www.example.com/a": { ...page(""), status } });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: false, reason: `status ${status}` });
  }
});

test("the page: at most 1 MB, within the bound", async () => {
  const chunk = (n: number) => enc.encode(" ".repeat(n));
  {
    const head = enc.encode(`<html><head>${og("https://img.example.com/a.png")}</head><body>`);
    const chunks = [head, ...Array.from({ length: 48 }, () => chunk(65_536))];
    const n = net(dnsAll, { "https://www.example.com/a": { headers: { "content-type": "text/html" }, chunks }, "https://img.example.com/a.png": { body: PNG } });
    const r = await readPreview("https://www.example.com/a", n.deps);
    assert.ok(r.ok && r.preview.picture, JSON.stringify(r));
    assert.ok(n.consumed["https://www.example.com/a"] <= PAGE_MAX_BYTES + 65_536, `consumed ${n.consumed["https://www.example.com/a"]}`);
  }
  {
    const late = enc.encode(og("https://img.example.com/a.png"));
    const chunks = [enc.encode("<html><head>"), ...Array.from({ length: 17 }, () => chunk(65_536)), late];
    const n = net(dnsAll, { "https://www.example.com/a": { headers: { "content-type": "text/html" }, chunks }, "https://img.example.com/a.png": { body: PNG } });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: true, preview: { noPicture: "no picture named" } });
  }
  {
    const n = net(dnsAll, { "https://www.example.com/a": { hang: true } });
    const started = Date.now();
    assert.deepEqual(await readPreview("https://www.example.com/a", { ...n.deps, timeoutMs: 30 }), { ok: false, reason: "timed out" });
    assert.ok(Date.now() - started < 2_000);
    assert.equal(n.asked[0].init.signal.aborted, true);
  }
  {
    const n = net(dnsAll, { "https://www.example.com/a": { headers: { "content-type": "text/html" }, chunks: [enc.encode("<html><head>")], stall: true } });
    assert.deepEqual(await readPreview("https://www.example.com/a", { ...n.deps, timeoutMs: 30 }), { ok: false, reason: "timed out" });
    assert.equal(n.asked[0].init.signal.aborted, true);
  }
  {
    // A lookup that never answers is bounded too.
    const deps: PreviewDeps = { lookup: () => new Promise(() => {}), request: () => Promise.reject(new Error("unasked")), timeoutMs: 30 };
    assert.deepEqual(await readPreview("https://www.example.com/a", deps), { ok: false, reason: "timed out" });
  }
  assert.deepEqual([PAGE_MAX_BYTES, PICTURE_MAX_BYTES, READ_TIMEOUT_MS, REDIRECTS_MAX, HEADER_MAX_BYTES, TEXT_MAX],
    [1_048_576, 5_242_880, 10_000, 3, 16_384, 300]);
  assert.equal(PREVIEW_UA, "Mozilla/5.0 (compatible; LinkPreview/1.0)");
});

test("a header block larger than the reader takes is a failure like any other", async () => {
  const n = net(dnsAll, { "https://www.example.com/a": { reject: Object.assign(new Error("Header overflow"), { code: "HPE_HEADER_OVERFLOW" }) } });
  assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: false, reason: "the read failed: HPE_HEADER_OVERFLOW" });
  assert.equal(n.asked[0].init.maxHeaderSize, 16_384);
  const m = net(dnsAll, { "https://www.example.com/a": { reject: new Error("socket hang up") } });
  assert.deepEqual(await readPreview("https://www.example.com/a", m.deps), { ok: false, reason: "the read failed: socket hang up" });
});

test("not a page, or an encoded one", async () => {
  {
    const n = net(dnsAll, { "https://www.example.com/a": { headers: { "content-type": "application/pdf" }, body: "%PDF-1.7" } });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: false, reason: "not a page: application/pdf" });
    assert.equal(n.consumed["https://www.example.com/a"], 0);
    assert.equal(n.asked[0].init.signal.aborted, true);
  }
  {
    const n = net(dnsAll, { "https://www.example.com/a": { headers: { "content-type": "text/html", "content-encoding": "gzip" }, body: "x" } });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: false, reason: "an encoded page: gzip" });
  }
  {
    const n = net(dnsAll, { "https://www.example.com/a": { headers: { "content-type": "application/xhtml+xml" }, body: html('<meta property="og:title" content="X"/>') } });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: true, preview: { title: "X", noPicture: "no picture named" } });
  }
  {
    const n = net(dnsAll, { "https://www.example.com/a": { body: html('<meta property="og:title" content="Y">') } });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: true, preview: { title: "Y", noPicture: "no picture named" } }, "an absent type reads as HTML");
  }
});

test("meta tags as sites write them", () => {
  assert.deepEqual(metaOf('<meta content="https://x.example.com/a.png" property="og:image">'), { image: "https://x.example.com/a.png" });
  assert.deepEqual(metaOf("<META PROPERTY='OG:IMAGE' CONTENT='/a.png'>"), { image: "/a.png" });
  assert.deepEqual(metaOf("<meta property=og:image content=/b.png>"), { image: "/b.png" });
  assert.deepEqual(metaOf('<meta name="og:image" content="c.png">'), { image: "c.png" });
  assert.deepEqual(metaOf('<meta name="twitter:image" content="t.png">'), { image: "t.png" });
  assert.deepEqual(metaOf('<meta name="twitter:image:src" content="s.png">'), { image: "s.png" });
  assert.deepEqual(metaOf('<meta name="twitter:image" content="t.png"><meta property="og:image" content="o.png">'), { image: "o.png" });
  assert.deepEqual(metaOf('<meta property="og:image" content="first.png"><meta property="og:image" content="second.png">'), { image: "first.png" });
  assert.deepEqual(metaOf('<meta property="og:image" content=" a.png?w=1&amp;h=2&amp;x=&#43;&#x2B; ">'), { image: "a.png?w=1&h=2&x=++" });
  // a title is one line, so the decoded no-break space folds to a plain one; at an image's edge it is trimmed
  assert.deepEqual(metaOf('<meta property="og:title" content="&quot;A&quot;&nbsp;B &lt;&gt; &apos;&#39; &bogus; &#xZZ;">'),
    { title: `"A" B <> '' &bogus; &#xZZ;` });
  assert.deepEqual(metaOf('<meta property="og:image" content="&nbsp;n.png&nbsp;">'), { image: "n.png" });
  assert.deepEqual(metaOf('<meta property="og:site_name" content="Example News">'), { site: "Example News" });
  assert.deepEqual(metaOf('<meta property="og:title" content="  ">'), {});
  assert.deepEqual(metaOf('<meta property="og:image" content="a>b.png">'), { image: "a>b.png" });
});

test("a hostile page costs its length: metaOf is linear", () => {
  const size = PAGE_MAX_BYTES;
  const shapes: Record<string, string> = { "unclosed quotes": '<meta "', "no closing >": "<meta a=b ", "an unclosed value": "<meta a='x " };
  for (const [name, unit] of Object.entries(shapes)) {
    const hostile = unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
    const started = performance.now();
    metaOf(hostile);
    const ms = performance.now() - started;
    assert.ok(ms < 1_000, `${name}: ${ms.toFixed(0)} ms for 1 MB`);
  }
  // after many unclosed tags that do close, a real one is still found
  const many = '<meta a=b c="d>"'.repeat(20_000) + ">" + og("late.png");
  assert.deepEqual(metaOf(many), { image: "late.png" });
});

test("the picture's link, resolved against the page's final URL", async () => {
  const cases: [string, string][] = [
    ["/img/a.png", "https://b.example.com/img/a.png"],
    ["//img.example.com/a.png", "https://img.example.com/a.png"],
    ["a.png?w=1&amp;h=2", "https://b.example.com/news/a.png?w=1&h=2"],
  ];
  for (const [image, asked] of cases) {
    const n = net(dnsAll, {
      "https://www.example.com/a": moved("https://b.example.com/news/x"),
      "https://b.example.com/news/x": page(og(image)),
      [asked]: { headers: { "content-type": "image/png" }, body: PNG },
    });
    const r = await readPreview("https://www.example.com/a", n.deps);
    assert.ok(r.ok && r.preview.picture?.type === "image/png", `${image}: ${JSON.stringify(r)}`);
    assert.equal(n.asked.at(-1)!.url, asked);
    assert.deepEqual(n.asked.at(-1)!.init.headers, { accept: "image/webp,image/png,image/jpeg,image/gif", "accept-encoding": "identity", "user-agent": PREVIEW_UA });
  }
});

test("a page decoded by its charset", async () => {
  const gbk = (head: string, tail: string) => new Uint8Array([...enc.encode(`<html><head>${head}<meta property="og:title" content="`), 0xd6, 0xd0, 0xce, 0xc4, ...enc.encode(`">${tail}</head></html>`)]);
  const cases: [Record<string, string>, Uint8Array][] = [
    [{ "content-type": "text/html; charset=GBK" }, gbk("", "")],
    [{ "content-type": "text/html" }, gbk('<meta charset="gbk">', "")],
    [{}, gbk('<meta http-equiv="Content-Type" content="text/html; charset=gb2312">', "")],
  ];
  for (const [headers, body] of cases) {
    const n = net(dnsAll, { "https://www.example.com/a": { headers, body } });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: true, preview: { title: "中文", noPicture: "no picture named" } }, JSON.stringify(headers));
  }
  const n = net(dnsAll, { "https://www.example.com/a": { headers: { "content-type": "text/html; charset=no-such-label" }, body: html('<meta property="og:title" content="中文">') } });
  assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: true, preview: { title: "中文", noPicture: "no picture named" } });
});

test("the picture: its bytes judged, never its stated type", async () => {
  const cases: [Record<string, string>, Uint8Array, string][] = [
    [{ "content-type": "text/plain" }, PNG, "image/png"],
    [{ "content-type": "image/jpeg" }, JPEG, "image/jpeg"],
    [{ "content-type": "image/webp" }, WEBP, "image/webp"],
    [{}, GIF, "image/gif"],
  ];
  for (const [headers, body, type] of cases) {
    const n = net(dnsAll, { "https://www.example.com/a": page(og("https://img.example.com/p")), "https://img.example.com/p": { headers, body } });
    const r = await readPreview("https://www.example.com/a", n.deps);
    assert.ok(r.ok);
    assert.equal(r.preview.picture?.type, type);
    assert.deepEqual([...r.preview.picture!.bytes], [...body]);
    assert.equal(r.preview.noPicture, undefined);
  }
  for (const [headers, body] of [[{ "content-type": "image/png" }, enc.encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')], [{ "content-type": "image/jpeg" }, enc.encode("<!doctype html>")]] as const) {
    const n = net(dnsAll, { "https://www.example.com/a": page(og("https://img.example.com/p")), "https://img.example.com/p": { headers, body } });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: true, preview: { noPicture: "picture: picture not a JPEG, PNG, WebP or GIF" } });
  }
  const table: [number[], string | undefined][] = [
    [[0xff, 0xd8, 0xff], "image/jpeg"], [[0xff, 0xd8], undefined],
    [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "image/png"], [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a], undefined],
    [[...enc.encode("GIF87a")], "image/gif"], [[...enc.encode("GIF89a")], "image/gif"], [[...enc.encode("GIF88a")], undefined],
    [[...enc.encode("RIFF"), 0, 0, 0, 0, ...enc.encode("WEBP")], "image/webp"], [[...enc.encode("RIFF"), 0, 0, 0, 0, ...enc.encode("WAVE")], undefined],
    [[...enc.encode("<svg")], undefined], [[], undefined],
  ];
  for (const [bytes, type] of table) assert.equal(pictureTypeOf(new Uint8Array(bytes)), type, JSON.stringify(bytes));
});

test("the picture under the page's rules", async () => {
  const head = og("https://img.example.com/p") + '<meta property="og:title" content="T"><meta property="og:site_name" content="S">';
  const base = { "https://www.example.com/a": page(head) };
  const cases: [Record<string, string[]>, Record<string, PageSpec>, string][] = [
    [{}, { "https://img.example.com/p": { headers: { "content-length": String(6 * 1_048_576) }, body: PNG } }, "picture: picture over 5 MB"],
    [{}, { "https://img.example.com/p": { chunks: [PNG, ...Array.from({ length: 6 }, () => new Uint8Array(1_048_576))] } }, "picture: picture over 5 MB"],
    [{ "img.example.com": ["10.0.0.9"] }, {}, "picture: a non-public address: 10.0.0.9"],
    [{}, { "https://img.example.com/p": { status: 404, body: PNG } }, "picture: status 404"],
    [{}, { "https://img.example.com/p": { headers: { "content-encoding": "br" }, body: PNG } }, "picture: an encoded picture"],
  ];
  for (const [dns, pages, noPicture] of cases) {
    const n = net({ ...dnsAll, ...dns }, { ...base, ...pages });
    assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: true, preview: { title: "T", site: "S", noPicture } }, noPicture);
    if (pages["https://img.example.com/p"]?.headers?.["content-length"]) assert.equal(n.consumed["https://img.example.com/p"], 0);
  }
  const n = net(dnsAll, { "https://www.example.com/a": page(og("http://img.example.com/p") + '<meta property="og:title" content="T"><meta property="og:site_name" content="S">') });
  assert.deepEqual(await readPreview("https://www.example.com/a", n.deps), { ok: true, preview: { title: "T", site: "S", noPicture: "picture: not https" } });
});

test("title and site: from og:title and og:site_name only, one line, cut at 300", async () => {
  const long = "x".repeat(400);
  const n = net(dnsAll, { "https://www.example.com/a": page(`<title>Page</title><meta name="description" content="D"><meta property="og:title" content="A\n  B\tC"><meta property="og:site_name" content="${long}">`) });
  const r = await readPreview("https://www.example.com/a", n.deps);
  assert.ok(r.ok);
  assert.equal(r.preview.title, "A B C");
  assert.equal(r.preview.site, "x".repeat(299) + "…");
  assert.equal([...r.preview.site!].length, TEXT_MAX);
  const m = net(dnsAll, { "https://www.example.com/a": page("<title>Only a title</title>") });
  assert.deepEqual(await readPreview("https://www.example.com/a", m.deps), { ok: true, preview: { noPicture: "no picture named" } });
});

test("no page is read in a test process", async () => {
  const reason = "no page is read in a test process";
  assert.deepEqual(await readPreview("https://www.example.com/a"), { ok: false, reason });
  let asked = 0;
  assert.deepEqual(await readPreview("https://www.example.com/a", { request: async () => { asked++; throw new Error("unasked"); } }), { ok: false, reason });
  assert.equal(asked, 0);
  assert.deepEqual(await readPreview("https://www.example.com/a", { lookup: async () => [{ address: PUBLIC, family: 4 }] }), { ok: false, reason });
});

test("readPreview never rejects", async () => {
  const bare = Object.create(null);
  const n = net(dnsAll, {});
  const deps: PreviewDeps = { ...n.deps, request: () => Promise.reject(bare) };
  assert.deepEqual(await readPreview("https://www.example.com/a", deps), { ok: false, reason: "the read failed: an unknown error" });
  const throwing = { get code(): string { throw new Error("getter"); } };
  assert.deepEqual(await readPreview("https://www.example.com/a", { ...n.deps, request: () => Promise.reject(throwing) }), { ok: false, reason: "the read failed: an unknown error" });
  assert.deepEqual(await readPreview("https://www.example.com/a", { ...n.deps, lookup: () => Promise.reject(bare) }), { ok: false, reason: "no address for www.example.com" });
  assert.deepEqual(await readPreview("https://www.example.com/a", null as unknown as PreviewDeps), { ok: false, reason: "no page is read in a test process" });
  assert.deepEqual(await readPreview(undefined as unknown as string, n.deps), { ok: false, reason: "not a link" });
});
