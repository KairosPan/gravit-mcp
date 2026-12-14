// face/tests/news-headlines.test.ts
/** The headline read the why post and `desk_headlines` share (src/news-headlines.ts, plan decision 13): the Market's
 * news bus mirrored in memory, its items matched to each symbol's names, merged with the per-symbol read one headline a
 * link, newest first, twelve a symbol. Every read here is a fake that records what it was asked: no test reaches a
 * Market. NOW = 2026-12-04T20:00:00Z, 15:00 ET (EST), a Friday. */
import test from "node:test";
import assert from "node:assert/strict";
import type { Headline, NewsAnswer } from "../src/market-news.ts";
import {
  BUS_HEADLINES_MAX, BUS_MIRROR_MAX, BUS_MIRROR_MS, BUS_REFRESH_MS, BUS_WAIT_MS, createBusHeadlines, headlineOf,
} from "../src/news-headlines.ts";
import type { NewsBusRead, NewsNamesRead } from "../src/news-read.ts";
import type { BusItem, NamesAnswer } from "../src/news-wire.ts";

const NOW = Date.parse("2026-12-04T20:00:00.000Z");
const SINCE = "2026-12-04T14:00:00.000Z";
const iso = (ms: number): string => new Date(ms).toISOString();
/** `minutes` after {@link SINCE}, as ISO UTC. */
const at = (minutes: number): string => iso(Date.parse(SINCE) + minutes * 60_000);

/** A 财联社 item with no link, seen five seconds after its time, its fields `over` it. */
function item(seq: number, time: string, over: Partial<BusItem> = {}): BusItem {
  return {
    seq, id: `cls:${seq}`, source: "cls", outlet: "财联社", time, seenAt: iso(Date.parse(time) + 5_000),
    title: `快讯 ${seq}`, summary: "", url: null, symbols: [], lang: "zh", importance: null, ...over,
  };
}

/** The Market's names for the symbols these tests name. */
const NAMES: NamesAnswer = {
  NVDA: { en: "NVIDIA Corporation", zh: ["英伟达"] },
  AAPL: { en: "Apple Inc.", zh: ["苹果"] },
};

/** A gate a fake read waits on until the test opens it. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => {};
  const wait = new Promise<void>((done) => { open = done; });
  return { wait, open };
}

/** Every pending macrotask and its microtasks run. */
const settle = (): Promise<void> => new Promise((done) => setImmediate(done));

/** A fake Market and the read over it: its bus (an epoch and its items, or down with a reason, or refusing a read
 * after a given seq, or held at a gate), its names (the table, or down, or held at a gate) and its per-symbol read
 * (each symbol's answer, none when not set; or every symbol down), each recording what it was asked; the clock,
 * `state.at`; and the timer seam, each timer recorded with its delay until the test fires it. */
function market() {
  const state = {
    at: NOW,
    epoch: "e1",
    items: [] as BusItem[],
    busDown: undefined as string | undefined,
    refuse: undefined as ((after: number) => string | undefined) | undefined,
    busGate: undefined as Promise<void> | undefined,
    names: NAMES,
    namesDown: undefined as string | undefined,
    namesGate: undefined as Promise<void> | undefined,
    legacy: new Map<string, NewsAnswer>(),
    legacyDown: undefined as string | undefined,
  };
  const busAsks: { after: number; symbols: string[] }[] = [];
  const nameAsks: string[][] = [];
  const legacyAsks: { symbols: string[]; since: string }[] = [];
  const timers: { ms: number; fn: () => void; cleared: boolean; fired: boolean }[] = [];
  const bus: NewsBusRead = async (after, symbols) => {
    busAsks.push({ after, symbols: [...symbols] });
    if (state.busGate !== undefined) await state.busGate;
    const refused = state.busDown ?? state.refuse?.(after);
    if (refused !== undefined) return { unreachable: refused };
    return { epoch: state.epoch, next: Math.max(0, ...state.items.map((i) => i.seq)), items: state.items.filter((i) => i.seq > after), sources: [] };
  };
  const names: NewsNamesRead = async (symbols) => {
    nameAsks.push([...symbols]);
    if (state.namesGate !== undefined) await state.namesGate;
    if (state.namesDown !== undefined) return { unreachable: state.namesDown };
    return Object.fromEntries(symbols.filter((s) => Object.hasOwn(state.names, s)).map((s) => [s, state.names[s]!]));
  };
  const legacy = async (symbols: readonly string[], since: string): Promise<Map<string, NewsAnswer>> => {
    legacyAsks.push({ symbols: [...symbols], since });
    return new Map(symbols.map((s): [string, NewsAnswer] => [s, state.legacyDown !== undefined ? { unavailable: state.legacyDown } : state.legacy.get(s) ?? { headlines: [] }]));
  };
  const read = createBusHeadlines({
    bus, names, legacy, now: () => state.at,
    setTimeout: (fn, ms) => {
      const timer = { ms, fn, cleared: false, fired: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (handle) => { (handle as (typeof timers)[number]).cleared = true; },
  });
  /** Each timer still pending fired, as its delay passing would. */
  const fire = (): void => {
    for (const timer of timers) {
      if (timer.cleared || timer.fired) continue;
      timer.fired = true;
      timer.fn();
    }
  };
  return { state, busAsks, nameAsks, legacyAsks, timers, fire, bus, names, legacy, read };
}

/** A per-symbol headline with a link. */
const linked = (time: string, title: string, url: string, outlet = "Reuters"): Headline => ({ time, outlet, title, url });

test("a symbol's headlines are the bus items matched to it since when asked, newest first, twelve at most", async () => {
  assert.equal(BUS_HEADLINES_MAX, 12);
  const m = market();
  /* fifteen NVDA items ten minutes apart, three ways in turn - tagged by Finnhub, named 英伟达 by 财联社, named NVIDIA
   * by Benzinga - three before `since` and one at it; then one AAPL item and one that names no symbol */
  m.state.items = Array.from({ length: 15 }, (_, i) => {
    const seq = i + 1;
    const time = at((i - 3) * 10);
    if (i % 3 === 0) {
      return item(seq, time, { id: `finnhub:${seq}`, source: "finnhub", outlet: "Reuters", title: `Chipmakers slide ${seq}`, symbols: ["NVDA"], lang: "en", url: `https://example.com/${seq}` });
    }
    if (i % 3 === 1) return item(seq, time, { title: `英伟达快讯 ${seq}` });
    return item(seq, time, { id: `benzinga:${seq}`, source: "benzinga", outlet: "Benzinga", title: `NVIDIA unveils a chip ${seq}`, lang: "en", url: `https://example.com/${seq}` });
  });
  m.state.items.push(item(16, at(5), { title: "苹果发布新品" }), item(17, at(6), { title: "美联储宣布降息" }));
  const got = await m.read(["NVDA", "AAPL"], SINCE);

  const nvda = m.state.items.slice(3, 15).reverse().map(headlineOf);
  assert.deepEqual(got.get("NVDA"), { headlines: nvda }, "the twelve at or after since, newest first: tagged, by 英伟达 and by NVIDIA alike");
  assert.deepEqual(nvda[1], { time: at(100), outlet: "财联社", title: "英伟达快讯 14", url: "" }, "the outlet is the item's");
  assert.equal(nvda.at(-1)!.time, SINCE, "an item at since is one");
  assert.deepEqual(got.get("AAPL"), { headlines: [{ time: at(5), outlet: "财联社", title: "苹果发布新品", url: "" }] });
  assert.deepEqual([...got.keys()], ["NVDA", "AAPL"]);
  assert.deepEqual(m.busAsks, [{ after: 0, symbols: ["NVDA", "AAPL"] }], "the bus read once, with the asked symbols");
  assert.deepEqual(m.nameAsks, [["NVDA", "AAPL"]]);
  assert.deepEqual(m.legacyAsks, [{ symbols: ["NVDA", "AAPL"], since: SINCE }], "and the per-symbol read beside it");
});

test("the bus and the per-symbol read merge, one headline a link", async () => {
  const m = market();
  m.state.items = [
    item(1, at(10), { id: "nasdaq:1", source: "nasdaq", outlet: "Reuters", title: "Nvidia falls on export curbs", symbols: ["NVDA"], lang: "en", url: "https://www.nasdaq.com/a" }),
    /* no link, and a per-symbol headline with a link holds its title key: left out */
    item(2, at(20), { title: "英伟达遭美国证监会调查" }),
    /* two copies with no link and one title key, from two feeds: the first kept */
    item(3, at(30), { title: "【英伟达】盘中跳水" }),
    item(4, at(40), { id: "em:4", source: "em", outlet: "东方财富", title: "英伟达盘中跳水" }),
  ];
  m.state.legacy.set("NVDA", {
    headlines: [
      linked(at(11), "Nvidia falls on export curbs, a copy", "https://www.nasdaq.com/a", "Nasdaq"),
      linked(at(50), "Is Nvidia a buy?", "https://www.nasdaq.com/b", "Zacks"),
      linked(at(1), "英伟达遭美国证监会调查", "https://www.nasdaq.com/c"),
    ],
  });
  m.state.legacy.set("AAPL", { headlines: [linked(at(5), "Apple slips", "https://www.nasdaq.com/d")] });
  const got = await m.read(["NVDA", "AAPL"], SINCE);
  assert.deepEqual(got.get("NVDA"), {
    headlines: [
      linked(at(50), "Is Nvidia a buy?", "https://www.nasdaq.com/b", "Zacks"),
      { time: at(30), outlet: "财联社", title: "【英伟达】盘中跳水", url: "" },
      linked(at(10), "Nvidia falls on export curbs", "https://www.nasdaq.com/a"),
      linked(at(1), "英伟达遭美国证监会调查", "https://www.nasdaq.com/c"),
    ],
  }, "the bus's copy of a link kept, the per-symbol read's other headlines beside it, newest first");
  assert.deepEqual(got.get("AAPL"), { headlines: [linked(at(5), "Apple slips", "https://www.nasdaq.com/d")] }, "a symbol the bus has nothing for keeps the per-symbol read's");

  /* together past twelve: the twelve newest */
  const many = market();
  many.state.items = Array.from({ length: 8 }, (_, i) => item(i + 1, at(i * 2 + 1), { title: `英伟达快讯 ${i}` }));
  many.state.legacy.set("NVDA", { headlines: Array.from({ length: 8 }, (_, i) => linked(at(i * 2), `Nvidia story ${i}`, `https://www.nasdaq.com/n${i}`)) });
  const twelve = (await many.read(["NVDA"], SINCE)).get("NVDA") as { headlines: Headline[] };
  assert.equal(twelve.headlines.length, 12);
  assert.deepEqual(twelve.headlines.map((h) => h.time), Array.from({ length: 12 }, (_, k) => at(15 - k)));
});

test("a cold bus's empty first answer leaves the per-symbol read's headlines alone", async () => {
  const m = market();
  m.state.legacy.set("NVDA", { headlines: [linked(at(1), "Nvidia older story", "https://www.nasdaq.com/o"), linked(at(9), "Nvidia story", "https://www.nasdaq.com/s")] });
  const got = await m.read(["NVDA", "AAPL"], SINCE);
  assert.deepEqual(got.get("NVDA"), { headlines: [linked(at(9), "Nvidia story", "https://www.nasdaq.com/s"), linked(at(1), "Nvidia older story", "https://www.nasdaq.com/o")] });
  assert.deepEqual(got.get("AAPL"), { headlines: [] }, "an empty bus and an empty per-symbol read: none, not unavailable");
});

test("an item with no link is a headline with an empty url", async () => {
  assert.deepEqual(headlineOf(item(1, at(2), { title: "英伟达涨超5%" })), { time: at(2), outlet: "财联社", title: "英伟达涨超5%", url: "" });
  const withLink = item(2, at(3), { id: "benzinga:2", source: "benzinga", outlet: "Benzinga", title: "NVIDIA rises", lang: "en", url: "https://www.benzinga.com/x" });
  assert.deepEqual(headlineOf(withLink), { time: at(3), outlet: "Benzinga", title: "NVIDIA rises", url: "https://www.benzinga.com/x" });
  const m = market();
  m.state.items = [item(1, at(2), { title: "英伟达涨超5%" })];
  assert.deepEqual((await m.read(["NVDA"], SINCE)).get("NVDA"), { headlines: [{ time: at(2), outlet: "财联社", title: "英伟达涨超5%", url: "" }] });
});

test("the mirror reads only what is new, and from 0 under a new epoch", async () => {
  assert.equal(BUS_REFRESH_MS, 15_000);
  const m = market();
  m.state.items = [1, 2, 3].map((seq) => item(seq, at(seq), { title: `英伟达快讯 ${seq}` }));
  const titles = async (): Promise<string[]> => ((await m.read(["NVDA"], SINCE)).get("NVDA") as { headlines: Headline[] }).headlines.map((h) => h.title);
  assert.deepEqual(await titles(), ["英伟达快讯 3", "英伟达快讯 2", "英伟达快讯 1"]);
  assert.deepEqual(m.busAsks, [{ after: 0, symbols: ["NVDA"] }]);

  m.state.items.push(item(4, at(4), { title: "英伟达快讯 4" }));
  m.state.at = NOW + 10_000;
  assert.deepEqual(await titles(), ["英伟达快讯 3", "英伟达快讯 2", "英伟达快讯 1"], "inside 15 s the mirror answers as it stands");
  assert.equal(m.busAsks.length, 1, "a second call inside 15 s asks nothing");

  m.state.at = NOW + BUS_REFRESH_MS;
  assert.deepEqual(await titles(), ["英伟达快讯 4", "英伟达快讯 3", "英伟达快讯 2", "英伟达快讯 1"]);
  assert.deepEqual(m.busAsks.at(-1), { after: 3, symbols: ["NVDA"] }, "15 s on, it asks after its last next");
  assert.deepEqual(m.nameAsks, [["NVDA"]], "the names asked once");

  /* the Market restarted: another epoch, its own items from seq 1 */
  m.state.epoch = "e2";
  m.state.items = [1, 2].map((seq) => item(seq, at(10 + seq), { title: `英伟达重启后 ${seq}` }));
  m.state.at = NOW + 2 * BUS_REFRESH_MS;
  assert.deepEqual(await titles(), ["英伟达重启后 2", "英伟达重启后 1"], "the old epoch's items are gone");
  assert.deepEqual(m.busAsks.slice(2), [{ after: 4, symbols: ["NVDA"] }, { after: 0, symbols: ["NVDA"] }], "after its next, then from 0 under the new epoch");

  m.state.items.push(item(3, at(13), { title: "英伟达重启后 3" }));
  m.state.at = NOW + 3 * BUS_REFRESH_MS;
  assert.deepEqual(await titles(), ["英伟达重启后 3", "英伟达重启后 2", "英伟达重启后 1"]);
  assert.deepEqual(m.busAsks.at(-1), { after: 2, symbols: ["NVDA"] }, "the new epoch's cursor");
});

test("calls at once share one bus read and one names read", async () => {
  const m = market();
  m.state.items = [item(1, at(1), { title: "英伟达快讯" })];
  const [a, b] = await Promise.all([m.read(["NVDA"], SINCE), m.read(["NVDA"], SINCE)]);
  assert.deepEqual(a, b);
  assert.deepEqual(a.get("NVDA"), { headlines: [{ time: at(1), outlet: "财联社", title: "英伟达快讯", url: "" }] }, "one copy of the item, not two");
  assert.equal(m.busAsks.length, 1);
  assert.equal(m.nameAsks.length, 1);
});

test("a symbol's names are asked once an ET day; a failed names read is asked again, its symbols matched by tag and ticker meanwhile", async () => {
  const m = market();
  m.state.items = [
    item(1, at(1), { title: "英伟达大涨" }),
    item(2, at(2), { id: "finnhub:2", source: "finnhub", outlet: "Reuters", title: "Chip stocks rally", symbols: ["NVDA"], lang: "en", url: "https://example.com/2" }),
    item(3, at(3), { title: "$NVDA 盘前走高" }),
  ];
  m.state.namesDown = "the Market did not answer: timeout";
  const titles = async (): Promise<string[]> => ((await m.read(["NVDA"], SINCE)).get("NVDA") as { headlines: Headline[] }).headlines.map((h) => h.title);
  assert.deepEqual(await titles(), ["$NVDA 盘前走高", "Chip stocks rally"], "no names: the tag and the ticker form alone");
  m.state.namesDown = undefined;
  m.state.at = NOW + 1_000;
  assert.deepEqual(await titles(), ["$NVDA 盘前走高", "Chip stocks rally", "英伟达大涨"], "asked again on the next call, inside the bus's 15 s");
  m.state.at = NOW + 60_000;
  await titles();
  assert.deepEqual(m.nameAsks, [["NVDA"], ["NVDA"]], "then held for the ET day");
  /* midnight in New York: another ET day */
  m.state.at = Date.parse("2026-12-05T05:00:00.000Z");
  assert.deepEqual(await titles(), ["$NVDA 盘前走高", "Chip stocks rally", "英伟达大涨"]);
  assert.deepEqual(m.nameAsks, [["NVDA"], ["NVDA"], ["NVDA"]], "asked again on the next ET day");
});

test("the bus down leaves the per-symbol read; both down is unavailable with both reasons", async () => {
  const m = market();
  m.state.items = [item(1, at(1), { title: "英伟达快讯" }), item(2, at(2), { title: "苹果快讯" })];
  m.state.busDown = "the Market did not answer: ECONNREFUSED";
  m.state.legacy.set("NVDA", { headlines: [linked(at(3), "Nvidia story", "https://www.nasdaq.com/s")] });
  m.state.legacy.set("AAPL", { unavailable: "the Market answered 503" });
  const down = await m.read(["NVDA", "AAPL"], SINCE);
  assert.deepEqual(down.get("NVDA"), { headlines: [linked(at(3), "Nvidia story", "https://www.nasdaq.com/s")] });
  assert.deepEqual(down.get("AAPL"), { unavailable: "the Market did not answer: ECONNREFUSED; the Market answered 503" });

  /* the bus's state is its last read's: back up inside 15 s, it is not asked and still down */
  m.state.busDown = undefined;
  m.state.at = NOW + 5_000;
  assert.deepEqual((await m.read(["NVDA", "AAPL"], SINCE)).get("AAPL"), { unavailable: "the Market did not answer: ECONNREFUSED; the Market answered 503" });
  assert.equal(m.busAsks.length, 1);
  m.state.at = NOW + BUS_REFRESH_MS;
  const up = await m.read(["NVDA", "AAPL"], SINCE);
  assert.deepEqual(up.get("NVDA"), { headlines: [linked(at(3), "Nvidia story", "https://www.nasdaq.com/s"), { time: at(1), outlet: "财联社", title: "英伟达快讯", url: "" }] });
  assert.deepEqual(up.get("AAPL"), { headlines: [{ time: at(2), outlet: "财联社", title: "苹果快讯", url: "" }] }, "the bus up and the per-symbol read down: the bus's");

  /* no per-symbol read: the bus's reason alone */
  const lone = market();
  lone.state.busDown = "the Market answered 502";
  const alone = createBusHeadlines({ bus: lone.bus, names: lone.names, now: () => NOW });
  assert.deepEqual(await alone(["NVDA"], SINCE), new Map([["NVDA", { unavailable: "the Market answered 502" }]]));

  /* reads that throw: the read never rejects */
  const throwing = createBusHeadlines({
    bus: async () => { throw new Error("bus broke"); },
    names: async () => { throw new Error("names broke"); },
    legacy: async () => { throw new Error("legacy broke"); },
    now: () => NOW,
  });
  assert.deepEqual(await throwing(["NVDA"], SINCE), new Map([["NVDA", { unavailable: "bus broke; legacy broke" }]]));
});

test("past 30 US symbols the rest have the per-symbol read alone, as a symbol that is no US ticker does; neither is asked of the bus or the names", async () => {
  const m = market();
  /* 31 US tickers: TAA … TAZ, TBA … TBE */
  const tickers = Array.from({ length: 31 }, (_, i) => `T${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
  const tagged = (seq: number, symbol: string): BusItem =>
    item(seq, at(seq), { id: `finnhub:${seq}`, source: "finnhub", outlet: "Reuters", title: `Story ${seq}`, symbols: [symbol], lang: "en", url: `https://example.com/${seq}` });
  m.state.items = [tagged(1, "TAA"), tagged(2, "TBE")];
  m.state.legacy.set("TBE", { headlines: [linked(at(9), "TBE story", "https://www.nasdaq.com/tbe")] });
  m.state.legacy.set("600519", { unavailable: "not a US ticker" });
  const got = await m.read([...tickers, "600519", "bf-b"], SINCE);
  assert.deepEqual(m.busAsks, [{ after: 0, symbols: tickers.slice(0, 30) }], "the first 30 read from the bus");
  assert.deepEqual(m.nameAsks, [tickers.slice(0, 30)]);
  assert.deepEqual(m.legacyAsks, [{ symbols: [...tickers, "600519", "BF-B"], since: SINCE }], "every symbol, upper-cased, of the per-symbol read");
  assert.deepEqual(got.get("TAA"), { headlines: [headlineOf(m.state.items[0]!)] });
  assert.deepEqual(got.get("TBE"), { headlines: [linked(at(9), "TBE story", "https://www.nasdaq.com/tbe")] }, "the 31st: the per-symbol read's alone, though the bus tags it");
  assert.deepEqual(got.get("600519"), { unavailable: "not a US ticker" });
  assert.deepEqual(got.get("BF-B"), { headlines: [] }, "no ticker by the Market's rule: the per-symbol read's");
  assert.equal(got.size, 33);

  /* with no per-symbol read, each says why the bus was not asked */
  const lone = market();
  const alone = createBusHeadlines({ bus: lone.bus, names: lone.names, now: () => NOW });
  const bare = await alone([...tickers, "600519"], SINCE);
  assert.deepEqual(bare.get("TBE"), { unavailable: "past the 30 symbols the bus is read for" });
  assert.deepEqual(bare.get("600519"), { unavailable: "not a US ticker" });

  /* no US ticker at all: neither the bus nor the names is asked */
  const none = market();
  assert.deepEqual(await none.read(["600519"], SINCE), new Map([["600519", { headlines: [] }]]));
  assert.deepEqual([none.busAsks, none.nameAsks], [[], []]);
});

test("the mirror keeps the last 24 hours, at most 5,000 items, the oldest out first", async () => {
  assert.equal(BUS_MIRROR_MAX, 5_000);
  assert.equal(BUS_MIRROR_MS, 86_400_000);
  const since = iso(NOW - 2 * BUS_MIRROR_MS);
  const aaplOf = async (read: (symbols: readonly string[], since: string) => Promise<Map<string, NewsAnswer>>): Promise<string[]> =>
    ((await read(["AAPL"], since)).get("AAPL") as { headlines: Headline[] }).headlines.map((h) => h.title);

  /* the cap: one AAPL item, then 4,999 that name no symbol - and one more */
  const m = market();
  m.state.items = [item(1, at(0), { title: "苹果快讯" }), ...Array.from({ length: BUS_MIRROR_MAX - 1 }, (_, i) => item(i + 2, at(1), { title: `市场快讯 ${i}` }))];
  assert.deepEqual(await aaplOf(m.read), ["苹果快讯"]);
  m.state.items.push(item(BUS_MIRROR_MAX + 1, at(2), { title: "市场快讯 末" }));
  m.state.at = NOW + BUS_REFRESH_MS;
  assert.deepEqual(await aaplOf(m.read), [], "the 5,001st puts the oldest out");

  /* the day: an item seen an hour ago, then a day and a millisecond after its sight */
  const d = market();
  const seenAt = iso(NOW - 3_600_000);
  d.state.items = [item(1, iso(NOW - 3_600_000), { title: "苹果快讯", seenAt })];
  assert.deepEqual(await aaplOf(d.read), ["苹果快讯"]);
  d.state.at = Date.parse(seenAt) + BUS_MIRROR_MS;
  assert.deepEqual(await aaplOf(d.read), ["苹果快讯"], "24 hours after its sight it is kept");
  d.state.at = Date.parse(seenAt) + BUS_MIRROR_MS + BUS_REFRESH_MS;
  assert.deepEqual(await aaplOf(d.read), [], "past them it is out, at the next refresh");
});

/** A symbol's headline titles, newest first. */
const titlesOf = (got: Map<string, NewsAnswer>, symbol: string): string[] => (got.get(symbol) as { headlines: Headline[] }).headlines.map((h) => h.title);

test("names late past 5 s: the per-symbol read and the mirror's tag-matched items answer, and the next call, the names arrived, matches by name", async () => {
  assert.equal(BUS_WAIT_MS, 5_000);
  const m = market();
  m.state.items = [
    item(1, at(1), { id: "finnhub:1", source: "finnhub", outlet: "Reuters", title: "Chip stocks rally", symbols: ["NVDA"], lang: "en", url: "https://example.com/1" }),
    item(2, at(2), { title: "英伟达大涨" }),
    item(3, at(3), { title: "苹果快讯" }),
  ];
  m.state.legacy.set("NVDA", { headlines: [linked(at(4), "Nvidia story", "https://www.nasdaq.com/s")] });
  /* a first call fills the mirror; its bus side answers first, so its timer is cleared */
  assert.deepEqual(titlesOf(await m.read(["AAPL"], SINCE), "AAPL"), ["苹果快讯"]);
  assert.deepEqual(m.timers.map((t) => [t.ms, t.cleared]), [[BUS_WAIT_MS, true]]);

  /* NVDA's names never come: the read answers when the 5 s pass */
  const names = gate();
  m.state.namesGate = names.wait;
  m.state.at = NOW + 1_000;
  let settled = false;
  const late = m.read(["NVDA"], SINCE);
  void late.then(() => { settled = true; });
  await settle();
  assert.equal(settled, false, "the read waits on the bus side");
  m.fire();
  assert.deepEqual((await late).get("NVDA"), { headlines: [linked(at(4), "Nvidia story", "https://www.nasdaq.com/s"), headlineOf(m.state.items[0]!)] },
    "the per-symbol read's and the tag-matched item; not the item that names it alone");

  /* the names arrive; the next call matches by name and asks them no more */
  names.open();
  await settle();
  m.state.at = NOW + 2_000;
  assert.deepEqual(titlesOf(await m.read(["NVDA"], SINCE), "NVDA"), ["Nvidia story", "英伟达大涨", "Chip stocks rally"]);
  assert.deepEqual(m.nameAsks, [["AAPL"], ["NVDA"]]);
  assert.equal(m.timers.at(-1)!.cleared, true);
});

test("a bus read late past 5 s: the per-symbol read answers, and the refresh, done, serves the next call", async () => {
  const m = market();
  m.state.items = [item(1, at(1), { title: "英伟达快讯" })];
  m.state.legacy.set("NVDA", { headlines: [linked(at(4), "Nvidia story", "https://www.nasdaq.com/s")] });
  const bus = gate();
  m.state.busGate = bus.wait;
  let settled = false;
  const late = m.read(["NVDA"], SINCE);
  void late.then(() => { settled = true; });
  await settle();
  assert.equal(settled, false, "the read waits on the bus side");
  m.fire();
  assert.deepEqual((await late).get("NVDA"), { headlines: [linked(at(4), "Nvidia story", "https://www.nasdaq.com/s")] });
  assert.deepEqual(m.timers.map((t) => t.ms), [BUS_WAIT_MS]);

  bus.open();
  await settle();
  m.state.at = NOW + 1_000;
  assert.deepEqual((await m.read(["NVDA"], SINCE)).get("NVDA"), {
    headlines: [linked(at(4), "Nvidia story", "https://www.nasdaq.com/s"), { time: at(1), outlet: "财联社", title: "英伟达快讯", url: "" }],
  });
  assert.equal(m.busAsks.length, 1, "one bus read: the one that ran on");
});

test("a failed per-symbol read is unavailable for a symbol the bus has none for; the bus's headlines stand where it has some", async () => {
  const m = market();
  m.state.items = [item(1, at(1), { title: "英伟达快讯" })];
  m.state.legacy.set("NVDA", { unavailable: "the Market answered 503" });
  m.state.legacy.set("AAPL", { unavailable: "the Market answered 503" });
  const got = await m.read(["NVDA", "AAPL"], SINCE);
  assert.deepEqual(got.get("NVDA"), { headlines: [{ time: at(1), outlet: "财联社", title: "英伟达快讯", url: "" }] });
  assert.deepEqual(got.get("AAPL"), { unavailable: "the Market answered 503" }, "an empty bus part is no none: the bus holds a day and follows 30 symbols");
});

test("a names answer with no Chinese name is asked again once 10 minutes have passed, a whole one once an ET day; the answer held stands in meanwhile", async () => {
  const m = market();
  m.state.items = [
    item(1, at(1), { id: "benzinga:1", source: "benzinga", outlet: "Benzinga", title: "NVIDIA unveils a chip", lang: "en", url: "https://example.com/1" }),
    item(2, at(2), { title: "英伟达大涨" }),
  ];
  m.state.names = { NVDA: { en: "NVIDIA Corporation", zh: [] } };
  assert.deepEqual(titlesOf(await m.read(["NVDA"], SINCE), "NVDA"), ["NVIDIA unveils a chip"]);
  m.state.at = NOW + 600_000 - 1;
  await m.read(["NVDA"], SINCE);
  assert.deepEqual(m.nameAsks, [["NVDA"]], "not inside 10 minutes");

  /* 10 minutes on it is asked again; that ask runs past the 5 s, and the English name held still matches */
  const names = gate();
  m.state.namesGate = names.wait;
  m.state.names = NAMES;
  m.state.at = NOW + 600_000;
  const late = m.read(["NVDA"], SINCE);
  await settle();
  m.fire();
  assert.deepEqual(titlesOf(await late, "NVDA"), ["NVIDIA unveils a chip"]);
  assert.deepEqual(m.nameAsks, [["NVDA"], ["NVDA"]]);
  names.open();
  await settle();
  m.state.namesGate = undefined;

  m.state.at = NOW + 1_200_000;
  assert.deepEqual(titlesOf(await m.read(["NVDA"], SINCE), "NVDA"), ["英伟达大涨", "NVIDIA unveils a chip"]);
  m.state.at = NOW + 3_600_000;
  await m.read(["NVDA"], SINCE);
  assert.deepEqual(m.nameAsks, [["NVDA"], ["NVDA"]], "a whole answer is held for the ET day");
  /* midnight in New York */
  m.state.at = Date.parse("2026-12-05T05:00:00.000Z");
  await m.read(["NVDA"], SINCE);
  assert.deepEqual(m.nameAsks, [["NVDA"], ["NVDA"], ["NVDA"]], "and asked again the next ET day");
});

test("an epoch change whose read from 0 fails: the mirror empty, the bus down for that call, and the next refresh from 0 again", async () => {
  const m = market();
  m.state.items = [1, 2].map((seq) => item(seq, at(seq), { title: `英伟达快讯 ${seq}` }));
  m.state.legacy.set("NVDA", { headlines: [linked(at(9), "Nvidia story", "https://www.nasdaq.com/s")] });
  m.state.legacy.set("AAPL", { unavailable: "the Market answered 503" });
  await m.read(["NVDA", "AAPL"], SINCE);

  m.state.epoch = "e2";
  m.state.items = [item(1, at(5), { title: "英伟达重启后 1" })];
  m.state.refuse = (after) => (after === 0 ? "the Market did not answer: timeout" : undefined);
  m.state.at = NOW + BUS_REFRESH_MS;
  const down = await m.read(["NVDA", "AAPL"], SINCE);
  assert.deepEqual(m.busAsks.map((a) => a.after), [0, 2, 0], "after its next, then from 0, which fails");
  assert.deepEqual(down.get("NVDA"), { headlines: [linked(at(9), "Nvidia story", "https://www.nasdaq.com/s")] }, "the per-symbol read's alone: the old epoch's items are gone");
  assert.deepEqual(down.get("AAPL"), { unavailable: "the Market did not answer: timeout; the Market answered 503" }, "the bus down, with its reason");

  m.state.refuse = undefined;
  m.state.at = NOW + 2 * BUS_REFRESH_MS;
  const up = await m.read(["NVDA"], SINCE);
  assert.deepEqual(m.busAsks.map((a) => a.after), [0, 2, 0, 0], "the next refresh from 0 again");
  assert.deepEqual(up.get("NVDA"), { headlines: [linked(at(9), "Nvidia story", "https://www.nasdaq.com/s"), { time: at(5), outlet: "财联社", title: "英伟达重启后 1", url: "" }] });
});
