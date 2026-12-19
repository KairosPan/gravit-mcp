// face/tests/analog-rows.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as viewsRow from "../plugins/analog/views-row.mjs";
import * as eventsRow from "../plugins/analog/events-row.mjs";
import { AnalogError } from "../plugins/analog/lib/errors.mjs";
import { VIEW_ID_RE } from "../plugins/analog/lib/views.mjs";
import { BASES } from "../plugins/analog/lib/events.mjs";
import { dshParamsToJsonSchema } from "../src/schema.ts";
import { EVENT, EVENT_MARKET, fakeMarket } from "./analog-fixtures.ts";

const code = (c: string) => (e: unknown) => e instanceof AnalogError && e.code === c && e.message.startsWith(`${c} `);

test("the service needs an absolute views directory", () => {
  assert.throws(() => viewsRow.createAnalogViews({}), /analog: viewsDir must be an absolute path/);
  assert.throws(() => viewsRow.createAnalogViews({ viewsDir: "relative/views" }), /absolute path/);
});

type EventsService = {
  notePage(url: unknown): void;
  pageOpened(url: unknown): boolean;
  readView(id: string): Promise<{ kind: string }>;
  [key: string]: unknown;
};
async function mountedEvents(t: { after(fn: () => Promise<unknown>): unknown }) {
  const viewsDir = join(await mkdtemp(join(tmpdir(), "analog-events-rows-")), "views");
  t.after(() => rm(join(viewsDir, ".."), { recursive: true, force: true }));
  const market = fakeMarket({ EVT: { bars: EVENT }, SPY: { bars: EVENT_MARKET } });
  const service = viewsRow.createAnalogViews({ viewsDir, ask: market.ask, now: () => new Date("2020-06-22T20:00:00Z") }) as EventsService;
  const run = (args: unknown) => eventsRow.runAnalogEvents(service, args);
  const schema = dshParamsToJsonSchema(eventsRow.EVENTS_PARAMETERS) as any;
  return { viewsDir, service, run, schema };
}
const EVENT_IN = { symbol: "EVT", label: "CEO out", group: "hired", date: "2020-04-10", timing: "pre", source: "https://example.com/a", verified: true };

test("the service holds the event scan, the page record and the store, and no chart scan", async (t) => {
  const { service } = await mountedEvents(t);
  assert.deepEqual(Object.keys(service).sort(), ["notePage", "pageOpened", "readView", "scanEvents", "writeView"]);
});

test("analog_events answers a digest and the id of a stored view", async (t) => {
  const { viewsDir, service, run, schema } = await mountedEvents(t);
  assert.deepEqual(Object.keys(schema.properties), ["title", "events", "query", "base", "horizons", "benchmark"]); assert.deepEqual(schema.required, ["title", "events"]);
  service.notePage("https://example.com/a");
  const answer = JSON.parse(await run({ title: "CEO scandals", events: [EVENT_IN] }));
  assert.equal(answer.ok, true); assert.match(answer.view, VIEW_ID_RE);
  assert.ok(answer.digest.includes(`view ${answer.view}`), answer.digest);
  assert.ok(answer.digest.includes("1 verified, 0 unverified"), answer.digest);
  assert.deepEqual(await readdir(viewsDir), [`${answer.view}.json`]);
  assert.equal((await service.readView(answer.view)).kind, "events");
  assert.ok(!answer.digest.includes("from day 0's close"), answer.digest);
  const closed = JSON.parse(await run({ title: "CEO scandals", events: [EVENT_IN], base: "day0_close" }));
  assert.ok(closed.digest.includes("from day 0's close"), closed.digest);
  await assert.rejects(run({ title: "CEO scandals", events: [] }), code("INVALID_EVENTS"));
  assert.equal(service.pageOpened("http://www.example.com/a/"), true);
  assert.equal(service.pageOpened("https://example.com/b"), false);
});

test("the events schema says what each timing means and requires a query's anchors", async (t) => {
  const { schema } = await mountedEvents(t);
  assert.deepEqual(schema.properties.query.required, ["symbol", "anchors"]);
  for (const timing of [schema.properties.events.items.properties.timing, schema.properties.query.properties.anchors.items.properties.timing]) {
    for (const word of ["09:30", "16:00", "weekend or a market holiday", "New York"]) assert.ok(timing.description.includes(word), `${word}: ${timing.description}`);
  }
});

test("the events schema names the base, the horizons, the benchmark and each case's price fields", async (t) => {
  const { schema } = await mountedEvents(t);
  assert.equal(schema.properties.base.type, "string"); assert.deepEqual(schema.properties.base.enum, BASES);
  assert.equal(schema.properties.horizons.type, "array"); assert.equal(schema.properties.horizons.items.type, "integer");
  assert.equal(schema.properties.benchmark.type, "string");
  for (const item of [schema.properties.events.items, schema.properties.query.properties.anchors.items]) {
    const props = item.properties;
    for (const key of ["price", "stated_open", "splits", "splits_source"]) assert.ok(key in props, key);
    assert.equal(props.price.type, "number"); assert.equal(props.stated_open.type, "number"); assert.equal(props.splits_source.type, "string");
    assert.equal(props.splits.type, "array"); assert.equal(props.splits.items.additionalProperties, false);
    assert.deepEqual(Object.keys(props.splits.items.properties), ["date", "new", "old"]);
    assert.deepEqual([props.splits.items.properties.new.type, props.splits.items.properties.old.type], ["integer", "integer"]);
    assert.ok(!(item.required ?? []).includes("price"), "price stays optional");
  }
});

test("the events description says what the tool is and is not", () => {
  for (const word of ["Past events like this one, measured.", "role_source_reader", "analog-guide", "never verified", "a listing has no close before it", "default SPY", "quote its numbers from the digest", "labelled as your own", "never evidence for a trade"]) assert.ok(eventsRow.EVENTS_DESCRIPTION.includes(word), word);
  assert.ok(!eventsRow.EVENTS_DESCRIPTION.includes("quote numbers from the digest only"));
});
