/** THE NEWS KEYS: what the two keyed news readers (Benzinga through Alpaca's market-data host, and Finnhub) share (spec
 * 2026-12-04-followed-company-news-design.md §5.2, "Keys"). The keys are three names in the Market's environment, which it reads from
 * NEWS_ENV_FILE at the repository's root (newsKeys); its start line says which are set and never a value (newsKeysLine). A keyed host is
 * asked through its own guard (keyedHosts: its hosts only, https, a GET with no body, a host paused a quarter of an hour after a 403, a 429
 * or a redirect). A refusal of the keys (a 401 or a 403) holds its reader until the New York date changes (credentialHold), said in
 * KEYED_WORDS; only a restart clears it sooner. An item that would carry a key out of the Market loses its link or is dropped
 * (withoutKeys). A key lives in the Market's memory only: never in a log line, a reason, a thrown error or a URL a reader sees. This
 * module prints nothing. */
import { et } from "../calendar.ts";
import type { CnHttp } from "./cn-http.ts";
import { politeHosts } from "./local-http.ts";
import type { BusItemIn } from "./news-bus.ts";

/** the file the keys are kept in, at the repository's root (gitignored), read by the Market's scripts beside .env.ifind */
export const NEWS_ENV_FILE = ".env.news";
/** the three names the Market reads: Alpaca's key id and secret (a pair, taken only whole) and Finnhub's key */
export const NEWS_KEY_NAMES = ["NEWS_ALPACA_KEY_ID", "NEWS_ALPACA_SECRET_KEY", "NEWS_FINNHUB_KEY"] as const;

export interface NewsKeys {
  alpaca?: { keyId: string; secret: string };
  finnhub?: string;
}

/** a key is at least KEY_LEAST and at most KEY_MOST characters, once trimmed */
const KEY_LEAST = 8,
  KEY_MOST = 200;
/** whitespace or a control character inside a key: it was pasted badly, and is not sent */
const MALFORMED = /[\s\p{Cc}]/u;

/** a key as set, trimmed, or nothing: one under KEY_LEAST or over KEY_MOST characters, or holding whitespace or a control character
 * inside, is no key */
function keyOf(raw: string | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const key = raw.trim();
  return key.length >= KEY_LEAST && key.length <= KEY_MOST && !MALFORMED.test(key) ? key : undefined;
}

/** the keys `env` holds under NEWS_KEY_NAMES: each trimmed; under 8 or over 200 characters, or whitespace or a control character inside:
 * absent; Alpaca's pair only whole */
export function newsKeys(env: Readonly<Record<string, string | undefined>>): NewsKeys {
  const [idName, secretName, finnhubName] = NEWS_KEY_NAMES;
  const keyId = keyOf(env[idName]);
  const secret = keyOf(env[secretName]);
  const finnhub = keyOf(env[finnhubName]);
  return {
    ...(keyId !== undefined && secret !== undefined ? { alpaca: { keyId, secret } } : {}),
    ...(finnhub !== undefined ? { finnhub } : {}),
  };
}

/** the Market's start line: which keys it holds, and where a missing one is set (the file named from market/, where the Market runs);
 * never a value */
export function newsKeysLine(keys: NewsKeys): string {
  const [idName, secretName, finnhubName] = NEWS_KEY_NAMES;
  const where = `../${NEWS_ENV_FILE}`;
  const alpaca = keys.alpaca ? "Benzinga (Alpaca) set" : `Benzinga (Alpaca) not set (${idName} and ${secretName} in ${where})`;
  const finnhub = keys.finnhub ? "Finnhub set" : `Finnhub not set (${finnhubName} in ${where})`;
  return `news keys: ${alpaca} · ${finnhub}`;
}

/** `http` limited to `hosts` as cnHosts limits it (https, the default port, no user, a listed host), a GET with no body (a body throws, and
 * nothing is sent), and polite (politeHosts): a host that answers 403, 429 or a redirect is paused PAUSE_MS for every reader over this
 * guard, an ask of it throwing "paused" meanwhile. What it throws names no URL's query or user, so never a key */
export function keyedHosts(http: CnHttp, hosts: readonly string[], o: { clock?: () => number } = {}): CnHttp {
  const polite = politeHosts(http, hosts, o);
  return async (url, init) => {
    if (init.body !== undefined) throw new Error("a request with a body is not sent: a keyed news host is read with a GET only");
    return polite(url, init);
  };
}

/** the New York date of `ms`, "YYYY-MM-DD" */
export function etDay(ms: number): string {
  const t = et(ms);
  return `${String(t.y).padStart(4, "0")}-${String(t.m).padStart(2, "0")}-${String(t.d).padStart(2, "0")}`;
}

/** a keyed reader's reason while its keys are refused */
export const KEYED_WORDS: Readonly<{ refused(vendor: "Alpaca" | "Finnhub", how: string): string }> = {
  refused: (vendor, how) =>
    `${vendor} refused ${vendor === "Alpaca" ? "the keys" : "the key"} in ${NEWS_ENV_FILE} (${how}); asked again on the next New York day or at a restart`,
};

/** a refusal held until the New York date changes; a reader keeps one for life, so only a restart clears it sooner */
export interface CredentialHold {
  /** the keys were refused now (`how`: what said so, as "HTTP 401"): held until the New York date is no longer today's */
  refuse(how: string): void;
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

/** `items` with no key left in them: a url holding a secret becomes null; an item whose title or summary holds one (or its id or outlet) is
 * dropped. A secret is looked for as written and as a URL's query would encode it; an empty one is no secret. The items handed in are not
 * changed */
export function withoutKeys(items: readonly BusItemIn[], secrets: readonly string[]): BusItemIn[] {
  const forms = [...new Set(secrets.filter((s) => s !== "").flatMap((s) => [s, encodeURIComponent(s)]))];
  if (forms.length === 0) return [...items];
  const holds = (text: unknown): boolean => typeof text === "string" && forms.some((f) => text.includes(f));
  const out: BusItemIn[] = [];
  for (const item of items) {
    if (holds(item.title) || holds(item.summary) || holds(item.id) || holds(item.outlet)) continue;
    out.push(holds(item.url) ? { ...item, url: null } : item);
  }
  return out;
}
