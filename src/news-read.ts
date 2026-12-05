// face/src/news-read.ts
/**
 * The face's two reads of the Market's news, asked server-side: the news bus from a cursor (`GET /api/news/bus
 * ?after=<seq>&symbols=<A,B>`, market/src/reads.ts) and each US share's names (`GET /api/news/names?symbols=<A,B>`),
 * read through src/news-wire.ts. No route of the face's proxies either.
 *
 * Each asks the market the `mcp-market` row reads (`FACE_MARKET_URL`, src/market-row.ts `marketUrl`, at each read
 * unless a base is given), through src/upstream-proxy.ts `askUpstream`, cut on the headers and the body at
 * {@link NEWS_READ_ABORT_MS} (the bus) or {@link NEWS_NAMES_ABORT_MS} (the names: the Market's first ask of a day can
 * take about 14 s). Each answers what it read, or `{ unreachable }` with why not: `the Market did not answer: <code>`,
 * `the Market answered <status>` (any status but 200), or `the Market's answer is not the bus shape` (`… names
 * shape`). Never rejects.
 *
 * The Market answers at most {@link NEWS_BUS_PAGE} items a read, so the bus read asks again from the answer's `next`
 * while a read holds that many, at most {@link NEWS_BUS_PAGES} reads a call, and answers them as one: every read's items
 * in order, the last read's `epoch`, `next` and `sources`. An `epoch` that changes between two reads (the Market
 * restarted), or a read that fails part-way, answers `{ unreachable }` and keeps nothing of the call, so the cursor
 * does not move.
 * @module
 */
import { marketUrl } from "./market-row.ts";
import { readBusAnswer, readNamesAnswer, type BusAnswer, type BusItem, type NamesAnswer } from "./news-wire.ts";
import { askUpstream, type UpstreamAnswer } from "./upstream-proxy.ts";

/** How long the bus read waits for each of its reads, the headers and the body. */
export const NEWS_READ_ABORT_MS = 10_000;
/** How long the names read waits, the headers and the body: the Market's first ask of a day waits on Tencent (7 s and
 * one retry) beside the English name (6 s), about 14 s, which a 10 s cut would lose. */
export const NEWS_NAMES_ABORT_MS = 20_000;
/** The most items the Market answers a read (market/src/live/news-bus.ts `BUS_PAGE_MOST`), and the most reads one
 * call of the bus read makes. */
export const NEWS_BUS_PAGE = 500,
  NEWS_BUS_PAGES = 12;

/** The bus's items after the seq `after`, oldest first, with every source's state; `symbols` are the US shares the
 * Market's per-symbol readers follow (none: left out of the query). */
export type NewsBusRead = (after: number, symbols: readonly string[]) => Promise<BusAnswer | { unreachable: string }>;
/** Each of `symbols`' names, by ticker. */
export type NewsNamesRead = (symbols: readonly string[]) => Promise<NamesAnswer | { unreachable: string }>;

/** The fetch (the global one), the Market's base URL (`marketUrl()` at each read) and the read's deadline. */
interface NewsReadDeps { fetch?: typeof fetch; baseUrl?: string; abortMs?: number }

const BUS_SHAPE = "the Market's answer is not the bus shape";
const NAMES_SHAPE = "the Market's answer is not the names shape";

/** A 200's body parsed (`undefined` when it is not JSON), or why there is none to read. */
function bodyOf(answer: UpstreamAnswer): { json: unknown } | { unreachable: string } {
  if ("unreachable" in answer) return { unreachable: `the Market did not answer: ${answer.unreachable}` };
  if (answer.status !== 200) return { unreachable: `the Market answered ${answer.status}` };
  try {
    return { json: JSON.parse(answer.body) as unknown };
  } catch {
    return { json: undefined };
  }
}

/**
 * The bus read, paged.
 * @param deps - the fetch, the Market's base URL and each read's deadline ({@link NEWS_READ_ABORT_MS}).
 */
export function newsBusRead(deps: NewsReadDeps = {}): NewsBusRead {
  return async (after, symbols) => {
    const base = deps.baseUrl ?? marketUrl();
    const doFetch = deps.fetch ?? fetch;
    const abortMs = deps.abortMs ?? NEWS_READ_ABORT_MS;
    const items: BusItem[] = [];
    let last: BusAnswer | undefined;
    let cursor = after;
    for (let n = 0; n < NEWS_BUS_PAGES; n++) {
      const query = new URLSearchParams({ after: String(cursor) });
      if (symbols.length > 0) query.set("symbols", symbols.join(","));
      const got = bodyOf(await askUpstream(doFetch, `${base}/api/news/bus?${query.toString()}`, abortMs));
      if ("unreachable" in got) return got;
      const read = readBusAnswer(got.json);
      if (read === undefined || (last !== undefined && read.answer.epoch !== last.epoch)) return { unreachable: BUS_SHAPE };
      items.push(...read.answer.items);
      last = read.answer;
      /* What the Market sent, the items dropped here among them: a full read may have more behind it. */
      if (read.answer.items.length + read.dropped < NEWS_BUS_PAGE) break;
      cursor = read.answer.next;
    }
    return { epoch: last!.epoch, next: last!.next, items, sources: last!.sources };
  };
}

/**
 * The names read. No symbol is no question: `{}`, and nothing asked (the Market refuses an empty list, and a book with
 * no US name is no Market failure).
 * @param deps - the fetch, the Market's base URL and the read's deadline ({@link NEWS_NAMES_ABORT_MS}).
 */
export function newsNamesRead(deps: NewsReadDeps = {}): NewsNamesRead {
  return async (symbols) => {
    if (symbols.length === 0) return {};
    const query = new URLSearchParams({ symbols: symbols.join(",") });
    const url = `${deps.baseUrl ?? marketUrl()}/api/news/names?${query.toString()}`;
    const got = bodyOf(await askUpstream(deps.fetch ?? fetch, url, deps.abortMs ?? NEWS_NAMES_ABORT_MS));
    if ("unreachable" in got) return got;
    return readNamesAnswer(got.json) ?? { unreachable: NAMES_SHAPE };
  };
}
