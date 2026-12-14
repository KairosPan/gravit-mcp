// face/tests/news-wire.test.ts
/** The news bus's wire as the face reads it (src/news-wire.ts) and the face's two reads of the Market's news
 * (src/news-read.ts): the face's copy of the wire types tied to the Market's (market/src/live/news-bus.ts, read as
 * text), a recorded answer taken whole, an answer of another shape refused or its items dropped and counted, the bus
 * read paged from a cursor, the names read, and each read's deadline. Offline: fetch is a stub, the Market a fake. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BUS_ITEM_FIELDS, NEWS_SOURCE_IDS, NEWS_SOURCE_WORDS, SOURCE_STATE_FIELDS, readBusAnswer, readNamesAnswer, type BusAnswer, type BusItem,
} from "../src/news-wire.ts";
import { NEWS_BUS_PAGE, NEWS_BUS_PAGES, NEWS_NAMES_ABORT_MS, NEWS_READ_ABORT_MS, newsBusRead, newsNamesRead } from "../src/news-read.ts";

const BASE = "http://127.0.0.1:4821";
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/news/bus-answer.json", import.meta.url), "utf8")) as BusAnswer;
const MARKET_BUS = readFileSync(new URL("../../market/src/live/news-bus.ts", import.meta.url), "utf8");

type Answered = { status: number; body: unknown } | Error;

/** A fetch stub: each URL asked recorded, the n-th (from 1) answered by `answer` - a status and a JSON body, or a
 * rejection. */
function stub(answer: (url: URL, n: number) => Answered): { fetch: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  const doFetch = (async (url: string | URL | Request) => {
    urls.push(String(url));
    const a = answer(new URL(String(url)), urls.length);
    if (a instanceof Error) throw a;
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetch: doFetch, urls };
}

/** The Market's 200 for a bus answer: its envelope, `ok: true` beside the answer's fields. */
const market = (answer: BusAnswer): Answered => ({ status: 200, body: { ok: true, ...answer } });

/** A fetch that fails as Node's does when nothing listens on the port. */
const refused = (): Error => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });

/** A fake Market's bus holding the items seq 1 to `held`: the n-th read's answer after `after` - at most 500 items,
 * oldest first, `next` the last one's seq (else the newest held), under `epoch`, its sources saying which read
 * answered (ths's `lastOkAt` is minute n). */
function page(after: number, held: number, epoch: string, n: number): BusAnswer {
  const items: BusItem[] = [];
  for (let seq = after + 1; seq <= held && items.length < 500; seq++) items.push({ ...FIXTURE.items[2]!, seq, id: `em:${seq}` });
  const sources = FIXTURE.sources.map((s) => (s.id === "ths" ? { ...s, lastOkAt: new Date(Date.UTC(2026, 11, 4, 14, n)).toISOString() } : s));
  return { epoch, next: items.length > 0 ? items[items.length - 1]!.seq : held, items, sources };
}
const afterOf = (url: URL): number => Number(url.searchParams.get("after"));

/** A fetch that never answers: each request's signal recorded, the request rejected when it is aborted. */
function hanging(): { fetch: typeof fetch; signals: AbortSignal[] } {
  const signals: AbortSignal[] = [];
  const doFetch = (async (_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const signal = init!.signal!;
    signals.push(signal);
    signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  })) as typeof fetch;
  return { fetch: doFetch, signals };
}

test("the wire types are the Market's", () => {
  /** the members of the Market's `export type <name> = …;`, in order */
  const members = (name: string): string[] => {
    const m = new RegExp(`export type ${name} = ([^;]+);`).exec(MARKET_BUS);
    assert.ok(m, `the Market's ${name}`);
    return m[1].split("|").map((s) => s.trim().replace(/^"(.*)"$/, "$1"));
  };
  /** the field names of the Market's `export interface <name> { … }`, comments removed, sorted */
  const fields = (name: string): string[] => {
    const m = new RegExp(`export interface ${name} \\{([^}]*)\\}`).exec(MARKET_BUS);
    assert.ok(m, `the Market's ${name}`);
    const body = m[1].replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    return [...body.matchAll(/(\w+)\??:/g)].map((f) => f[1]).sort();
  };
  assert.deepEqual([...NEWS_SOURCE_IDS], ["benzinga", "finnhub", "nasdaq", "cls", "futu", "em", "sina", "ths"]);
  assert.deepEqual(members("NewsSourceId"), [...NEWS_SOURCE_IDS]);
  assert.deepEqual(members("NewsSourceWord"), [...NEWS_SOURCE_WORDS]);
  assert.deepEqual(fields("BusItem"), [...BUS_ITEM_FIELDS].sort());
  assert.deepEqual(fields("SourceState"), [...SOURCE_STATE_FIELDS].sort());
});

test("readBusAnswer takes the recorded answer whole", () => {
  assert.deepEqual(readBusAnswer(FIXTURE), { answer: FIXTURE, dropped: 0 });
  // the Market's envelope carries ok: true beside the fields; it is not read, and not kept
  assert.deepEqual(readBusAnswer({ ok: true, ...FIXTURE }), { answer: FIXTURE, dropped: 0 });
});

test("an envelope of another shape is refused; an item of another shape is dropped and counted", () => {
  const { epoch: _epoch, ...noEpoch } = FIXTURE;
  assert.equal(readBusAnswer(noEpoch), undefined);
  assert.equal(readBusAnswer({ ...FIXTURE, next: -1 }), undefined);
  assert.equal(readBusAnswer({ ...FIXTURE, items: {} }), undefined);
  assert.equal(readBusAnswer({ ...FIXTURE, epoch: "" }), undefined);
  assert.equal(readBusAnswer({ ...FIXTURE, epoch: "e".repeat(65) }), undefined);
  assert.equal(readBusAnswer({ ...FIXTURE, sources: null }), undefined);
  assert.equal(readBusAnswer(null), undefined);

  const [cls, futu, em, nasdaq, sina] = FIXTURE.items as [BusItem, BusItem, BusItem, BusItem, BusItem];
  const odd = readBusAnswer({ ...FIXTURE, items: [cls, { ...futu, source: "reuters" }, { ...em, id: "cls:1" }, { ...nasdaq, importance: "low" }, sina] });
  assert.deepEqual(odd, { answer: { ...FIXTURE, items: [cls, sina] }, dropped: 3 });

  const made = readBusAnswer({
    ...FIXTURE,
    items: [
      { ...nasdaq, url: "http://example.com/a/4", title: "t".repeat(250), symbols: ["NVDA", "600519", "nvda"] },
      // a link of 501 characters
      { ...em, url: `https://example.com/${"a".repeat(481)}`, summary: "s".repeat(700), outlet: "o".repeat(100) },
      // a title cut at 200 code points, never inside a surrogate pair
      { ...sina, title: "😀".repeat(201) },
    ],
  });
  assert.deepEqual(made, {
    answer: {
      ...FIXTURE,
      items: [
        { ...nasdaq, url: null, title: "t".repeat(200), symbols: ["NVDA"] },
        { ...em, url: null, summary: "s".repeat(600), outlet: "o".repeat(80) },
        { ...sina, title: "😀".repeat(200) },
      ],
    },
    dropped: 0,
  });

  // a source state of an unknown id or word is dropped
  const states = readBusAnswer({ ...FIXTURE, sources: [...FIXTURE.sources, { id: "reuters", state: "ok" }, { id: "ths", state: "late" }] });
  assert.deepEqual(states, { answer: FIXTURE, dropped: 0 });
});

test("a kept time is an ISO instant written in UTC; any other time drops its item, or leaves out a source's", () => {
  const [cls, futu, em, nasdaq] = FIXTURE.items as [BusItem, BusItem, BusItem, BusItem, BusItem];
  const got = readBusAnswer({
    ...FIXTURE,
    items: [
      // V8's fallback parser reads parentheses as a comment: this parses, and is no instant
      { ...cls, time: "Dec 4 2026 (a\nb)" },
      { ...futu, seenAt: "2026-12-04T14:01:30" },
      { ...em, time: "2026-11-22T09:05:00+08:00", seenAt: "2026-11-22T01:06Z" },
      nasdaq,
    ],
    sources: FIXTURE.sources.map((s) => (s.id === "nasdaq" ? { ...s, lastOkAt: "2026-11-22T09:05:00+08:00", lastItemAt: "Dec 4 2026 (a\nb)" } : s)),
  });
  const { lastItemAt: _lastItemAt, ...nasdaqState } = FIXTURE.sources[2]!;
  assert.deepEqual(got, {
    answer: {
      ...FIXTURE,
      items: [{ ...em, time: "2026-11-22T01:05:00.000Z", seenAt: "2026-11-22T01:06:00.000Z" }, nasdaq],
      sources: FIXTURE.sources.map((s) => (s.id === "nasdaq" ? { ...nasdaqState, lastOkAt: "2026-11-22T01:05:00.000Z" } : s)),
    },
    dropped: 2,
  });
});

test("the link, the id, the outlet and a source's reason are bounded as text", () => {
  const [cls, futu, em, nasdaq, sina] = FIXTURE.items as [BusItem, BusItem, BusItem, BusItem, BusItem];
  const reason = `${"r".repeat(150)}\n${"r".repeat(149)}`;
  const got = readBusAnswer({
    ...FIXTURE,
    items: [
      { ...futu, url: "https://example.com/a b", outlet: "富途\r\n牛牛" },
      // the URL parser itself strips a line break, so the link is refused before it is parsed
      { ...em, url: "https://example.com/a\nb" },
      { ...nasdaq, id: `nasdaq:${"1".repeat(593)}` },
      { ...sina, id: `sina:${"1".repeat(596)}` },
      { ...cls, id: "cls:22\n10001" },
    ],
    sources: FIXTURE.sources.map((s) => (s.id === "benzinga" ? { ...s, reason } : s.id === "finnhub" ? { ...s, reason: "\n\t" } : s)),
  });
  const { reason: _reason, ...finnhub } = FIXTURE.sources[1]!;
  assert.deepEqual(got, {
    answer: {
      ...FIXTURE,
      items: [
        { ...futu, url: null, outlet: "富途 牛牛" },
        { ...em, url: null },
        // 600 characters is the most an id holds; 601 drops its item, as a line break in it does
        { ...nasdaq, id: `nasdaq:${"1".repeat(593)}` },
      ],
      sources: FIXTURE.sources.map((s) => (s.id === "benzinga" ? { ...s, reason: `${"r".repeat(150)} ${"r".repeat(49)}` } : s.id === "finnhub" ? finnhub : s)),
    },
    dropped: 2,
  });
});

test("every text the reader keeps is cleaned one way: format characters out, on one line, trimmed, then cut", () => {
  const [cls, futu, em, nasdaq, sina] = FIXTURE.items as [BusItem, BusItem, BusItem, BusItem, BusItem];
  const zwsp = String.fromCodePoint(0x200b); // ZERO WIDTH SPACE, a format character
  const rlo = String.fromCodePoint(0x202e); // RIGHT-TO-LEFT OVERRIDE, a format character
  const got = readBusAnswer({
    ...FIXTURE,
    items: [
      { ...nasdaq, title: `Example${zwsp} Corp\nannounces  quarterly results `, summary: `\tExample Corp\r\nreported${rlo} its quarterly results.`, outlet: `Globe${zwsp}Newswire` },
      { ...em, url: `https://example.com/a${rlo}b` },
      // a title with nothing left once cleaned drops its item, as an id holding a format character does
      { ...cls, title: `${zwsp}\n${zwsp} \t` },
      { ...futu, id: `futu:55${zwsp}03002` },
      // trimmed before the cut: the leading spaces cost no code point of the 200
      { ...sina, title: `   ${"x".repeat(205)}` },
    ],
    sources: FIXTURE.sources.map((s) => (s.id === "finnhub" ? { ...s, reason: `set${zwsp} NEWS_FINNHUB_KEY\nin${rlo} .env.news` } : s)),
  });
  assert.deepEqual(got, {
    answer: {
      ...FIXTURE,
      items: [{ ...nasdaq, title: "Example Corp announces quarterly results" }, { ...em, url: null }, { ...sina, title: "x".repeat(200) }],
    },
    dropped: 2,
  });
});

test("newsBusRead asks after a seq for the symbols, and says why not", async () => {
  const ok = stub(() => market(FIXTURE));
  const read = newsBusRead({ fetch: ok.fetch, baseUrl: BASE });
  assert.deepEqual(await read(12, ["NVDA", "CRWV"]), FIXTURE);
  assert.deepEqual(await read(0, []), FIXTURE);
  assert.deepEqual(ok.urls, [`${BASE}/api/news/bus?after=12&symbols=NVDA%2CCRWV`, `${BASE}/api/news/bus?after=0`]);

  const missing = stub(() => ({ status: 404, body: { ok: false, error: "not found" } }));
  assert.deepEqual(await newsBusRead({ fetch: missing.fetch, baseUrl: BASE })(0, []), { unreachable: "the Market answered 404" });
  const down = stub(() => refused());
  assert.deepEqual(await newsBusRead({ fetch: down.fetch, baseUrl: BASE })(0, []), { unreachable: "the Market did not answer: ECONNREFUSED" });
  const shapeless = stub(() => ({ status: 200, body: {} }));
  assert.deepEqual(await newsBusRead({ fetch: shapeless.fetch, baseUrl: BASE })(0, []), { unreachable: "the Market's answer is not the bus shape" });
});

test("newsBusRead pages until a read comes back short", async () => {
  assert.equal(NEWS_BUS_PAGE, 500);
  assert.equal(NEWS_BUS_PAGES, 12);

  const held = stub((url, n) => market(page(afterOf(url), 1_200, "e-1", n)));
  const got = await newsBusRead({ fetch: held.fetch, baseUrl: BASE })(0, ["NVDA"]);
  assert.deepEqual(held.urls, [
    `${BASE}/api/news/bus?after=0&symbols=NVDA`, `${BASE}/api/news/bus?after=500&symbols=NVDA`, `${BASE}/api/news/bus?after=1000&symbols=NVDA`,
  ]);
  assert.ok(!("unreachable" in got));
  assert.equal(got.items.length, 1_200);
  assert.deepEqual(got.items.map((it) => it.seq), Array.from({ length: 1_200 }, (_, i) => i + 1));
  assert.equal(got.epoch, "e-1");
  assert.equal(got.next, 1_200);
  assert.deepEqual(got.sources, page(1_000, 1_200, "e-1", 3).sources, "the third read's sources");

  // a Market restarted between two reads: nothing of the call is kept
  const restarted = stub((url, n) => market(page(afterOf(url), 1_200, n === 1 ? "e-1" : "e-2", n)));
  assert.deepEqual(await newsBusRead({ fetch: restarted.fetch, baseUrl: BASE })(0, []), { unreachable: "the Market's answer is not the bus shape" });
  assert.equal(restarted.urls.length, 2);

  // a read that fails part-way: nothing of the call is kept
  const broken = stub((url, n) => (n === 2 ? refused() : market(page(afterOf(url), 1_200, "e-1", n))));
  assert.deepEqual(await newsBusRead({ fetch: broken.fetch, baseUrl: BASE })(0, []), { unreachable: "the Market did not answer: ECONNREFUSED" });

  // a full read is the Market's 500, an item dropped here among them: it is still asked again
  const mangled = stub((url, n) => {
    const a = page(afterOf(url), 600, "e-1", n);
    return { status: 200, body: { ok: true, ...a, items: n === 1 ? [{ ...a.items[0], importance: "low" }, ...a.items.slice(1)] : a.items } };
  });
  const kept = await newsBusRead({ fetch: mangled.fetch, baseUrl: BASE })(0, []);
  assert.equal(mangled.urls.length, 2);
  assert.ok(!("unreachable" in kept));
  assert.equal(kept.items.length, 599);

  // a Market that always answers 500 is asked 12 times and no more
  const endless = stub((url, n) => market(page(afterOf(url), Number.POSITIVE_INFINITY, "e-1", n)));
  const most = await newsBusRead({ fetch: endless.fetch, baseUrl: BASE })(0, []);
  assert.equal(endless.urls.length, 12);
  assert.ok(!("unreachable" in most));
  assert.equal(most.items.length, 6_000);
  assert.equal(most.next, 6_000);
});

test("newsNamesRead asks the symbols' names; with no base it reads FACE_MARKET_URL", async () => {
  const before = process.env.FACE_MARKET_URL;
  process.env.FACE_MARKET_URL = "http://127.0.0.1:59999";
  try {
    const names = stub(() => ({ status: 200, body: { ok: true, names: { NVDA: { en: "NVIDIA", zh: ["英伟达"] } } } }));
    assert.deepEqual(await newsNamesRead({ fetch: names.fetch })(["NVDA", "CRWV"]), { NVDA: { en: "NVIDIA", zh: ["英伟达"] } });
    assert.deepEqual(names.urls, ["http://127.0.0.1:59999/api/news/names?symbols=NVDA%2CCRWV"]);
    const bus = stub(() => market(FIXTURE));
    await newsBusRead({ fetch: bus.fetch })(0, []);
    assert.deepEqual(bus.urls, ["http://127.0.0.1:59999/api/news/bus?after=0"]);
  } finally {
    if (before === undefined) delete process.env.FACE_MARKET_URL;
    else process.env.FACE_MARKET_URL = before;
  }

  const shapeless = stub(() => ({ status: 200, body: { ok: true } }));
  assert.deepEqual(await newsNamesRead({ fetch: shapeless.fetch, baseUrl: BASE })(["NVDA"]), { unreachable: "the Market's answer is not the names shape" });
  const refusing = stub(() => ({ status: 409, body: { ok: false, refusal: { code: "E_MARKET_UNKNOWN_SOURCE", message: "this market reads no names" } } }));
  assert.deepEqual(await newsNamesRead({ fetch: refusing.fetch, baseUrl: BASE })(["NVDA"]), { unreachable: "the Market answered 409" });
  const down = stub(() => refused());
  assert.deepEqual(await newsNamesRead({ fetch: down.fetch, baseUrl: BASE })(["NVDA"]), { unreachable: "the Market did not answer: ECONNREFUSED" });

  // no US name to ask is no Market failure: nothing is asked
  const none = stub(() => refused());
  assert.deepEqual(await newsNamesRead({ fetch: none.fetch, baseUrl: BASE })([]), {});
  assert.deepEqual(none.urls, []);
});

test("readNamesAnswer keeps each entry of the shape, keyed by a ticker", () => {
  const answer = readNamesAnswer({
    ok: true,
    names: {
      NVDA: { en: "NVIDIA", zh: ["英伟达"] },
      CRWV: { en: "", zh: [] },
      AAA: { en: 1, zh: [] },
      BBB: { en: "B", zh: ["b", 2] },
      CCC: { en: "C" },
      // keyed by no ticker: a names answer never holds `unreachable`, so it is never read as a read's why-not
      unreachable: { en: "x", zh: [] },
    },
  });
  assert.deepEqual(answer, { NVDA: { en: "NVIDIA", zh: ["英伟达"] }, CRWV: { en: "", zh: [] } });
  assert.equal(readNamesAnswer({ ok: true, names: [] }), undefined);
  assert.equal(readNamesAnswer({ ok: true, names: null }), undefined);
  assert.equal(readNamesAnswer(null), undefined);
});

test("the bus read gives up at 10 s, the names read at 20 s", async (t) => {
  assert.equal(NEWS_READ_ABORT_MS, 10_000);
  assert.equal(NEWS_NAMES_ABORT_MS, 20_000);
  t.mock.timers.enable({ apis: ["setTimeout"] });

  const bus = hanging();
  const busRead = newsBusRead({ fetch: bus.fetch, baseUrl: BASE })(0, []);
  t.mock.timers.tick(9_999);
  assert.equal(bus.signals[0]!.aborted, false);
  t.mock.timers.tick(1);
  assert.deepEqual(await busRead, { unreachable: "the Market did not answer: timeout" });

  const names = hanging();
  const namesRead = newsNamesRead({ fetch: names.fetch, baseUrl: BASE })(["NVDA"]);
  t.mock.timers.tick(19_999);
  assert.equal(names.signals[0]!.aborted, false, "the names read outlasts the bus read's 10 s");
  t.mock.timers.tick(1);
  assert.deepEqual(await namesRead, { unreachable: "the Market did not answer: timeout" });
});
