/** THE NEWS BUS'S TEXT: what every news reader (news-bus.ts) makes of a source's raw words before the bus takes them — a title, a summary
 * and an outlet as plain text of a bounded length (a bounded head of the raw text read, markup out, the five XML entities, the named ones
 * the feeds write and numeric references decoded, control and format characters out, whitespace folded); a stand-in title where a source writes none (新浪's flash items); a link kept only when it is https
 * on the default port with no user; the two ways a reader names an item when its source gives no id field: the id in its link, or a
 * short hash of its words; the two clocks the flash feeds write (epoch seconds, and Beijing's wall clock), read as instants and never in
 * the process's zone; and 富途's ticker tags (spec 2026-12-04-followed-company-news-design.md §5.2). Node built-ins only. */
import { createHash } from "node:crypto";

export const TITLE_MAX = 200,
  SUMMARY_MAX = 600,
  URL_MAX = 500,
  STAND_IN_MAX = 60;

/** the most of a raw text plainText reads, in UTF-16 units: no kept text is longer than SUMMARY_MAX code points, and the longest raw
 * text recorded is under 400 */
export const RAW_MAX = 20_000;

/** the five XML entities, and the named ones the feeds write: &nbsp; a plain space, the dashes, the ellipsis, the curly quotes and the
 * middle dot as their characters */
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  middot: "·",
};
/** a character reference's character; a number that names no character leaves the reference as written */
const refChar = (n: number, m: string): string => (Number.isInteger(n) && n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : m);
/** the first `max` code points of `s` (a surrogate pair is one) */
const cut = (s: string, max: number): string => Array.from(s).slice(0, max).join("");

/** the first RAW_MAX UTF-16 units of `s`, a surrogate pair cut there dropped whole */
const head = (s: string): string => {
  if (s.length <= RAW_MAX) return s;
  const last = s.charCodeAt(RAW_MAX - 1);
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? RAW_MAX - 1 : RAW_MAX);
};

/** the first RAW_MAX units of a raw text only; markup out (a comment nothing, a tag a space); the five XML entities, the named ones of
 * ENTITIES and numeric references decoded; \p{Cc} and \p{Cf} out; whitespace folded to one space and trimmed; cut at `max` code points
 * (never inside a surrogate pair). A non-string is "". Every pattern is linear: none scans on from where an earlier try of it began */
export function plainText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  const text = head(raw)
    // a comment ends at its --> or, unclosed, at the end of the text (one match, never a rescan from each opener); it parts nothing
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    // a tag parts the words on either side of it (</p><p>, <br>): one space, which the fold below cleans up
    .replace(/<\/?[A-Za-z][^<>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|apos|nbsp|mdash|ndash|hellip|ldquo|rdquo|lsquo|rsquo|middot|#\d{1,7}|#x[0-9a-f]{1,6});/gi, (m, e: string) => {
      const k = e.toLowerCase();
      if (k.startsWith("#x")) return refChar(parseInt(k.slice(2), 16), m);
      if (k.startsWith("#")) return refChar(parseInt(k.slice(1), 10), m);
      return ENTITIES[k] ?? m;
    })
    // a format character goes before whitespace is folded (the byte-order mark is one, and JavaScript's \s counts it); a control
    // that is whitespace (a tab, a line break) still parts two words, any other control goes
    .replace(/\p{Cf}/gu, "")
    .replace(/\p{Cc}/gu, (c) => (/\s/.test(c) ? " " : ""))
    .replace(/\s+/g, " ")
    .trim();
  return cut(text, max).trimEnd();
}

/** a plain text's stand-in title, read from its first RAW_MAX UTF-16 units only: a leading 【…】's inside, else the text before the first
 * 。 ！ ？ ! ? or line break; at most STAND_IN_MAX code points */
export function standInTitle(text: string): string {
  const t = head(text).trim();
  const inside = /^【([^】]*)】/.exec(t)?.[1]?.trim();
  const lead = inside ? inside : (t.split(/[。！？!?\r\n]/, 1)[0] ?? "").trim();
  return cut(lead, STAND_IN_MAX).trimEnd();
}

/** https, no user, no port, at most URL_MAX characters, as `new URL(…).toString()`; anything else null */
export function httpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.port !== "") return null;
  const s = u.toString();
  return s.length <= URL_MAX ? s : null;
}

/** sha256 of the parts joined by a line break, the first 16 hex digits */
export function hashId(...parts: string[]): string {
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
}

/** the last non-empty path segment of an http(s) link, its extension and query dropped, when it is 1–64 of [A-Za-z0-9_-] */
export function linkId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const last = u.pathname.split("/").filter((s) => s !== "").pop();
  if (last === undefined) return null;
  const id = last.replace(/\.[^.]*$/, "");
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

/** whole seconds since the epoch — a number, or a string of 9 to 11 digits — as ISO UTC; else null */
export function epochIso(v: unknown): string | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{9,11}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1e8 && n < 1e11 ? new Date(n * 1000).toISOString() : null;
}

const BEIJING_MS = 8 * 3_600_000;
/** "YYYY-MM-DD HH:MM:SS" in Beijing time (UTC+8, no daylight saving) as ISO UTC; an impossible date (2026-13-45 99:00:00) null.
 * Never the process's zone */
export function beijingIso(v: unknown): string | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(v) : null;
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const t = Date.UTC(y, mo - 1, d, h, mi, s) - BEIJING_MS;
  // Date.UTC rolls an impossible date over (2026-02-30 is 2 March) and reads a year below 100 as 19xx; the round trip refuses both
  return new Date(t + BEIJING_MS).toISOString().slice(0, 19) === `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` ? new Date(t).toISOString() : null;
}

/** a US ticker, as the news modules read one: us-quotes.ts's US_TICKER, copied (news-imports.test.ts ties the two) so that no news module
 * imports us-quotes.ts. Under Node's ESM a graph that enters its import cycle (us-quotes.ts → public-markets.ts → public-stocks.ts →
 * us-quotes.ts) at us-quotes.ts throws before public-stocks.ts can read FRESH_MS */
export const NEWS_US_TICKER = /^[A-Z]{1,5}(\.[A-Z])?$/;

/** 富途's tags: (XXX.O) or (XXX.N), ASCII or full-width brackets, the ticker a NEWS_US_TICKER (BRK.B from (BRK.B.N)), each once, in
 * order */
export function tickerTags(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[(（]([A-Z][A-Z.]{0,6})\.[ON][)）]/g)) {
    const t = m[1]!;
    if (NEWS_US_TICKER.test(t) && !out.includes(t)) out.push(t);
  }
  return out;
}
