/** THE NEWS KEYS: what the two keyed news readers (Benzinga through Alpaca's market-data host, and Finnhub) share (spec
 * 2026-12-04-followed-company-news-design.md §5.2, "Keys"). The keys are three names in the Market's environment, which it reads from
 * NEWS_ENV_FILE at the repository's root (newsKeys); its start line says which are set, which are set but not usable and why, and never a
 * value (newsKeysLine), and so does the bus's reason for a source whose key is set but not usable (newsOffReasons). A keyed host is asked
 * through its own guard (keyedHosts: its hosts only, https, a GET with no body, a host paused
 * a quarter of an hour after a 403, a 429 or a redirect). A refusal of the keys (Benzinga's: a REST 401, or the stream's authentication
 * error; Finnhub's: a 401, or a 403 on its general news) holds its reader until the New York date changes (credentialHold), said in
 * KEYED_WORDS from the status alone; only a restart clears it sooner. An item that
 * would carry a key out of the Market loses its link or is dropped (withoutKeys). A key lives in the Market's memory only: never in a log
 * line, a reason, a thrown error or a URL a reader sees. This module prints nothing. */
import { et } from "../calendar.ts";
import type { CnHttp } from "./cn-http.ts";
import { politeHosts } from "./local-http.ts";
import type { BusItemIn } from "./news-bus.ts";
import { plainText, RAW_MAX } from "./news-text.ts";

/** the file the keys are kept in, at the repository's root (gitignored), read by the Market's scripts beside .env.ifind */
export const NEWS_ENV_FILE = ".env.news";
/** the three names the Market reads: Alpaca's key id and secret (a pair, taken only whole) and Finnhub's key */
export const NEWS_KEY_NAMES = ["NEWS_ALPACA_KEY_ID", "NEWS_ALPACA_SECRET_KEY", "NEWS_FINNHUB_KEY"] as const;
export type NewsKeyName = (typeof NEWS_KEY_NAMES)[number];
/** why a name that is set gives no key: its length, a character a key does not hold, (Alpaca's) the other half of the pair not set, or the
 * name read with a byte-order mark glued to it (a file saved with one: node's loader keeps the mark, so the file's first name arrives as
 * another) */
export type NewsKeyFault = "length" | "characters" | "pair" | "bom";
/** the byte-order mark (U+FEFF, the zero-width no-break space) a file saved "with BOM" begins with */
const BOM = String.fromCodePoint(0xfeff);

export interface NewsKeys {
  alpaca?: { keyId: string; secret: string };
  finnhub?: string;
  /** the names set but not usable, in NEWS_KEY_NAMES' order, each with its fault, never a value; a half-set pair names the half not set.
   * Absent when there is none */
  rejected?: readonly { name: NewsKeyName; fault: NewsKeyFault }[];
}

/** a key is at least KEY_LEAST and at most KEY_MOST characters, once trimmed */
const KEY_LEAST = 8,
  KEY_MOST = 200;
/** a key's characters: printable ASCII, U+0021 to U+007E, but no quote (U+0022, U+0027, U+0060). A space, a control character or one past
 * ASCII was pasted badly, and one above U+00FF would make every ask with it throw */
const keyChar = (c: number): boolean => c >= 0x21 && c <= 0x7e && c !== 0x22 && c !== 0x27 && c !== 0x60;

/** what a name holds: nothing (unset, or blank once trimmed), a key (trimmed), or a fault */
function readKey(raw: string | undefined): { key: string } | { fault: "length" | "characters" } | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim();
  if (key === "") return null;
  if (key.length < KEY_LEAST || key.length > KEY_MOST) return { fault: "length" };
  for (let i = 0; i < key.length; i++) if (!keyChar(key.charCodeAt(i))) return { fault: "characters" };
  return { key };
}

/** what `name` holds in `env`: readKey's answer; not set, but set with the byte-order mark before it (not blank): that fault */
function readName(env: Readonly<Record<string, string | undefined>>, name: NewsKeyName): { key: string } | { fault: "length" | "characters" | "bom" } | null {
  const read = readKey(env[name]);
  if (read !== null) return read;
  return readKey(env[`${BOM}${name}`]) !== null ? { fault: "bom" } : null;
}

/** the keys `env` holds under NEWS_KEY_NAMES: each trimmed; under 8 or over 200 characters, or a character outside printable ASCII or a
 * quote inside: no key, its name in `rejected`; a name found only with the byte-order mark before it: no key, its name in `rejected`;
 * Alpaca's pair only whole, a half set alone naming the other half in `rejected` */
export function newsKeys(env: Readonly<Record<string, string | undefined>>): NewsKeys {
  const [idName, secretName, finnhubName] = NEWS_KEY_NAMES;
  const id = readName(env, idName);
  const secret = readName(env, secretName);
  const finnhub = readName(env, finnhubName);
  const rejected: { name: NewsKeyName; fault: NewsKeyFault }[] = [];
  let alpaca: { keyId: string; secret: string } | undefined;
  if (id !== null && "key" in id && secret !== null && "key" in secret) alpaca = { keyId: id.key, secret: secret.key };
  else if (id !== null || secret !== null) {
    for (const [name, read] of [[idName, id], [secretName, secret]] as const) {
      if (read === null) rejected.push({ name, fault: "pair" });
      else if ("fault" in read) rejected.push({ name, fault: read.fault });
    }
  }
  if (finnhub !== null && "fault" in finnhub) rejected.push({ name: finnhubName, fault: finnhub.fault });
  return {
    ...(alpaca !== undefined ? { alpaca } : {}),
    ...(finnhub !== null && "key" in finnhub ? { finnhub: finnhub.key } : {}),
    ...(rejected.length > 0 ? { rejected } : {}),
  };
}

/** a fault in the start line's words */
const FAULT_WORDS: Readonly<Record<NewsKeyFault, string>> = {
  length: `not a key: under ${KEY_LEAST} or over ${KEY_MOST} characters`,
  characters: "not a key: it holds a space, a quote or a character outside printable ASCII",
  pair: "not set, and the pair is used only whole",
  bom: "the file begins with a byte-order mark: save it as UTF-8 without one",
};
/** a fault in the bus's words, after its name (newsOffReasons): short, so that two of them fit a reason's 200 characters */
const OFF_WORDS: Readonly<Record<NewsKeyFault, string>> = {
  length: "is under 8 or over 200 characters",
  characters: "holds a space, a quote or a character outside printable ASCII",
  pair: "is not set, and the pair is used only whole",
  bom: "is lost to a byte-order mark: save as UTF-8 without one",
};

/** the news bus's reason for a keyed source that has no reader because a name it needs is set but not usable (news-bus.ts
 * NewsBusOptions.offReasons, in place of its "set …"): each such name with its fault, never a value; none for a source with no such name */
export function newsOffReasons(keys: NewsKeys): Partial<Record<"benzinga" | "finnhub", string>> {
  const [idName, secretName, finnhubName] = NEWS_KEY_NAMES;
  const said = (names: readonly NewsKeyName[]): string => {
    const faults = (keys.rejected ?? []).filter((r) => names.includes(r.name)).map((r) => `${r.name} ${OFF_WORDS[r.fault]}`);
    return faults.length === 0 ? "" : `set but not usable in ${NEWS_ENV_FILE}: ${faults.join("; ")}`;
  };
  const benzinga = said([idName, secretName]);
  const finnhub = said([finnhubName]);
  return { ...(benzinga !== "" ? { benzinga } : {}), ...(finnhub !== "" ? { finnhub } : {}) };
}

/** the Market's start line: which keys it holds, which are set but not usable and why, and where each is set (the file named from
 * market/, where the Market runs); never a value */
export function newsKeysLine(keys: NewsKeys): string {
  const [idName, secretName, finnhubName] = NEWS_KEY_NAMES;
  const where = `../${NEWS_ENV_FILE}`;
  const faults = (names: readonly NewsKeyName[]): string =>
    (keys.rejected ?? [])
      .filter((r) => names.includes(r.name))
      .map((r) => `${r.name} in ${where}: ${FAULT_WORDS[r.fault]}`)
      .join("; ");
  const alpacaFaults = faults([idName, secretName]);
  const finnhubFaults = faults([finnhubName]);
  const alpaca = keys.alpaca
    ? "Benzinga (Alpaca) set"
    : alpacaFaults !== ""
      ? `Benzinga (Alpaca) set but not usable (${alpacaFaults})`
      : `Benzinga (Alpaca) not set (${idName} and ${secretName} in ${where})`;
  const finnhub = keys.finnhub
    ? "Finnhub set"
    : finnhubFaults !== ""
      ? `Finnhub set but not usable (${finnhubFaults})`
      : `Finnhub not set (${finnhubName} in ${where})`;
  return `news keys: ${alpaca} · ${finnhub}`;
}

/** what a keyed guard asks, in its refusal of any other URL */
const KEYED_ONLY = "a keyed news reader asks its own hosts only, over https, at the default port, with no user";

/** `http` limited to `hosts` (https, the default port, no user or password, a listed host: cnHosts' rule, checked here first in this
 * guard's own words, which name the URL's protocol and host only), a GET with no body (a body, even an empty one, throws, and nothing is
 * sent), and polite (politeHosts): a host that answers 403, 429 or a redirect is paused PAUSE_MS for every reader over this guard, an ask
 * of it throwing "paused" meanwhile. `http` must never follow a redirect (realCnHttp does not): the keys ride in custom headers, which a
 * redirect to another origin carries along. A 3xx is handed back without its location, so no reader can quote it */
export function keyedHosts(http: CnHttp, hosts: readonly string[], o: { clock?: () => number } = {}): CnHttp {
  const polite = politeHosts(http, hosts, o);
  return async (url, init) => {
    let u: URL | undefined;
    try {
      u = new URL(url);
    } catch {
      /* said below, without the text asked */
    }
    if (u === undefined) throw new Error(`a URL that cannot be read is not asked: ${KEYED_ONLY}`);
    if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.port !== "" || !hosts.includes(u.hostname))
      throw new Error(`${u.protocol}//${u.host} is not asked: ${KEYED_ONLY}`);
    if (init.body !== undefined) throw new Error("a request with a body is not sent: a keyed news host is read with a GET only");
    const reply = await polite(url, init);
    return { status: reply.status, bytes: reply.bytes, ...(reply.contentType !== undefined ? { contentType: reply.contentType } : {}) };
  };
}

/** the New York date of `ms`, "YYYY-MM-DD" */
export function etDay(ms: number): string {
  const t = et(ms);
  return `${String(t.y).padStart(4, "0")}-${String(t.m).padStart(2, "0")}-${String(t.d).padStart(2, "0")}`;
}

/** what refused the keys: an HTTP status, or the stream's authentication. A closed set, so no vendor text reaches a reason */
export type KeyRefusal = number | "stream";

/** a keyed reader's reason while its keys are refused, built from the refusal alone: `HTTP <status>`, or the stream's fixed words (what
 * is not a number is taken as the stream's) */
export const KEYED_WORDS: Readonly<{ refused(vendor: "Alpaca" | "Finnhub", how: KeyRefusal): string }> = {
  refused: (vendor, how) =>
    `${vendor} refused ${vendor === "Alpaca" ? "the keys" : "the key"} in ${NEWS_ENV_FILE} (${typeof how === "number" ? `HTTP ${how}` : "the stream's authentication"}); asked again on the next New York day or at a restart`,
};

/** a refusal held until the New York date changes; a reader keeps one for life, so only a restart clears it sooner */
export interface CredentialHold {
  /** the keys were refused now (`how`: the status that said so, or "stream"): held until the New York date is no longer today's */
  refuse(how: KeyRefusal): void;
  held(): boolean;
  /** KEYED_WORDS.refused while held, else undefined */
  reason(): string | undefined;
}

export function credentialHold(vendor: "Alpaca" | "Finnhub", clock: () => number): CredentialHold {
  let refused: { day: string; reason: string } | undefined;
  const held = (): boolean => {
    if (refused !== undefined && etDay(clock()) !== refused.day) refused = undefined;
    return refused !== undefined;
  };
  return {
    refuse(how) {
      refused = { day: etDay(clock()), reason: KEYED_WORDS.refused(vendor, how) };
    },
    held,
    reason: () => (held() ? refused?.reason : undefined),
  };
}

/** `text` percent-decoded, or as written when it does not decode */
const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** `items` with no key left in them, as a keyed reader hands its built items to the sink (it applies this to them first, with its own
 * keys): a url holding a secret becomes null; an item whose title or summary holds one (or its id or outlet) is dropped. A secret is
 * looked for as written and as a URL's query would encode it, in each text as written and one decoding step on: its character references
 * decoded as the bus's own plain text decodes them again (news-text.ts plainText), and its percent-encoding decoded. One shorter than a key
 * (KEY_LEAST) is no secret. The items handed in are not changed */
export function withoutKeys(items: readonly BusItemIn[], secrets: readonly string[]): BusItemIn[] {
  const forms = [...new Set(secrets.filter((s) => s.length >= KEY_LEAST).flatMap((s) => [s, encodeURIComponent(s)]))];
  if (forms.length === 0) return [...items];
  const holds = (text: unknown): boolean =>
    typeof text === "string" && [text, plainText(text, RAW_MAX), decoded(text)].some((t) => forms.some((f) => t.includes(f)));
  const out: BusItemIn[] = [];
  for (const item of items) {
    if (holds(item.title) || holds(item.summary) || holds(item.id) || holds(item.outlet)) continue;
    out.push(holds(item.url) ? { ...item, url: null } : item);
  }
  return out;
}
