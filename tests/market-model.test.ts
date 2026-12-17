import assert from "node:assert/strict";
import test from "node:test";
import {
  LEGACY_STORAGE_KEY, STORAGE_KEY, normalizeAsset, number, price,
  readWatchlist, saveWatchlist,
} from "../client/js/wire/market-model.js";

const us = normalizeAsset({ market: "us", symbol: "BTC", name: "Bitcoin ETF", exchange: "NYSE" })!;
const cn = normalizeAsset({ market: "cn", symbol: "000001", name: "平安银行", aliases: ["Ping An Bank"] })!;
const crypto = normalizeAsset({ market: "crypto", symbol: "BTC/USD", name: "比特币", aliases: ["Bitcoin"] })!;

/** A two-key store: the watchlist key and its pre-rename key. Saves may only ever
 *  write the new key; reads may ask for either. */
function memory(initial: string | null = null, legacy: string | null = null) {
  const values = new Map<string, string>();
  if (initial !== null) values.set(STORAGE_KEY, initial);
  if (legacy !== null) values.set(LEGACY_STORAGE_KEY, legacy);
  let writes = 0;
  return {
    get value() { return values.get(STORAGE_KEY) ?? null; },
    get legacy() { return values.get(LEGACY_STORAGE_KEY) ?? null; },
    get writes() { return writes; },
    getItem(key: string) { assert.ok(key === STORAGE_KEY || key === LEGACY_STORAGE_KEY, key); return values.get(key) ?? null; },
    setItem(key: string, next: string) { assert.equal(key, STORAGE_KEY); values.set(key, next); writes += 1; },
  };
}

test("assets retain market-qualified identities and A-share leading zeroes", () => {
  assert.equal(us.id, "us:BTC");
  assert.equal(crypto.id, "crypto:BTC/USD");
  assert.equal(cn.id, "cn:000001");
  assert.equal(cn.currency, "CNY");
  assert.deepEqual(normalizeAsset({ market: "US", symbol: " aapl ", name: " Apple ", aliases: [" 苹果 ", "苹果", 7, ""] }), {
    id: "us:AAPL", market: "us", symbol: "AAPL", name: "Apple", exchange: "", currency: "USD", aliases: ["苹果"],
  });
  assert.equal(normalizeAsset({ id: "us:BRK.B" })?.symbol, "BRK.B");
  assert.equal(normalizeAsset({ market: "cn", symbol: "sz000001" })?.id, cn.id);
  assert.equal(normalizeAsset({ market: "cn", symbol: "600519.SH" })?.id, "cn:600519");
  assert.equal(normalizeAsset({ market: "crypto", symbol: "btc-usd" })?.id, crypto.id);
  for (const input of [null, [], "AAPL", { symbol: "AAPL" }, { market: "other", symbol: "AAPL" },
    { market: "cn", symbol: 1 }, { market: "cn", symbol: "1" }, { market: "crypto", symbol: "BTCUSD" },
    { market: "us", symbol: "A APL" }, { id: "us:BTC", market: "crypto", symbol: "BTC/USD" },
    { id: "us:AAPL", market: "us", symbol: "MSFT" }]) {
    assert.equal(normalizeAsset(input), null);
  }
});

test("a new watchlist starts empty and persists a versioned mixed-market list", () => {
  const storage = memory();
  assert.deepEqual(readWatchlist(storage), { items: [], error: null });
  assert.equal(storage.writes, 0);
  assert.equal(saveWatchlist(storage, [us, cn, crypto, us]), null);
  assert.deepEqual(JSON.parse(storage.value!), { version: 1, items: [us, cn, crypto] });
  assert.deepEqual(readWatchlist(storage), { items: [us, cn, crypto], error: null });
  assert.equal(saveWatchlist(storage, []), null);
  assert.deepEqual(readWatchlist(storage), { items: [], error: null });
});

test("malformed storage is reported without rewriting original data; usable entries survive", () => {
  for (const raw of ["", "invalid JSON", "null", "[]", '{"version":2,"items":[]}', '{"version":1,"items":{}}']) {
    const storage = memory(raw);
    const loaded = readWatchlist(storage);
    assert.deepEqual(loaded.items, []);
    assert.ok(loaded.error);
    assert.equal(storage.value, raw);
    assert.equal(storage.writes, 0);
  }
  const raw = JSON.stringify({ version: 1, items: [us, null, cn, { market: "cn", symbol: "bad" }, crypto, us] });
  const storage = memory(raw);
  const loaded = readWatchlist(storage);
  assert.deepEqual(loaded.items, [us, cn, crypto]);
  assert.match(loaded.error!, /2 项/);
  assert.equal(storage.value, raw);
  assert.equal(storage.writes, 0);
});

test("unavailable storage and failed or invalid saves do not claim success", () => {
  assert.ok(readWatchlist(null).error);
  assert.ok(readWatchlist({ getItem() { throw new Error("denied"); } }).error);
  assert.ok(saveWatchlist(null, [us]));
  assert.ok(saveWatchlist({ setItem() { throw new Error("quota"); } }, [us]));
  const storage = memory("original data");
  for (const value of [null, {}, [us, {}], [us, { market: "us", symbol: "" }]]) {
    assert.ok(saveWatchlist(storage, value));
    assert.equal(storage.value, "original data");
    assert.equal(storage.writes, 0);
  }
});

test("financial formatters reject coercions and preserve small-token precision", () => {
  for (const value of [undefined, null, "", " ", true, false, [], [2], {}, NaN, Infinity, "Infinity", "NaN", "0x10", "1,200", "2USD", "--1"]) {
    assert.equal(number(value), null);
    assert.equal(price(value), "—");
  }
  assert.equal(number(" -1.25e2 "), -125);
  assert.equal(number(".5"), 0.5);
  assert.equal(number(-0), 0);
  assert.equal(price(1234.5), "$1,234.50");
  assert.equal(price(1234.5, "cny"), "¥1,234.50");
  assert.equal(price(-1.2, "EUR"), "-EUR 1.20");
  assert.equal(price(0.00001234), "$0.00001234");
  assert.equal(price(1e-10), "$1e-10");
  assert.equal(price(0), "$0.00");
});

test("a list saved under the pre-rename key is read until the first save, which writes only the new key", () => {
  assert.equal(STORAGE_KEY, "gravit.market.watchlist.v1");
  assert.equal(LEGACY_STORAGE_KEY, "kairos.market.watchlist.v1");
  const old = JSON.stringify({ version: 1, items: [us, cn] });
  const storage = memory(null, old);
  assert.deepEqual(readWatchlist(storage), { items: [us, cn], error: null });
  assert.equal(storage.writes, 0);
  assert.equal(saveWatchlist(storage, [crypto]), null);
  assert.deepEqual(readWatchlist(storage), { items: [crypto], error: null });
  assert.equal(storage.legacy, old, "the pre-rename entry is never rewritten");
});

test("the new key wins whenever it exists, even holding an empty list", () => {
  const storage = memory(JSON.stringify({ version: 1, items: [] }), JSON.stringify({ version: 1, items: [us] }));
  assert.deepEqual(readWatchlist(storage), { items: [], error: null });
});

test("a malformed pre-rename entry is reported and left untouched", () => {
  const storage = memory(null, "invalid JSON");
  const loaded = readWatchlist(storage);
  assert.deepEqual(loaded.items, []);
  assert.ok(loaded.error);
  assert.equal(storage.legacy, "invalid JSON");
  assert.equal(storage.writes, 0);
});
