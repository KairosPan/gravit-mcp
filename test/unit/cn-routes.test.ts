// The market's /api/cn/ routes: 问财 alone. The relay (GET /api/cn/relay) and iFinD's raw query (POST /api/cn/ifind) went with the
// feature that asked them; each now answers as any unknown /api/ path does, and the iFinD client behind them is never asked
import { describe, expect, it } from "vitest";
import type { CnIfind } from "../../src/live/cn-ifind.ts";
import type { CnWencai, WencaiOk } from "../../src/live/cn-wencai.ts";
import { createMarketCore } from "../../src/core.ts";
import { mountCn } from "../../src/routes-cn.ts";
import { startMarketServer } from "../../src/server.ts";

const OK: WencaiOk = { ok: true, question: "q", type: "stock", asOf: "2026-11-19T00:00:00.000Z", columns: ["code"], rows: [["600519"]], rowCount: 1, returned: 1, truncated: false, budget: { used: 1, cap: 100, resetsAt: null } };

/** the market's server over a core holding a configured iFinD that counts its asks and a 问财 that answers OK, the routes mounted as the main mounts them */
function startCnServer() {
  const seen = { picks: [] as string[], wencai: [] as unknown[] };
  const ifind: CnIfind = {
    configured: () => true,
    async pick(q) { seen.picks.push(q); return { answer: { kind: "upstream", status: 200, contentType: "application/json", bytes: new TextEncoder().encode("{}") }, asked: 1 }; },
  };
  const wencai: CnWencai = { async ask(req) { seen.wencai.push(req); return { kind: "ok", body: OK }; }, budget: () => OK.budget, enabled: () => true };
  const core = createMarketCore({ cn: { ifind, wencai } });
  return startMarketServer({ port: 0, mount: (app) => { mountCn(app, core); }, close: () => core.close() }).then((srv) => ({ srv, seen }));
}

describe("the retired /api/cn/ routes", () => {
  it("GET /api/cn/relay and POST /api/cn/ifind answer 404, and nothing upstream is asked", async () => {
    const { srv, seen } = await startCnServer();
    try {
      const relay = await fetch(`${srv.url}/api/cn/relay?url=${encodeURIComponent("https://qt.gtimg.cn/q=sh600519")}`);
      expect(relay.status).toBe(404);
      expect(relay.headers.get("x-cn-relay")).toBeNull();
      const ifind = await fetch(`${srv.url}/api/cn/ifind`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: "A股 2026年10月30日涨跌幅 成交额 主力资金流向 所属概念" }) });
      expect(ifind.status).toBe(404);
      expect(ifind.headers.get("x-cn-ifind")).toBeNull();
      expect(seen.picks).toEqual([]);
      expect(seen.wencai).toEqual([]);
    } finally { await srv.close(); }
  });

  it("POST /api/cn/wencai still answers", async () => {
    const { srv, seen } = await startCnServer();
    try {
      const r = await fetch(`${srv.url}/api/cn/wencai`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "q", type: "stock", limit: 5 }) });
      expect(r.status).toBe(200);
      expect(r.headers.get("x-cn-wencai")).toBe("upstream");
      expect(await r.json()).toEqual(OK);
      expect(seen.wencai).toEqual([{ question: "q", type: "stock", limit: 5 }]);
    } finally { await srv.close(); }
  });
});
