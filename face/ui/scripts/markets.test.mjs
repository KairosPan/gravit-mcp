import assert from "node:assert/strict";
import { test } from "node:test";
import { quotes } from "../src/markets/fixtures.ts";
import { cents, defaults, marketView, previous, valuation } from "../src/markets/model.ts";
import { series } from "../src/markets/series.ts";

const view = (tab, filters = {}, search = "", stars = []) =>
  marketView(tab, { ...defaults, ...filters }, search, new Set(stars));
const quote = id => quotes.find(q => q.id === id);

test("source controls describe the same quotes they display", () => {
  const { rows, main } = view("crypto");
  assert.equal(main, "Hyperliquid");
  assert.ok(rows.length && rows.every(q => q.source === main));
  assert.deepEqual(view("crypto", { form: "Spot & shares", source: "All" }).rows.map(q => q.id), ["BTC", "ETH"]);
  assert.deepEqual(view("stocks", { region: "Taiwan" }).rows.map(q => q.symbol), ["2330"]);
  assert.equal(view("indices", { region: "US", sort: "movers" }).rows[0].symbol, "RUT");
});

test("search spans categories, aliases and sources without changing the watchlist", () => {
  const stars = ["NVDA", "BTC"];
  const search = text => view("watchlist", {}, text, stars).rows;
  assert.equal(search("Kraken").find(q => q.id === "BTC").source, "Kraken");
  assert.equal(search("EUR/USD")[0].symbol, "EUR");
  assert.deepEqual(new Set(search("Fed cut").map(q => q.source)), new Set(["Kalshi", "Polymarket"]));
  assert.deepEqual(search("").map(q => q.id), stars);
  assert.deepEqual(view("watchlist").rows, []);
});

test("macro prices are quoted independently and the displayed change is the Yes move", () => {
  const { rows } = view("macro", { sort: "closing" });
  assert.equal(rows.at(-1).tag, "Closed");
  assert.equal(cents(rows.find(q => q.no == null).no), "—");
  for (const q of rows) assert.equal(q.pct, q.close - previous(q));
  assert.equal(view("macro", { source: "Polymarket US" }).rows.length, 1);
});

test("a pre-IPO valuation uses comparable units and avoids duplicate volume", () => {
  const q = view("preipo").rows.find(q => q.name === "Anthropic");
  assert.equal(valuation(q.implied), "$2.140T");
  assert.equal(q.vol, "$31.2M");
  assert.equal(q.legs.length, 2);
  const okx = view("preipo", { source: "OKX" }).rows.find(q => q.name === "Anthropic");
  assert.equal(okx.legs[0].unit, 1e10);
  assert.equal(okx.implied, okx.legs[0].quote * okx.legs[0].unit);
});

test("chart bars respect the quote, range and settlement data", () => {
  assert.equal(series(quote("BTC"), "1D").length, 96);
  const nvda = series(quote("NVDA"), "1D");
  assert.equal(nvda[0].startTick, "09:30");
  assert.equal(nvda.at(-1).tick, "16:00");
  const cn = series(quote("600519"), "1D");
  assert.equal(cn[23].tick, "11:30");
  assert.equal(cn[24].startTick, "13:00");
  assert.equal(series(quote("cmp:h100"), "1M").length, 30);
  for (const q of quotes.filter(q => q.form !== "Event")) {
    const range = q.local && q.tab !== "stocks" ? "3M" : "1D";
    const bars = series(q, range);
    assert.equal(bars.at(-1).close, q.close, q.id);
    if (q.session) {
      const last = bars.at(-1);
      assert.deepEqual([last.open, last.high, last.low], q.session, q.id);
    }
    if (q.settle) assert.deepEqual(bars.map(b => b.close), q.history.toReversed());
    for (const b of bars) {
      assert.ok(b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close), q.id);
      assert.ok(b.low >= 0 && b.volume >= 0, q.id);
      if (q.tab === "macro") assert.ok(b.high <= 100, q.id);
    }
  }
});
