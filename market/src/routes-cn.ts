/** 问财 AND THE AKSHARE SIDECAR on the market. The AKShare route bodies are account/src/portfolio/server.ts's at cb4930c4, moved verbatim
 * (account split, plan A1), reading the core's `akshare`; 问财 reads the core's `cn.wencai`. Each answers its own refusal word and status.
 *
 *   POST /api/cn/wencai {question, type?, limit?}   one 问财 question through iFinD (live/cn-wencai.ts): a table, or a refusal word · x-cn-wencai
 *   GET  /api/akshare/tools        the sidecar's tools (live/akshare.ts)
 *   POST /api/akshare/call {tool, arguments?}   one tool's answer, unchanged; a caller that goes away aborts the ask */
import type express from "express";
import { isRefusal } from "./core/errors.ts";
import type { AkshareWord } from "./live/akshare.ts";
import type { WencaiWord } from "./live/cn-wencai.ts";
import type { MarketCore } from "./core.ts";

const WENCAI_STATUS = { "bad-question": 400, "bad-type": 400, off: 503, unconfigured: 503, budget: 429, credential: 502, timeout: 504, "too-large": 502, unreachable: 502, upstream: 502 } as const satisfies Record<WencaiWord, number>;

const AKSHARE_STATUS = { off: 503, "unknown-tool": 400, "bad-arguments": 400, unavailable: 503, timeout: 504, "too-large": 502 } as const satisfies Record<AkshareWord, number>;

/** A route that throws: a refusal thrown is answered as the refusal it is; anything else is answered with one fixed sentence, and what it
 * said goes to this process's log — no exception's words, paths or hosts reach a caller */
export const wrap = (fn: (req: express.Request, res: express.Response) => Promise<void> | void) => (req: express.Request, res: express.Response) => {
  Promise.resolve(fn(req, res)).catch((err: unknown) => {
    if (res.headersSent) return;
    if (isRefusal(err)) return void res.status(409).json({ ok: false, refusal: err });
    console.error(`${req.method} ${req.path}: ${String((err as Error)?.stack ?? (err as Error)?.message ?? err).slice(0, 600)}`);
    res.status(500).json({ ok: false, error: "The market hit an error answering this; it was recorded." });
  });
};

export function mountCn(app: express.Express, core: MarketCore): void {
  // 问财: one question, answered as a table. The client validates; the route hands it the body when that is a JSON object, else {}
  app.post("/api/cn/wencai", wrap(async (req, res) => {
    const refuse = (word: WencaiWord, message: string, detail?: unknown) => void res.status(WENCAI_STATUS[word]).set("x-cn-wencai", "refused").json({ ok: false, wencai: word, message, ...(detail ? { detail } : {}) });
    const body = req.body as unknown;
    const asked = typeof body === "object" && body !== null && !Array.isArray(body) ? body : {};
    if (!core.cn?.wencai) return refuse("off", "this market runs no 问财");
    const a = await core.cn.wencai.ask(asked);
    if (a.kind === "refused") return refuse(a.word, a.message, a.detail);
    res.status(200).set("x-cn-wencai", "upstream").json(a.body);
  }));

  // The AKShare sidecar: two reads, behind the fence, nothing written. The child's answer comes back unchanged; a refusal is the route's own
  // word and status
  const akshareRefuse = (res: express.Response, word: AkshareWord, message: string) => void res.status(AKSHARE_STATUS[word]).json({ ok: false, akshare: word, message });
  /** aborted when the caller goes away before the answer is sent */
  const callerGone = (res: express.Response) => {
    const c = new AbortController();
    res.on("close", () => { if (!res.writableFinished) c.abort(); });
    return c.signal;
  };
  app.get("/api/akshare/tools", wrap(async (_req, res) => {
    if (!core.akshare) return akshareRefuse(res, "off", "this market runs no AKShare sidecar");
    const a = await core.akshare.tools(callerGone(res));
    if (a.kind === "refused") return akshareRefuse(res, a.word, a.message);
    res.json({ ok: true, tools: a.value });
  }));
  app.post("/api/akshare/call", wrap(async (req, res) => {
    const body = req.body as { tool?: unknown; arguments?: unknown } | undefined;
    if (typeof body?.tool !== "string") return akshareRefuse(res, "bad-arguments", "the body is {tool: string, arguments?: object}");
    if (!core.akshare) return akshareRefuse(res, "off", "this market runs no AKShare sidecar");
    const a = await core.akshare.call(body.tool, body.arguments, callerGone(res));
    if (a.kind === "refused") return akshareRefuse(res, a.word, a.message);
    res.json({ ok: true, tool: body.tool, isError: a.value.isError, content: a.value.content });
  }));
}
