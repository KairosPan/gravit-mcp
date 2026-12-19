/** BENZINGA'S READER (live/news-benzinga.ts benzingaReader): one session at Alpaca's news stream, authenticated by message and subscribed
 * to all news; a REST backfill at each subscription, paging until a known id, four pages at most; a REST check every five minutes while
 * streaming; REST every minute (`polling`) when the stream is refused, with the stream tried again after fifteen minutes or at the next
 * start; a reopen after the hub's jittered wait, three failed opens in a row giving way to REST; a sleep found by the clock; the keys'
 * refusal held until the New York date changes; the flash readers' ends of a REST read — over a stand-in WebSocket and a fake network,
 * under a fake clock. Nothing leaves the process, and no key ever reaches a state, a reason, a URL, a log line or an item. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";
import type { Pace } from "../../src/live/history.ts";
import { PAUSE_MS } from "../../src/live/local-http.ts";
import {
  BENZINGA_BACK_MS,
  BENZINGA_CHECK_MS,
  BENZINGA_OPEN_FAILS,
  BENZINGA_PAGES_MOST,
  BENZINGA_POLL_MS,
  BENZINGA_READY_MS,
  BENZINGA_RETRY_STREAM_MS,
  BENZINGA_STEADY_MS,
  BENZINGA_STREAM_URL,
  BENZINGA_WORDS,
  benzingaHeaders,
  benzingaItem,
  benzingaReader,
  benzingaRestUrl,
} from "../../src/live/news-benzinga.ts";
import { NOT_READ_YET, type BusItemIn, type NewsReader, type SourceState } from "../../src/live/news-bus.ts";
import { FLASH_MAX_BYTES, FLASH_WORDS } from "../../src/live/news-flash.ts";
import { KEYED_WORDS } from "../../src/live/news-keys.ts";
import { BACKOFF_MAX_MS, BACKOFF_MIN_MS, LOOK_MS, SLEEP_MS, type WebSocketLike, type WebSocketMaker } from "../../src/live/stream-hub.ts";

const T0 = Date.parse("2026-12-05T15:00:00Z");
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const ID = "benzinga";
const KEYS = { keyId: "alpaca-key-fixture", secret: "alpaca-secret-fixture" };

/** Task 3's Nvidia article, as the stream carries it */
const NV = {
  T: "n",
  id: 49210001,
  headline: "Nvidia Faces SEC Probe Over Accounting, Reuters Says",
  summary: "<p>The SEC is examining Nvidia&#39;s accounting.</p>",
  author: "Benzinga Newsdesk",
  created_at: "2026-11-20T19:02:11Z",
  updated_at: "2026-11-20T19:02:12Z",
  url: "https://www.benzinga.com/news/26/11/49210001/nvidia-faces-sec-probe",
  content: "",
  symbols: ["NVDA"],
  source: "benzinga",
};
/** NV with this id, written `agoMs` before now */
const nv = (id: number, agoMs: number) => ({ ...NV, id, created_at: iso(Date.now() - agoMs) });
const item = (raw: unknown): BusItemIn => benzingaItem(raw)!;

/** a WebSocket as the reader uses one: what was sent and how it was closed, and Alpaca's side — open(), say(), drop(), error() (after
 * live-stream-hub.test.ts's) */
class FakeWs implements WebSocketLike {
  static all: FakeWs[] = [];
  /** a socket made while this is set has no binaryType at all (every other starts with Node's "blob") */
  static bare = false;
  readyState = 0;
  readonly sent: string[] = [];
  closed = false;
  closeCode: number | undefined;
  private readonly on = new Map<string, Array<(ev: { data?: unknown }) => void>>();
  constructor(readonly url: string) {
    FakeWs.all.push(this);
    // set here, not declared as a field, so that a bare socket has no such property for `in` to find
    if (!FakeWs.bare) (this as unknown as { binaryType: string }).binaryType = "blob";
  }
  addEventListener(type: string, fn: (ev: { data?: unknown }) => void): void {
    this.on.set(type, [...(this.on.get(type) ?? []), fn]);
  }
  send(data: string): void {
    if (this.readyState !== 1) throw new Error("not open");
    this.sent.push(data);
  }
  close(code?: number): void {
    if (this.closed) return;
    this.closed = true;
    this.closeCode = code;
    this.readyState = 3;
    this.emit("close");
  }
  open(): void {
    this.readyState = 1;
    this.emit("open");
  }
  /** one message of these frames, as Alpaca writes one: a JSON array */
  say(...frames: unknown[]): void {
    this.emit("message", { data: JSON.stringify(frames) });
  }
  /** one message's data as it is */
  sayRaw(data: unknown): void {
    this.emit("message", { data });
  }
  /** Alpaca let go of the connection without a word */
  drop(): void {
    this.readyState = 3;
    this.closed = true;
    this.emit("close");
  }
  /** the connection failed: an error, then its close */
  error(): void {
    this.emit("error");
    if (this.closed) return;
    this.readyState = 3;
    this.closed = true;
    this.emit("close");
  }
  private emit(type: string, ev: { data?: unknown } = {}): void {
    for (const fn of this.on.get(type) ?? []) fn(ev);
  }
}
const lastWs = (): FakeWs => FakeWs.all.at(-1)!;
const binaryTypeOf = (ws: FakeWs): unknown => (ws as unknown as { binaryType?: unknown }).binaryType;
/** the sockets not closed */
const openSockets = (): FakeWs[] => FakeWs.all.filter((w) => !w.closed);
const turn = () => vi.advanceTimersByTimeAsync(0);
const CONNECTED = { T: "success", msg: "connected" };
const AUTHENTICATED = { T: "success", msg: "authenticated" };
const SUBSCRIBED = { T: "subscription", news: ["*"] };
/** the session as Alpaca opens it: connected, authenticated, subscribed to all news */
const ready = (ws: FakeWs): void => {
  ws.open();
  ws.say(CONNECTED);
  ws.say(AUTHENTICATED);
  ws.say(SUBSCRIBED);
};
/** connected and authenticated, then refused with `code` */
const refusedWith = (ws: FakeWs, code: number): void => {
  ws.open();
  ws.say(CONNECTED);
  ws.say(AUTHENTICATED);
  ws.say({ T: "error", code, msg: "refused" });
};

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const page = (news: unknown[], next: string | null = null): CnReply => ({ status: 200, bytes: enc(JSON.stringify({ news, next_page_token: next })) });
const status = (n: number, body = "{}"): CnReply => ({ status: n, bytes: enc(body) });
const restUrl = (start: string, pageToken?: string): string => benzingaRestUrl({ start, ...(pageToken !== undefined ? { pageToken } : {}) });

interface Ask { url: string; headers: Record<string, string> | undefined; body: string | undefined; at: number }
type Answer = CnReply | Error | (() => Promise<CnReply>);

const made: NewsReader[] = [];
/** everything a reader said, asked for, logged or handed on in this test: no key may be in any of it */
const seen: string[] = [];

/** a reader over a fake network that keeps every ask and answers from `queue` (by default 200 and an empty last page), a no-op pace,
 * the fake clock, `random` 0 unless said, and FakeWs; its sink keeps every batch it is handed */
function make(o: { random?: () => number; WebSocket?: WebSocketMaker | undefined; pace?: Pace } = {}) {
  const asks: Ask[] = [];
  const queue: Answer[] = [];
  const http: CnHttp = async (url, init) => {
    asks.push({ url, headers: init.headers, body: init.body, at: Date.now() });
    seen.push(url);
    const a = queue.shift();
    if (a === undefined) return page([]);
    if (a instanceof Error) throw a;
    return typeof a === "function" ? a() : a;
  };
  const lines: string[] = [];
  const reader = benzingaReader({
    keys: KEYS,
    http,
    WebSocket: "WebSocket" in o ? o.WebSocket : FakeWs,
    pace: o.pace ?? (async () => undefined),
    clock: () => Date.now(),
    random: o.random ?? (() => 0),
    log: (line) => {
      lines.push(line);
      seen.push(line);
    },
  });
  made.push(reader);
  const sunk: BusItemIn[][] = [];
  return {
    reader,
    asks,
    queue,
    lines,
    sunk,
    items: (): BusItemIn[] => sunk.flat(),
    start: (): void =>
      reader.start((items) => {
        sunk.push(items);
        seen.push(JSON.stringify(items));
      }, () => []),
    stop: (): void => reader.stop(),
    state: (): SourceState => {
      const s = reader.state();
      seen.push(JSON.stringify(s));
      return s;
    },
  };
}
type Made = ReturnType<typeof make>;
/** a reader started and its session subscribed, its backfill answered */
async function subscribed(o: Parameters<typeof make>[0] = {}): Promise<Made> {
  const b = make(o);
  b.start();
  ready(lastWs());
  await turn();
  return b;
}

const NOT_YET = { id: ID, state: "unavailable", reason: NOT_READ_YET };

beforeEach(() => {
  FakeWs.all = [];
  FakeWs.bare = false;
  seen.length = 0;
  vi.useFakeTimers({ now: T0 });
});
afterEach(() => {
  for (const r of made.splice(0)) r.stop();
  // no key in anything a reader said, asked for, logged or handed on, nor in a socket's URL
  for (const text of [...seen, ...FakeWs.all.map((w) => w.url)]) {
    expect(text).not.toContain(KEYS.keyId);
    expect(text).not.toContain(KEYS.secret);
  }
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Benzinga's reader: the stream", () => {
  it("the numbers and the words", () => {
    expect([BENZINGA_PAGES_MOST, BENZINGA_BACK_MS, BENZINGA_POLL_MS, BENZINGA_CHECK_MS]).toEqual([4, 1_800_000, 60_000, 300_000]);
    expect([BENZINGA_RETRY_STREAM_MS, BENZINGA_READY_MS, BENZINGA_OPEN_FAILS, BENZINGA_STEADY_MS]).toEqual([900_000, 10_000, 3, 60_000]);
    // the hub's own, exported for this reader with their values unchanged
    expect([LOOK_MS, SLEEP_MS, BACKOFF_MIN_MS, BACKOFF_MAX_MS]).toEqual([500, 5_000, 500, 30_000]);
    // a 406 blames no one: the connection holding the stream may be this Market's own last one, not yet let go
    expect(BENZINGA_WORDS.limit).toBe("Alpaca's one news stream is held by a connection, another or this Market's last one not yet let go (406); reading by REST every minute");
    expect(BENZINGA_WORDS.noStream(409)).toBe("this Alpaca plan has no news stream (409); reading by REST every minute");
    expect(BENZINGA_WORDS.unopened).toBe("Alpaca's news stream could not be opened; reading by REST every minute");
    expect(BENZINGA_WORDS.reopening).toBe("Alpaca's news stream closed; opening it again");
    expect(BENZINGA_WORDS.restDown(FLASH_WORDS.paused(403))).toBe("the REST backfill is not read: paused for 15 minutes after HTTP 403");
  });

  it("opens one stream, authenticates by message, subscribes to all news", async () => {
    const b = make();
    expect(b.state()).toEqual(NOT_YET);
    b.start();
    expect(FakeWs.all.map((w) => w.url)).toEqual([BENZINGA_STREAM_URL]);
    expect(b.state()).toEqual(NOT_YET);
    const ws = lastWs();
    ws.open();
    // nothing is sent before Alpaca says it is connected
    expect(ws.sent).toEqual([]);
    ws.say(CONNECTED);
    expect(JSON.parse(ws.sent[0]!)).toEqual({ action: "auth", key: "alpaca-key-fixture", secret: "alpaca-secret-fixture" });
    ws.say(AUTHENTICATED);
    expect(JSON.parse(ws.sent[1]!)).toEqual({ action: "subscribe", news: ["*"] });
    ws.say(SUBSCRIBED);
    await turn();
    expect(ws.sent).toHaveLength(2);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: "2026-12-05T15:00:00.000Z" });
    expect(FakeWs.all).toHaveLength(1);
    // the sent messages are never logged
    expect(b.lines).toEqual([]);
  });

  it("a frame out of its turn, a subscription without all news, or another frame never advances the session", async () => {
    const b = make();
    b.start();
    const ws = lastWs();
    ws.open();
    ws.say(AUTHENTICATED, SUBSCRIBED, { T: "q" }, { T: "success", msg: "welcome" });
    expect(ws.sent).toEqual([]);
    ws.say(CONNECTED);
    ws.say(SUBSCRIBED, CONNECTED);
    expect(ws.sent).toHaveLength(1);
    ws.say(AUTHENTICATED);
    ws.say({ T: "subscription", news: ["NVDA"] });
    // an article before the subscription is not taken
    ws.say(nv(1, 0));
    await turn();
    expect(ws.sent).toHaveLength(2);
    expect(b.asks).toEqual([]);
    expect(b.sunk).toEqual([]);
    expect(b.state()).toEqual(NOT_YET);
    // and the ten seconds end it
    await vi.advanceTimersByTimeAsync(BENZINGA_READY_MS);
    expect(ws.closed).toBe(true);
  });

  it("a news frame goes to the sink; the frames of one message together", async () => {
    const b = await subscribed();
    const ws = lastWs();
    expect(b.sunk).toEqual([[]]);
    ws.say(nv(1, 60_000));
    expect(b.sunk.at(-1)).toEqual([item(nv(1, 60_000))]);
    await vi.advanceTimersByTimeAsync(10_000);
    // one that does not read is left out
    ws.say(nv(2, 30_000), { ...nv(3, 0), id: 0 }, nv(4, 0));
    expect(b.sunk.at(-1)).toEqual([item(nv(2, 30_000)), item(nv(4, 0))]);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0 + 10_000) });
  });

  it("ok only once the first read has reached the sink: the backfill out, the state is not read yet", async () => {
    const b = make();
    let release!: (r: CnReply) => void;
    b.queue.push(() => new Promise<CnReply>((go) => (release = go)));
    b.start();
    ready(lastWs());
    await turn();
    expect(b.asks).toHaveLength(1);
    expect(b.state()).toEqual(NOT_YET);
    // an article meanwhile goes on, and still the state waits for the backfill
    lastWs().say(nv(1, 60_000));
    expect(b.sunk).toEqual([[item(nv(1, 60_000))]]);
    expect(b.state()).toMatchObject({ state: "unavailable", reason: NOT_READ_YET });
    await vi.advanceTimersByTimeAsync(2_000);
    release(page([nv(2, 120_000)]));
    await turn();
    expect(b.sunk.at(-1)).toEqual([item(nv(2, 120_000))]);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0 + 2_000) });
  });

  it("ok only once the sink has taken the items: a sink that throws leaves the state as it was", async () => {
    const b = make();
    let full = true;
    b.reader.start(() => {
      if (full) throw new Error("full");
    }, () => []);
    ready(lastWs());
    await turn();
    expect(b.state()).toEqual(NOT_YET);
    // a frame the sink refuses is contained there, and the stream goes on
    lastWs().say(nv(1, 0));
    expect(lastWs().closed).toBe(false);
    full = false;
    await vi.advanceTimersByTimeAsync(BENZINGA_CHECK_MS);
    expect(b.asks).toHaveLength(2);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0 + BENZINGA_CHECK_MS) });
  });

  it("an item that would carry a key out loses its link or is dropped, by stream and by REST", async () => {
    const b = make();
    b.queue.push(page([{ ...nv(31, 0), summary: `key ${KEYS.secret}` }, nv(32, 0)]));
    b.start();
    ready(lastWs());
    await turn();
    expect(b.items().map((i) => i.id)).toEqual(["benzinga:32"]);
    lastWs().say({ ...nv(21, 0), url: `https://www.benzinga.com/a?k=${KEYS.secret}` }, { ...nv(22, 0), headline: `leak ${KEYS.keyId}` }, nv(23, 0));
    expect(b.sunk.at(-1)).toEqual([{ ...item(nv(21, 0)), url: null }, item(nv(23, 0))]);
  });

  it("a stream message over 2 MiB is dropped unread and counted; text, an ArrayBuffer or a view is read; an empty one is dropped", async () => {
    const b = await subscribed();
    const ws = lastWs();
    // a good article in a message over the cap: never parsed
    const big = JSON.stringify([{ ...nv(11, 0), content: "x".repeat(FLASH_MAX_BYTES) }]);
    ws.sayRaw(big);
    // under the cap in characters, over it in bytes
    ws.sayRaw(JSON.stringify([{ ...nv(12, 0), content: "é".repeat(FLASH_MAX_BYTES / 2) }]));
    ws.sayRaw(enc(big).slice().buffer);
    expect(b.items()).toEqual([]);
    // the count's line is said at the 1st, the 10th, the 100th dropped, and no other
    const line = (n: number) => `${iso(T0)} news benzinga: a stream message over 2 MiB was dropped unread (${n} so far)`;
    expect(b.lines).toEqual([line(1)]);
    for (let n = 4; n <= 9; n++) ws.sayRaw(big);
    expect(b.lines).toEqual([line(1)]);
    ws.sayRaw(big);
    expect(b.lines).toEqual([line(1), line(10)]);
    for (let n = 11; n <= 101; n++) ws.sayRaw(big);
    expect(b.lines).toEqual([line(1), line(10), line(100)]);
    ws.sayRaw(enc(JSON.stringify([nv(13, 0)])).slice().buffer);
    ws.sayRaw(enc(JSON.stringify([nv(14, 0)])));
    // a Blob arrives as nothing: dropped, with no line
    for (const empty of ["", new Blob(["[]"]), undefined, 42]) ws.sayRaw(empty);
    expect(b.items().map((i) => i.id)).toEqual(["benzinga:13", "benzinga:14"]);
    expect(b.lines).toHaveLength(3);
    expect(ws.closed).toBe(false);
    expect(b.state().state).toBe("ok");
  });
});

describe("Benzinga's reader: the REST read", () => {
  it("backfills by REST on each subscription, paging until a known id, four pages at most", async () => {
    const b = await subscribed();
    expect(b.asks).toEqual([{ url: restUrl("2026-12-05T14:30:00.000Z"), headers: benzingaHeaders(KEYS), body: undefined, at: T0 }]);

    // the stream hands on article 5, then drops; the next session's backfill pages until a page holds it
    lastWs().say(nv(5, 60_000));
    b.queue.push(page([nv(6, 30_000)], "a"), page([nv(5, 60_000), nv(4, 90_000)], "b"), page([nv(3, 120_000)]));
    lastWs().drop();
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    ready(lastWs());
    await turn();
    expect(b.asks.slice(1).map((a) => a.url)).toEqual([restUrl("2026-12-05T14:30:00.000Z"), restUrl("2026-12-05T14:30:00.000Z", "a")]);
    expect(b.sunk.at(-1)!.map((i) => i.id)).toEqual(["benzinga:6", "benzinga:5", "benzinga:4"]);

    // pages of new articles with a token each: four pages, no more
    b.queue.length = 0;
    for (let k = 0; k < 6; k++) b.queue.push(page([nv(100 + k, k * 1_000)], `t${k}`));
    lastWs().drop();
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    ready(lastWs());
    await turn();
    const s = "2026-12-05T14:30:01.000Z";
    expect(b.asks.slice(3).map((a) => a.url)).toEqual([restUrl(s), restUrl(s, "t0"), restUrl(s, "t1"), restUrl(s, "t2")]);
    expect(b.sunk.at(-1)).toHaveLength(4);

    // the same token come back: no third page
    b.queue.length = 0;
    b.queue.push(page([nv(200, 0)], "z"), page([nv(201, 0)], "z"), page([nv(202, 0)]));
    lastWs().drop();
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    ready(lastWs());
    await turn();
    expect(b.asks.slice(7).map((a) => a.url)).toEqual([restUrl("2026-12-05T14:30:01.000Z"), restUrl("2026-12-05T14:30:01.000Z", "z")]);

    // every ask: the keys in its headers, no body, no key in its URL
    for (const a of b.asks) {
      expect(a.headers).toEqual(benzingaHeaders(KEYS));
      expect(a.body).toBeUndefined();
      expect(a.url).not.toContain(KEYS.keyId);
      expect(a.url).not.toContain(KEYS.secret);
    }
  });

  it("a page token not taken ends the paging, said once in a fixed line", async () => {
    const b = make();
    b.queue.push(page([nv(1, 0)], "a b"));
    b.start();
    ready(lastWs());
    await turn();
    expect(b.asks).toHaveLength(1);
    expect(b.items().map((i) => i.id)).toEqual(["benzinga:1"]);
    const line = `${iso(T0)} news benzinga: a REST page's next page token was not one this reader takes; the pages after it were not asked`;
    expect(b.lines).toEqual([line]);
    b.queue.push(page([nv(2, 0)], `x${"y".repeat(600)}`));
    await vi.advanceTimersByTimeAsync(BENZINGA_CHECK_MS);
    expect(b.asks).toHaveLength(2);
    expect(b.lines).toEqual([line]);
    expect(b.state().state).toBe("ok");
  });

  it("streaming, the REST read runs every five minutes too", async () => {
    const b = await subscribed();
    const nine = nv(9, 60_000);
    b.queue.push(page([nine]));
    await vi.advanceTimersByTimeAsync(BENZINGA_CHECK_MS - 1);
    expect(b.asks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(b.asks).toHaveLength(2);
    expect(b.asks[1]!.url).toBe(restUrl("2026-12-05T14:35:00.000Z"));
    // an article the stream never sent reaches the sink
    expect(b.sunk.at(-1)).toEqual([item(nine)]);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0 + BENZINGA_CHECK_MS) });
    await vi.advanceTimersByTimeAsync(BENZINGA_CHECK_MS);
    expect(b.asks.map((a) => a.at - T0)).toEqual([0, 5 * MIN, 10 * MIN]);
  });

  it("a REST failure while streaming leaves it ok, saying so beside the word; while polling it says why", async () => {
    // streaming: a backfill that fails still ends the first read, and the stream is the source; the failure is said beside `ok`
    const s = make();
    s.queue.push(status(500));
    s.start();
    ready(lastWs());
    await turn();
    expect(s.state()).toEqual({ id: ID, state: "ok", reason: BENZINGA_WORDS.restDown(FLASH_WORDS.status(500)) });
    s.queue.push(status(503));
    lastWs().say(nv(1, 0));
    await vi.advanceTimersByTimeAsync(BENZINGA_CHECK_MS);
    expect(s.asks).toHaveLength(2);
    expect(s.state()).toEqual({ id: ID, state: "ok", reason: BENZINGA_WORDS.restDown(FLASH_WORDS.status(503)), lastOkAt: iso(T0) });
    // the next check that ends ok takes the reason away
    await vi.advanceTimersByTimeAsync(BENZINGA_CHECK_MS);
    expect(s.asks).toHaveLength(3);
    expect(s.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0 + 2 * BENZINGA_CHECK_MS) });
    s.stop();

    // polling (a plan with no stream): each read's end is the state
    const p = make();
    p.queue.push(status(500));
    p.start();
    refusedWith(lastWs(), 409);
    await turn();
    expect(p.state()).toEqual({ id: ID, state: "unavailable", reason: FLASH_WORDS.status(500) });
    await vi.advanceTimersByTimeAsync(BENZINGA_POLL_MS);
    const polling = { id: ID, state: "polling", reason: BENZINGA_WORDS.noStream(409), lastOkAt: iso(Date.now()) };
    expect(p.state()).toEqual(polling);
    // a 429: paused, and nothing asked for fifteen minutes
    p.queue.push(status(429));
    await vi.advanceTimersByTimeAsync(BENZINGA_POLL_MS);
    const pausedAt = Date.now();
    expect(p.state()).toEqual({ id: ID, state: "unavailable", reason: FLASH_WORDS.paused(429), lastOkAt: polling.lastOkAt });
    expect(FLASH_WORDS.paused(429)).toBe("paused for 15 minutes after HTTP 429");
    const asked = p.asks.length;
    await vi.advanceTimersByTimeAsync(PAUSE_MS - 1);
    expect(p.asks).toHaveLength(asked);
    expect(p.state().reason).toBe(FLASH_WORDS.paused(429));
    await vi.advanceTimersByTimeAsync(1);
    expect(p.asks).toHaveLength(asked + 1);
    expect(p.asks.at(-1)!.at).toBe(pausedAt + PAUSE_MS);
    expect(p.state()).toEqual({ ...polling, lastOkAt: iso(pausedAt + PAUSE_MS) });
  });

  it("the other ends of a REST read while polling: any other 4xx or a 3xx a quarter of an hour's hold, a timeout asked once more, words of its own", async () => {
    const p = make();
    p.start();
    refusedWith(lastWs(), 409);
    await turn();
    const ends: Array<[Answer[], string, number]> = [
      [[new Error("timeout"), new Error("timeout")], FLASH_WORDS.timeout, 2],
      [[new TypeError("fetch failed"), page([])], "ok", 2],
      [[new Error("too-large")], FLASH_WORDS.tooLarge, 1],
      [[{ status: 200, bytes: new Uint8Array(FLASH_MAX_BYTES + 1) }], FLASH_WORDS.tooLarge, 1],
      [[status(200, "<html>sign in</html>")], FLASH_WORDS.unreadable, 1],
      [[status(200, '{"news":"x"}')], FLASH_WORDS.unreadable, 1],
      [[new Error("ECONNRESET")], FLASH_WORDS.unreachable, 1],
    ];
    for (const [answers, words, asks] of ends) {
      p.queue.push(...answers);
      const before = p.asks.length;
      await vi.advanceTimersByTimeAsync(BENZINGA_POLL_MS);
      expect(p.asks.length - before, words).toBe(asks);
      expect(p.state().reason, words).toBe(words === "ok" ? BENZINGA_WORDS.noStream(409) : words);
      // an ok between them keeps the slow-down away
      await vi.advanceTimersByTimeAsync(BENZINGA_POLL_MS);
      expect(p.state().state, words).toBe("polling");
    }
    // a redirect, a 402 or a 404 holds REST a quarter of an hour (a reply's location is never quoted)
    for (const code of [302, 402, 404]) {
      p.queue.push({ status: code, bytes: new Uint8Array(), location: `https://evil.example/?k=${KEYS.secret}` });
      await vi.advanceTimersByTimeAsync(BENZINGA_POLL_MS);
      const at = p.asks.length;
      expect(p.state().reason, String(code)).toBe(FLASH_WORDS.paused(code));
      await vi.advanceTimersByTimeAsync(PAUSE_MS - BENZINGA_POLL_MS);
      expect(p.asks, String(code)).toHaveLength(at);
      await vi.advanceTimersByTimeAsync(BENZINGA_POLL_MS);
      expect(p.asks, String(code)).toHaveLength(at + 1);
      expect(p.state().state, String(code)).toBe("polling");
    }
  });

  it("five failed REST reads in a row slow it to one ask a quarter of an hour, until one ends ok", async () => {
    const p = make();
    for (let k = 0; k < 6; k++) p.queue.push(status(503));
    p.start();
    refusedWith(lastWs(), 409);
    await turn();
    await vi.advanceTimersByTimeAsync(3 * MIN);
    expect(p.asks.map((a) => a.at - T0)).toEqual([0, MIN, 2 * MIN, 3 * MIN]);
    expect(p.state()).toEqual({ id: ID, state: "unavailable", reason: "HTTP 503" });
    await vi.advanceTimersByTimeAsync(MIN);
    const slowed = { id: ID, state: "unavailable", reason: "HTTP 503; asking once every 15 minutes" };
    expect(p.state()).toEqual(slowed);
    await vi.advanceTimersByTimeAsync(PAUSE_MS - 1);
    expect(p.asks).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(p.asks.map((a) => a.at - T0).slice(4)).toEqual([4 * MIN, 19 * MIN]);
    expect(p.state()).toEqual(slowed);
    await vi.advanceTimersByTimeAsync(PAUSE_MS);
    expect(p.state()).toEqual({ id: ID, state: "polling", reason: BENZINGA_WORDS.noStream(409), lastOkAt: iso(T0 + 34 * MIN) });
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(p.asks.map((a) => a.at - T0).slice(5)).toEqual([19 * MIN, 34 * MIN, 35 * MIN, 36 * MIN]);
  });

  it("kept across a stop and a start: the last read and the ids handed on", async () => {
    const b = await subscribed();
    lastWs().say(nv(5, 60_000));
    b.stop();
    await vi.advanceTimersByTimeAsync(2 * 60 * MIN);
    b.queue.push(page([nv(6, 0)], "a"), page([nv(5, 2 * 60 * MIN + 60_000)], "b"), page([]));
    b.start();
    expect(b.state()).toEqual({ ...NOT_YET, lastOkAt: iso(T0) });
    ready(lastWs());
    await turn();
    // from the last read, two hours back, and no further than the page holding article 5
    expect(b.asks.slice(1).map((a) => a.url)).toEqual([restUrl("2026-12-05T15:00:00.000Z"), restUrl("2026-12-05T15:00:00.000Z", "a")]);
  });
});

describe("Benzinga's reader: reopening, polling, refusals", () => {
  it("a dropped stream opens again after the jittered wait, then backfills from the last item", async () => {
    const b = await subscribed();
    lastWs().say(nv(7, 120_000));
    lastWs().drop();
    expect(b.state().state).toBe("ok");
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS - 1);
    expect(FakeWs.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWs.all).toHaveLength(2);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0) });
    ready(lastWs());
    await turn();
    // half a second later, floored to the second
    expect(b.asks.map((a) => a.url)).toEqual([restUrl("2026-12-05T14:30:00.000Z"), restUrl("2026-12-05T14:30:00.000Z")]);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0 + BACKOFF_MIN_MS) });
  });

  it("the reopen waits as the hub does, its ceiling doubling; an open that fails after a session says so", async () => {
    const b = await subscribed({ random: () => 1 });
    /** the next socket comes exactly `ms` on */
    const nextAfter = async (ms: number): Promise<void> => {
      const n = FakeWs.all.length;
      await vi.advanceTimersByTimeAsync(ms - 1);
      expect(FakeWs.all, `not before ${ms}`).toHaveLength(n);
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeWs.all, `at ${ms}`).toHaveLength(n + 1);
    };
    lastWs().drop();
    await nextAfter(BACKOFF_MIN_MS);
    expect(b.state().state).toBe("ok");
    lastWs().error();
    expect(b.state()).toEqual({ id: ID, state: "unavailable", reason: BENZINGA_WORDS.reopening, lastOkAt: iso(T0) });
    await nextAfter(2 * BACKOFF_MIN_MS);
    // a session that subscribes and is closed at once does not start the waits again: they go on doubling
    ready(lastWs());
    await turn();
    expect(b.state().state).toBe("ok");
    lastWs().drop();
    await nextAfter(4 * BACKOFF_MIN_MS);
    ready(lastWs());
    await vi.advanceTimersByTimeAsync(BENZINGA_STEADY_MS - 1);
    lastWs().drop();
    await nextAfter(8 * BACKOFF_MIN_MS);
    // one that stays subscribed a minute does: the next wait is the shortest, then they double again
    ready(lastWs());
    await vi.advanceTimersByTimeAsync(BENZINGA_STEADY_MS);
    lastWs().drop();
    await nextAfter(BACKOFF_MIN_MS);
    lastWs().error();
    await nextAfter(2 * BACKOFF_MIN_MS);
    lastWs().error();
    await nextAfter(4 * BACKOFF_MIN_MS);
  });

  it("a session that subscribes and is closed at once, again and again, backs off to the hub's longest wait, never a loop", async () => {
    const b = await subscribed({ random: () => 1 });
    const waits: number[] = [];
    for (let k = 0; k < 9; k++) {
      const at = Date.now();
      const n = FakeWs.all.length;
      lastWs().drop();
      while (FakeWs.all.length === n) await vi.advanceTimersByTimeAsync(100);
      waits.push(Date.now() - at);
      ready(lastWs());
      await turn();
    }
    expect(waits).toEqual([500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    expect(BACKOFF_MAX_MS).toBe(30_000);
    expect(b.state().state).toBe("ok");
  });

  it("never two streams at once: through a drop, a sleep and a 404 frame", async () => {
    const b = make();
    b.start();
    const one = () => expect(openSockets().length).toBeLessThanOrEqual(1);
    ready(lastWs());
    await turn();
    one();
    lastWs().drop();
    for (let t = 0; t < 1_000; t += 100) {
      await vi.advanceTimersByTimeAsync(100);
      one();
    }
    expect(FakeWs.all).toHaveLength(2);
    const two = lastWs();
    two.open();
    two.say(CONNECTED);
    // a sleep while it authenticates: closed, and another opened at once
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    one();
    expect(two.closed).toBe(true);
    expect(FakeWs.all).toHaveLength(3);
    const three = lastWs();
    three.open();
    three.say(CONNECTED);
    three.say({ T: "error", code: 404, msg: "auth timeout" });
    expect(three.closed).toBe(true);
    for (let t = 0; t < 1_000; t += 100) {
      await vi.advanceTimersByTimeAsync(100);
      one();
    }
    expect(FakeWs.all).toHaveLength(4);
    ready(lastWs());
    await turn();
    one();
    expect(openSockets()).toEqual([lastWs()]);
    expect(b.state().state).toBe("ok");
  });

  it("an error frame with no code, or any code not named, ends the session at once and counts as a failed open", async () => {
    const b = make();
    b.start();
    const ws = lastWs();
    ws.open();
    ws.say(CONNECTED);
    ws.say({ T: "error", msg: "something" });
    expect(ws.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    refusedWith(lastWs(), 500);
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    refusedWith(lastWs(), 407);
    await turn();
    expect(b.state()).toEqual({ id: ID, state: "polling", reason: BENZINGA_WORDS.unopened, lastOkAt: iso(T0 + 2 * BACKOFF_MIN_MS) });
  });

  it("406: by REST every minute, the stream again after fifteen minutes", async () => {
    const b = make();
    b.start();
    const ws = lastWs();
    ws.open();
    ws.say(CONNECTED);
    ws.say({ T: "error", code: 406, msg: "connection limit exceeded" });
    expect(ws.closed).toBe(true);
    await turn();
    expect(b.asks.map((a) => a.at - T0)).toEqual([0]);
    expect(b.state()).toEqual({ id: ID, state: "polling", reason: BENZINGA_WORDS.limit, lastOkAt: iso(T0) });
    await vi.advanceTimersByTimeAsync(14 * MIN);
    expect(b.asks.map((a) => a.at - T0)).toEqual(Array.from({ length: 15 }, (_, k) => k * MIN));
    expect(FakeWs.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(MIN - 1);
    expect(FakeWs.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWs.all).toHaveLength(2);
    expect(b.asks).toHaveLength(16);
    expect(b.state().state).toBe("polling");
    // a second 406: by REST again, and the stream again fifteen minutes on
    refusedWith(lastWs(), 406);
    await vi.advanceTimersByTimeAsync(BENZINGA_RETRY_STREAM_MS - 1);
    expect(FakeWs.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWs.all).toHaveLength(3);
    // the stream subscribes: its backfill, then REST every five minutes only
    const asked = b.asks.length;
    ready(lastWs());
    await turn();
    expect(b.asks).toHaveLength(asked + 1);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0 + 30 * MIN) });
    await vi.advanceTimersByTimeAsync(BENZINGA_CHECK_MS - 1);
    expect(b.asks).toHaveLength(asked + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(b.asks).toHaveLength(asked + 2);
  });

  it("409: by REST until the next start; 405 and 410 the same", async () => {
    const b = make();
    b.start();
    refusedWith(lastWs(), 409);
    await turn();
    expect(b.state()).toEqual({ id: ID, state: "polling", reason: BENZINGA_WORDS.noStream(409), lastOkAt: iso(T0) });
    await vi.advanceTimersByTimeAsync(2 * 60 * MIN);
    expect(FakeWs.all).toHaveLength(1);
    expect(b.asks).toHaveLength(121);
    b.stop();
    b.start();
    expect(FakeWs.all).toHaveLength(2);
    expect(b.state()).toEqual({ ...NOT_YET, lastOkAt: iso(T0 + 2 * 60 * MIN) });

    for (const code of [405, 410]) {
      const c = make();
      c.start();
      refusedWith(lastWs(), code);
      await turn();
      expect(c.state(), String(code)).toEqual({ id: ID, state: "polling", reason: BENZINGA_WORDS.noStream(code), lastOkAt: iso(Date.now()) });
      c.stop();
    }
  });

  it("three failed opens in a row: by REST, unopened; the stream again in fifteen minutes", async () => {
    const b = make();
    b.start();
    lastWs().error();
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    lastWs().open();
    lastWs().error();
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    expect(FakeWs.all).toHaveLength(3);
    expect(b.asks).toEqual([]);
    expect(b.state()).toEqual(NOT_YET);
    lastWs().error();
    expect(openSockets()).toEqual([]);
    await turn();
    expect(b.asks).toHaveLength(1);
    expect(b.state()).toEqual({ id: ID, state: "polling", reason: BENZINGA_WORDS.unopened, lastOkAt: iso(T0 + 2 * BACKOFF_MIN_MS) });
    await vi.advanceTimersByTimeAsync(BENZINGA_RETRY_STREAM_MS - 1);
    expect(FakeWs.all).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWs.all).toHaveLength(4);
  });

  it("a socket that opens and stays silent past ten seconds is a failed open", async () => {
    const b = make();
    b.start();
    for (let k = 0; k < BENZINGA_OPEN_FAILS; k++) {
      const ws = lastWs();
      ws.open();
      ws.say(CONNECTED);
      await vi.advanceTimersByTimeAsync(BENZINGA_READY_MS - 1);
      expect(ws.closed, String(k)).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(ws.closed, String(k)).toBe(true);
      if (k < BENZINGA_OPEN_FAILS - 1) await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    }
    await turn();
    expect(FakeWs.all).toHaveLength(3);
    expect(b.state()).toMatchObject({ state: "polling", reason: BENZINGA_WORDS.unopened });
  });

  it("a socket that cannot be made is a failed open; with no WebSocket at all, by REST until the next start", async () => {
    let tries = 0;
    const b = make({
      WebSocket: class {
        constructor() {
          tries++;
          throw new Error("no");
        }
      } as unknown as WebSocketMaker,
    });
    b.start();
    await vi.advanceTimersByTimeAsync(2 * BACKOFF_MIN_MS);
    expect(tries).toBe(3);
    expect(b.state()).toMatchObject({ state: "polling", reason: BENZINGA_WORDS.unopened });
    b.stop();

    vi.stubGlobal("WebSocket", undefined);
    const c = make({ WebSocket: undefined });
    c.start();
    await turn();
    expect(c.state()).toMatchObject({ state: "polling", reason: BENZINGA_WORDS.unopened });
    await vi.advanceTimersByTimeAsync(BENZINGA_RETRY_STREAM_MS + MIN);
    expect(c.state().state).toBe("polling");
    expect(c.asks).toHaveLength(17);
  });

  it("a refusal of the keys by the stream holds until the New York date changes", async () => {
    vi.setSystemTime(Date.parse("2026-12-05T04:00:00Z"));
    const b = make();
    b.start();
    const ws = lastWs();
    ws.open();
    ws.say(CONNECTED);
    ws.say({ T: "error", code: 402, msg: "auth failed" });
    expect(ws.closed).toBe(true);
    const refused = { id: ID, state: "refused", reason: KEYED_WORDS.refused("Alpaca", "stream") };
    expect(refused.reason).toBe("Alpaca refused the keys in .env.news (the stream's authentication); asked again on the next New York day or at a restart");
    expect(b.state()).toEqual(refused);
    await vi.advanceTimersByTimeAsync(30 * MIN);
    // an idle stop and a start the same day ask nothing
    b.stop();
    b.start();
    expect(b.state()).toEqual(refused);
    await vi.advanceTimersByTimeAsync(Date.parse("2026-12-05T04:59:59Z") - Date.now());
    expect(FakeWs.all).toHaveLength(1);
    expect(b.asks).toEqual([]);
    expect(b.state()).toEqual(refused);
    // 05:00Z is midnight in New York: within one look, everything starts over
    await vi.advanceTimersByTimeAsync(1_000 + LOOK_MS);
    expect(FakeWs.all).toHaveLength(2);
    expect(b.state()).toEqual(NOT_YET);
    ready(lastWs());
    await turn();
    expect(b.asks).toHaveLength(1);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(Date.now()) });
  });

  it("a REST 401 at the first backfill refuses the keys the same way, and the stream closes", async () => {
    vi.setSystemTime(Date.parse("2026-12-05T04:00:00Z"));
    const b = make();
    b.queue.push(status(401, '{"message":"forbidden"}'));
    b.start();
    const ws = lastWs();
    ready(ws);
    await turn();
    expect(ws.closed).toBe(true);
    const refused = { id: ID, state: "refused", reason: KEYED_WORDS.refused("Alpaca", 401) };
    expect(refused.reason).toBe("Alpaca refused the keys in .env.news (HTTP 401); asked again on the next New York day or at a restart");
    expect(b.state()).toEqual(refused);
    b.stop();
    b.start();
    await vi.advanceTimersByTimeAsync(Date.parse("2026-12-05T04:59:59Z") - Date.now());
    expect(FakeWs.all).toHaveLength(1);
    expect(b.asks).toHaveLength(1);
    expect(b.state()).toEqual(refused);
    await vi.advanceTimersByTimeAsync(1_000 + LOOK_MS);
    expect(FakeWs.all).toHaveLength(2);
  });

  it("a REST 403 is not the keys: REST held a quarter of an hour, the stream ok and read, the hold said beside it", async () => {
    const b = make();
    b.queue.push(status(403));
    b.start();
    const ws = lastWs();
    ready(ws);
    await turn();
    expect(ws.closed).toBe(false);
    const held = { id: ID, state: "ok", reason: BENZINGA_WORDS.restDown(FLASH_WORDS.paused(403)) };
    expect(b.state()).toEqual(held);
    ws.say(nv(1, 0));
    expect(b.items().map((i) => i.id)).toEqual(["benzinga:1"]);
    await vi.advanceTimersByTimeAsync(PAUSE_MS - 1);
    expect(b.asks).toHaveLength(1);
    // said for as long as the hold stands, an article off the stream meanwhile
    expect(b.state()).toEqual({ ...held, lastOkAt: iso(T0) });
    await vi.advanceTimersByTimeAsync(1);
    expect(b.asks).toHaveLength(2);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0 + PAUSE_MS) });
  });

  it("a sleep reopens the stream at once and backfills", async () => {
    const b = await subscribed();
    const old = lastWs();
    expect(b.asks).toHaveLength(1);
    vi.setSystemTime(Date.now() + 3_600_000);
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(old.closed).toBe(true);
    expect(FakeWs.all).toHaveLength(2);
    // nothing by REST before the new session subscribes
    expect(b.asks).toHaveLength(1);
    ready(lastWs());
    await turn();
    expect(b.asks).toHaveLength(2);
    // from the last read: the hour slept is asked for
    expect(b.asks[1]!.url).toBe(restUrl("2026-12-05T15:00:00.000Z"));
  });

  it("a sleep while polling reads by REST at once", async () => {
    const b = make();
    b.start();
    refusedWith(lastWs(), 409);
    await turn();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(b.asks).toHaveLength(1);
    vi.setSystemTime(Date.now() + 10_000);
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(b.asks).toHaveLength(2);
    expect(b.asks[1]!.at - T0).toBe(20_000 + LOOK_MS);
    expect(FakeWs.all).toHaveLength(1);
  });

  it("stop ends everything; what ends after stop hands nothing on", async () => {
    const b = make();
    let release!: (r: CnReply) => void;
    b.queue.push(() => new Promise<CnReply>((go) => (release = go)));
    b.start();
    const ws = lastWs();
    ready(ws);
    await turn();
    expect(b.asks).toHaveLength(1);
    b.stop();
    expect(ws.closed).toBe(true);
    expect(ws.closeCode).toBe(1000);
    expect(vi.getTimerCount()).toBe(0);
    release(page([nv(1, 60_000)]));
    await turn();
    // a frame on the old socket
    ws.sayRaw(JSON.stringify([nv(2, 0)]));
    expect(b.sunk).toEqual([]);
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(FakeWs.all).toHaveLength(1);
    expect(b.asks).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a start while the last start's read is still out: its backfill follows that read", async () => {
    const b = make();
    let release!: (r: CnReply) => void;
    b.queue.push(() => new Promise<CnReply>((go) => (release = go)));
    b.start();
    ready(lastWs());
    await turn();
    b.stop();
    b.start();
    ready(lastWs());
    await turn();
    // one read out at a time
    expect(b.asks).toHaveLength(1);
    expect(b.state()).toEqual(NOT_YET);
    release(page([nv(1, 0)]));
    await turn();
    expect(b.asks).toHaveLength(2);
    expect(b.sunk).toEqual([[]]);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0) });
  });

  it("no key in a state, a reason or a URL", async () => {
    // a session, an article, a refused stream, a poll that failed, a refusal: each state, URL and line read here and in afterEach
    const b = await subscribed();
    lastWs().say(nv(1, 0));
    lastWs().drop();
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    b.queue.push(status(500, `{"message":"bad key ${KEYS.keyId}"}`));
    refusedWith(lastWs(), 406);
    await turn();
    const states = [b.state()];
    b.queue.push(status(401, `{"message":"bad secret ${KEYS.secret}"}`));
    await vi.advanceTimersByTimeAsync(BENZINGA_POLL_MS);
    states.push(b.state());
    expect(states.map((s) => s.state)).toEqual(["unavailable", "refused"]);
    for (const text of [...states.map((s) => JSON.stringify(s)), ...b.asks.map((a) => a.url), ...FakeWs.all.map((w) => w.url), ...b.lines]) {
      expect(text).not.toContain(KEYS.keyId);
      expect(text).not.toContain(KEYS.secret);
    }
    // the auth message went on the socket only
    expect(FakeWs.all.flatMap((w) => w.sent).filter((m) => m.includes(KEYS.secret))).toHaveLength(2);
  });
});

describe("Benzinga's reader: binary frames, REST's hold at a start, and the transitions", () => {
  it("asks for binary frames as an ArrayBuffer, and reads one; a socket with no binaryType, or one that will not take it, is left as it is", async () => {
    const b = make();
    b.start();
    const ws = lastWs();
    // Node's default is a Blob, which would be read as nothing
    expect(binaryTypeOf(ws)).toBe("arraybuffer");
    ready(ws);
    await turn();
    ws.sayRaw(enc(JSON.stringify([nv(1, 0)])).slice().buffer);
    expect(b.sunk.at(-1)).toEqual([item(nv(1, 0))]);
    b.stop();

    FakeWs.bare = true;
    const c = make();
    c.start();
    expect("binaryType" in lastWs()).toBe(false);
    ready(lastWs());
    await turn();
    expect(c.state().state).toBe("ok");
    c.stop();

    FakeWs.bare = false;
    class Stubborn extends FakeWs {
      constructor(url: string) {
        super(url);
        Object.defineProperty(this, "binaryType", {
          get: () => "blob",
          set: () => {
            throw new Error("no");
          },
        });
      }
    }
    const e = make({ WebSocket: Stubborn });
    e.start();
    expect(binaryTypeOf(lastWs())).toBe("blob");
    ready(lastWs());
    await turn();
    expect(e.state().state).toBe("ok");
  });

  it("REST held when a start begins: the start's first read still asks once, its items sunk before the word turns ok; ending ok, it ends the hold", async () => {
    const b = make();
    // polling, a 404 holds REST a quarter of an hour (the reader's own hold: the guard pauses a host for a 403, a 429 or a 3xx only)
    b.queue.push(status(404));
    b.start();
    refusedWith(lastWs(), 409);
    await turn();
    expect(b.state().reason).toBe(FLASH_WORDS.paused(404));
    await vi.advanceTimersByTimeAsync(MIN);
    expect(b.asks).toHaveLength(1);
    // an idle stop and a start within the hold: the backfill asks all the same, and the word waits for it
    b.stop();
    let release!: (r: CnReply) => void;
    b.queue.push(() => new Promise<CnReply>((go) => (release = go)));
    b.start();
    ready(lastWs());
    await turn();
    expect(b.asks).toHaveLength(2);
    expect(b.state()).toEqual(NOT_YET);
    await vi.advanceTimersByTimeAsync(1_000);
    release(page([nv(1, 0)]));
    await turn();
    expect(b.sunk.at(-1)).toEqual([item(nv(1, 0))]);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0 + MIN + 1_000) });
    // a read that ended ok ends the 404's hold: the five-minute check asks on its own time, not the quarter of an hour's
    await vi.advanceTimersByTimeAsync(BENZINGA_CHECK_MS - 1_000 - 1);
    expect(b.asks).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(b.asks).toHaveLength(3);
    expect(b.asks[2]!.at - T0).toBe(MIN + BENZINGA_CHECK_MS);
  });

  it("a good first read after a stop ends the slow-down: polling, the minute's reads ask again at once", async () => {
    const p = make();
    for (let k = 0; k < 5; k++) p.queue.push(status(503));
    p.start();
    refusedWith(lastWs(), 409);
    await turn();
    await vi.advanceTimersByTimeAsync(4 * MIN);
    expect(p.asks).toHaveLength(5);
    expect(p.state().reason).toBe("HTTP 503; asking once every 15 minutes");
    // an outage, then a sleep: the bus's idle stop, a start, and the start's first read ends ok
    p.stop();
    p.start();
    refusedWith(lastWs(), 409);
    await turn();
    expect(p.asks).toHaveLength(6);
    expect(p.state()).toEqual({ id: ID, state: "polling", reason: BENZINGA_WORDS.noStream(409), lastOkAt: iso(Date.now()) });
    await vi.advanceTimersByTimeAsync(BENZINGA_POLL_MS);
    expect(p.asks).toHaveLength(7);
    expect(p.state().state).toBe("polling");
  });

  it("an article the stream hands on while the backfill's first page is out does not end the paging", async () => {
    const b = make();
    let release!: (r: CnReply) => void;
    b.queue.push(() => new Promise<CnReply>((go) => (release = go)), page([nv(10, 120_000), nv(9, 150_000)]));
    b.start();
    ready(lastWs());
    await turn();
    expect(b.asks).toHaveLength(1);
    // the newest article comes by the stream while the first page is out, then that page holds it too
    lastWs().say(nv(12, 0));
    expect(b.items().map((i) => i.id)).toEqual(["benzinga:12"]);
    release(page([nv(12, 0), nv(11, 60_000)], "a"));
    await turn();
    const s = "2026-12-05T14:30:00.000Z";
    expect(b.asks.map((a) => a.url)).toEqual([restUrl(s), restUrl(s, "a")]);
    expect(b.sunk.at(-1)!.map((i) => i.id)).toEqual(["benzinga:12", "benzinga:11", "benzinga:10", "benzinga:9"]);
    // an id handed on before a read began still ends that read's paging
    b.queue.push(page([nv(13, 0), nv(10, 120_000)], "b"), page([nv(8, 200_000)]));
    await vi.advanceTimersByTimeAsync(BENZINGA_CHECK_MS);
    expect(b.asks).toHaveLength(3);
  });

  it("a page asked once more after a timeout waits its turn in the lane again", async () => {
    const lanes: string[] = [];
    const b = make({ pace: async (lane) => void lanes.push(lane) });
    b.queue.push(new Error("timeout"), page([nv(1, 0)]));
    b.start();
    ready(lastWs());
    await turn();
    expect(b.asks).toHaveLength(2);
    expect(lanes).toEqual(["alpaca-news", "alpaca-news"]);
    expect(b.items().map((i) => i.id)).toEqual(["benzinga:1"]);
  });

  it("the guard's own pause ends a start's first read as a failure, and only when that read ends", async () => {
    let go: (() => void) | undefined;
    let held = false;
    const pace: Pace = () => (held ? new Promise<void>((resume) => (go = resume)) : Promise.resolve());
    const b = make({ pace });
    // polling, a 429: the reader holds REST and the guard pauses the host, both a quarter of an hour
    b.queue.push(status(429));
    b.start();
    refusedWith(lastWs(), 409);
    await turn();
    expect(b.state().reason).toBe(FLASH_WORDS.paused(429));
    b.stop();
    held = true;
    b.start();
    ready(lastWs());
    await turn();
    // the backfill waits in the line: not read yet
    expect(b.state()).toEqual(NOT_YET);
    go!();
    await turn();
    // the guard said "paused" without asking: the read ended, a failure, and the stream is the source, the pause said beside it
    expect(b.asks).toHaveLength(1);
    expect(b.state()).toEqual({ id: ID, state: "ok", reason: BENZINGA_WORDS.restDown(FLASH_WORDS.paused(429)) });
  });

  it("an unnamed error frame, or an error, after a subscription reopens after the wait, the word ok throughout", async () => {
    const b = await subscribed();
    const ws = lastWs();
    ws.say({ T: "error", code: 500, msg: "internal error" });
    expect(ws.closed).toBe(true);
    expect(b.state()).toEqual({ id: ID, state: "ok", lastOkAt: iso(T0) });
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    expect(FakeWs.all).toHaveLength(2);
    ready(lastWs());
    await turn();
    lastWs().error();
    expect(b.state().state).toBe("ok");
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    expect(FakeWs.all).toHaveLength(3);
    expect(openSockets()).toEqual([lastWs()]);
    // never polling: the REST reads are the two backfills
    expect(b.asks).toHaveLength(2);
  });

  it("a send that throws ends the session as a failed open", async () => {
    const b = make();
    b.start();
    const ws = lastWs();
    // `connected` before the socket is open: the auth message cannot be sent
    ws.say(CONNECTED);
    expect(ws.sent).toEqual([]);
    expect(ws.closed).toBe(true);
    expect(b.state()).toEqual(NOT_YET);
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    expect(FakeWs.all).toHaveLength(2);
    // the third such is the third failed open in a row
    lastWs().say(CONNECTED);
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    lastWs().say(CONNECTED);
    await turn();
    expect(b.state()).toMatchObject({ state: "polling", reason: BENZINGA_WORDS.unopened });
    expect(b.lines).toEqual([]);
  });

  it("a wake with only a reopen pending opens at once, and once", async () => {
    const b = await subscribed();
    await vi.advanceTimersByTimeAsync(250);
    // the reopen is due 500 ms after the drop, the look 250 ms after it
    lastWs().drop();
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(250);
    expect(FakeWs.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(FakeWs.all).toHaveLength(2);
    expect(openSockets()).toEqual([lastWs()]);
    ready(lastWs());
    await turn();
    expect(b.asks).toHaveLength(2);
  });

  it("the polling stream retry failing three times: the reason moves from the limit's words to unopened", async () => {
    const b = make();
    b.start();
    refusedWith(lastWs(), 406);
    await turn();
    await vi.advanceTimersByTimeAsync(BENZINGA_RETRY_STREAM_MS);
    expect(FakeWs.all).toHaveLength(2);
    const limit = { id: ID, state: "polling", reason: BENZINGA_WORDS.limit, lastOkAt: iso(T0 + BENZINGA_RETRY_STREAM_MS) };
    lastWs().error();
    expect(b.state()).toEqual(limit);
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    lastWs().open();
    lastWs().error();
    expect(b.state()).toEqual(limit);
    await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
    expect(FakeWs.all).toHaveLength(4);
    lastWs().error();
    expect(b.state()).toEqual({ ...limit, reason: BENZINGA_WORDS.unopened });
    // REST went on each minute meanwhile, and the stream comes again a quarter of an hour on
    expect(b.asks).toHaveLength(16);
    const failedAt = Date.now();
    await vi.advanceTimersByTimeAsync(BENZINGA_RETRY_STREAM_MS - 1);
    expect(FakeWs.all).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWs.all).toHaveLength(5);
    expect(Date.now() - failedAt).toBe(BENZINGA_RETRY_STREAM_MS);
  });

  it("the keys' hold lapsing while polling starts everything over: the stream first", async () => {
    vi.setSystemTime(Date.parse("2026-12-05T04:00:00Z"));
    const b = make();
    b.start();
    refusedWith(lastWs(), 409);
    await turn();
    b.queue.push(status(401));
    await vi.advanceTimersByTimeAsync(BENZINGA_POLL_MS);
    expect(b.state()).toEqual({ id: ID, state: "refused", reason: KEYED_WORDS.refused("Alpaca", 401) });
    await vi.advanceTimersByTimeAsync(Date.parse("2026-12-05T04:59:59Z") - Date.now());
    expect(b.asks).toHaveLength(2);
    expect(FakeWs.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000 + LOOK_MS);
    // 409 said no stream until the next start: the New York date's change is one
    expect(FakeWs.all).toHaveLength(2);
    expect(b.asks).toHaveLength(2);
    expect(b.state()).toEqual({ ...NOT_YET, lastOkAt: iso(Date.parse("2026-12-05T04:00:00Z")) });
    ready(lastWs());
    await turn();
    expect(b.asks).toHaveLength(3);
    expect(b.state().state).toBe("ok");
  });

  it("a 402 after a subscription refuses the keys; nothing reopens and nothing is asked", async () => {
    vi.setSystemTime(Date.parse("2026-12-05T16:00:00Z"));
    const b = await subscribed();
    const ws = lastWs();
    ws.say({ T: "error", code: 402, msg: "auth failed" });
    expect(ws.closed).toBe(true);
    const refused = { id: ID, state: "refused", reason: KEYED_WORDS.refused("Alpaca", "stream") };
    expect(b.state()).toEqual(refused);
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(FakeWs.all).toHaveLength(1);
    expect(b.asks).toHaveLength(1);
    expect(b.state()).toEqual(refused);
  });
});
