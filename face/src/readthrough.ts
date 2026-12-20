/** The face's half of the read-through (which rivals a company's own bad news points to - gravit's inference, never an
 * order): {@link wireReadThrough} wires the service (plugins/readthrough/service-row.mjs) with the Market's prices, the
 * desk's own symbols, the XNYS clock and the clock the service runs on; {@link readThroughLane} (src/readthrough-lane.ts,
 * re-exported here) is the service as the watch calls it. In gravit-agent the service and the tool were dsh rows; in
 * gravit-mcp the MCP server (src/mcp.ts) makes the service and serves the tool.
 * @module
 */
import { join } from "node:path";
import { loadHoldings, loadLevels, loadRules } from "./desk-book.ts";
import { etDate } from "./et.ts";
import { nyInstant, sessionFor, xnysWindow, type MarketSession } from "./market-clock.ts";
import type { MarketQuoteSource } from "./market-quotes.ts";
import type { ReadThroughLane } from "./readthrough-lane.ts";
import { idOf, marketOf } from "./symbols.ts";
import { AFTER_HOURS_MS } from "./watch-eval.ts";

export { READ_THROUGH_NEVER, readThroughLane, type ReadThroughAsk, type ReadThroughEvent, type ReadThroughLane } from "./readthrough-lane.ts";

/* ---------- the face's half ---------- */

/** One print as the service reads it: the Market's price, its change from the previous close in percent, its feed
 * and when it traded; `price` and `changePct` are `null` when the Market has none. */
export interface ReadThroughPrint { symbol: string; price: number | null; changePct: number | null; feed: string; asOf: string | null }


/** The face's half the service is wired with. */
interface ReadThroughWiring {
  prices(symbols: string[]): Promise<ReadThroughPrint[]>;
  deskSymbols(): Promise<string[]>;
  usSessionOn(): boolean;
  /** The service's clock, ms since the epoch: the face's, which the row's config cannot carry. */
  now(): number;
}

/** The service's prices: each symbol asked of `quotes` as a US share, the prints in the order asked, each the quote
 * whose `id` is that asset's - never the quote at its place, so a payload that drops or reorders one prices no wrong
 * name; a symbol with no quote of its id is a print with no price and no change. Rejects with the source's
 * `unavailable` when it has no price at all, and with the snapshot's rejection. */
export function readThroughPrices(quotes: Pick<MarketQuoteSource, "snapshot" | "unavailable">): (symbols: string[]) => Promise<ReadThroughPrint[]> {
  return async (symbols) => {
    if (quotes.unavailable !== undefined) throw new Error(quotes.unavailable);
    const payload = await quotes.snapshot(symbols.map((symbol) => ({ id: idOf("us", symbol), market: "us", symbol })));
    const byId = new Map(payload.quotes.map((q) => [q.id, q] as const));
    return symbols.map((symbol) => {
      const q = byId.get(idOf("us", symbol));
      return { symbol, price: q?.price ?? null, changePct: q?.change_pct ?? null, feed: q?.feed ?? "", asOf: q?.as_of ?? null };
    });
  };
}

/**
 * The desk's own US symbols, which the fence admits beside the universe: those of `desk/rules.yml`,
 * `desk/holdings.yml` and `desk/levels.yml` under `root`, sorted, each once. A strategy's levels are not the
 * desk's; a missing or refused file adds nothing, and a refused entry is left out.
 * @param root - the repository root.
 * @param today - the ET date, `YYYY-MM-DD`, a level's expiry is judged against.
 */
export async function deskFenceSymbols(root: string, today: string): Promise<string[]> {
  const [rules, holdings, levels] = await Promise.all([
    loadRules(join(root, "desk", "rules.yml"), "desk/rules.yml"),
    loadHoldings(join(root, "desk", "holdings.yml"), "desk/holdings.yml"),
    loadLevels(join(root, "desk", "levels.yml"), "desk/levels.yml", today),
  ]);
  const symbols = [
    ...rules.entries.flatMap((rule) => rule.symbols.symbols),
    ...holdings.entries.map((holding) => holding.symbol),
    ...levels.entries.map((level) => level.symbol),
  ];
  return [...new Set(symbols.filter((symbol) => marketOf(symbol) === "us"))].sort();
}

/** That New York date's XNYS session by the builtin rules, or `undefined` for a closed day or no date. */
function xnysSessionOn(date: string): MarketSession | undefined {
  let session: ReturnType<typeof sessionFor>;
  try {
    session = sessionFor(xnysWindow(date, 1), date);
  } catch {
    return undefined;
  }
  return typeof session === "object" ? session : undefined;
}

/** Whether `now` lies in a US session as the watch polls it: from 04:00 ET of a session day to its close plus
 * after-hours, 20:00 ET, or 17:00 on an early close (src/watch-eval.ts `AFTER_HOURS_MS`), on the builtin XNYS rules. */
export function usSessionOn(now: number): boolean {
  const date = etDate(new Date(now));
  const session = xnysSessionOn(date);
  return session !== undefined && now >= Date.parse(nyInstant(date, 4, 0)) && now < Date.parse(session.close) + AFTER_HOURS_MS;
}

/**
 * Wire the face's half into the read-through service: the Market's prices from `quotes`, the desk's symbols under
 * `root` on the ET date of the moment asked, the XNYS clock at `now`, and `now` itself, the clock the service stamps its
 * lines and measures its prints on.
 * @param service - the service (plugins/readthrough/service-row.mjs `createReadThrough`).
 * @param deps - the quote source, the repository root, and the clock (the wall clock by default).
 */
export function wireReadThrough(
  service: { wire(wiring: ReadThroughWiring): void },
  deps: { quotes: Pick<MarketQuoteSource, "snapshot" | "unavailable">; root: string; now?: () => number },
): void {
  const now = deps.now ?? Date.now;
  const wiring: ReadThroughWiring = {
    prices: readThroughPrices(deps.quotes),
    deskSymbols: () => deskFenceSymbols(deps.root, etDate(new Date(now()))),
    usSessionOn: () => usSessionOn(now()),
    now,
  };
  service.wire(wiring);
}
