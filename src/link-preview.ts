// face/src/link-preview.ts
/** The page reader behind the desk's pictures: one link's page, its `og:image` (else `twitter:image`), its `og:title`
 * and `og:site_name`, and the picture itself, read behind a guard. The face's server holds the owner's key, so a link
 * gravit cites must never turn it into a reader of the owner's machine or network.
 *
 * THE GUARD. Every hop (the page, the picture, each of their redirects) is `https:`, names no user, password or port,
 * names no host the Market or the watch reads ({@link isNeverReadHost}), and reaches a public address: an IP literal is
 * judged as it is, a name is resolved first and refused if any answer is not public. The request then goes to the first
 * checked answer, pinned by {@link requestOptions}: the name is never resolved again, so DNS rebinding cannot slip past.
 *
 * THE BOUNDS. At most {@link REDIRECTS_MAX} redirects, a header block of {@link HEADER_MAX_BYTES}, {@link PAGE_MAX_BYTES}
 * of page and {@link PICTURE_MAX_BYTES} of picture. {@link READ_TIMEOUT_MS} runs from the first lookup to the last byte,
 * once for the page with its redirects and once for the picture with its: it is the reader's own timer, raced against
 * every wait, so a request that ignores its signal still ends. The signal is aborted whenever a hop stops.
 *
 * WHAT IS KEPT. A picture only when its bytes are JPEG, PNG, WebP or GIF, whatever its `content-type` says (never SVG).
 * No cookie or credential is ever sent; a `set-cookie` is ignored.
 *
 * TESTS. Every test injects `lookup` and `request`; the defaults refuse in a test process before any DNS query or
 * connection.
 * @module
 */
import { promises as dns } from "node:dns";
import https, { type RequestOptions } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { isTestProcess } from "./memory.ts";

export const PAGE_MAX_BYTES = 1_048_576;
export const PICTURE_MAX_BYTES = 5_242_880;
export const READ_TIMEOUT_MS = 10_000;
export const REDIRECTS_MAX = 3;
export const HEADER_MAX_BYTES = 16_384;
export const TEXT_MAX = 300;
/** A generic link-preview user agent: it names no product and no person. */
export const PREVIEW_UA = "Mozilla/5.0 (compatible; LinkPreview/1.0)";

/** market/src/live/public-markets.ts PUBLIC_HOSTS, copied entry for entry (a test pins it equal). */
export const MARKET_PUBLIC_HOSTS: readonly string[] = ["external-api.kalshi.com", "gamma-api.polymarket.com", "clob.polymarket.com", "data-api.polymarket.com", "gateway.polymarket.us", "api.robinhood.com", "api.nasdaq.com", "www.nasdaqtrader.com", "api.xstocks.fi", "li.quest", "api.exchange.coinbase.com", "www.okx.com", "api.gateio.ws", "futures.kraken.com", "www.deribit.com", "api-futures.kucoin.com", "contract.mexc.com", "www.nasdaq.com", "fapi.binance.com", "api.bybit.com"];

/** Every other host the Market's source reads, the keyed news hosts among them (Alpaca's for Benzinga, REST and stream,
 * and Finnhub's, which only the Market reads, with its keys), and the whole of nasdaq.com, nasdaqtrader.com (the
 * Market's symbol directory; the Feed drill of 2026-11-26 saw m.nasdaqtrader.com asked) and sec.gov (the watch's
 * filings). The one place in the face's source or client that names these hosts (tests/no-market-hosts.test.ts cuts
 * this literal out). */
export const NEVER_READ_HOSTS: readonly string[] = [
  "qt.gtimg.cn", "smartbox.gtimg.cn", "web.ifzq.gtimg.cn", "stock.gtimg.cn", "proxy.finance.qq.com",
  "quantapi.51ifind.com", "polling.finance.naver.com", "m.stock.naver.com", "api.stock.naver.com", "ac.stock.naver.com",
  "openapi.twse.com.tw", "mis.twse.com.tw", "www.twse.com.tw", "data.ornn.com", "api.ornnai.com", "api.hyperliquid.xyz",
  "advanced-trade-ws.coinbase.com", "ws.kraken.com", "ws.okx.com", "api.elbstream.com", "assets.kalshi.com", "www.google.com",
  "polymarket-upload.s3.us-east-2.amazonaws.com", "nasdaq.com", "nasdaqtrader.com", "sec.gov", "eastmoney.com",
  "www.cls.cn", "news.futunn.com", "zhibo.sina.com.cn", "news.10jqka.com.cn",
  "data.alpaca.markets", "api.finnhub.io",
];

/** Whether a host is one the Market or the watch reads: equal to an entry of either list, or a subdomain of one. */
export function isNeverReadHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  for (const entry of [...MARKET_PUBLIC_HOSTS, ...NEVER_READ_HOSTS]) {
    if (h === entry || h.endsWith(`.${entry}`)) return true;
  }
  return false;
}

const V4_RANGES: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const V6_RANGES: [string, number][] = [
  ["::", 128], ["::1", 128], ["::ffff:0:0:0", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32], ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10],
  ["ff00::", 8],
];
const NON_PUBLIC = new BlockList();
for (const [net, prefix] of V4_RANGES) NON_PUBLIC.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of V6_RANGES) NON_PUBLIC.addSubnet(net, prefix, "ipv6");

/** An IPv6 address as its eight 16-bit groups; the input has passed net.isIP as 6. */
function v6Groups(ip: string): number[] {
  let text = ip.toLowerCase();
  const tail: number[] = [];
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    tail.push((a << 8) | b, (c << 8) | d);
    text = text.slice(0, dotted.index);
    if (!text.endsWith("::")) text = text.slice(0, -1); // "1:2:3:4:5:6:" and "::ffff:" lose their last colon
  }
  const parse = (part: string) => (part === "" ? [] : part.split(":").map((g) => parseInt(g, 16)));
  if (!text.includes("::")) return [...parse(text), ...tail];
  const [left, right] = text.split("::");
  const l = parse(left), r = parse(right);
  return [...l, ...new Array<number>(8 - tail.length - l.length - r.length).fill(0), ...r, ...tail];
}

const v4Of = (hi: number, lo: number) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;

/** The IPv4 address an IPv6 one carries, if it is one of the forms that carry one. */
function embeddedV4(ip: string): string | undefined {
  const g = v6Groups(ip);
  if (g.length !== 8) return undefined;
  const zeros = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (zeros(0, 5) && (g[5] === 0xffff || g[5] === 0)) return v4Of(g[6], g[7]); // ::ffff:0:0/96 and ::/96
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return v4Of(g[6], g[7]); // 64:ff9b::/96
  if (g[0] === 0x2002) return v4Of(g[1], g[2]); // 2002::/16, bits 16-47
  return undefined;
}

/** Whether an address is a public one: false for anything net.isIP refuses and for every private, local, shared,
 * documentation, multicast or reserved range; an IPv6 address carrying an IPv4 one is judged by that. */
export function isPublicAddress(ip: string): boolean {
  const bare = ip.split("%")[0];
  const version = isIP(bare);
  if (version === 4) return !NON_PUBLIC.check(bare, "ipv4");
  if (version !== 6) return false;
  const v4 = embeddedV4(bare);
  if (v4 !== undefined) return isIP(v4) === 4 && !NON_PUBLIC.check(v4, "ipv4");
  return !NON_PUBLIC.check(bare, "ipv6");
}

export type PictureType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";
export interface Preview { picture?: { bytes: Uint8Array; type: PictureType }; title?: string; site?: string; noPicture?: string }
export type PreviewResult = { ok: true; preview: Preview } | { ok: false; reason: string };
export interface PinnedRequest { address: string; family: 4 | 6; headers: Record<string, string>; maxHeaderSize: number; signal: AbortSignal }
export interface RawResponse { status: number; headers: Record<string, string | string[] | undefined>; body: AsyncIterable<Uint8Array> }
export interface PreviewDeps {
  lookup?: (hostname: string) => Promise<{ address: string; family: 4 | 6 }[]>;
  request?: (url: URL, init: PinnedRequest) => Promise<RawResponse>;
  timeoutMs?: number;
}

/** A refusal the reader names as it is, whatever step raised it. */
class Refusal extends Error {}
const TEST_REFUSAL = "no page is read in a test process";

/** node:https options for one pinned GET: GET, the headers, agent false, maxHeaderSize, the signal, and a lookup that
 * answers only the checked address, in both of node's forms (`options.all`: an array). */
export function requestOptions(init: PinnedRequest): RequestOptions {
  const lookup: LookupFunction = (_hostname, options, callback) => {
    if (options?.all) callback(null, [{ address: init.address, family: init.family }]);
    else callback(null, init.address, init.family);
  };
  return { method: "GET", headers: init.headers, agent: false, maxHeaderSize: init.maxHeaderSize, signal: init.signal, lookup };
}

async function defaultLookup(hostname: string): Promise<{ address: string; family: 4 | 6 }[]> {
  if (isTestProcess()) throw new Refusal(TEST_REFUSAL);
  const answers = await dns.lookup(hostname, { all: true, verbatim: true });
  return answers.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));
}

function defaultRequest(url: URL, init: PinnedRequest): Promise<RawResponse> {
  if (isTestProcess()) return Promise.reject(new Refusal(TEST_REFUSAL));
  return new Promise((resolve, reject) => {
    const req = https.request(url, requestOptions(init), (res) => {
      res.on("error", () => {}); // a late error after the reader stopped; the reader's own iteration sees the live ones
      resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res });
    });
    req.on("error", reject);
    req.end();
  });
}

/** One bound: a timer the reader races against every wait. */
class TimedOut extends Error {}
interface Bound { expired: Promise<never>; clear(): void }
function bound(ms: number): Bound {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TimedOut("timed out")), ms); });
  expired.catch(() => {}); // the timer's rejection is read only through the races
  return { expired, clear: () => clearTimeout(timer) };
}
const within = <T>(wait: Promise<T>, b: Bound): Promise<T> => Promise.race([wait, b.expired]);

function headerOf(headers: RawResponse["headers"], name: string): string | undefined {
  const value = headers[name];
  const first = Array.isArray(value) ? value[0] : value;
  return first === undefined ? undefined : String(first).trim();
}

/** Checks one hop's link: the reason it is refused, or the address to pin. */
async function guard(url: URL, lookup: NonNullable<PreviewDeps["lookup"]>, b: Bound): Promise<{ address: string; family: 4 | 6 }> {
  if (url.protocol !== "https:") throw new Refusal("not https");
  if (url.username !== "" || url.password !== "") throw new Refusal("a link with a user name or password");
  if (url.port !== "") throw new Refusal("a link naming a port");
  if (isNeverReadHost(url.hostname)) throw new Refusal("a host the Market or the watch reads");
  const literal = url.hostname.replace(/^\[|\]$/g, "");
  const version = isIP(literal);
  if (version !== 0) {
    if (!isPublicAddress(literal)) throw new Refusal(`a non-public address: ${literal}`);
    return { address: literal, family: version === 6 ? 6 : 4 };
  }
  let answers: { address: string; family: 4 | 6 }[];
  try {
    answers = await within(lookup(url.hostname), b);
  } catch (err) {
    if (err instanceof Refusal || err instanceof TimedOut) throw err;
    throw new Refusal(`no address for ${url.hostname}`);
  }
  if (answers.length === 0) throw new Refusal(`no address for ${url.hostname}`);
  for (const a of answers) if (!isPublicAddress(a.address)) throw new Refusal(`a non-public address: ${a.address}`);
  return answers[0];
}

const REDIRECT = new Set([301, 302, 303, 307, 308]);
interface Hop { url: URL; res: RawResponse; stop(): void }

/** One link and its redirects, every hop guarded, to a 200 whose body is not yet read. */
async function follow(start: URL, accept: string, deps: Required<Pick<PreviewDeps, "lookup" | "request">>, b: Bound): Promise<Hop> {
  let url = start;
  for (let redirects = 0; ; redirects++) {
    const { address, family } = await guard(url, deps.lookup, b);
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    const headers = { accept, "accept-encoding": "identity", "user-agent": PREVIEW_UA };
    let res: RawResponse;
    try {
      res = await within(deps.request(url, { address, family, headers, maxHeaderSize: HEADER_MAX_BYTES, signal: ctl.signal }), b);
    } catch (err) {
      stop();
      throw err;
    }
    if (REDIRECT.has(res.status)) {
      stop();
      const location = headerOf(res.headers, "location");
      if (!location) throw new Refusal("a redirect with no location");
      if (redirects >= REDIRECTS_MAX) throw new Refusal(`more than ${REDIRECTS_MAX} redirects`);
      try {
        url = new URL(location, url);
      } catch {
        throw new Refusal("a redirect to no link");
      }
      continue;
    }
    if (res.status !== 200) {
      stop();
      throw new Refusal(`status ${res.status}`);
    }
    return { url, res, stop };
  }
}

/** A body's bytes, at most `max`. Past it, a page is cut there ("cut") and a picture refused (the refusal's words). */
async function readBody(body: AsyncIterable<Uint8Array>, max: number, b: Bound, overflow: "cut" | string): Promise<Uint8Array> {
  const it = body[Symbol.asyncIterator]();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await within(it.next(), b);
      if (next.done) break;
      parts.push(next.value);
      total += next.value.length;
      if (total > max && overflow !== "cut") throw new Refusal(overflow);
      if (total >= max && overflow === "cut") break;
    }
  } finally {
    // Stops a body the reader leaves early; never awaited, so a body that ignores it cannot hold the reader.
    void Promise.resolve().then(() => it.return?.()).catch(() => {});
  }
  const out = new Uint8Array(Math.min(total, max));
  let at = 0;
  for (const part of parts) {
    if (at === out.length) break;
    const take = Math.min(part.length, out.length - at);
    out.set(part.subarray(0, take), at);
    at += take;
  }
  return out;
}

/** A failure's reason; it never throws, whatever was thrown (a prototype-less object, a throwing getter). */
function failure(err: unknown): string {
  try {
    if (err instanceof Refusal || err instanceof TimedOut) return err.message;
    const e = (typeof err === "object" && err !== null ? err : {}) as { code?: unknown; message?: unknown };
    const code = e.code, message = e.message;
    if (typeof code === "string" && code) return `the read failed: ${code}`;
    if (typeof message === "string" && message) return `the read failed: ${message}`;
    return `the read failed: ${typeof err === "object" ? "an unknown error" : String(err)}`;
  } catch {
    return "the read failed: an unknown error";
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: String.fromCharCode(160) };
function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name] ?? whole;
  });
}

const META_OPEN = /<meta(?=[\s\/>])/gi;
const isSpace = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";

/** Every complete meta tag's attributes (names lower-cased, the first of a name kept), in one forward pass: no
 * character is scanned twice, so a hostile page costs its length and no more. A quoted value runs to its closing
 * quote, `>` included; one never closed swallows the rest of the page, as a browser reads it; a tag never closed is
 * dropped. */
function* metaTags(html: string): Generator<Map<string, string>> {
  const open = new RegExp(META_OPEN.source, META_OPEN.flags);
  const end = html.length;
  for (;;) {
    const m = open.exec(html);
    if (!m) return;
    let p = m.index + 5;
    const attributes = new Map<string, string>();
    for (;;) {
      while (p < end && (isSpace(html[p]) || html[p] === "/")) p++;
      if (p >= end) return;
      if (html[p] === ">") { p++; break; }
      const nameAt = p;
      while (p < end && !isSpace(html[p]) && html[p] !== "/" && html[p] !== ">" && (html[p] !== "=" || p === nameAt)) p++;
      const name = html.slice(nameAt, p).toLowerCase();
      let q = p;
      while (q < end && isSpace(html[q])) q++;
      let value = "";
      if (html[q] === "=") {
        p = q + 1;
        while (p < end && isSpace(html[p])) p++;
        if (html[p] === '"' || html[p] === "'") {
          const close = html.indexOf(html[p], p + 1);
          if (close < 0) return;
          value = html.slice(p + 1, close);
          p = close + 1;
        } else {
          const valueAt = p;
          while (p < end && !isSpace(html[p]) && html[p] !== ">") p++;
          value = html.slice(valueAt, p);
        }
      }
      if (!attributes.has(name)) attributes.set(name, value);
    }
    open.lastIndex = p;
    yield attributes;
  }
}

function oneLine(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const line = text.replace(/\s+/g, " ").trim();
  if (line === "") return undefined;
  const points = [...line];
  return points.length > TEXT_MAX ? points.slice(0, TEXT_MAX - 1).join("") + "…" : line;
}

/** A page's picture, title and site name, as its meta tags give them. */
export function metaOf(html: string): { image?: string; title?: string; site?: string } {
  const values = new Map<string, string>();
  for (const attributes of metaTags(html)) {
    const key = (attributes.get("property") || attributes.get("name"))?.toLowerCase();
    const content = attributes.get("content");
    if (!key || content === undefined || values.has(key)) continue;
    values.set(key, decodeEntities(content).trim());
  }
  const out: { image?: string; title?: string; site?: string } = {};
  const image = values.get("og:image") || values.get("twitter:image") || values.get("twitter:image:src");
  if (image) out.image = image;
  const title = oneLine(values.get("og:title"));
  if (title) out.title = title;
  const site = oneLine(values.get("og:site_name"));
  if (site) out.site = site;
  return out;
}

/** The picture type a body's first bytes name, if it is one the reader keeps. */
export function pictureTypeOf(bytes: Uint8Array): PictureType | undefined {
  const starts = (sig: number[], at = 0) => bytes.length >= at + sig.length && sig.every((x, i) => bytes[at + i] === x);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts(ascii("GIF87a")) || starts(ascii("GIF89a"))) return "image/gif";
  if (starts(ascii("RIFF")) && starts(ascii("WEBP"), 8)) return "image/webp";
  return undefined;
}

const charsetIn = (contentType: string | undefined) => /charset\s*=\s*["']?([^"';\s]+)/i.exec(contentType ?? "")?.[1];

/** A page's text, by the header's charset, else a meta one in its first 4,096 bytes, else UTF-8. */
function decodePage(bytes: Uint8Array, contentType: string | undefined): string {
  let label = charsetIn(contentType);
  if (!label) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
    for (const attributes of metaTags(head)) {
      const named = attributes.get("charset")
        ?? (attributes.get("http-equiv")?.toLowerCase() === "content-type" ? charsetIn(attributes.get("content")) : undefined);
      if (named) { label = named.trim(); break; }
    }
  }
  try {
    return new TextDecoder(label ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

async function readPicture(link: URL, deps: Required<Pick<PreviewDeps, "lookup" | "request">>, timeoutMs: number): Promise<{ bytes: Uint8Array; type: PictureType }> {
  const b = bound(timeoutMs);
  let hop: Hop | undefined;
  try {
    hop = await follow(link, "image/webp,image/png,image/jpeg,image/gif", deps, b);
    const encoding = headerOf(hop.res.headers, "content-encoding")?.toLowerCase();
    if (encoding && encoding !== "identity") throw new Refusal("an encoded picture");
    const length = Number(headerOf(hop.res.headers, "content-length"));
    if (Number.isFinite(length) && length > PICTURE_MAX_BYTES) throw new Refusal("picture over 5 MB");
    const bytes = await readBody(hop.res.body, PICTURE_MAX_BYTES, b, "picture over 5 MB");
    const type = pictureTypeOf(bytes);
    if (!type) throw new Refusal("picture not a JPEG, PNG, WebP or GIF");
    return { bytes, type };
  } finally {
    hop?.stop();
    b.clear();
  }
}

/** One link's page and its picture, behind the guard; never rejects (null deps are none). */
export async function readPreview(url: string, deps?: PreviewDeps): Promise<PreviewResult> {
  try {
    return await readGuarded(url, deps ?? {});
  } catch (err) {
    return { ok: false, reason: failure(err) };
  }
}

async function readGuarded(url: string, deps: PreviewDeps): Promise<PreviewResult> {
  const net = { lookup: deps.lookup ?? defaultLookup, request: deps.request ?? defaultRequest };
  const timeoutMs = deps.timeoutMs ?? READ_TIMEOUT_MS;
  let start: URL;
  try {
    start = new URL(url);
  } catch {
    return { ok: false, reason: "not a link" };
  }
  const preview: Preview = {};
  let image: string | undefined;
  let pageUrl: URL;
  const b = bound(timeoutMs);
  let hop: Hop | undefined;
  try {
    hop = await follow(start, "text/html,application/xhtml+xml", net, b);
    pageUrl = hop.url;
    const contentType = headerOf(hop.res.headers, "content-type");
    const mime = contentType?.split(";")[0].trim().toLowerCase();
    if (mime && mime !== "text/html" && mime !== "application/xhtml+xml") throw new Refusal(`not a page: ${mime}`);
    const encoding = headerOf(hop.res.headers, "content-encoding")?.toLowerCase();
    if (encoding && encoding !== "identity") throw new Refusal(`an encoded page: ${encoding}`);
    const bytes = await readBody(hop.res.body, PAGE_MAX_BYTES, b, "cut");
    const meta = metaOf(decodePage(bytes, contentType));
    if (meta.title) preview.title = meta.title;
    if (meta.site) preview.site = meta.site;
    image = meta.image;
  } catch (err) {
    return { ok: false, reason: failure(err) };
  } finally {
    hop?.stop();
    b.clear();
  }
  if (!image) return { ok: true, preview: { ...preview, noPicture: "no picture named" } };
  try {
    let link: URL;
    try {
      link = new URL(image, pageUrl);
    } catch {
      throw new Refusal("a picture link that is no link");
    }
    preview.picture = await readPicture(link, net, timeoutMs);
  } catch (err) {
    preview.noPicture = `picture: ${failure(err)}`;
  }
  return { ok: true, preview };
}
