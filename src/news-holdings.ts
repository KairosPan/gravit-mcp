// face/src/news-holdings.ts
/**
 * What the operator holds at the Account, for the news rule's `holdings` (spec 2026-12-04-followed-company-news-design.md
 * §5.3): `holdings` in the news rule is `desk/holdings.yml` joined with what the Account holds on every venue of the
 * operator's, real connected ones included. This module is the Account's half of that join; the file's half, and the
 * join itself, are its caller's. The price rules' `holdings` stays `desk/holdings.yml`'s alone: nothing here reaches
 * them.
 *
 * THE READ ({@link readAccountHoldings}). Three reads asked together, each in process through its route's cache
 * (src/account-proxy.ts `registerAccountProxy`: `holdings` and the `account` route's reader): the real holdings
 * (`GET /api/account/holdings`), the paper ones (`?paper=1`, the paper accounts alone) and the Account's read
 * (`GET /api/account`: the seats, their limits and the venues). Reads only: no route is added, none that orders, moves
 * or signs is touched, and nothing of an answer is logged. Any of the three failing is the whole read's failure, said in
 * words the Desk can show: `the Account did not answer: <code>`, `the Account answered <status>`, `the Account's
 * holdings answer is not the holdings shape`, or `the Account's seat answer is not JSON` (without it, gravit's own seat
 * cannot be told from the operator's).
 *
 * THE JOIN (plan 3 decision 10). The real rows' holdings, then the paper rows', with every line at a paper venue of
 * gravit's own seat ({@link seatPaperVenues}) left out: the positions gravit's seat takes there are not the operator's
 * holdings. A row counts when its class is one of {@link HOLDING_CLASSES}; cash, dollar stablecoins and money in an earn
 * product are money, not names. Each venue line of such a row is one {@link Holding}: its symbol the row's key after its
 * `<class>:`, its venue the line's `venueName` (else its `venue`), a negative amount a short, its size the amount's
 * magnitude, and a US share when the row is an `equity` whose symbol is a US ticker (src/symbols.ts `SYMBOL_RE`). Only
 * the US shares are matched for news ({@link usSymbolsOf}); the others are for the brief's context.
 *
 * GRAVIT'S SEAT. Found by name as the seat box finds it (src/seat.ts `seatView`, the seat's name the composed row's or
 * src/account-seat.ts `ACCOUNT_SEAT_NAME`): the venue ids in every limit's `allow` of its standing that the Account's
 * read marks paper among its venues. A limit's `allow` names venue ids, as a holdings line's `venue` does: the Account
 * checks a limit by `allow.includes(venue.id)` (account/src/portfolio/account/exchange.ts) and writes a line's `venue`
 * as the venue's id (account/src/portfolio/account/holdings.ts `byAsset`), so the two are compared as they are. The one
 * mapping is `*`, which the Account reads as every venue on the account: then every paper venue is the seat's.
 *
 * THE CADENCE ({@link createAccountHoldings}). The first call awaits a read (a call before it settles shares it); every
 * later call answers the last settled read at once, and starts one refresh, never two at once, when that read began
 * {@link ACCOUNT_HOLDINGS_EVERY_MS} or more ago. So the Account is asked at most once a minute, and a slow or hung
 * refresh never holds a later call: it answers the last read while the refresh runs. A failed read is the answer for its
 * minute as a good one is: the file's symbols then go on alone, and the reason says why. Every time is the injected
 * clock's (`opts.now`; the wall clock only when none is given, as the desk's other seams default).
 *
 * MODULE WEIGHT. Heavy: src/seat.ts by value, and through it the account proxy. tests/desk-weight.test.ts lists it, so
 * src/desk.ts may load it on first use only.
 * @module
 */
import type { AccountReader } from "./account-proxy.ts";
import { ACCOUNT_SEAT_NAME, seatUrl } from "./account-seat.ts";
import { seatView } from "./seat.ts";
import { SYMBOL_RE } from "./symbols.ts";
import { codeOf, type UpstreamAnswer, type UpstreamRouteRead } from "./upstream-proxy.ts";

/** One venue line the operator holds: its symbol, the venue's name, long or short, the size in the asset's units, and
 * whether it is a US share the news step matches. */
export interface Holding { symbol: string; venue: string; side: "long" | "short"; size: number; usShare: boolean }

/** The Account's reads the join asks: the `holdings` route's read in process, the `account` route's reader, and the
 * seat's name at the Account when the composed row names another than {@link ACCOUNT_SEAT_NAME}. */
export interface AccountRead { holdings: UpstreamRouteRead; account: AccountReader; seatName?: string }

/** How often the Account is asked at most: once a minute (spec §5.3). */
export const ACCOUNT_HOLDINGS_EVERY_MS = 60_000;

/** The row classes that are names for news: shares, coins, issuer-backed tokens and event contracts. */
export const HOLDING_CLASSES: readonly string[] = ["equity", "crypto", "rwa", "event"];

/** The holdings as read, or why they could not be. */
type HoldingsAnswer = { ok: true; holdings: Holding[] } | { ok: false; reason: string };

/** The holdings as {@link createAccountHoldings} serves them. */
export interface AccountHoldings {
  /** The last settled read (the first call awaits one). */
  read(): Promise<HoldingsAnswer>;
  /** {@link usSymbolsOf} of an ok read; rejects with `new Error(reason)` for a failed one. */
  usSymbols(): Promise<readonly string[]>;
}

const NOT_HOLDINGS = "the Account's holdings answer is not the holdings shape";
const SEAT_NOT_JSON = "the Account's seat answer is not JSON";

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** The venue ids of gravit's own seat's paper venues: the ids in every limit's `allow` of the seat's standing that the
 * Account's read marks paper among its venues, every paper venue for a `*`.
 * @param account - the Account's read (`GET /api/account`), parsed; any other value gives none.
 * @param seatName - the seat's name at the Account.
 * @param nowMs - the injected clock's now, for `seatView`. */
export function seatPaperVenues(account: unknown, seatName: string, nowMs: number): Set<string> {
  const view = seatView(account, seatName, seatUrl(), nowMs);
  const paper = (view.venues ?? []).filter((v) => v.paper && v.id !== "").map((v) => v.id);
  const allowed = new Set((view.seat?.limits ?? []).flatMap((l) => l.allow));
  return new Set(allowed.has("*") ? paper : paper.filter((id) => allowed.has(id)));
}

/** One {@link Holding} for each venue line of a row of a {@link HOLDING_CLASSES} class, the lines at a venue id in
 * `leaveOut` left out, in the answer's order. A row or a line without what a holding needs (a key under its class, a
 * venue, a non-zero amount) is passed over.
 * @param view - a holdings answer (`GET /api/account/holdings`), parsed.
 * @returns `undefined` when it carries no `rows` list: not the holdings shape. */
export function holdingsOf(view: unknown, leaveOut: ReadonlySet<string>): Holding[] | undefined {
  if (!isRecord(view) || !Array.isArray(view.rows)) return undefined;
  const out: Holding[] = [];
  for (const row of view.rows) {
    if (!isRecord(row) || typeof row.class !== "string" || !HOLDING_CLASSES.includes(row.class)) continue;
    const prefix = `${row.class}:`;
    if (typeof row.key !== "string" || !row.key.startsWith(prefix) || row.key.length === prefix.length || !Array.isArray(row.venues)) continue;
    const symbol = row.key.slice(prefix.length);
    const usShare = row.class === "equity" && SYMBOL_RE.test(symbol);
    for (const line of row.venues) {
      if (!isRecord(line) || typeof line.venue !== "string" || leaveOut.has(line.venue)) continue;
      const amount = line.amount;
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount === 0) continue;
      const venue = typeof line.venueName === "string" && line.venueName !== "" ? line.venueName : line.venue;
      out.push({ symbol, venue, side: amount < 0 ? "short" : "long", size: Math.abs(amount), usShare });
    }
  }
  return out;
}

/** The US shares' symbols, each once, in the order first held. */
export function usSymbolsOf(holdings: readonly Holding[]): string[] {
  return [...new Set(holdings.filter((h) => h.usShare).map((h) => h.symbol))];
}

/** One read's answer; a read that rejects is its failure's code, as src/seat.ts reads its reader. */
async function answerOf(read: () => Promise<UpstreamAnswer>): Promise<UpstreamAnswer> {
  try {
    return await read();
  } catch (err) {
    return { unreachable: codeOf(err) };
  }
}

/** Why a read failed, or `undefined` for a 2xx answer. */
function failureOf(answer: UpstreamAnswer): string | undefined {
  if (!("status" in answer)) return `the Account did not answer: ${answer.unreachable}`;
  if (answer.status < 200 || answer.status >= 300) return `the Account answered ${answer.status}`;
  return undefined;
}

/** An answer's body as JSON; `undefined` when it is none. */
function jsonOf(answer: UpstreamAnswer): unknown {
  if (!("status" in answer)) return undefined;
  try {
    return JSON.parse(answer.body);
  } catch {
    return undefined;
  }
}

/** The real holdings, then the operator's paper ones with gravit's own seat's paper venues left out; or why not.
 * Never rejects.
 * @param read - the Account's three reads.
 * @param nowMs - the injected clock's now, for `seatView`. */
export async function readAccountHoldings(read: AccountRead, nowMs: number): Promise<HoldingsAnswer> {
  const [real, paper, account] = await Promise.all([
    answerOf(() => read.holdings("")),
    answerOf(() => read.holdings("paper=1")),
    answerOf(() => read.account.read()),
  ]);
  const failure = [real, paper, account].map(failureOf).find((reason) => reason !== undefined);
  if (failure !== undefined) return { ok: false, reason: failure };
  const seats = jsonOf(account);
  if (seats === undefined) return { ok: false, reason: SEAT_NOT_JSON };
  const realHeld = holdingsOf(jsonOf(real), new Set());
  const paperHeld = holdingsOf(jsonOf(paper), seatPaperVenues(seats, read.seatName ?? ACCOUNT_SEAT_NAME, nowMs));
  if (realHeld === undefined || paperHeld === undefined) return { ok: false, reason: NOT_HOLDINGS };
  return { ok: true, holdings: [...realHeld, ...paperHeld] };
}

/** The holdings, read at most once every `everyMs` ({@link ACCOUNT_HOLDINGS_EVERY_MS}) on `now`: the first call awaits
 * a read; every later one answers the last settled read at once and starts one refresh, never two at once, when that
 * read began `everyMs` or more ago. */
export function createAccountHoldings(read: AccountRead, opts: { now?: () => number; everyMs?: number } = {}): AccountHoldings {
  const now = opts.now ?? Date.now;
  const everyMs = opts.everyMs ?? ACCOUNT_HOLDINGS_EVERY_MS;
  /** The last settled read, and when it began. */
  let last: { answer: HoldingsAnswer; began: number } | undefined;
  /** The read in flight, if any: at most one. */
  let flight: Promise<HoldingsAnswer> | undefined;

  const start = (): Promise<HoldingsAnswer> => {
    const began = now();
    const own = readAccountHoldings(read, began).then((answer) => {
      last = { answer, began };
      flight = undefined;
      return answer;
    });
    flight = own;
    return own;
  };

  const answer = (): Promise<HoldingsAnswer> => {
    if (last === undefined) return flight ?? start();
    if (flight === undefined && now() - last.began >= everyMs) void start();
    return Promise.resolve(last.answer);
  };

  return {
    read: answer,
    usSymbols: async () => {
      const r = await answer();
      if (!r.ok) throw new Error(r.reason);
      return usSymbolsOf(r.holdings);
    },
  };
}
