/** NASDAQ'S FEED AS A BUS READER (live/news-nasdaq.ts): the Market's per-symbol Nasdaq headlines read round-robin over the symbols the bus
 * follows — one symbol every six seconds, each every three minutes; a request that threw asked once more, any 4xx, a redirect or a place
 * rule pausing every read a quarter of an hour, a time the host gives kept, no hold past a day, five reads not ok slowing it to one a
 * quarter of an hour; the word, unavailable only when every followed symbol's last read failed — over a fake headline source that answers
 * a table, under a fake clock; once over the recorded INTC feed (test/fixtures/news), and on the real bus. Nothing leaves the process. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refuse, type Refusal } from "../../src/core/errors.ts";
import { createNewsBus, type BusItemIn, type NewsBus, type NewsReader } from "../../src/live/news-bus.ts";
import { busItemOf, NASDAQ_EVERY_MS, NASDAQ_TICK_MS, nasdaqReader, NO_SYMBOL } from "../../src/live/news-nasdaq.ts";
import { NEWS_URL, nasdaqNews, parseNasdaqRss, type Headline } from "../../src/live/news.ts";
import { publicNo } from "../../src/live/public-markets.ts";
import { bannedNo, unreachable, type HttpReply } from "../../src/live/types.ts";
import { network } from "./live-public-markets-fixtures.ts";

const NOW = Date.parse("2026-11-22T01:05:00Z");
const SEC = 1_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();

const INTC = readFileSync(new URL("../fixtures/news/nasdaq-rss-INTC.xml", import.meta.url), "utf8");
const rss = (text: string): HttpReply => ({ status: 200, body: undefined, text });
const noPace = async () => undefined;

/** headline `n` about `symbol`, timed at `at` */
const headline = (symbol: string, n: number, at: number): Headline => ({
  time: iso(at),
  outlet: "Reuters",
  title: `${symbol} headline ${n}`,
  url: `https://www.nasdaq.com/articles/${symbol.toLowerCase()}-${n}`,
});
/** the feed's refusal of an answer with this status and no body */
const said = (status: number): Refusal => publicNo("nasdaq-news", "Nasdaq's news feed", { status, body: undefined, text: "" });
/** the feed's refusal of a request that threw */
const threw = (): Refusal => unreachable("nasdaq-news", "Nasdaq's news feed", new Error("boom"));
const notReadYet = { id: "nasdaq", state: "unavailable", reason: "not read yet" };

type Answer = Headline[] | Refusal | Promise<Headline[] | Refusal>;
/** a headline source that keeps every ask (its symbol, and when: ms after NOW) and answers each symbol from a table (called with how many
 * asks of that symbol came before); a symbol not in the table has no headlines */
function fakeFeed(table: Record<string, (n: number) => Answer> = {}) {
  const asks: Array<[string, number]> = [];
  const headlines = async (symbol: string): Promise<Headline[] | Refusal> => {
    const n = asks.filter(([s]) => s === symbol).length;
    asks.push([symbol, Date.now() - NOW]);
    return table[symbol]?.(n) ?? [];
  };
  return { headlines, asks, of: (symbol: string) => asks.filter(([s]) => s === symbol).map(([, at]) => at) };
}
type Feed = ReturnType<typeof fakeFeed>;

const started: NewsReader[] = [];
const buses: NewsBus[] = [];
/** a reader over `feed`, started with a sink that keeps every batch it is handed and a followed list the test sets (`follow.now`) */
function run(feed: Feed, followed: readonly string[]) {
  const reader = nasdaqReader({ headlines: feed.headlines });
  started.push(reader);
  const sunk: BusItemIn[][] = [];
  const follow = { now: followed };
  reader.start((items) => void sunk.push(items), () => follow.now);
  return { reader, sunk, follow };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  for (const r of started.splice(0)) r.stop();
  for (const b of buses.splice(0)) b.stop();
  vi.useRealTimers();
});

describe("Nasdaq's feed as a bus reader", () => {
  it("a headline as a bus item", async () => {
    const first = parseNasdaqRss(INTC, "INTC")[0]!;
    expect(busItemOf(first, "INTC")).toEqual({
      id: "nasdaq:https://www.nasdaq.com/articles/ai-stocks-are-falling-bitcoin-holding-ground-heres-what-could-come-next",
      source: "nasdaq",
      outlet: "Nasdaq · The Motley Fool",
      time: "2026-11-07T16:51:00.000Z",
      title: "AI Stocks Are Falling; Bitcoin Is Holding Ground. Here's What Could Come Next.",
      summary: "",
      url: "https://www.nasdaq.com/articles/ai-stocks-are-falling-bitcoin-holding-ground-heres-what-could-come-next",
      symbols: ["INTC"],
      lang: "en",
      importance: null,
    });

    // the Market's own headline source, over a network that answers the recorded feed, is the reader's `headlines`
    const net = network([[NEWS_URL, rss(INTC)]]);
    const reader = nasdaqReader({ headlines: nasdaqNews({ http: net.http, pace: noPace }).headlines });
    started.push(reader);
    const sunk: BusItemIn[][] = [];
    reader.start((items) => void sunk.push(items), () => ["INTC"]);
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(net.sent.map((s) => s.url)).toEqual([`${NEWS_URL}INTC`]);
    expect(sunk).toEqual([parseNasdaqRss(INTC, "INTC").map((h) => busItemOf(h, "INTC"))]);
    expect(sunk[0]![0]).toEqual(busItemOf(first, "INTC"));
    expect(reader.state()).toEqual({ id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 6 * SEC) });
  });

  it("each followed symbol every three minutes, one every six seconds", async () => {
    expect([NASDAQ_EVERY_MS, NASDAQ_TICK_MS]).toEqual([180_000, 6_000]);
    const feed = fakeFeed();
    run(feed, ["NVDA", "INTC"]);
    await vi.advanceTimersByTimeAsync(186 * SEC - 1);
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["INTC", 12 * SEC],
    ]);
    await vi.advanceTimersByTimeAsync(6 * SEC + 1);
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["INTC", 12 * SEC],
      ["NVDA", 186 * SEC],
      ["INTC", 192 * SEC],
    ]);
  });

  it("one read out at a time; of those due, the one read longest ago first", async () => {
    let release: (() => void) | undefined;
    const feed = fakeFeed({ AMD: (n) => (n === 0 ? new Promise<Headline[]>((go) => (release = () => go([]))) : []) });
    const r = run(feed, ["NVDA", "INTC", "AMD"]);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    // AMD's read, out since 18 s, holds every other
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["INTC", 12 * SEC],
      ["AMD", 18 * SEC],
    ]);
    r.follow.now = ["INTC", "NVDA", "AMD"];
    release!();
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    // all three are due: INTC leads the list, but NVDA was read longest ago
    expect(feed.asks.slice(3)).toEqual([["NVDA", 306 * SEC]]);
    await vi.advanceTimersByTimeAsync(2 * NASDAQ_TICK_MS);
    expect(feed.asks.slice(3)).toEqual([
      ["NVDA", 306 * SEC],
      ["INTC", 312 * SEC],
      ["AMD", 318 * SEC],
    ]);
  });

  it("a symbol no longer followed is read no more", async () => {
    const feed = fakeFeed();
    const r = run(feed, ["NVDA", "INTC"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    expect(feed.of("NVDA")).toEqual([6 * SEC]);
    r.follow.now = ["INTC"];
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(feed.of("NVDA")).toEqual([6 * SEC]);
    expect(feed.of("INTC")).toEqual([12 * SEC, 192 * SEC, 372 * SEC, 552 * SEC]);

    // it is forgotten: followed again within three minutes of its last read, it is read at the next turn, as one never read
    r.follow.now = ["INTC", "NVDA"];
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    r.follow.now = ["INTC"];
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    r.follow.now = ["INTC", "NVDA"];
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(feed.of("NVDA")).toEqual([6 * SEC, 612 * SEC, 624 * SEC]);
  });

  it("nothing followed: ok, no US share followed, nothing asked", async () => {
    expect(NO_SYMBOL).toBe("no US share followed");
    const feed = fakeFeed();
    const r = run(feed, []);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", reason: "no US share followed" });
    expect(feed.asks).toEqual([]);

    // a symbol followed: not read yet until its read ends, then the read's outcome, which stays when nothing is followed again
    r.follow.now = ["NVDA"];
    expect(r.reader.state()).toEqual(notReadYet);
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    const ok = { id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 306 * SEC) };
    expect(r.reader.state()).toEqual(ok);
    r.follow.now = [];
    expect(r.reader.state()).toEqual(ok);
  });

  it("a request that threw is asked once more, never a loop", async () => {
    const feed = fakeFeed({
      INTC: () => threw(),
      // asked once more and answered: its headlines go on
      NVDA: (n) => (n === 0 ? threw() : [headline("NVDA", n, NOW)]),
    });
    const r = run(feed, ["INTC", "NVDA"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    expect(feed.of("INTC")).toEqual([6 * SEC, 6 * SEC]);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "unavailable", reason: "Nasdaq's news feed could not be reached" });
    await vi.advanceTimersByTimeAsync(6 * SEC);
    expect(feed.of("NVDA")).toEqual([12 * SEC, 12 * SEC]);
    expect(r.sunk).toEqual([[busItemOf(headline("NVDA", 1, NOW), "NVDA")]]);
    // one symbol of the two read: ok, counting the one not read
    const oneDown = { id: "nasdaq", state: "ok", reason: "1 of 2 symbols not read: Nasdaq's news feed could not be reached" };
    expect(r.reader.state()).toEqual({ ...oneDown, lastOkAt: iso(NOW + 12 * SEC) });

    await vi.advanceTimersByTimeAsync(174 * SEC - 1);
    expect(feed.of("INTC")).toEqual([6 * SEC, 6 * SEC]);
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.of("INTC")).toEqual([6 * SEC, 6 * SEC, 186 * SEC, 186 * SEC]);
    // a failure keeps the last read that ended ok
    expect(r.reader.state()).toEqual({ ...oneDown, lastOkAt: iso(NOW + 12 * SEC) });
    await vi.advanceTimersByTimeAsync(6 * SEC);
    expect(feed.of("NVDA")).toEqual([12 * SEC, 12 * SEC, 192 * SEC]);
  });

  it("a 429 pauses every read fifteen minutes", async () => {
    const feed = fakeFeed({ NVDA: (n) => (n === 0 ? said(429) : []) });
    const r = run(feed, ["NVDA", "INTC"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    const paused = { id: "nasdaq", state: "unavailable", reason: "paused for 15 minutes after HTTP 429" };
    expect(r.reader.state()).toEqual(paused);
    await vi.advanceTimersByTimeAsync(15 * MIN - 1);
    expect(feed.asks).toEqual([["NVDA", 6 * SEC]]);
    expect(r.reader.state()).toEqual(paused);
    // then reads resume, the one never read first
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["INTC", 906 * SEC],
    ]);
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(feed.asks.at(-1)).toEqual(["NVDA", 912 * SEC]);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 912 * SEC) });
  });

  it("a pause outlives a stop and a start", async () => {
    const feed = fakeFeed({ NVDA: (n) => (n === 0 ? said(429) : []) });
    const r = run(feed, ["NVDA", "INTC"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    r.reader.stop();
    await vi.advanceTimersByTimeAsync(114 * SEC);
    r.reader.start((items) => void r.sunk.push(items), () => r.follow.now);
    // the pause holds the word from the start, and the first turn after it finds every read still paused
    const paused = { id: "nasdaq", state: "unavailable", reason: "paused for 15 minutes after HTTP 429" };
    expect(r.reader.state()).toEqual(paused);
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(r.reader.state()).toEqual(paused);
    await vi.advanceTimersByTimeAsync(780 * SEC - 1);
    expect(feed.asks).toEqual([["NVDA", 6 * SEC]]);
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["NVDA", 906 * SEC],
    ]);
  });

  it("a pausing answer to a read of an earlier start still pauses, and changes nothing else", async () => {
    let release: ((no: Refusal) => void) | undefined;
    const feed = fakeFeed({ NVDA: (n) => (n === 0 ? new Promise<Refusal>((go) => (release = go)) : []) });
    const r = run(feed, ["NVDA", "INTC"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    r.reader.stop();
    await vi.advanceTimersByTimeAsync(14 * SEC);
    r.reader.start((items) => void r.sunk.push(items), () => r.follow.now);
    await vi.advanceTimersByTimeAsync(10 * SEC);
    // the read asked at 6 s, before the stop, answers a 429 at 30 s, after the start: its pause holds, and the word says it at once
    expect(r.reader.state()).toEqual(notReadYet);
    release!(said(429));
    await vi.advanceTimersByTimeAsync(0);
    const paused = { id: "nasdaq", state: "unavailable", reason: "paused for 15 minutes after HTTP 429" };
    expect(r.reader.state()).toEqual(paused);
    // the new start's first due turn (32 s) finds every read paused until 930 s
    await vi.advanceTimersByTimeAsync(2 * SEC);
    expect(r.reader.state()).toEqual(paused);
    await vi.advanceTimersByTimeAsync(900 * SEC - 1);
    expect(feed.asks).toEqual([["NVDA", 6 * SEC]]);
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["NVDA", 932 * SEC],
    ]);
  });

  it("a 403, a redirect or a place rule pauses every read too, in the words it gives", async () => {
    const cases: Array<[Refusal, string]> = [
      [said(403), "paused for 15 minutes after HTTP 403"],
      [said(302), "paused for 15 minutes after HTTP 302"],
      [said(451), "paused for 15 minutes after HTTP 451"],
      [refuse("E_VENUE_GEOBLOCKED", { venue: "nasdaq-news" }), "paused for 15 minutes"],
    ];
    const runs = cases.map(([no]) => {
      const feed = fakeFeed({ NVDA: (n) => (n === 0 ? no : []) });
      return { feed, r: run(feed, ["NVDA", "INTC"]) };
    });
    await vi.advanceTimersByTimeAsync(15 * MIN + 6 * SEC - 1);
    cases.forEach(([, words], k) => {
      expect(runs[k]!.r.reader.state(), words).toEqual({ id: "nasdaq", state: "unavailable", reason: words });
      expect(runs[k]!.feed.asks, words).toEqual([["NVDA", 6 * SEC]]);
    });
    await vi.advanceTimersByTimeAsync(1);
    for (const { feed } of runs) expect(feed.asks.at(-1)).toEqual(["INTC", 906 * SEC]);
  });

  it("any other 4xx pauses every read a quarter of an hour", async () => {
    const statuses = [401, 409, 456];
    const runs = statuses.map((status) => {
      const feed = fakeFeed({ NVDA: (n) => (n === 0 ? said(status) : []) });
      return { feed, r: run(feed, ["NVDA", "INTC"]), status };
    });
    await vi.advanceTimersByTimeAsync(15 * MIN + 6 * SEC - 1);
    for (const { feed, r, status } of runs) {
      expect(r.reader.state(), String(status)).toEqual({ id: "nasdaq", state: "unavailable", reason: `paused for 15 minutes after HTTP ${status}` });
      expect(feed.asks, String(status)).toEqual([["NVDA", 6 * SEC]]);
    }
    await vi.advanceTimersByTimeAsync(1);
    for (const { feed } of runs) expect(feed.asks.at(-1)).toEqual(["INTC", 906 * SEC]);
  });

  it("a 404 or a 410 is that symbol's failed read: nothing paused, counted among those not read, and towards the slow-down", async () => {
    const feed = fakeFeed({ NVDA: () => said(404), INTC: () => said(410) });
    const r = run(feed, ["NVDA", "INTC", "AMD"]);
    await vi.advanceTimersByTimeAsync(18 * SEC);
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["INTC", 12 * SEC],
      ["AMD", 18 * SEC],
    ]);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", reason: "2 of 3 symbols not read: Nasdaq's news feed refused the request (HTTP 410)", lastOkAt: iso(NOW + 18 * SEC) });
    // nothing paused: each is read again in its turn
    await vi.advanceTimersByTimeAsync(NASDAQ_EVERY_MS);
    expect(feed.asks.slice(3)).toEqual([
      ["NVDA", 186 * SEC],
      ["INTC", 192 * SEC],
      ["AMD", 198 * SEC],
    ]);

    // five of them in a row slow it, as five of any failure do
    const symbols = ["NVDA", "INTC", "AMD", "TSLA", "AAPL"];
    const gone = fakeFeed(Object.fromEntries(symbols.map((s, i) => [s, () => said(i % 2 === 0 ? 404 : 410)])));
    const g = run(gone, symbols);
    await vi.advanceTimersByTimeAsync(5 * NASDAQ_TICK_MS);
    expect(gone.asks).toHaveLength(5);
    expect(g.reader.state()).toEqual({ id: "nasdaq", state: "unavailable", reason: "Nasdaq's news feed refused the request (HTTP 404); asking once every 15 minutes" });
    await vi.advanceTimersByTimeAsync(15 * MIN - 1);
    expect(gone.asks).toHaveLength(5);
  });

  it("a kept time reads unavailable, though another symbol's last read was ok, until it passes and a read ends ok", async () => {
    const busy = () => publicNo("nasdaq-news", "Nasdaq's news feed", { status: 503, body: undefined, text: "", retryAfterMs: 5 * MIN });
    const feed = fakeFeed({ INTC: (n) => (n === 0 ? busy() : []) });
    const r = run(feed, ["NVDA", "INTC"]);
    await vi.advanceTimersByTimeAsync(12 * SEC);
    const down = { id: "nasdaq", state: "unavailable", reason: "Nasdaq's news feed did not answer", lastOkAt: iso(NOW + 6 * SEC) };
    expect(r.reader.state()).toEqual(down);
    await vi.advanceTimersByTimeAsync(5 * MIN - 1);
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["INTC", 12 * SEC],
    ]);
    expect(r.reader.state()).toEqual(down);
    // 312 s: the time has passed; NVDA, read longest ago, ends ok, and INTC's failure is one of two
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.asks.at(-1)).toEqual(["NVDA", 312 * SEC]);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", reason: "1 of 2 symbols not read: Nasdaq's news feed did not answer", lastOkAt: iso(NOW + 312 * SEC) });
  });

  it("on the bus: a hold over every read is unavailable in its words from its start to the first read after it that ends ok, two log lines", async () => {
    const symbols = ["NVDA", "INTC", "AMD", "TSLA", "AAPL", "MSFT", "META", "GOOG"];
    // every ask from 60 s until 7,000 s is a 429; every other answers no headlines
    const at = () => Date.now() - NOW;
    const limited = (): Answer => (at() >= 60 * SEC && at() < 7_000 * SEC ? said(429) : []);
    const feed = fakeFeed(Object.fromEntries(symbols.map((s) => [s, limited])));
    const lines: string[] = [];
    const bus = createNewsBus({ readers: [nasdaqReader({ headlines: feed.headlines })], log: (line) => lines.push(line) });
    buses.push(bus);
    const nasdaq = () => bus.read(0, symbols).sources.find((s) => s.id === "nasdaq")!;
    nasdaq();
    const paused = "paused for 15 minutes after HTTP 429";
    // read every tick: each of the eight once in the first 48 s, then one 429 every quarter of an hour (the fifth slows it) until 7,386 s
    for (let t = NASDAQ_TICK_MS; t < 7_386 * SEC; t += NASDAQ_TICK_MS) {
      await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
      const s = nasdaq();
      if (t < 186 * SEC) expect(s.state, `${t / SEC} s`).toBe("ok");
      else {
        expect(s.state, `${t / SEC} s`).toBe("unavailable");
        expect(s.reason, `${t / SEC} s`).toBe(t < 3_786 * SEC ? paused : `${paused}; asking once every 15 minutes`);
      }
    }
    expect(feed.asks.slice(8).map(([s, ms]) => [s, ms / SEC])).toEqual([
      ["NVDA", 186],
      ["INTC", 1_086],
      ["AMD", 1_986],
      ["TSLA", 2_886],
      ["AAPL", 3_786],
      ["MSFT", 4_686],
      ["META", 5_586],
      ["GOOG", 6_486],
    ]);
    // 7,386 s: NVDA's read ends ok, and the word is ok again, counting the seven whose last read was refused
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(nasdaq()).toMatchObject({ state: "ok", reason: `7 of 8 symbols not read: ${paused}` });
    expect(lines).toEqual([
      `${iso(NOW + 6 * SEC)} news nasdaq: unavailable -> ok`,
      `${iso(NOW + 186 * SEC)} news nasdaq: ok -> unavailable (${paused})`,
      `${iso(NOW + 7_386 * SEC)} news nasdaq: unavailable -> ok (7 of 8 symbols not read: ${paused})`,
    ]);
  });

  it("a time the host gives on a refusal that does not pause is kept: a 503 with five minutes asks no symbol for five minutes", async () => {
    const busy = () => publicNo("nasdaq-news", "Nasdaq's news feed", { status: 503, body: undefined, text: "", retryAfterMs: 5 * MIN });
    const feed = fakeFeed({ NVDA: (n) => (n === 0 ? busy() : []) });
    const r = run(feed, ["NVDA", "INTC"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    const down = { id: "nasdaq", state: "unavailable", reason: "Nasdaq's news feed did not answer" };
    expect(r.reader.state()).toEqual(down);
    await vi.advanceTimersByTimeAsync(5 * MIN - 1);
    expect(feed.asks).toEqual([["NVDA", 6 * SEC]]);
    expect(r.reader.state()).toEqual(down);
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["INTC", 306 * SEC],
    ]);
  });

  it("five reads in a row that do not end ok slow it to one read a quarter of an hour, until one ends ok", async () => {
    const symbols = ["NVDA", "INTC", "AMD", "TSLA", "AAPL"];
    // each symbol's first read is a 500; NVDA's second too
    const feed = fakeFeed(Object.fromEntries(symbols.map((s) => [s, (n: number) => (n === 0 || (s === "NVDA" && n === 1) ? said(500) : [headline(s, n, NOW)])])));
    const r = run(feed, symbols);
    const down = "Nasdaq's news feed did not answer";
    await vi.advanceTimersByTimeAsync(24 * SEC);
    expect(feed.asks).toHaveLength(4);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "unavailable", reason: down });
    // the fifth slows it, and it says so
    await vi.advanceTimersByTimeAsync(6 * SEC);
    expect(feed.asks).toHaveLength(5);
    const slowed = { id: "nasdaq", state: "unavailable", reason: `${down}; asking once every 15 minutes` };
    expect(r.reader.state()).toEqual(slowed);
    // a quarter of an hour after the fifth, one read: not ok again, another quarter of an hour
    await vi.advanceTimersByTimeAsync(15 * MIN - 1);
    expect(feed.asks).toHaveLength(5);
    expect(r.reader.state()).toEqual(slowed);
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.asks.slice(5)).toEqual([["NVDA", 930 * SEC]]);
    expect(r.reader.state()).toEqual(slowed);
    await vi.advanceTimersByTimeAsync(15 * MIN);
    expect(feed.asks.slice(5)).toEqual([
      ["NVDA", 930 * SEC],
      ["INTC", 1830 * SEC],
    ]);
    // that one ended ok: the pace is back, one symbol every six seconds
    await vi.advanceTimersByTimeAsync(4 * NASDAQ_TICK_MS);
    expect(feed.asks.slice(6)).toEqual([
      ["INTC", 1830 * SEC],
      ["AMD", 1836 * SEC],
      ["TSLA", 1842 * SEC],
      ["AAPL", 1848 * SEC],
      ["NVDA", 1854 * SEC],
    ]);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 1854 * SEC) });
  });

  it("the slow-down outlives a stop and a start, as a pause does", async () => {
    const symbols = ["NVDA", "INTC", "AMD", "TSLA", "AAPL"];
    const feed = fakeFeed(Object.fromEntries(symbols.map((s) => [s, (n: number) => (n === 0 ? said(500) : [])])));
    const r = run(feed, symbols);
    await vi.advanceTimersByTimeAsync(30 * SEC);
    expect(feed.asks).toHaveLength(5);
    r.reader.stop();
    await vi.advanceTimersByTimeAsync(30 * SEC);
    r.reader.start((items) => void r.sunk.push(items), () => r.follow.now);
    // slowed, the word says so from the start, and the first turn after it finds every read held
    const slowed = { id: "nasdaq", state: "unavailable", reason: "Nasdaq's news feed did not answer; asking once every 15 minutes" };
    expect(r.reader.state()).toEqual(slowed);
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(r.reader.state()).toEqual(slowed);
    await vi.advanceTimersByTimeAsync(930 * SEC - 66 * SEC - 1);
    expect(feed.asks).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.asks.at(-1)).toEqual(["NVDA", 930 * SEC]);
  });

  it("no pause reaches further than a day: a ban for thirty hours holds a day, and its words name the day it ends", async () => {
    const feed = fakeFeed({ NVDA: (n) => (n === 0 ? bannedNo("nasdaq-news", "Nasdaq's news feed", Date.now() + 30 * HOUR, { status: 418 }) : []) });
    const r = run(feed, ["NVDA", "INTC"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    // banned at 2026-11-22 01:05:06, held until 2026-11-23 01:05:06, a day on: another UTC day, so its date is named
    const banned = { id: "nasdaq", state: "unavailable", reason: "paused until 2026-11-23 01:06 UTC: the host banned this address" };
    expect(r.reader.state()).toEqual(banned);
    await vi.advanceTimersByTimeAsync(24 * HOUR - 1);
    expect(feed.asks).toEqual([["NVDA", 6 * SEC]]);
    expect(r.reader.state()).toEqual(banned);
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.asks.at(-1)).toEqual(["INTC", 24 * HOUR + 6 * SEC]);
    r.reader.stop();

    // a 429 whose own wait is thirty hours: held a day too
    const limited = fakeFeed({ NVDA: (n) => (n === 0 ? publicNo("nasdaq-news", "Nasdaq's news feed", { status: 429, body: undefined, text: "", retryAfterMs: 30 * HOUR }) : []) });
    const l = run(limited, ["NVDA", "INTC"]);
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(l.reader.state()).toEqual({ id: "nasdaq", state: "unavailable", reason: "paused for 1440 minutes after HTTP 429" });
    await vi.advanceTimersByTimeAsync(24 * HOUR - 1);
    expect(limited.asks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(limited.asks).toHaveLength(2);
  });

  it("a ban the Market read pauses every read until the host's own time", async () => {
    // the Market's own ban refusal (publicNo's, on a 418 or a body's ban words): its native says ban and until
    const feed = fakeFeed({ NVDA: (n) => (n === 0 ? bannedNo("nasdaq-news", "Nasdaq's news feed", Date.now() + 40 * MIN, { status: 418 }) : []) });
    const r = run(feed, ["NVDA", "INTC"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    // banned at 01:05:06 until 01:45:06; the minute named is the first the pause has ended by
    const banned = { id: "nasdaq", state: "unavailable", reason: "paused until 01:46 UTC: the host banned this address" };
    expect(r.reader.state()).toEqual(banned);
    await vi.advanceTimersByTimeAsync(40 * MIN - 1);
    expect(feed.asks).toEqual([["NVDA", 6 * SEC]]);
    expect(r.reader.state()).toEqual(banned);
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["INTC", 2406 * SEC],
    ]);

    // a ban that carries no status is not a request that threw: it is asked once, never again at once
    const quiet = fakeFeed({ NVDA: () => bannedNo("nasdaq-news", "Nasdaq's news feed", Date.now() + 40 * MIN) });
    const q = run(quiet, ["NVDA"]);
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(quiet.asks).toEqual([["NVDA", 2412 * SEC]]);
    expect(q.reader.state().reason).toBe("paused until 02:26 UTC: the host banned this address");
  });

  it("a 429's own wait holds when it is longer than fifteen minutes, never shorter", async () => {
    const limited = (waitMs: number) => publicNo("nasdaq-news", "Nasdaq's news feed", { status: 429, body: undefined, text: "", retryAfterMs: waitMs });
    // each answered at 6 s: the 429 with no until is built by hand, as publicNo always says one (a minute when no Retry-After came)
    const cases: Array<[string, () => Refusal, string]> = [
      ["until twenty minutes ahead", () => limited(20 * MIN), "paused for 20 minutes after HTTP 429"],
      ["until five minutes ahead", () => limited(5 * MIN), "paused for 15 minutes after HTTP 429"],
      ["no until", () => refuse("E_VENUE_UNREACHABLE", { venue: "nasdaq-news", message: "rate-limited", native: { status: 429 } }), "paused for 15 minutes after HTTP 429"],
    ];
    const [twenty, five, none] = cases.map(([, no]) => {
      const feed = fakeFeed({ NVDA: (n) => (n === 0 ? no() : []) });
      return { feed, r: run(feed, ["NVDA", "INTC"]) };
    });
    await vi.advanceTimersByTimeAsync(6 * SEC);
    [twenty, five, none].forEach((x, k) => expect(x!.r.reader.state(), cases[k]![0]).toEqual({ id: "nasdaq", state: "unavailable", reason: cases[k]![2] }));
    const first = [["NVDA", 6 * SEC]];
    await vi.advanceTimersByTimeAsync(15 * MIN - 1);
    for (const x of [twenty, five, none]) expect(x!.feed.asks).toEqual(first);
    // fifteen minutes on: the five-minute wait and the 429 with none resume; the twenty-minute wait holds
    await vi.advanceTimersByTimeAsync(1);
    expect(five!.feed.asks).toEqual([...first, ["INTC", 906 * SEC]]);
    expect(none!.feed.asks).toEqual([...first, ["INTC", 906 * SEC]]);
    await vi.advanceTimersByTimeAsync(5 * MIN - 1);
    expect(twenty!.feed.asks).toEqual(first);
    await vi.advanceTimersByTimeAsync(1);
    expect(twenty!.feed.asks).toEqual([...first, ["INTC", 1206 * SEC]]);
  });

  it("a headlines that rejects is its symbol's failure in its error's words, and the next symbol is read at its tick", async () => {
    const feed = fakeFeed({ INTC: () => Promise.reject(new Error(`the dep broke\n${"x".repeat(300)}`)) });
    const r = run(feed, ["NVDA", "INTC", "AMD"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 6 * SEC) });
    await vi.advanceTimersByTimeAsync(6 * SEC);
    // the rejection is INTC's read's outcome, asked once (a rejection is not a request that threw)
    const broke = `the dep broke ${"x".repeat(186)}`;
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", reason: `1 of 2 symbols not read: ${broke}`, lastOkAt: iso(NOW + 6 * SEC) });
    expect(feed.of("INTC")).toEqual([12 * SEC]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    expect(feed.of("AMD")).toEqual([18 * SEC]);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", reason: `1 of 3 symbols not read: ${broke}`, lastOkAt: iso(NOW + 18 * SEC) });

    // alone, the rejection is the word unavailable
    const alone = fakeFeed({ INTC: () => Promise.reject(new Error("the dep broke")) });
    const a = run(alone, ["INTC"]);
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(a.reader.state()).toEqual({ id: "nasdaq", state: "unavailable", reason: "the dep broke" });
  });

  it("one symbol failing among three keeps the word ok, counting the failing ones; all failing is unavailable in the last one's words", async () => {
    const down = "Nasdaq's news feed did not answer";
    const feed = fakeFeed({ INTC: () => said(500) });
    const r = run(feed, ["NVDA", "INTC", "AMD"]);
    await vi.advanceTimersByTimeAsync(18 * SEC);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", reason: `1 of 3 symbols not read: ${down}`, lastOkAt: iso(NOW + 18 * SEC) });
    // a round later, the same: the word never flaps
    await vi.advanceTimersByTimeAsync(NASDAQ_EVERY_MS);
    expect(feed.asks.map(([s]) => s)).toEqual(["NVDA", "INTC", "AMD", "NVDA", "INTC", "AMD"]);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", reason: `1 of 3 symbols not read: ${down}`, lastOkAt: iso(NOW + 198 * SEC) });
    // the failing symbol no longer followed: forgotten at the next turn, and every symbol read is ok
    r.follow.now = ["NVDA", "AMD"];
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 198 * SEC) });

    // all three failing, each in its own words: unavailable, in the last one's
    const all = fakeFeed({ NVDA: () => said(500), INTC: () => Promise.reject(new Error("the dep broke")), AMD: () => threw() });
    const a = run(all, ["NVDA", "INTC", "AMD"]);
    await vi.advanceTimersByTimeAsync(2 * NASDAQ_TICK_MS);
    expect(a.reader.state()).toEqual({ id: "nasdaq", state: "unavailable", reason: "the dep broke" });
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(a.reader.state()).toEqual({ id: "nasdaq", state: "unavailable", reason: "Nasdaq's news feed could not be reached" });
  });

  it("on the bus: one symbol failing among three keeps the word ok, and the bus logs one line", async () => {
    const feed = fakeFeed({
      NVDA: (n) => [headline("NVDA", n, NOW)],
      INTC: () => said(500),
      AMD: (n) => [headline("AMD", n, NOW)],
    });
    const lines: string[] = [];
    const bus = createNewsBus({ readers: [nasdaqReader({ headlines: feed.headlines })], log: (line) => lines.push(line) });
    buses.push(bus);
    const nasdaq = () => bus.read(0, ["NVDA", "INTC", "AMD"]).sources.find((s) => s.id === "nasdaq")!;
    expect(nasdaq().state).toBe("unavailable");
    for (let k = 1; k <= 20; k++) {
      await vi.advanceTimersByTimeAsync(30 * SEC);
      expect(nasdaq(), `${30 * k} s`).toMatchObject({ state: "ok", reason: "1 of 3 symbols not read: Nasdaq's news feed did not answer" });
    }
    expect(feed.of("INTC")).toEqual([12 * SEC, 192 * SEC, 372 * SEC, 552 * SEC]);
    // the word changed once, when AMD's read handed its items at 18 s (INTC's read had failed, AMD's not yet ended)
    expect(lines).toEqual([`${iso(NOW + 18 * SEC)} news nasdaq: unavailable -> ok (1 of 2 symbols not read: Nasdaq's news feed did not answer)`]);
  });

  it("another refusal is unavailable in its own words", async () => {
    const feed = fakeFeed({ NVDA: (n) => (n === 0 ? said(500) : []) });
    const r = run(feed, ["NVDA"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "unavailable", reason: "Nasdaq's news feed did not answer" });
    // an answer with a status is not asked again at once
    expect(feed.of("NVDA")).toEqual([6 * SEC]);
    // the next turn reads again
    await vi.advanceTimersByTimeAsync(NASDAQ_EVERY_MS);
    expect(feed.of("NVDA")).toEqual([6 * SEC, 186 * SEC]);
    expect(r.reader.state()).toEqual({ id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 186 * SEC) });
  });

  it("the state is ok only once the sink has taken the items", async () => {
    const feed = fakeFeed({ NVDA: (n) => [headline("NVDA", n, NOW)] });
    const reader = nasdaqReader({ headlines: feed.headlines });
    started.push(reader);
    const during: string[] = [];
    let full = true;
    reader.start(() => {
      during.push(reader.state().state);
      if (full) throw new Error("full");
    }, () => ["NVDA"]);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    // the sink threw: the items were not taken, and the state does not say they were
    expect(reader.state()).toEqual(notReadYet);
    full = false;
    await vi.advanceTimersByTimeAsync(NASDAQ_EVERY_MS);
    expect(feed.of("NVDA")).toEqual([6 * SEC, 186 * SEC]);
    expect(during).toEqual(["unavailable", "unavailable"]);
    expect(reader.state()).toEqual({ id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 186 * SEC) });
  });

  it("stop ends the asking; a read that ends after a stop changes nothing; lastOkAt outlives a stop and a start", async () => {
    let release: ((h: Headline[]) => void) | undefined;
    const feed = fakeFeed({ NVDA: (n) => (n === 1 ? new Promise<Headline[]>((go) => (release = go)) : [headline("NVDA", n, NOW)]) });
    const reader = nasdaqReader({ headlines: feed.headlines });
    started.push(reader);
    expect(reader.state()).toEqual(notReadYet);
    const sunk: BusItemIn[][] = [];
    const sink = (items: BusItemIn[]) => void sunk.push(items);
    reader.start(sink, () => ["NVDA"]);
    expect(reader.state()).toEqual(notReadYet);
    await vi.advanceTimersByTimeAsync(6 * SEC);
    const ok = { id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 6 * SEC) };
    expect(reader.state()).toEqual(ok);
    expect(sunk).toHaveLength(1);

    // its second read is out when the reader stops: what it answers then is not handed on
    await vi.advanceTimersByTimeAsync(NASDAQ_EVERY_MS);
    expect(feed.of("NVDA")).toEqual([6 * SEC, 186 * SEC]);
    reader.stop();
    release!([headline("NVDA", 9, NOW)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(sunk).toHaveLength(1);
    expect(reader.state()).toEqual(ok);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(feed.asks).toHaveLength(2);

    // started again: not read yet, with the last read that ended ok; every followed symbol is read afresh
    reader.start(sink, () => ["NVDA"]);
    expect(reader.state()).toEqual({ ...notReadYet, lastOkAt: iso(NOW + 6 * SEC) });
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(feed.of("NVDA")).toEqual([6 * SEC, 186 * SEC, 792 * SEC]);
    expect(sunk).toHaveLength(2);
    expect(reader.state()).toEqual({ id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 792 * SEC) });
  });

  it("on the bus: a newly followed symbol's day-old headlines are a backlog, never lateness", async () => {
    // NVDA's headlines are older than INTC's: had both been marked under one set of symbols, INTC's would all be late samples
    const feed = fakeFeed({
      NVDA: () => [0, 1, 2].map((i) => headline("NVDA", i, NOW - 23 * HOUR - 50 * MIN + i * MIN)),
      INTC: () => Array.from({ length: 10 }, (_, i) => headline("INTC", i, NOW - 20 * HOUR - i * MIN)),
    });
    const lines: string[] = [];
    const bus = createNewsBus({ readers: [nasdaqReader({ headlines: feed.headlines })], log: (line) => lines.push(line) });
    buses.push(bus);
    const nasdaq = () => bus.read(0, []).sources.find((s) => s.id === "nasdaq")!;
    bus.read(0, ["NVDA"]);
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(nasdaq().state).toBe("ok");

    bus.read(0, ["INTC"]);
    await vi.advanceTimersByTimeAsync(NASDAQ_TICK_MS);
    expect(feed.asks).toEqual([
      ["NVDA", 6 * SEC],
      ["INTC", 12 * SEC],
    ]);
    expect(nasdaq()).toEqual({ id: "nasdaq", state: "ok", lastOkAt: iso(NOW + 12 * SEC), lastItemAt: iso(NOW - 20 * HOUR) });
    // each item carries the one symbol it was asked for
    expect(bus.read(0, []).items.map((it) => [it.id, it.symbols])).toEqual([
      ...[0, 1, 2].map((i) => [`nasdaq:https://www.nasdaq.com/articles/nvda-${i}`, ["NVDA"]]),
      ...Array.from({ length: 10 }, (_, i) => [`nasdaq:https://www.nasdaq.com/articles/intc-${i}`, ["INTC"]]),
    ]);

    // followed on, each read again every three minutes: never delayed
    for (let k = 0; k < 10; k++) {
      bus.read(0, ["NVDA", "INTC"]);
      await vi.advanceTimersByTimeAsync(MIN);
      expect(nasdaq().state, `minute ${k + 1}`).toBe("ok");
    }
    expect(feed.of("INTC")).toEqual([12 * SEC, 192 * SEC, 372 * SEC, 552 * SEC]);
    expect(lines).toEqual([`${iso(NOW + 6 * SEC)} news nasdaq: unavailable -> ok`]);
  });
});
