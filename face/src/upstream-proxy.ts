// face/src/upstream-proxy.ts
/** The face's in-process reads of the Market and the Account: one cache and one flight per query for each read, an
 * answer kept for the read's TTL, the upstream cut at the read's abort. In gravit-agent the same core also served the
 * page's `/data/*` routes (the fence, the stream, the POSTs); gravit-mcp has no page, so only the reads are left.
 * @module
 */

/** One read the face proxies: its face path, the upstream's path, the query names it passes on (`fresh` among them
 * when the read takes the face's own flag), the names whose value may run past 240 characters with theirs, how long
 * an answer is served without asking again, and how long the upstream may take, headers and body. */
export interface UpstreamRead { face: string; upstream: string; query: readonly string[]; long?: ReadonlyMap<string, number>; ttlMs: number; abortMs: number }

/** One half's upstream: its URL (no trailing slash), the fetch, the clock, whether its row is disabled — and the
 * sentence a malformed request is refused with, in the half's own words (default {@link INVALID_REQUEST}). */
export interface UpstreamSettings { url: string; doFetch: typeof fetch; now: () => number; disabled: boolean; invalid?: string }

/** The upstream's answer — its status and its body as text — or the code of a fetch that failed. */
export type UpstreamAnswer = { status: number; body: string } | { unreachable: string };

/** One read in-process, through the same cache and flights its face path is served from: `query` is one
 * {@link rebuildQueryOf} would pass on; `fresh` skips the TTL as the route's `?fresh=1` does. A disabled row answers
 * `{ unreachable: "disabled" }` and asks nothing. No stale answer is re-served here: a failure is the failure. */
export type UpstreamRouteRead = (query: string, fresh?: boolean) => Promise<UpstreamAnswer>;

/** Most queries kept per read; the least recently used leaves first. */
export const UPSTREAM_CACHE_KEYS = 64;
/** A failure's code, bounded to a code's shape so no error text ever reaches the page. */
export function codeOf(err: unknown): string {
  const e = err as { cause?: { code?: unknown }; code?: unknown } | null;
  const code = e?.cause?.code ?? e?.code;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{1,31}$/.test(code) ? code : "unreachable";
}

/** One request to the upstream — a GET, or what `init` asks — cut at `abortMs` on the headers and the body: its
 * status and body, or the failure's code. Never rejects. */
export async function askUpstream(doFetch: typeof fetch, url: string, abortMs: number, init: RequestInit = {}): Promise<UpstreamAnswer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), abortMs);
  try {
    const r = await doFetch(url, { ...init, signal: controller.signal, redirect: "error" });
    try {
      return { status: r.status, body: await r.text() };
    } catch {
      return { unreachable: controller.signal.aborted ? "timeout" : "unreadable" };
    }
  } catch (err) {
    return { unreachable: controller.signal.aborted ? "timeout" : codeOf(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** One 2xx answer of the upstream's, and when it came. */
interface Kept { status: number; body: string; at: number }

/** One read's cache and flights. */
export interface UpstreamReads {
  /** Within the TTL the kept answer, else the upstream's: one fetch per query in flight. */
  read(query: string, fresh: boolean): Promise<UpstreamAnswer>;
  /** The last 2xx kept for a query, however old: what a failure re-serves as stale. */
  kept(query: string): Kept | undefined;
  clear(): void;
}

/** One read's cache and flights over the upstream in `s`. */
export function upstreamReads(r: UpstreamRead, s: UpstreamSettings): UpstreamReads {
  /* A Map iterates in insertion order: re-inserting a query on every use keeps the least recently used first. */
  const answers = new Map<string, Kept>();
  /** The read in flight per query, and whether it is a fresh one: a plain read joins any flight, a fresh read joins
   * only a fresh one and otherwise asks again after the plain one settles. */
  const flights = new Map<string, { answer: Promise<UpstreamAnswer>; fresh: boolean }>();

  const remember = (query: string, entry: Kept): void => {
    answers.delete(query);
    answers.set(query, entry);
    while (answers.size > UPSTREAM_CACHE_KEYS) answers.delete(answers.keys().next().value!);
  };

  const ask = async (query: string): Promise<UpstreamAnswer> => {
    const answer = await askUpstream(s.doFetch, `${s.url}${r.upstream}${query === "" ? "" : `?${query}`}`, r.abortMs);
    if ("status" in answer && answer.status >= 200 && answer.status < 300) remember(query, { ...answer, at: s.now() });
    return answer;
  };

  const fly = (query: string, fresh: boolean): Promise<UpstreamAnswer> => {
    const flight = flights.get(query);
    if (flight !== undefined && (!fresh || flight.fresh)) return flight.answer;
    const run = (): Promise<UpstreamAnswer> => ask(query);
    const own = { answer: flight === undefined ? run() : flight.answer.then(run, run), fresh };
    flights.set(query, own);
    /* `then(clear, clear)`, not `finally`: a `finally` would derive an unawaited rejection. */
    const clear = (): void => { if (flights.get(query) === own) flights.delete(query); };
    void own.answer.then(clear, clear);
    return own.answer;
  };

  return {
    read: async (query, fresh) => {
      if (s.disabled) return { unreachable: "disabled" };
      const hit = answers.get(query);
      if (!fresh && hit !== undefined && s.now() - hit.at < r.ttlMs) {
        remember(query, hit);
        return { status: hit.status, body: hit.body };
      }
      return fly(query, fresh);
    },
    kept: (query) => answers.get(query),
    clear: () => answers.clear(),
  };
}

