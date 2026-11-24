// face/tests/route-recorder.ts
/** Drive registered routes offline: a `RouteRegistrar` that records what a
 * module registers, plus one `call` that plays a request through a route's
 * handler and hands back what the handler wrote. Same fakes the older route
 * tests build inline (`fakeRes` / `postReq` in bots.test.ts, channels.test.ts)
 * with the registrar folded in, so a route test needs one object. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { WebRoute } from "@deepseek-ai/dsh-host-webserver";

export interface RouteCall {
  method?: string;
  /** The request body, JSON-encoded for you; sets `content-type: application/json`. */
  json?: unknown;
  /** A raw body, when the test wants junk or another content type. */
  body?: string;
  /** `Host`, defaulting to the face's own loopback address. */
  host?: string;
  headers?: Record<string, string>;
}

export interface RouteRecorder {
  register(route: WebRoute): void;
  /** The paths registered, in registration order. */
  paths(): string[];
  /** Play one request; returns `JSON.stringify({ status, body })`, the body parsed when it is JSON. */
  call(path: string, options?: RouteCall): Promise<string>;
  /** Play one request; returns the status, the headers the handler wrote and the body's bytes untouched. */
  raw(path: string, options?: RouteCall): Promise<{ status: number; headers: Record<string, string>; bytes: Buffer }>;
}

export function recorder(): RouteRecorder {
  const routes: WebRoute[] = [];
  /** The webserver's rule: an exact path first, else the longest prefix the path equals or continues with `/`. */
  const find = (bare: string): WebRoute | undefined => {
    const exact = routes.find((r) => r.kind === "exact" && r.path === bare);
    if (exact !== undefined) return exact;
    let best: WebRoute | undefined;
    for (const r of routes) {
      if (r.kind !== "prefix") continue;
      if (bare !== r.path && !bare.startsWith(`${r.path}/`)) continue;
      if (best === undefined || r.path.length > best.path.length) best = r;
    }
    return best;
  };
  const play = async (path: string, options: RouteCall = {}): Promise<{ status: number; headers: Record<string, string>; bytes: Buffer }> => {
    /* a query string is the request's, not the route's: matched without it, handed over as `req.url` */
    const bare = path.split("?")[0];
    const route = find(bare);
    if (route === undefined) throw new Error(`no route is registered at ${path}`);
    const body = options.json === undefined ? options.body : JSON.stringify(options.json);
    const headers: Record<string, string> = {
      host: options.host ?? "127.0.0.1:3090",
      ...(options.json === undefined ? {} : { "content-type": "application/json" }),
      ...options.headers,
    };
    const method = options.method ?? "GET";
    const req = (body === undefined
      ? { headers, method, url: path }
      : Object.assign(Readable.from([Buffer.from(body)]), { headers, method, url: path })) as unknown as IncomingMessage;
    const out = { status: 0, headers: {} as Record<string, string>, bytes: Buffer.alloc(0) };
    const res = {
      writeHead(status: number, written?: Record<string, string>) {
        out.status = status;
        out.headers = { ...written };
        return res;
      },
      end(chunk?: string | Uint8Array) {
        out.bytes = chunk === undefined ? Buffer.alloc(0) : Buffer.from(chunk);
        return res;
      },
    };
    await route.handler(req, res as unknown as ServerResponse);
    return out;
  };
  return {
    register(route: WebRoute): void { routes.push(route); },
    paths(): string[] { return routes.map((route) => route.path); },
    raw: play,
    async call(path: string, options: RouteCall = {}): Promise<string> {
      const out = await play(path, options);
      const text = out.bytes.toString("utf8");
      let parsed: unknown = text;
      try { parsed = JSON.parse(text); } catch { /* not JSON: hand back the bytes */ }
      return JSON.stringify({ status: out.status, body: parsed });
    },
  };
}
