/** THE MARKET'S NEWS BUS (live/news-bus.ts) and its text helpers (live/news-text.ts): the buffer its readers fill, read from a cursor; its
 * laziness (the readers start on a read and stop ten minutes after the last); the symbols it follows; each source's word, its delay and
 * its one log line — over fake readers, under a fake clock. Nothing leaves the process. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUS_IDLE_MS,
  BUS_KEEP_MS,
  BUS_MOST,
  BUS_PAGE_MOST,
  createNewsBus,
  DELAYED_OVER,
  FOLLOW_WINDOW_MS,
  healthWords,
  MARKS_MOST,
  NEWS_SOURCE_IDS,
  type BusItemIn,
  type NewsBus,
  type NewsReader,
  type NewsSourceId,
  type SourceState,
} from "../../src/live/news-bus.ts";
import { hashId, httpsUrl, linkId, plainText, standInTitle, SUMMARY_MAX, TITLE_MAX } from "../../src/live/news-text.ts";

const NOW = Date.parse("2026-11-22T01:05:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();
/** a time `ago` ms before the fake now */
const ago = (ms: number) => iso(Date.now() - ms);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

interface FakeReader extends NewsReader {
  starts: number;
  stops: number;
  sink: ((items: BusItemIn[]) => void) | undefined;
  followed: () => readonly string[];
  push(items: BusItemIn[]): void;
  set(state: SourceState): void;
}
/** a reader that counts its starts and stops, keeps the sink and the followed function of its last start, and says the state it is set */
function fakeReader(id: NewsSourceId): FakeReader {
  let said: SourceState = { id, state: "ok" };
  const r: FakeReader = {
    id,
    starts: 0,
    stops: 0,
    sink: undefined,
    followed: () => [],
    start(sink, followed) {
      r.starts++;
      r.sink = sink;
      r.followed = followed;
    },
    stop() {
      r.stops++;
    },
    state: () => said,
    push(items) {
      r.sink!(items);
    },
    set(state) {
      said = state;
    },
  };
  return r;
}

/** a 财联社 item, timed one minute before the fake now */
const item = (n: number, over: Partial<BusItemIn> = {}): BusItemIn => ({
  id: `cls:${n}`,
  source: "cls",
  outlet: "财联社",
  time: ago(MIN),
  title: `标题 ${n}`,
  summary: "",
  url: null,
  symbols: [],
  lang: "zh",
  importance: null,
  ...over,
});
/** a Nasdaq headline about `symbol`, `late` ms old: what a per-symbol reader hands, one symbol a sink call */
const story = (symbol: string, n: number, late: number): BusItemIn => ({
  ...item(n),
  id: `nasdaq:${symbol}-${n}`,
  source: "nasdaq",
  outlet: "Reuters",
  title: `Headline ${n}`,
  symbols: [symbol],
  lang: "en",
  time: ago(late),
});
/** an override a reader is not supposed to hand, typed through */
const wrong = (over: Record<string, unknown>) => over as unknown as Partial<BusItemIn>;
/** a throw, for a reader's call */
const boom = (message: string) => () => {
  throw new Error(message);
};

/** a bus that logs nowhere (the log test hands its own) */
const quietBus = (...readers: NewsReader[]): NewsBus => createNewsBus({ readers, log: () => undefined });
const stateOf = (bus: NewsBus, id: NewsSourceId) => bus.read(0, []).sources.find((s) => s.id === id)!;

describe("the news bus", () => {
  it("answers all eight sources in order, the keyed two off with their reasons", () => {
    const bus = createNewsBus({ readers: [] });
    const a = bus.read(0, []);
    expect(a.sources.map((s) => s.id)).toEqual(["benzinga", "finnhub", "nasdaq", "cls", "futu", "em", "sina", "ths"]);
    expect(a.sources[0]).toEqual({ id: "benzinga", state: "off", reason: "set NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in .env.news" });
    expect(a.sources[1]).toEqual({ id: "finnhub", state: "off", reason: "set NEWS_FINNHUB_KEY in .env.news" });
    expect(a.sources[2]).toEqual({ id: "nasdaq", state: "off", reason: "not read by this market" });
    expect(a.next).toBe(0);
    expect(a.items).toEqual([]);
    expect(a.epoch).toMatch(/^[0-9a-f]{12}$/);
    expect(createNewsBus({ readers: [] }).epoch).not.toBe(a.epoch);
  });

  it("a keyed source with no reader says the reason it is handed for it (a key set but not usable), else the variables to set", () => {
    const off = "set but not usable in .env.news: NEWS_FINNHUB_KEY is under 8 or over 200 characters";
    const bus = createNewsBus({ readers: [], offReasons: { finnhub: off } });
    const a = bus.read(0, []);
    expect(a.sources[0]).toEqual({ id: "benzinga", state: "off", reason: "set NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in .env.news" });
    expect(a.sources[1]).toEqual({ id: "finnhub", state: "off", reason: off });
    // one line of at most 200 characters, as a reader's reason; an empty one, or none, leaves the variables to set
    const long = createNewsBus({ readers: [], offReasons: { benzinga: `a\nb ${"x".repeat(300)}`, finnhub: "  " } }).read(0, []).sources;
    expect(long[0]!.reason).toBe(`a b ${"x".repeat(196)}`);
    expect(long[1]).toEqual({ id: "finnhub", state: "off", reason: "set NEWS_FINNHUB_KEY in .env.news" });
    // a source that has a reader never says it
    const r = fakeReader("finnhub");
    expect(createNewsBus({ readers: [r], offReasons: { finnhub: off }, log: () => undefined }).read(0, []).sources[1]).toEqual({ id: "finnhub", state: "ok" });
    // with no reason handed, or an empty set of them, the answer is the one with none, byte for byte
    const plain = JSON.stringify(createNewsBus({ readers: [] }).read(0, []).sources);
    expect(JSON.stringify(createNewsBus({ readers: [], offReasons: {} }).read(0, []).sources)).toBe(plain);
    expect(JSON.stringify(createNewsBus({ readers: [], offReasons: { benzinga: undefined } as never }).read(0, []).sources)).toBe(plain);
  });

  it("starts its readers on the first read and stops them ten minutes after the last", () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    expect(r.starts).toBe(0);
    expect(bus.running()).toBe(false);
    bus.read(0, []);
    expect(r.starts).toBe(1);
    expect(bus.running()).toBe(true);
    const epoch = bus.epoch;
    r.push([item(1)]);
    const before = r.sink!;

    vi.advanceTimersByTime(9 * MIN + 59_000);
    bus.read(0, []);
    expect(r.stops).toBe(0);
    vi.advanceTimersByTime(9 * MIN + 59_000);
    expect(r.stops).toBe(0);
    vi.advanceTimersByTime(2_000);
    expect(r.stops).toBe(1);
    expect(bus.running()).toBe(false);

    const a = bus.read(0, []);
    expect(r.starts).toBe(2);
    expect(bus.epoch).toBe(epoch);
    expect(a.epoch).toBe(epoch);
    r.push([item(1)]);
    // a sink of an earlier start takes nothing
    before([item(2)]);
    expect(bus.read(0, []).items.map((i) => i.id)).toEqual(["cls:1"]);
  });

  it("numbers items from 1, answers those after the cursor oldest first, 500 a page", () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    bus.read(0, []);
    r.push([item(1), item(2), item(3)]);
    const a = bus.read(0, []);
    expect(a.items.map((i) => i.seq)).toEqual([1, 2, 3]);
    expect(a.next).toBe(3);
    expect(a.items.map((i) => i.seenAt)).toEqual([iso(NOW), iso(NOW), iso(NOW)]);
    expect(bus.read(3, [])).toMatchObject({ items: [], next: 3 });
    expect(bus.read(99, [])).toMatchObject({ items: [], next: 3 });

    r.push(Array.from({ length: 600 }, (_, i) => item(4 + i)));
    const b = bus.read(3, []);
    expect(b.items).toHaveLength(500);
    expect(b.items[0]!.seq).toBe(4);
    expect(b.next).toBe(503);
    r.push([item(604)]);
    const c = bus.read(503, []);
    expect(c.items).toHaveLength(101);
    expect(c.items.map((i) => i.seq)).toEqual(Array.from({ length: 101 }, (_, i) => 504 + i));
    expect(c.next).toBe(604);
  });

  it("an id seen again is the first copy; another source's same number is another item", () => {
    const cls = fakeReader("cls");
    const futu = fakeReader("futu");
    const bus = quietBus(cls, futu);
    bus.read(0, []);
    cls.push([item(1, { title: "甲" })]);
    cls.push([item(1, { title: "乙" })]);
    futu.push([{ ...item(1), id: "futu:1", source: "futu" }]);
    const a = bus.read(0, []);
    expect(a.items.map((i) => i.id)).toEqual(["cls:1", "futu:1"]);
    expect(a.items[0]!.title).toBe("甲");
  });

  it("keeps a day and at most 5,000 items", () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    bus.read(0, []);
    const first = item(1);
    r.push([first]);
    vi.advanceTimersByTime(BUS_KEEP_MS + 1);
    expect(bus.read(0, []).items.map((i) => i.id)).not.toContain("cls:1");
    // dropped, its id with it: pushed again it is judged anew, and its time is now more than a day old
    r.push([first]);
    expect(bus.read(0, []).items).toEqual([]);

    const r2 = fakeReader("cls");
    const most = quietBus(r2);
    most.read(0, []);
    r2.push(Array.from({ length: 5_001 }, (_, i) => item(1 + i)));
    // the bound holds as the sink call ends, before any read
    expect(most.size()).toBe(5_000);
    const a = most.read(0, []);
    expect(a.items[0]!.seq).toBe(2);
    // the first item's id went with it: the same id, recent, is a new item
    r2.push([item(1)]);
    expect(most.read(5_001, []).items.map((i) => [i.seq, i.id])).toEqual([[5_002, "cls:1"]]);
  });

  it("normalizes what a reader hands it", () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    bus.read(0, []);
    r.push([
      item(1, { title: "<b>英伟达</b> &amp; SEC" }),
      item(2, { title: "英".repeat(250), summary: "字".repeat(700) }),
      item(3, { url: "http://x.com/a" }),
      item(4, { url: "https://x.com/" + "a".repeat(487) }),
      item(5, { url: "https://x.com/" + "a".repeat(486) }),
      item(6, { symbols: ["nvda", "NVDA", "TOOLONGX", "BRK.B", "600519"] }),
      item(7, { time: iso(NOW + 60 * MIN) }),
      item(8, { id: "futu:9" }),
      item(9, wrong({ lang: "jp" })),
      item(10, { title: "" }),
      item(11, { time: "yesterday" }),
      item(12, { title: "a" + String.fromCodePoint(0) + "b" }),
      item(13, { time: "2026-11-22 09:05:00" }),
      item(14, { time: "2026-11-22T09:05:00" }),
      item(15, { time: "2026-11-22T09:05:00+08:00" }),
    ]);
    const got = new Map(bus.read(0, []).items.map((i) => [i.id, i]));
    expect(got.get("cls:1")!.title).toBe("英伟达 & SEC");
    expect(got.get("cls:2")!.title).toBe("英".repeat(200));
    expect(got.get("cls:2")!.summary).toBe("字".repeat(600));
    expect(got.get("cls:3")!.url).toBeNull();
    expect(got.get("cls:4")!.url).toBeNull();
    expect(got.get("cls:5")!.url).toBe("https://x.com/" + "a".repeat(486));
    expect(got.get("cls:6")!.symbols).toEqual(["NVDA", "BRK.B"]);
    expect(got.get("cls:7")!.time).toBe(iso(NOW));
    expect(got.get("cls:12")!.title).toBe("ab");
    // a time is an instant that says its offset: one without would be read in the Market's own zone
    expect(got.get("cls:15")!.time).toBe("2026-11-22T01:05:00.000Z");
    expect([...got.keys()]).toEqual(["cls:1", "cls:2", "cls:3", "cls:4", "cls:5", "cls:6", "cls:7", "cls:12", "cls:15"]);
  });

  it("its bounds by value: a day kept, 5,000 items, 500 a read, ten minutes to its idle stop and of following, twenty samples", () => {
    expect([BUS_KEEP_MS, BUS_MOST, BUS_PAGE_MOST, BUS_IDLE_MS, FOLLOW_WINDOW_MS, DELAYED_OVER]).toEqual([86_400_000, 5_000, 500, 600_000, 600_000, 20]);
  });

  it("the gate: another source's field under this source's prefix, the id's 600 characters, high or nothing, twenty symbols, the outlet's bound", () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    bus.read(0, []);
    const tickers = Array.from({ length: 25 }, (_, i) => `T${String.fromCharCode(65 + i)}`);
    const longest = `cls:${"9".repeat(596)}`;
    expect(longest).toHaveLength(600);
    r.push([
      item(1, wrong({ source: "futu" })),
      { ...item(2), id: longest },
      { ...item(3), id: `${longest}9` },
      item(4, { importance: "high" }),
      item(5, wrong({ importance: "HIGH" })),
      item(6, wrong({ importance: true })),
      item(7, wrong({ importance: "low" })),
      item(8, { symbols: tickers }),
      item(9, { outlet: "Reuters".repeat(20) }),
      item(10, { outlet: "<b>Reuters</b> &amp; AP" }),
    ]);
    const got = new Map(bus.read(0, []).items.map((i) => [i.id, i]));
    // an id under cls's prefix whose source field is futu's is no cls item; an id of 601 characters is no source's
    expect(got.has("cls:1")).toBe(false);
    expect(got.has(longest)).toBe(true);
    expect(got.has(`${longest}9`)).toBe(false);
    expect([4, 5, 6, 7].map((n) => got.get(`cls:${n}`)!.importance)).toEqual(["high", null, null, null]);
    expect(got.get("cls:8")!.symbols).toEqual(tickers.slice(0, 20));
    expect(got.get("cls:9")!.outlet).toBe("Reuters".repeat(20).slice(0, 60));
    expect(got.get("cls:10")!.outlet).toBe("Reuters & AP");
  });

  it("the median is over the last twenty samples: a twenty-first on time can end a delay", () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    bus.read(0, []);
    let n = 0;
    r.push([item(++n, { time: ago(2 * HOUR) })]);
    /** one item a minute on, `late` old as it is handed: one sample; the word after it */
    const sample = (late: number) => {
      vi.advanceTimersByTime(MIN);
      r.push([item(++n, { time: ago(late) })]);
      return stateOf(bus, "cls").state;
    };
    // eleven samples eleven minutes late, then nine on time: the twenty's median is a late one's
    for (let k = 0; k < 11; k++) sample(11 * MIN);
    for (let k = 0; k < 9; k++) sample(MIN);
    expect(stateOf(bus, "cls").state).toBe("delayed");
    // a twenty-first on time drops the first late one: ten and ten, and the median between them is six minutes
    expect(sample(MIN)).toBe("ok");
  });

  it("follows the symbols asked in the last ten minutes, at most thirty, the latest first", () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    bus.read(0, ["NVDA", "INTC"]);
    vi.advanceTimersByTime(5 * MIN);
    bus.read(0, ["CRWV"]);
    expect(r.followed()).toEqual(["CRWV", "NVDA", "INTC"]);
    vi.advanceTimersByTime(6 * MIN);
    expect(r.followed()).toEqual(["CRWV"]);

    const r2 = fakeReader("cls");
    const many = quietBus(r2);
    const symbols = Array.from({ length: 31 }, (_, i) => "S" + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)));
    for (const s of symbols) {
      many.read(0, [s]);
      vi.advanceTimersByTime(1_000);
    }
    expect(r2.followed()).toEqual(symbols.slice(1).reverse());
  });

  it("a source is delayed on the median of its last twenty late items, never on its first batch", () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    bus.read(0, []);
    const batch = (from: number, late: number) => Array.from({ length: 20 }, (_, i) => item(from + i, { time: ago(late) }));
    r.push(Array.from({ length: 20 }, (_, i) => item(1 + i, { time: ago(120 * MIN - i * 1_000) })));
    const first = stateOf(bus, "cls");
    expect(first.state).toBe("ok");
    expect(first.lastItemAt).toBe(ago(120 * MIN - 19_000));
    r.push(batch(21, 11 * MIN));
    expect(stateOf(bus, "cls").state).toBe("delayed");
    r.push(batch(41, MIN));
    expect(stateOf(bus, "cls").state).toBe("ok");
    vi.advanceTimersByTime(BUS_IDLE_MS);
    expect(bus.running()).toBe(false);
    bus.read(0, []);
    r.push(batch(61, 11 * MIN));
    expect(stateOf(bus, "cls").state).toBe("ok");

    // at least five samples: four late items say nothing yet, a fifth does
    const r2 = fakeReader("cls");
    const few = quietBus(r2);
    few.read(0, []);
    r2.push([item(1, { time: ago(2 * HOUR) })]);
    r2.push(Array.from({ length: 4 }, (_, i) => item(2 + i, { time: ago(11 * MIN) })));
    expect(stateOf(few, "cls").state).toBe("ok");
    vi.advanceTimersByTime(MIN);
    r2.push([item(6, { time: ago(11 * MIN) })]);
    expect(stateOf(few, "cls").state).toBe("delayed");
  });

  it("a per-symbol reader's backfill of each symbol is never late; its later items are", () => {
    const r = fakeReader("nasdaq");
    const bus = quietBus(r);
    bus.read(0, ["NVDA", "INTC", "CRWV"]);
    let n = 0;
    // each symbol's first read hands ten items, each nearly a day old, one sink call a symbol
    for (const s of ["NVDA", "INTC", "CRWV"]) {
      r.push(Array.from({ length: 10 }, (_, i) => story(s, ++n, 23 * HOUR - i * MIN)));
      expect(stateOf(bus, "nasdaq").state).toBe("ok");
    }
    // then one new NVDA item a call, each stamped fifteen minutes before it is handed: late from the fifth
    for (let k = 1; k <= 5; k++) {
      vi.advanceTimersByTime(MIN);
      r.push([story("NVDA", ++n, 15 * MIN)]);
      expect(stateOf(bus, "nasdaq").state, `after late item ${k}`).toBe(k < 5 ? "ok" : "delayed");
    }
  });

  it("a symbol first handed in the middle of a run adds no sample", () => {
    const r = fakeReader("nasdaq");
    const bus = quietBus(r);
    bus.read(0, ["NVDA"]);
    let n = 0;
    r.push([story("NVDA", ++n, 2 * HOUR)]);
    for (let k = 0; k < 4; k++) {
      vi.advanceTimersByTime(MIN);
      r.push([story("NVDA", ++n, 15 * MIN)]);
    }
    expect(stateOf(bus, "nasdaq").state).toBe("ok");
    // a new follow: INTC's first read, late items all, sets its mark and nothing more
    bus.read(0, ["INTC"]);
    r.push(Array.from({ length: 10 }, (_, i) => story("INTC", ++n, 15 * MIN + i * MIN)));
    expect(stateOf(bus, "nasdaq").state).toBe("ok");
    // the fifth sample is NVDA's
    vi.advanceTimersByTime(MIN);
    r.push([story("NVDA", ++n, 15 * MIN)]);
    expect(stateOf(bus, "nasdaq").state).toBe("delayed");
  });

  it("after a stop and a start, the first batch of every symbol is again not sampled", () => {
    const r = fakeReader("nasdaq");
    const bus = quietBus(r);
    bus.read(0, ["NVDA", "INTC"]);
    let n = 0;
    for (const s of ["NVDA", "INTC"]) r.push([story(s, ++n, 2 * HOUR)]);
    vi.advanceTimersByTime(BUS_IDLE_MS);
    expect(bus.running()).toBe(false);
    bus.read(0, ["NVDA", "INTC"]);
    // later than each mark of the last run, but the run's marks went with the stop
    for (const s of ["NVDA", "INTC"]) r.push(Array.from({ length: 5 }, () => story(s, ++n, 15 * MIN)));
    expect(stateOf(bus, "nasdaq").state).toBe("ok");
  });

  it(`keeps at most ${MARKS_MOST} marks a source, the least recently marked dropped first`, () => {
    const r = fakeReader("nasdaq");
    const bus = quietBus(r);
    bus.read(0, []);
    const letters = (i: number) => String.fromCharCode(65 + Math.floor(i / 676), 65 + (Math.floor(i / 26) % 26), 65 + (i % 26));
    let n = 0;
    // one more symbol than the marks kept, each with its first item: the first symbol's mark is dropped
    r.push(Array.from({ length: MARKS_MOST + 1 }, (_, i) => story(letters(i), ++n, 2 * HOUR)));
    // so the first of its late items only marks it again, and the fifth sample is the sixth item's
    for (let k = 1; k <= 6; k++) {
      vi.advanceTimersByTime(MIN);
      r.push([story(letters(0), ++n, 15 * MIN)]);
      expect(stateOf(bus, "nasdaq").state, `after late item ${k}`).toBe(k < 6 ? "ok" : "delayed");
    }
  });

  it("logs a state when its word changes, never a poll, each line starting with its time", () => {
    const lines: string[] = [];
    const r = fakeReader("cls");
    const bus = createNewsBus({ readers: [r], log: (line) => lines.push(line) });
    bus.read(0, []);
    r.push([item(1)]);
    bus.read(0, []);
    r.push([item(2)]);
    bus.read(0, []);
    expect(lines).toEqual([]);
    vi.advanceTimersByTime(48_750);
    r.set({ id: "cls", state: "unavailable", reason: "HTTP 429" });
    bus.read(0, []);
    expect(lines).toEqual(["2026-11-22T01:05:48.750Z news cls: ok -> unavailable (HTTP 429)"]);
    bus.read(0, []);
    expect(lines).toHaveLength(1);
  });

  it("a polling source reads delayed where its items come late", () => {
    const r = fakeReader("benzinga");
    r.set({ id: "benzinga", state: "polling" });
    const bus = quietBus(r);
    bus.read(0, []);
    const story = (n: number, late: number): BusItemIn => ({ ...item(n), id: `benzinga:${n}`, source: "benzinga", lang: "en", time: ago(late) });
    r.push([story(1, 2 * HOUR)]);
    expect(stateOf(bus, "benzinga").state).toBe("polling");
    for (let k = 1; k <= 5; k++) {
      vi.advanceTimersByTime(MIN);
      r.push([story(1 + k, 15 * MIN)]);
      expect(stateOf(bus, "benzinga").state, `after late item ${k}`).toBe(k < 5 ? "polling" : "delayed");
    }
  });

  it("a reader's reason is one line of at most 200 characters, in the answer and the log; an empty one is left out", () => {
    const lines: string[] = [];
    const r = fakeReader("cls");
    const bus = createNewsBus({ readers: [r], log: (line) => lines.push(line) });
    bus.read(0, []);
    r.set({ id: "cls", state: "unavailable", reason: `the host said\nno <b>more</b> &amp; ${"字".repeat(300)}` });
    const reason = `the host said no more & ${"字".repeat(176)}`;
    expect(Array.from(reason)).toHaveLength(200);
    expect(stateOf(bus, "cls")).toEqual({ id: "cls", state: "unavailable", reason });
    expect(lines).toEqual([`${iso(NOW)} news cls: ok -> unavailable (${reason})`]);
    r.set({ id: "cls", state: "ok", reason: " \n\t " });
    expect(stateOf(bus, "cls")).toEqual({ id: "cls", state: "ok" });
    r.set({ id: "cls", state: "ok", reason: "" });
    expect(stateOf(bus, "cls")).toEqual({ id: "cls", state: "ok" });
    expect(lines).toEqual([`${iso(NOW)} news cls: ok -> unavailable (${reason})`, `${iso(NOW)} news cls: unavailable -> ok`]);
  });

  it("a set of symbols is one mark whatever their order", () => {
    const r = fakeReader("nasdaq");
    const bus = quietBus(r);
    bus.read(0, []);
    let n = 0;
    const both = (order: string[], late: number): BusItemIn => ({ ...story("NVDA", ++n, late), symbols: order });
    r.push([both(["NVDA", "INTC"], 2 * HOUR)]);
    // each later item names the two the other way round: still the same set, so each is a sample, and the fifth makes it late
    for (let k = 1; k <= 5; k++) {
      vi.advanceTimersByTime(MIN);
      r.push([both(["INTC", "NVDA"], 15 * MIN)]);
      expect(stateOf(bus, "nasdaq").state, `after late item ${k}`).toBe(k < 5 ? "ok" : "delayed");
    }
  });

  it("a lateness sample older than an hour is not counted", () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    bus.read(0, []);
    let n = 0;
    r.push([item(++n, { time: ago(2 * HOUR) })]);
    for (let k = 1; k <= 5; k++) {
      vi.advanceTimersByTime(MIN);
      r.push([item(++n, { time: ago(15 * MIN) })]);
    }
    expect(stateOf(bus, "cls").state).toBe("delayed");
    // the bus read every five minutes and nothing new comes: the first sample, taken a minute after the mark, is an hour old 61 minutes
    // after the mark and still counted; past that it is not, and four samples say nothing
    for (let k = 1; k <= 11; k++) {
      vi.advanceTimersByTime(5 * MIN);
      expect(stateOf(bus, "cls").state, `${5 + 5 * k} minutes on`).toBe("delayed");
    }
    vi.advanceTimersByTime(MIN);
    expect(stateOf(bus, "cls").state).toBe("delayed");
    vi.advanceTimersByTime(1);
    expect(stateOf(bus, "cls").state).toBe("ok");
    // once all five have aged out, one more late item is one sample counted: not enough to say delayed again
    vi.advanceTimersByTime(5 * MIN);
    r.push([item(++n, { time: ago(15 * MIN) })]);
    expect(stateOf(bus, "cls").state).toBe("ok");
  });

  it("a change of word seen as a reader hands its items is logged then, with no read", () => {
    const lines: string[] = [];
    const r = fakeReader("cls");
    const bus = createNewsBus({ readers: [r], log: (line) => lines.push(line) });
    bus.read(0, []);
    vi.advanceTimersByTime(MIN);
    r.set({ id: "cls", state: "unavailable", reason: "HTTP 503" });
    r.push([item(1)]);
    expect(lines).toEqual([`${iso(NOW + MIN)} news cls: ok -> unavailable (HTTP 503)`]);
    bus.read(0, []);
    expect(lines).toHaveLength(1);
  });

  it("health's words after an idle stop: unavailable for each source read, off for the rest, and asking starts nothing", () => {
    const r = fakeReader("cls");
    const bus = quietBus(r);
    bus.read(0, []);
    expect(bus.states().cls).toBe("ok");
    vi.advanceTimersByTime(BUS_IDLE_MS);
    expect(bus.running()).toBe(false);
    expect(bus.states()).toEqual({ benzinga: "off", finnhub: "off", nasdaq: "off", cls: "unavailable", futu: "off", em: "off", sina: "off", ths: "off" });
    expect([r.starts, r.stops, bus.running()]).toEqual([1, 1, false]);
  });

  it("health's words: all eight, no reasons; a bus not running says unavailable; no bus says off", () => {
    expect(healthWords(undefined)).toEqual(Object.fromEntries(NEWS_SOURCE_IDS.map((id) => [id, "off"])));
    const r = fakeReader("cls");
    const bus = quietBus(r);
    const idle = healthWords(bus);
    expect(Object.keys(idle)).toEqual([...NEWS_SOURCE_IDS]);
    expect(idle.cls).toBe("unavailable");
    expect(idle.benzinga).toBe("off");
    bus.read(0, []);
    expect(healthWords(bus).cls).toBe("ok");
  });

  it("a reader whose stop throws keeps no other from its idle stop, and nothing leaves the timer", () => {
    const lines: string[] = [];
    const cls = fakeReader("cls");
    const futu = fakeReader("futu");
    cls.stop = boom("stop broke");
    const bus = createNewsBus({ readers: [cls, futu], log: (line) => lines.push(line) });
    bus.read(0, []);
    expect(() => vi.advanceTimersByTime(BUS_IDLE_MS)).not.toThrow();
    expect(futu.stops).toBe(1);
    expect(bus.running()).toBe(false);
    expect(lines).toEqual([`${iso(NOW + BUS_IDLE_MS)} news cls: stop failed: stop broke`]);
  });

  it("a reader whose start throws is unavailable with its message until the next start; the others start and the read is answered", () => {
    const lines: string[] = [];
    const cls = fakeReader("cls");
    const futu = fakeReader("futu");
    const start = cls.start;
    cls.start = boom("start broke");
    const bus = createNewsBus({ readers: [cls, futu], log: (line) => lines.push(line) });
    const a = bus.read(0, []);
    expect(futu.starts).toBe(1);
    expect(a.sources.find((s) => s.id === "cls")).toEqual({ id: "cls", state: "unavailable", reason: "start broke" });
    expect(lines).toEqual([`${iso(NOW)} news cls: start failed: start broke`, `${iso(NOW)} news cls: ok -> unavailable (start broke)`]);
    futu.push([{ ...item(1), id: "futu:1", source: "futu" }]);
    expect(bus.read(0, []).items.map((i) => i.id)).toEqual(["futu:1"]);

    cls.start = start;
    vi.advanceTimersByTime(BUS_IDLE_MS);
    expect(stateOf(bus, "cls").state).toBe("ok");
    expect(cls.starts).toBe(1);
  });

  it("a reader whose state throws is unavailable with its message, logged once", () => {
    const lines: string[] = [];
    const cls = fakeReader("cls");
    const bus = createNewsBus({ readers: [cls], log: (line) => lines.push(line) });
    bus.read(0, []);
    cls.state = boom("state broke");
    expect(stateOf(bus, "cls")).toEqual({ id: "cls", state: "unavailable", reason: "state broke" });
    bus.read(0, []);
    expect(healthWords(bus).cls).toBe("unavailable");
    expect(lines).toEqual([`${iso(NOW)} news cls: state failed: state broke`, `${iso(NOW)} news cls: ok -> unavailable (state broke)`]);
  });
});

describe("the bus's text (news-text.ts)", () => {
  it("the text helpers", () => {
    expect(standInTitle("【特斯拉推送FSD v15】特斯拉今日…")).toBe("特斯拉推送FSD v15");
    expect(standInTitle("美联储理事称不急于降息！其他")).toBe("美联储理事称不急于降息");
    expect(standInTitle("句".repeat(100))).toBe("句".repeat(60));
    expect(httpsUrl("https://user@x.com/")).toBeNull();
    expect(httpsUrl("https://x.com:8443/")).toBeNull();
    expect(httpsUrl("javascript:alert(1)")).toBeNull();
    expect(linkId("https://news.10jqka.com.cn/20261122/c672345678.shtml")).toBe("c672345678");
    expect(linkId("https://news.futunn.com/flash/19123456?src=3")).toBe("19123456");
    expect(linkId("https://x.com/")).toBeNull();
    expect(hashId("a", "b")).toMatch(/^[0-9a-f]{16}$/);
    expect(hashId("a", "b")).toBe(hashId("a", "b"));
    expect(hashId("a", "b")).not.toBe(hashId("a", "c"));
    // a tag parts the words on either side of it; a format character goes, whitespace or not
    expect(plainText("<p>Nvidia</p><p>Shares rose</p>", TITLE_MAX)).toBe("Nvidia Shares rose");
    expect(plainText("英伟达<br>遭调查", TITLE_MAX)).toBe("英伟达 遭调查");
    expect(plainText("a" + String.fromCodePoint(0xfeff) + "b", TITLE_MAX)).toBe("ab");
  });

  it("a comment is nothing, a tag a space; an unclosed comment runs to the end", () => {
    expect(plainText("Nvi<!-- -->dia", TITLE_MAX)).toBe("Nvidia");
    expect(plainText("<p>Nvi</p>dia", TITLE_MAX)).toBe("Nvi dia");
    expect(plainText("Nvidia<!-- the rest is never closed", TITLE_MAX)).toBe("Nvidia");
  });

  it("the named entities a feed writes: &nbsp; a space, the dashes, the ellipsis, the quotes and the middle dot their characters", () => {
    expect(plainText("Nvidia&nbsp;Corp", TITLE_MAX)).toBe("Nvidia Corp");
    const named: Array<[string, number]> = [
      ["mdash", 0x2014],
      ["ndash", 0x2013],
      ["hellip", 0x2026],
      ["ldquo", 0x201c],
      ["rdquo", 0x201d],
      ["lsquo", 0x2018],
      ["rsquo", 0x2019],
      ["middot", 0xb7],
    ];
    for (const [name, point] of named) expect(plainText(`a&${name};b`, TITLE_MAX), name).toBe(`a${String.fromCodePoint(point)}b`);
  });

  it("nothing past the first 20,000 UTF-16 units of a raw text is read, and a pair cut there is dropped whole", () => {
    // the tag's close lies past the cut: what is read holds no tag
    expect(plainText("<b" + " ".repeat(30_000) + ">Nvidia", TITLE_MAX)).toBe("<b");
    const smile = String.fromCodePoint(0x1f600);
    expect(plainText("a".repeat(19_999) + smile + "b", 20_000)).toBe("a".repeat(19_999));
  });

  it("a stand-in title reads the first 20,000 UTF-16 units of its text only", () => {
    // a 【 whose 】 lies past the cut: what is read holds no closed 【…】
    const text = ("【" + "x".repeat(25_000) + "】" + "y".repeat(2 * 1_048_576)).slice(0, 2 * 1_048_576);
    expect(text).toHaveLength(2 * 1_048_576);
    expect(standInTitle(text)).toBe(standInTitle(text.slice(0, 20_000)));
    expect(standInTitle(text)).toBe("【" + "x".repeat(59));
  });

  it("a text built to stall the patterns returns at once", () => {
    // the real clock: the time it takes is what is measured
    vi.useRealTimers();
    const size = 2 * 1_048_576;
    for (const unit of ["<!--", "<", "&"]) {
      const raw = unit.repeat(size / unit.length);
      // the fastest of three tries: a busy machine can stall one try past the bound, a stalled pattern is slow on every try
      const tries = [0, 1, 2].map(() => {
        const began = performance.now();
        plainText(raw, SUMMARY_MAX);
        return performance.now() - began;
      });
      const took = Math.min(...tries);
      expect(took, `${unit} took ${took.toFixed(0)} ms`).toBeLessThan(200);
      const text = plainText(raw, SUMMARY_MAX);
      expect(text, unit).toBe(unit === "<!--" ? "" : unit.repeat(SUMMARY_MAX));
    }
  });
});
