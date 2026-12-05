/** THE NEWS BUS'S TEXT: what every news reader (news-bus.ts) makes of a source's raw words before the bus takes them — a title, a summary
 * and an outlet as plain text of a bounded length (markup out, the five XML entities and numeric references decoded, control and format
 * characters out, whitespace folded); a stand-in title where a source writes none (新浪's flash items); a link kept only when it is https
 * on the default port with no user; and the two ways a reader names an item when its source gives no id field: the id in its link, or a
 * short hash of its words (spec 2026-12-04-followed-company-news-design.md §5.2). Node built-ins only. */
import { createHash } from "node:crypto";

export const TITLE_MAX = 200,
  SUMMARY_MAX = 600,
  URL_MAX = 500,
  STAND_IN_MAX = 60;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** a character reference's character; a number that names no character leaves the reference as written */
const refChar = (n: number, m: string): string => (Number.isInteger(n) && n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : m);
/** the first `max` code points of `s` (a surrogate pair is one) */
const cut = (s: string, max: number): string => Array.from(s).slice(0, max).join("");

/** markup out (each tag a space); &amp; &lt; &gt; &quot; &apos; and numeric references decoded; \p{Cc} and \p{Cf} out; whitespace
 * folded to one space and trimmed; cut at `max` code points (never inside a surrogate pair). A non-string is "" */
export function plainText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  const text = raw
    // a tag or a comment parts the words on either side of it (</p><p>, <br>): one space, which the fold below cleans up
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?[A-Za-z][^<>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-f]{1,6});/gi, (m, e: string) => {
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

/** a plain text's stand-in title: a leading 【…】's inside, else the text before the first 。 ！ ？ ! ? or line break; at most
 * STAND_IN_MAX code points */
export function standInTitle(text: string): string {
  const t = text.trim();
  const inside = /^【([^】]*)】/.exec(t)?.[1]?.trim();
  const head = inside ? inside : (t.split(/[。！？!?\r\n]/, 1)[0] ?? "").trim();
  return cut(head, STAND_IN_MAX).trimEnd();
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
