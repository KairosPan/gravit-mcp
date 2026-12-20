// face/tests/news-holdings.test.ts
/** The Account's holdings for the news rule's `holdings` (src/news-holdings.ts; spec 2026-12-04 §5.3, plan 3 decision
 * 10): the real rows and the paper rows joined, gravit's own seat's paper venues left out (the venues its trade limits
 * name), the classes kept, a short and a US share told; a failed read and why; and the reader that
 * asks the Account at most once a minute, answers its last settled read meanwhile, keeps the last good holdings through
 * a failed refresh with the reason beside them, and is never held by a hung refresh. Fakes answer by query: no Account
 * is reached. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_HOLDINGS_EVERY_MS, HOLDING_CLASSES, createAccountHoldings, holdingsOf, readAccountHoldings, seatPaperVenues, usSymbolsOf,
  type AccountRead, type Holding,
} from "../src/news-holdings.ts";
import { ACCOUNT_SEAT_NAME } from "../src/account-seat.ts";
import type { UpstreamAnswer } from "../src/upstream-proxy.ts";

const NOW = Date.parse("2026-12-05T15:00:00Z");
const SEC = 1_000;
const SEAT = "0x00000000000000000000000000000000000000a1";
const OTHER = "0x00000000000000000000000000000000000000b2";

/** A limit of the Account's read's `spend`, the agent's by address; a trading limit unless `scope` says another. */
const limit = (agent: string, allow: unknown, scope = "trade") => ({
  agent, scope, allow, perPaymentUsd: 100, budgetUsd: 1_000, spentUsd: 0, reservedUsd: 0, validUntil: "2026-12-31T00:00:00Z", expired: false,
});

/** The Account's read (`GET /api/account`): gravit's seat admitted, its one limit trading at `alpaca-paper`; `alpaca`
 * and `okx` real, `alpaca-paper` and `my-paper` paper. */
const ACCOUNT = {
  ok: true,
  keys: [{ name: ACCOUNT_SEAT_NAME, status: "ok", address: SEAT }],
  requests: [],
  spend: [limit(SEAT, ["alpaca-paper"])],
  cards: [],
  venues: [
    { id: "alpaca", name: "Alpaca", usd: 2_000 },
    { id: "okx", name: "OKX", usd: 40_000 },
    { id: "alpaca-paper", name: "Alpaca paper", paper: true, usd: 100_000 },
    { id: "my-paper", name: "My paper", paper: true, usd: 50_000 },
  ],
};

/** One venue line of a holdings row; the Account always names the venue, a line here may not (the fallback). */
const line = (venue: string, amount: number, venueName?: string) => ({ venue, ...(venueName === undefined ? {} : { venueName }), amount, usd: Math.abs(amount) * 10 });
type Line = ReturnType<typeof line>;
/** One holdings row, as the Account's `byAsset` gives it. */
const row = (key: string, lines: Line[]) => ({
  key, asset: key.slice(key.indexOf(":") + 1), class: key.slice(0, key.indexOf(":")),
  amount: lines.reduce((s, l) => s + l.amount, 0), usd: lines.reduce((s, l) => s + l.usd, 0), venues: lines,
});
const view = (rows: unknown[], paper = false) => ({
  ok: true, asOf: "2026-12-05T14:59:58.000Z", totalUsd: 1, rows, money: {}, change24h: {}, missing: [], ...(paper ? { paper: true } : {}),
});

/** The real read: NVDA at alpaca (its line unnamed), BTC at OKX, dollars at Alpaca. */
const REAL = view([
  row("equity:NVDA", [line("alpaca", 10)]),
  row("crypto:BTC", [line("okx", 0.5, "OKX")]),
  row("cash:USD", [line("alpaca", 1_000, "Alpaca")]),
]);
/** The paper read: the operator's AAPL at my-paper, gravit's TSLA at alpaca-paper. */
const PAPER = view([
  row("equity:AAPL", [line("my-paper", 5, "My paper")]),
  row("equity:TSLA", [line("alpaca-paper", 3, "Alpaca paper")]),
], true);

const json = (body: unknown, status = 200): UpstreamAnswer => ({ status, body: JSON.stringify(body) });

type Answers = { real?: () => Promise<UpstreamAnswer>; paper?: () => Promise<UpstreamAnswer>; account?: () => Promise<UpstreamAnswer> };

/** An {@link AccountRead} of fakes that answer by query - the real read, `paper=1`, the seats - and every ask kept in
 * order (`holdings?<query>`, `account`, `account fresh`). Any other query is the proxy's 400. */
function accountRead(answers: Answers = {}, seatName?: string): { read: AccountRead; asked: string[] } {
  const asked: string[] = [];
  const read: AccountRead = {
    holdings: async (query, fresh = false) => {
      asked.push(`holdings?${query}${fresh ? " fresh" : ""}`);
      if (query === "") return (answers.real ?? (async () => json(REAL)))();
      if (query === "paper=1") return (answers.paper ?? (async () => json(PAPER)))();
      return { status: 400, body: '{"ok":false,"error":"invalid account request"}' };
    },
    account: {
      read: async (fresh = false) => {
        asked.push(fresh ? "account fresh" : "account");
        return (answers.account ?? (async () => json(ACCOUNT)))();
      },
    },
    ...(seatName === undefined ? {} : { seatName }),
  };
  return { read, asked };
}

const hold = (symbol: string, venue: string, side: "long" | "short", size: number, usShare: boolean): Holding => ({ symbol, venue, side, size, usShare });

/** What `p` settled with before a timer turn, or `"held"` when it had not. */
const atOnce = <T>(p: Promise<T>): Promise<T | "held"> => Promise.race([p, new Promise<"held">((r) => setTimeout(() => r("held"), 0))]);

test("the spec's values: at most once a minute, the classes equity, crypto, rwa and event", () => {
  assert.equal(ACCOUNT_HOLDINGS_EVERY_MS, 60_000);
  assert.deepEqual(HOLDING_CLASSES, ["equity", "crypto", "rwa", "event"]);
});

test("real rows and the operator's paper rows; gravit's own seat's paper venue left out", async () => {
  const { read, asked } = accountRead();
  const r = await readAccountHoldings(read, NOW);
  assert.deepEqual(r, {
    ok: true,
    holdings: [
      hold("NVDA", "alpaca", "long", 10, true),
      hold("BTC", "OKX", "long", 0.5, false),
      hold("AAPL", "My paper", "long", 5, true),
    ],
  });
  assert.ok(r.ok && !r.holdings.some((h) => h.symbol === "TSLA"), "gravit's paper TSLA at alpaca-paper is not the operator's");
  assert.ok(r.ok && !r.holdings.some((h) => h.symbol === "USD"), "cash is no holding for news");
  assert.deepEqual(usSymbolsOf(r.ok ? r.holdings : []), ["NVDA", "AAPL"]);
  assert.deepEqual(asked, ["holdings?", "holdings?paper=1", "account"], "the three reads, each through its route's cache, none fresh");
});

test("a paper position of gravit's seat never becomes a name; a real position at a venue its seat trades does", async () => {
  /* gravit's seat may trade at alpaca (real) and alpaca-paper: only the paper one is left out */
  const seats = { ...ACCOUNT, spend: [limit(SEAT, ["alpaca", "alpaca-paper"])] };
  const real = view([row("equity:TSLA", [line("alpaca", 2, "Alpaca")])]);
  const { read } = accountRead({ real: async () => json(real), account: async () => json(seats) });
  const r = await readAccountHoldings(read, NOW);
  assert.deepEqual(r, { ok: true, holdings: [hold("TSLA", "Alpaca", "long", 2, true), hold("AAPL", "My paper", "long", 5, true)] });
  assert.deepEqual(usSymbolsOf(r.ok ? r.holdings : []), ["TSLA", "AAPL"], "TSLA is a name for its real line alone");
  /* the same paper row with no seat named gravit at the Account: the operator's own */
  const noSeat = accountRead({ account: async () => json({ ...ACCOUNT, keys: [], spend: [] }) });
  assert.deepEqual(usSymbolsOf(((await readAccountHoldings(noSeat.read, NOW)) as { holdings: Holding[] }).holdings), ["NVDA", "AAPL", "TSLA"]);
  /* the composed row's seat name is the one looked up */
  const renamed = accountRead({ account: async () => json({ ...ACCOUNT, keys: [{ name: "desk", status: "ok", address: SEAT }] }) }, "desk");
  assert.deepEqual(usSymbolsOf(((await readAccountHoldings(renamed.read, NOW)) as { holdings: Holding[] }).holdings), ["NVDA", "AAPL"]);
});

test("a seat holding only a payees approval with allow * leaves the operator's paper positions among the holdings", async () => {
  /* the Account keeps a `*` only on a payees approval ("any payee"): it names no venue */
  const seats = { ...ACCOUNT, spend: [limit(SEAT, ["*"], "payees")] };
  const { read } = accountRead({ account: async () => json(seats) });
  assert.deepEqual(seatPaperVenues(seats, ACCOUNT_SEAT_NAME, NOW), new Set());
  assert.deepEqual(await readAccountHoldings(read, NOW), {
    ok: true,
    holdings: [
      hold("NVDA", "alpaca", "long", 10, true),
      hold("BTC", "OKX", "long", 0.5, false),
      hold("AAPL", "My paper", "long", 5, true),
      hold("TSLA", "Alpaca paper", "long", 3, true),
    ],
  });
});

test("seatPaperVenues: the paper venue ids its trade limits name; a venues, earn or payees approval and a * name none", () => {
  assert.deepEqual(seatPaperVenues(ACCOUNT, ACCOUNT_SEAT_NAME, NOW), new Set(["alpaca-paper"]));
  const two = { ...ACCOUNT, spend: [limit(SEAT, ["alpaca", "alpaca-paper"]), limit(SEAT, ["my-paper"])] };
  assert.deepEqual(seatPaperVenues(two, ACCOUNT_SEAT_NAME, NOW), new Set(["alpaca-paper", "my-paper"]), "a real venue in allow is not paper");
  assert.deepEqual(seatPaperVenues({ ...ACCOUNT, spend: [limit(SEAT, ["my-paper"], "trade")] }, ACCOUNT_SEAT_NAME, NOW), new Set(["my-paper"]), "a trading limit names its venue ids");
  /* the final review's M11: a venues approval moves money and an earn one supplies it; neither lets the seat open a
   * position that is a name, and an owner's * on venues is written out as every venue: the operator's own paper
   * positions there stay names */
  assert.deepEqual(seatPaperVenues({ ...ACCOUNT, spend: [limit(SEAT, ["my-paper", "alpaca-paper"], "venues")] }, ACCOUNT_SEAT_NAME, NOW), new Set(), "a venues approval names none");
  assert.deepEqual(seatPaperVenues({ ...ACCOUNT, spend: [limit(SEAT, ["alpaca-paper"], "earn")] }, ACCOUNT_SEAT_NAME, NOW), new Set(), "nor an earn limit");
  assert.deepEqual(seatPaperVenues({ ...ACCOUNT, spend: [limit(SEAT, ["my-paper"], "payees")] }, ACCOUNT_SEAT_NAME, NOW), new Set(), "a payees approval names payees, not venues");
  assert.deepEqual(seatPaperVenues({ ...ACCOUNT, spend: [limit(SEAT, ["*"], "trade")] }, ACCOUNT_SEAT_NAME, NOW), new Set(), "a * is never every venue");
  assert.deepEqual(seatPaperVenues({ ...ACCOUNT, spend: [limit(OTHER, ["my-paper"])] }, ACCOUNT_SEAT_NAME, NOW), new Set(), "another agent's limit is not the seat's");
  assert.deepEqual(seatPaperVenues(ACCOUNT, ACCOUNT_SEAT_NAME.toUpperCase(), NOW), new Set(["alpaca-paper"]), "the seat's name as seat.ts reads it");
  assert.deepEqual(seatPaperVenues(ACCOUNT, "desk", NOW), new Set(), "no seat by that name");
  assert.deepEqual(seatPaperVenues("not the Account's read", ACCOUNT_SEAT_NAME, NOW), new Set());
});

test("a negative amount is a short; a six-digit equity is no US share", () => {
  const rows = view([
    row("equity:TSLA", [line("alpaca", -3, "Alpaca")]),
    row("equity:600519", [line("futu", 100, "Futu")]),
    row("crypto:ETH", [line("okx", -2, "OKX")]),
    row("rwa:USDY", [line("ondo", 50, "Ondo")]),
    row("event:KXFED-25DEC-T4.00:YES", [line("kalshi", 20, "Kalshi")]),
    row("stable:USDC", [line("okx", 300, "OKX")]),
    row("earn:okx:simple-usdc", [line("okx", 100, "OKX")]),
  ]);
  assert.deepEqual(holdingsOf(rows, new Set()), [
    hold("TSLA", "Alpaca", "short", 3, true),
    hold("600519", "Futu", "long", 100, false),
    hold("ETH", "OKX", "short", 2, false),
    hold("USDY", "Ondo", "long", 50, false),
    hold("KXFED-25DEC-T4.00:YES", "Kalshi", "long", 20, false),
  ]);
});

test("one holding a line: a row held at two venues is two holdings; a line at a venue left out is dropped alone", () => {
  const rows = view([row("equity:NVDA", [line("alpaca", 10, "Alpaca"), line("ibkr", 4, "IBKR")])]);
  assert.deepEqual(holdingsOf(rows, new Set()), [hold("NVDA", "Alpaca", "long", 10, true), hold("NVDA", "IBKR", "long", 4, true)]);
  assert.deepEqual(holdingsOf(rows, new Set(["ibkr"])), [hold("NVDA", "Alpaca", "long", 10, true)]);
  assert.deepEqual(usSymbolsOf(holdingsOf(rows, new Set()) ?? []), ["NVDA"], "each symbol once");
});

test("holdingsOf: no rows is not the holdings shape; an odd row or line is passed over", () => {
  for (const odd of [null, "rows", [], { ok: true }, { rows: "none" }]) assert.equal(holdingsOf(odd, new Set()), undefined, JSON.stringify(odd));
  assert.deepEqual(holdingsOf(view([]), new Set()), []);
  const rows = view([
    "not a row",
    { key: "equity:AMD", class: "equity", venues: "alpaca" },
    { key: "crypto:SOL", class: "equity", venues: [line("okx", 1, "OKX")] },
    row("equity:INTC", [line("alpaca", 0, "Alpaca"), { venue: "alpaca", venueName: "Alpaca", amount: "7", usd: 0 } as unknown as Line, line("ibkr", 6, "IBKR")]),
  ]);
  assert.deepEqual(holdingsOf(rows, new Set()), [hold("INTC", "IBKR", "long", 6, true)]);
});

test("a watched address's line is marked watched; every other line carries no such field", () => {
  /* the Account's `watched: true` line flag: an address the owner watches, not one proven theirs (plan 4's brief says so) */
  const watched = { ...line("0xabc", 2, "Watched wallet"), watched: true };
  const rows = view([
    row("crypto:ETH", [watched as Line, line("okx", 1, "OKX")]),
    row("crypto:SOL", [{ ...line("0xdef", 3, "Other wallet"), watched: "yes" } as unknown as Line, { ...line("0x123", 4, "Third wallet"), watched: false } as unknown as Line]),
  ]);
  assert.deepEqual(holdingsOf(rows, new Set()), [
    { ...hold("ETH", "Watched wallet", "long", 2, false), watched: true },
    hold("ETH", "OKX", "long", 1, false),
    hold("SOL", "Other wallet", "long", 3, false),
    hold("SOL", "Third wallet", "long", 4, false),
  ]);
  const [first, second] = holdingsOf(rows, new Set()) ?? [];
  assert.equal(first?.watched, true);
  assert.ok(second !== undefined && !("watched" in second), "absent, never undefined, on a line the Account does not mark");
});

test("a failed read says why and gives no holdings", async () => {
  const down = async (): Promise<UpstreamAnswer> => ({ unreachable: "ECONNREFUSED" });
  const refused = async (): Promise<UpstreamAnswer> => json({ ok: false, refusal: { code: "E_ACCOUNT_BAD_ACTION" } }, 409);
  const thrown = async (): Promise<UpstreamAnswer> => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ETIMEDOUT" } }); };
  const notHoldings = async (): Promise<UpstreamAnswer> => json({ ok: true });
  const notJson = async (): Promise<UpstreamAnswer> => ({ status: 200, body: "<html>" });
  const cases: Array<[keyof Answers, () => Promise<UpstreamAnswer>, string]> = [
    ["real", down, "the Account did not answer: ECONNREFUSED"],
    ["real", refused, "the Account answered 409"],
    ["real", thrown, "the Account did not answer: ETIMEDOUT"],
    ["real", notHoldings, "the Account's holdings answer is not the holdings shape"],
    ["real", notJson, "the Account's holdings answer is not the holdings shape"],
    ["paper", down, "the Account did not answer: ECONNREFUSED"],
    ["paper", refused, "the Account answered 409"],
    ["paper", notHoldings, "the Account's holdings answer is not the holdings shape"],
    ["account", down, "the Account did not answer: ECONNREFUSED"],
    ["account", async () => json({ ok: false, error: "the account layer is not mounted (--classic)" }, 404), "the Account answered 404"],
    ["account", thrown, "the Account did not answer: ETIMEDOUT"],
    ["account", notJson, "the Account's seat answer is not JSON"],
  ];
  for (const [which, answer, reason] of cases) {
    const { read } = accountRead({ [which]: answer });
    assert.deepEqual(await readAccountHoldings(read, NOW), { ok: false, reason }, `${which}: ${reason}`);
  }
  const disabled = accountRead({ real: async () => ({ unreachable: "disabled" }), paper: async () => ({ unreachable: "disabled" }), account: async () => ({ unreachable: "disabled" }) });
  assert.deepEqual(await readAccountHoldings(disabled.read, NOW), { ok: false, reason: "the Account did not answer: disabled" });
});

test("once a minute, and a hung read never holds a later call", async () => {
  let now = NOW;
  let gate: Promise<void> | undefined;
  let real = REAL;
  const { read, asked } = accountRead({
    real: async () => { if (gate !== undefined) await gate; return json(real); },
  });
  const reads = (): number => asked.filter((a) => a === "holdings?").length;
  const h = createAccountHoldings(read, { now: () => now });

  /* the first call awaits a read; a second before it settles shares it */
  const first = h.usSymbols();
  const beside = h.usSymbols();
  assert.deepEqual(await first, ["NVDA", "AAPL"]);
  assert.deepEqual(await beside, ["NVDA", "AAPL"]);
  assert.equal(reads(), 1, "one read for both");
  assert.equal(asked.length, 3, "the real read, the paper read and the seats, once each");

  now = NOW + 30 * SEC;
  assert.deepEqual(await atOnce(h.usSymbols()), ["NVDA", "AAPL"]);
  assert.equal(reads(), 1, "inside the minute: no read");

  /* past the minute: the kept answer at once, and one refresh, which hangs */
  let open!: () => void;
  gate = new Promise((r) => { open = r; });
  real = view([...REAL.rows, row("equity:MSFT", [line("alpaca", 1, "Alpaca")])]);
  now = NOW + 61 * SEC;
  assert.deepEqual(await atOnce(h.usSymbols()), ["NVDA", "AAPL"], "the refresh is not waited for");
  assert.equal(reads(), 2, "one refresh started");
  now = NOW + 62 * SEC;
  assert.deepEqual(await atOnce(h.usSymbols()), ["NVDA", "AAPL"], "a hung refresh never holds a later call");
  assert.deepEqual(await atOnce(h.read()), { ok: true, holdings: [hold("NVDA", "alpaca", "long", 10, true), hold("BTC", "OKX", "long", 0.5, false), hold("AAPL", "My paper", "long", 5, true)] });
  now = NOW + 200 * SEC;
  assert.deepEqual(await atOnce(h.usSymbols()), ["NVDA", "AAPL"]);
  assert.equal(reads(), 2, "never two at once");

  /* the refresh settles: the next call answers it, and the next minute counts from when it began (+61 s) */
  open();
  await new Promise((r) => setTimeout(r, 0));
  now = NOW + 201 * SEC;
  assert.deepEqual(await atOnce(h.usSymbols()), ["NVDA", "MSFT", "AAPL"]);
  assert.equal(reads(), 3, "the settled read began 140 s ago: one more refresh");
});

test("a first read that fails is kept for the minute too, then asked again", async () => {
  let now = NOW;
  let down = true;
  const { read, asked } = accountRead({ real: async () => (down ? { unreachable: "ECONNREFUSED" } : json(REAL)) });
  const h = createAccountHoldings(read, { now: () => now });
  assert.deepEqual(await h.read(), { ok: false, reason: "the Account did not answer: ECONNREFUSED" });
  down = false;
  now = NOW + 59 * SEC;
  assert.deepEqual(await h.read(), { ok: false, reason: "the Account did not answer: ECONNREFUSED" }, "at most one Account read a minute");
  assert.equal(asked.filter((a) => a === "holdings?").length, 1);
  now = NOW + 60 * SEC;
  assert.deepEqual(await h.read(), { ok: false, reason: "the Account did not answer: ECONNREFUSED" }, "answered at once; the refresh runs");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(await h.usSymbols(), ["NVDA", "AAPL"]);
  assert.equal(asked.filter((a) => a === "holdings?").length, 2);
});

test("the last good holdings are kept through a failed refresh, the reason beside them, until a good one replaces them", async () => {
  let now = NOW;
  let seats: () => UpstreamAnswer = () => json(ACCOUNT);
  let real = REAL;
  const { read, asked } = accountRead({ real: async () => json(real), account: async () => seats() });
  const reads = (): number => asked.filter((a) => a === "account").length;
  const h = createAccountHoldings(read, { now: () => now });
  const GOOD = [hold("NVDA", "alpaca", "long", 10, true), hold("BTC", "OKX", "long", 0.5, false), hold("AAPL", "My paper", "long", 5, true)];
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  assert.deepEqual(await h.read(), { ok: true, holdings: GOOD }, "a good read carries no stale");

  /* the slow /api/account times out on the next refresh */
  seats = () => ({ unreachable: "timeout" });
  now = NOW + 61 * SEC;
  assert.deepEqual(await h.read(), { ok: true, holdings: GOOD }, "the refresh is not waited for");
  await tick();
  now = NOW + 62 * SEC;
  const since = new Date(NOW).toISOString();
  assert.deepEqual(await h.read(), { ok: true, holdings: GOOD, stale: { reason: "the Account did not answer: timeout", since } });
  assert.deepEqual(await h.usSymbols(), ["NVDA", "AAPL"], "the kept names are still answered");
  now = NOW + 120 * SEC;
  assert.deepEqual(await h.read(), { ok: true, holdings: GOOD, stale: { reason: "the Account did not answer: timeout", since } });
  assert.equal(reads(), 2, "no extra read inside the minute");

  /* a second failure: its own words, the same good read's time */
  seats = () => json({ ok: false, error: "the account layer is not mounted (--classic)" }, 404);
  now = NOW + 122 * SEC;
  await h.read();
  await tick();
  assert.deepEqual(await h.read(), { ok: true, holdings: GOOD, stale: { reason: "the Account answered 404", since } });
  assert.equal(reads(), 3);

  /* a good refresh replaces them, and the reason is gone */
  seats = () => json(ACCOUNT);
  real = view([...REAL.rows, row("equity:MSFT", [line("alpaca", 1, "Alpaca")])]);
  now = NOW + 183 * SEC;
  await h.read();
  await tick();
  now = NOW + 184 * SEC;
  assert.deepEqual(await h.read(), { ok: true, holdings: [GOOD[0], GOOD[1], hold("MSFT", "Alpaca", "long", 1, true), GOOD[2]] });
  assert.deepEqual(await h.usSymbols(), ["NVDA", "MSFT", "AAPL"]);
  assert.equal(reads(), 4);
});

test("a read that rejects is a failure and clears the flight: the next minute starts another", async () => {
  let now = NOW;
  let broken = true;
  const { read: base, asked } = accountRead();
  /* a reader fake that throws past the reads' own guard, where the seat's name is read */
  const read: AccountRead = {
    holdings: base.holdings,
    account: base.account,
    get seatName(): string | undefined {
      if (broken) throw new Error("the reader broke");
      return undefined;
    },
  };
  const reads = (): number => asked.filter((a) => a === "holdings?").length;
  const h = createAccountHoldings(read, { now: () => now });
  assert.deepEqual(await h.read(), { ok: false, reason: "the Account did not answer: unreachable" });
  await assert.rejects(h.usSymbols(), { message: "the Account did not answer: unreachable" });
  broken = false;
  now = NOW + 59 * SEC;
  assert.deepEqual(await h.read(), { ok: false, reason: "the Account did not answer: unreachable" });
  assert.equal(reads(), 1, "inside the minute: no read");
  now = NOW + 60 * SEC;
  assert.deepEqual(await atOnce(h.read()), { ok: false, reason: "the Account did not answer: unreachable" });
  assert.equal(reads(), 2, "the rejected read left no flight behind: another starts");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(await h.usSymbols(), ["NVDA", "AAPL"]);
});

test("usSymbols rejects with the reason of a failed read", async () => {
  const { read } = accountRead({ paper: async () => json({ ok: false, refusal: { code: "E_ACCOUNT_BAD_ACTION" } }, 409) });
  const h = createAccountHoldings(read, { now: () => NOW });
  await assert.rejects(h.usSymbols(), (err: unknown) => err instanceof Error && err.message === "the Account answered 409");
  assert.deepEqual(await h.read(), { ok: false, reason: "the Account answered 409" });
});
