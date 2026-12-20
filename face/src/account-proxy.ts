// face/src/account-proxy.ts
/** The face's in-process reads of the Account (the service in the repo's `account/`, 127.0.0.1:4820,
 * `FACE_ACCOUNT_URL`): each read's path, query names, TTL and abort, and a cached reader over each (src/upstream-proxy.ts).
 * In gravit-agent this module also proxied the page's `/data/account/*` routes and the owner's writes; gravit-mcp has
 * no page, so only the reads the desk and the news rule use are left. The face holds no key and writes nothing here.
 * @module
 */
import { seatUrl } from "./account-seat.ts";
import { upstreamReads, type UpstreamAnswer, type UpstreamRead, type UpstreamReads, type UpstreamSettings } from "./upstream-proxy.ts";

/** The Account's reads the face proxies: `account` is its `GET /api/account`, `reach` its
 * `GET /api/account/connect/reach`, `books` its `GET /api/account/paper/books`, a `connected<X>` its
 * `GET /api/account/connected/<x>` (a connected venue's own data, plan A2), the rest `GET /api/account/<route>`;
 * the face's path is the same under `/data/account`. */
export type ReadRoute =
  | "account" | "market" | "compare" | "holdings" | "positions" | "statement" | "history" | "agents"
  | "venues" | "reach" | "keyfile" | "books"
  | "asset" | "funding" | "receive" | "earn" | "sellable" | "signinStatus"
  | "connectedExplore" | "connectedQuotes" | "connectedCandles" | "connectedBook" | "connectedTrades"
  | "identity" | "identityPending";

/** How long one answer is served without asking again, per route: the retired page's cadence (spec §5.1). */
export const ACCOUNT_TTL_MS: Readonly<Record<ReadRoute, number>> = {
  account: 15_000, market: 3_000, compare: 15_000,
  holdings: 8_000, positions: 10_000, statement: 10_000, history: 60_000, agents: 15_000,
  venues: 60_000, reach: 5_000, keyfile: 5_000, books: 5_000,
  asset: 5_000, funding: 60_000, receive: 60_000, earn: 15_000, sellable: 5_000, signinStatus: 1_000,
  connectedExplore: 20_000, connectedQuotes: 3_000, connectedCandles: 30_000, connectedBook: 2_000, connectedTrades: 2_000,
  identity: 2_000, identityPending: 1_000,
};

/** How long the Account may take, headers and body, per route: the reads that settle venue polls take
 * seconds, a first candles view waits for a source, and a cold venues or reach read probes every venue. */
export const ACCOUNT_ABORT_MS: Readonly<Record<ReadRoute, number>> = {
  account: 7_000, market: 7_000, compare: 7_000,
  holdings: 12_000, positions: 7_000, statement: 7_000, history: 12_000, agents: 7_000,
  venues: 30_000, reach: 30_000, keyfile: 30_000, books: 30_000,
  asset: 25_000, funding: 12_000, receive: 30_000, earn: 30_000, sellable: 30_000, signinStatus: 7_000,
  connectedExplore: 10_000, connectedQuotes: 7_000, connectedCandles: 25_000, connectedBook: 7_000, connectedTrades: 7_000,
  identity: 7_000, identityPending: 7_000,
};

/** The whitelist: route → allowed query names (`connectedExplore`'s `asset`, `form` and `region` ask by underlying,
 * its `source` then a comma list, each judged by the Account); a value is at most 240 characters
 * (`connectedQuotes`' `pairs` 2 000), each name at most once. */
export const ACCOUNT_QUERY: Readonly<Record<ReadRoute, readonly string[]>> = {
  account: ["fresh"],
  market: ["venue", "symbol"],
  compare: ["base", "side", "usd", "asset"],
  holdings: ["cost", "paper", "fresh"],
  positions: ["venue"],
  statement: ["fresh"],
  history: ["range", "paper", "venue"],
  agents: ["fresh"],
  venues: [],
  reach: ["connector"],
  keyfile: ["kind", "venue", "ref", "exchange"],
  books: [],
  asset: ["key", "fresh"],
  funding: ["venue", "limit"],
  receive: ["venue", "asset", "network"],
  earn: ["venue", "asset", "fresh"],
  sellable: ["fresh"],
  signinStatus: ["state"],
  connectedExplore: ["tab", "q", "key", "sort", "limit", "scope", "source", "asset", "form", "region"],
  connectedQuotes: ["pairs"],
  connectedCandles: ["venue", "symbol", "interval", "range", "before", "limit"],
  connectedBook: ["venue", "symbol", "depth"],
  connectedTrades: ["venue", "symbol", "limit"],
  identity: ["fresh"],
  identityPending: ["id", "fresh"],
};

/** The Account's answer — its status and its body as text — or the code of a fetch that failed. */
export type AccountAnswer = UpstreamAnswer;

/** `GET /api/account` through the `account` route's cache: what `seat.ts` reads. */
export interface AccountReader { read(fresh?: boolean): Promise<AccountAnswer> }

export interface AccountProxyDeps {
  /** The Account service; default `FACE_ACCOUNT_URL` or `http://127.0.0.1:4820`. */
  url?: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** The composed `mcp-account` row is disabled: every valid read answers `disabled` and never asks the Account. */
  disabled?: boolean;
  /** Per-route aborts in place of {@link ACCOUNT_ABORT_MS}, for the tests. */
  abortMs?: Partial<Record<ReadRoute, number>>;
}

/** The names whose value runs longer, by route, with theirs: `pairs` carries twelve `venue|symbol` markets, and one
 * market's symbol alone (a Polymarket slug) can run past a hundred characters — so its bound is its own, as the
 * stream's `markets` is. */
const LONG_VALUES: Readonly<Partial<Record<ReadRoute, ReadonlyMap<string, number>>>> = {
  connectedQuotes: new Map([["pairs", 2_000]]),
};
const INVALID = '{"ok":false,"error":"invalid account request"}';

/** A read's path under `/api/account` and `/data/account` where it is not `/<route>`. */
const READ_PATHS: Readonly<Partial<Record<ReadRoute, string>>> = {
  account: "", reach: "/connect/reach", books: "/paper/books", signinStatus: "/signin/status",
  connectedExplore: "/connected/explore", connectedQuotes: "/connected/quotes", connectedCandles: "/connected/candles",
  connectedBook: "/connected/book", connectedTrades: "/connected/trades",
  identity: "/identity", identityPending: "/identity/pending",
};
const subPath = (route: ReadRoute): string => READ_PATHS[route] ?? `/${route}`;

/** One read route as the core reads it: `/data/account<sub>` → `/api/account<sub>`, its names, TTL and abort. */
const readOf = (route: ReadRoute, abortMs: Partial<Record<ReadRoute, number>>): UpstreamRead => ({
  face: `/data/account${subPath(route)}`,
  upstream: `/api/account${subPath(route)}`,
  query: ACCOUNT_QUERY[route],
  ...(LONG_VALUES[route] === undefined ? {} : { long: LONG_VALUES[route] }),
  ttlMs: ACCOUNT_TTL_MS[route],
  abortMs: abortMs[route] ?? ACCOUNT_ABORT_MS[route],
});

interface Settings extends UpstreamSettings {
  abortMs: Partial<Record<ReadRoute, number>>;
}

const settingsOf = (deps: AccountProxyDeps): Settings => ({
  url: (deps.url ?? seatUrl()).replace(/\/+$/, ""),
  doFetch: deps.fetch ?? fetch,
  now: deps.now ?? Date.now,
  disabled: deps.disabled === true,
  invalid: INVALID,
  abortMs: deps.abortMs ?? {},
});

/** The `account` route's reads as a reader: `GET /api/account` through that route's cache. */
const readerOf = (reads: UpstreamReads): AccountReader => ({ read: (fresh = false) => reads.read("", fresh) });

/** The `account` route's reader, with no route registered: `GET /api/account` through its own cache. */
export function createAccountReader(deps: AccountProxyDeps = {}): AccountReader {
  const s = settingsOf(deps);
  return readerOf(upstreamReads(readOf("account", s.abortMs), s));
}


/** One read route's cached reads over the Account: `GET /api/account<sub>`, its names, TTL and abort. */
export function accountReadOf(route: ReadRoute, deps: AccountProxyDeps = {}): UpstreamReads {
  const s = settingsOf(deps);
  return upstreamReads(readOf(route, s.abortMs), s);
}
