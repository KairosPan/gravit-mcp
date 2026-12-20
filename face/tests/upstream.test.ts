/** src/upstream.ts: the face's one set of cached reads of the Market and the Account, as the MCP server and the desk use
 * them. A stub server on loopback stands in for both; nothing reaches a real service. */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import { createUpstream } from "../src/upstream.ts";

const servers: Server[] = [];
after(() => { for (const s of servers) s.close(); });

async function stub(): Promise<{ url: string; asked: string[] }> {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(req.url ?? "");
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, path: req.url }));
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}

describe("createUpstream", () => {
  it("reads each service at its own path, and within a read's TTL asks once", async () => {
    const market = await stub();
    const account = await stub();
    let now = 1_000;
    const up = createUpstream({ marketUrl: market.url, accountUrl: account.url, now: () => now });
    await up.explore("q=NVDA");
    await up.explore("q=NVDA");
    await up.quotes("pairs=china%7C600519");
    await up.candles("venue=nasdaq&symbol=NVDA");
    assert.deepEqual(market.asked, ["/api/explore?q=NVDA", "/api/quotes?pairs=china%7C600519", "/api/candles?venue=nasdaq&symbol=NVDA"]);
    now += 60_000;
    await up.explore("q=NVDA");
    assert.equal(market.asked.length, 4, "past the TTL it asks again");
    await up.identity("");
    await up.holdings("paper=1");
    await up.account.read();
    assert.deepEqual(account.asked, ["/api/account/identity", "/api/account/holdings?paper=1", "/api/account"]);
  });

  it("a service that is not running is unreachable, never a throw", async () => {
    const up = createUpstream({ marketUrl: "http://127.0.0.1:9", accountUrl: "http://127.0.0.1:9" });
    const m = await up.explore("q=NVDA");
    const a = await up.account.read();
    assert.ok("unreachable" in m && "unreachable" in a);
  });
});
