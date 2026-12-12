import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, realpath, stat, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { WebRoute } from "@deepseek-ai/dsh-host-webserver";
import {
  listChannelDirs, listSessionHeads, mergeSessionHeads, presetHintsOf, reconcileChannels, registerChannelRoutes, WORKBENCH,
} from "../src/channels.ts";
import { recorder } from "./route-recorder.ts";

/** A throwaway workbench root: strategies/{_template, alpha, 市场情绪,
 * .hidden, __pycache__} plus a stray FILE that must never list. */
export async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "face-channels-"));
  for (const name of ["_template", "alpha", "市场情绪", ".hidden", "__pycache__"]) {
    await mkdir(join(root, "strategies", name), { recursive: true });
  }
  await writeFile(join(root, "strategies", "loose.txt"), "not a channel");
  await writeFile(join(root, "strategies", "alpha", "status.yaml"), "status: researching  # comment\n");
  return root;
}

test("listChannelDirs: repo root first, then strategies; template, dotted, __ and files excluded", async () => {
  const root = await makeRoot();
  const dirs = await listChannelDirs(root);
  assert.deepEqual(dirs.map((d) => d.name), ["workbench", "alpha", "市场情绪"]);
  assert.equal(dirs[0].isRoot, true);
  assert.equal(dirs[0].dir, root);
  assert.equal(dirs[1].isRoot, false);
  assert.equal(dirs[1].dir, join(root, "strategies", "alpha"));
});

test("listChannelDirs: a missing strategies/ still yields the workbench", async () => {
  const root = await mkdtemp(join(tmpdir(), "face-empty-"));
  assert.deepEqual((await listChannelDirs(root)).map((d) => d.name), ["workbench"]);
});

test("listChannelDirs: strategies as a file (not directory) throws ENOTDIR", async () => {
  const root = await mkdtemp(join(tmpdir(), "face-enotdir-"));
  await writeFile(join(root, "strategies"), "not a directory");
  await assert.rejects(
    () => listChannelDirs(root),
    (err: NodeJS.ErrnoException) => err.code === "ENOTDIR",
  );
});

/** A registry standing in for ctx.workspaceRegistry: the same path
 * canonicalization (via `fs.realpath`) and the same rejection of a
 * nonexistent/non-directory path that the real `create` has, the same
 * create idempotence, the same membership early-out on `attachSession`, and
 * a `status()` that genuinely checks the directory rather than being told
 * what to answer. `attachSession` additionally rejects any session id named
 * in `rejectSessionIds`, standing in for the real header-cwd-mismatch
 * rejection. `setTitle` is here because the real entity has it
 * (`dsh-workspace/lib/types/types.d.ts:49`)
 * and `/api/workspace.rename` is how the operator reaches it - a fake without
 * it could not tell "the reconcile does not rename" from "nothing can rename".
 * Exported because Task 7 reuses it. */
export function fakeRegistry(opts: { rejectSessionIds?: readonly string[] } = {}): { registry: any; attaches: string[] } {
  const rejectSessionIds = new Set(opts.rejectSessionIds ?? []);
  const byRealPath = new Map<string, any>();
  const attaches: string[] = [];
  let next = 0;
  const registry = {
    archivedSessionIds: [] as string[],
    list: () => [...byRealPath.values()],
    async create(path: string, title?: string) {
      // The real registry canonicalizes via fs.realpath and rejects a
      // nonexistent or non-directory path outright (it throws before ever
      // recording anything) - mirror both, so a reconcile racing a deleted
      // directory, or leaning on the raw `join()` spelling instead of the
      // canonical one, can't pass by accident here and only fail for real.
      const real = await realpath(path);
      if (!(await stat(real)).isDirectory()) throw new Error(`not a directory: ${path}`);
      const had = byRealPath.get(real);
      if (had !== undefined) return had; // idempotent; title unchanged
      const ws = {
        id: `ws-${++next}`,
        path: real,
        title: title ?? real.split("/").pop(),
        sessionIds: [] as string[],
        async setTitle(next: string) {
          ws.title = next;
        },
        async attachSession(sessionId: string) {
          if (ws.sessionIds.includes(sessionId)) return; // membership early-out
          if (rejectSessionIds.has(sessionId)) {
            throw new Error(`cwd mismatch: ${sessionId} does not belong to ${ws.path}`);
          }
          attaches.push(`${ws.id}:${sessionId}`);
          ws.sessionIds.push(sessionId);
        },
        async status() {
          // A workspace's directory can vanish after it was created; report
          // that instead of throwing, same as the real registry.
          try {
            return (await stat(ws.path)).isDirectory() ? "ok" as const : "missing-dir" as const;
          } catch {
            return "missing-dir" as const;
          }
        },
      };
      byRealPath.set(real, ws);
      return ws;
    },
  };
  return { registry, attaches };
}

test("the reconcile adopts the workbench alone and never a strategy folder", async () => {
  const root = await makeRoot();
  const { registry: base, attaches } = fakeRegistry();
  const created: string[] = [];
  const registry = { ...base, create: async (path: string) => { created.push(path); return base.create(path); } };
  const sessions = [
    { sessionId: "session-a", cwd: root },
    { sessionId: "session-b", cwd: join(root, "strategies", "alpha") },
    { sessionId: "session-c", cwd: "/Users/pan/Desktop/trend-dragon" },
  ];
  const first = await reconcileChannels({ registry, root, sessions });

  assert.deepEqual(created, [root], "registry.create called once, with the root");
  assert.deepEqual(first.channels.map((c) => c.name), [WORKBENCH]);
  assert.equal("status" in first.channels[0], false, "a row carries no status");
  assert.deepEqual(first.ungrouped.map((s) => s.sessionId), ["session-b", "session-c"], "a strategy's session and a foreign one are counted, never dropped");
  assert.equal(attaches.length, 1, "session-a to the workbench");

  const second = await reconcileChannels({ registry, root, sessions });
  assert.equal(attaches.length, 1, "a repeat listing attaches nothing new");
  assert.deepEqual(second.channels.map((c) => c.workspaceId), first.channels.map((c) => c.workspaceId), "ids are stable");
});

test("a registered workspace under strategies/ is left out of the rows; its sessions are ungrouped", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  /* the records dsh's registry kept from when every strategy folder was a channel, one by a linked spelling of the root */
  const alpha = await registry.create(join(root, "strategies", "alpha"));
  await alpha.attachSession("session-old");
  const linkedRoot = await mkdtemp(join(tmpdir(), "face-linked-root-"));
  await rm(linkedRoot, { recursive: true });
  await symlink(root, linkedRoot);
  const viaLink = { ...(await registry.create(join(linkedRoot, "strategies", "市场情绪"))), path: join(linkedRoot, "strategies", "市场情绪") };
  const elsewhere = await mkdtemp(join(tmpdir(), "face-elsewhere-"));
  const other = await registry.create(elsewhere);
  const listed = registry.list;
  registry.list = () => [...listed().filter((ws: { path: string }) => !ws.path.endsWith("市场情绪")), viaLink];
  const sessions = [{ sessionId: "session-old", cwd: join(root, "strategies", "alpha") }, { sessionId: "session-new", cwd: join(root, "strategies", "alpha") }];

  const out = await reconcileChannels({ registry, root: linkedRoot, sessions });
  assert.deepEqual(out.channels.map((c) => c.workspaceId).sort(), [out.channels.find((c) => c.isRoot)!.workspaceId, other.id].sort(),
    "the workbench and a workspace outside strategies/; none under it, as written or by real path");
  assert.deepEqual(out.ungrouped.map((s) => s.sessionId), ["session-old", "session-new"]);
  assert.deepEqual(alpha.sessionIds, ["session-old"], "the old record stays in the registry, untouched");
  assert.equal(registry.list().length, 4, "nothing removed from the registry");
});

test("reconcileChannels leaves the display title to the registry, so the repo root keeps the basename default", async () => {
  const root = await mkdtemp(join(tmpdir(), "face-title-"));
  const { registry } = fakeRegistry();

  const out = await reconcileChannels({ registry, root, sessions: [] });
  const workbench = out.channels.find((c) => c.isRoot)!;

  assert.equal(workbench.name, WORKBENCH, "the directory-side identity is still the code's");
  assert.equal(
    workbench.title,
    (await realpath(root)).split("/").pop(),
    "the display title is the registry's own basename default - the face passes no title, because a title it passed would be honored on a first listing and silently dropped on every one after",
  );
});

test("reconcileChannels never overwrites a title the operator renamed", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  const first = await reconcileChannels({ registry, root, sessions: [] });
  const workbench = first.channels.find((c) => c.isRoot)!;

  // exactly what `/api/workspace.rename` does: Workspace.setTitle
  await registry.list().find((ws: { id: string }) => ws.id === workbench.workspaceId)!.setTitle("动量");

  const second = await reconcileChannels({ registry, root, sessions: [] });
  const renamed = second.channels.find((c) => c.isRoot)!;
  assert.equal(renamed.title, "动量", "a listing is a read of the title, never a write");
  assert.equal(renamed.name, WORKBENCH, "and the rename never touched the directory-side name");
});

test("reconcileChannels reports a missing directory instead of deleting it", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  // A missing-dir workspace arises only by deleting a directory AFTER a
  // successful create - the real registry rejects `create` on a directory
  // that never existed, so that is the only honest way to set this up.
  const vanishedDir = await mkdtemp(join(tmpdir(), "face-vanished-"));
  await registry.create(vanishedDir);
  await rm(vanishedDir, { recursive: true, force: true });

  const out = await reconcileChannels({ registry, root, sessions: [] });
  const gone = out.channels.find((c) => !c.isRoot);
  assert.equal(gone?.missingDir, true, "a registered workspace whose directory is gone still lists, greyed");
});

test("reconcileChannels attaches only sessions whose cwd IS the channel directory", async () => {
  const root = await makeRoot();
  const { registry, attaches } = fakeRegistry();
  await reconcileChannels({
    registry, root,
    sessions: [{ sessionId: "session-deep", cwd: join(root, "notes") }],
  });
  assert.deepEqual(attaches, [], "a subdirectory is not the channel; the host would reject the attach anyway");
});

test("reconcileChannels: a session the host refuses to attach falls into ungrouped, not vanishes", async () => {
  const root = await makeRoot();
  const { registry, attaches } = fakeRegistry({ rejectSessionIds: ["session-bad"] });
  const sessions = [{ sessionId: "session-bad", cwd: root }];

  const out = await reconcileChannels({ registry, root, sessions });
  assert.deepEqual(attaches, [], "the host's rejection is not forced through");
  assert.deepEqual(
    out.ungrouped.map((s) => s.sessionId),
    ["session-bad"],
    "a session the host refuses to attach is reported, never silently dropped (Rule 5)",
  );
});

/* ---------- C1: the reconcile must see persisted history, not only live
 * sessions (main.ts's `listSessions` now feeds it `mergeSessionHeads`) ---------- */

test("mergeSessionHeads: a persisted-only session is kept, and a live entry wins over a stale persisted one", () => {
  const persisted = [
    { sessionId: "persisted-only", cwd: "/repo/strategies/alpha" },
    { sessionId: "both", cwd: "/stale/cwd" },
  ];
  const live = [{ sessionId: "both", cwd: "/fresh/cwd" }];
  assert.deepEqual(mergeSessionHeads(persisted, live), [
    { sessionId: "persisted-only", cwd: "/repo/strategies/alpha" },
    { sessionId: "both", cwd: "/fresh/cwd" },
  ], "the persisted-only session survives, and the live cwd wins for the shared id");
});

test("listSessionHeads: a durable-read failure degrades to live-only, and is reported not swallowed", async () => {
  const boom = new Error("corrupt header frame");
  const seen: unknown[] = [];
  const heads = await listSessionHeads(
    () => Promise.reject(boom),
    () => [{ sessionId: "live-1", cwd: "/repo" }],
    (err) => seen.push(err),
  );
  // Grouping is INCOMPLETE, never absent: the live sessions still bucket.
  assert.deepEqual(heads, [{ sessionId: "live-1", cwd: "/repo" }]);
  // Rule 5: the failure is surfaced, not eaten.
  assert.deepEqual(seen, [boom]);
});

test("listSessionHeads: the durable listing is unioned in when it works, and nothing is reported", async () => {
  const seen: unknown[] = [];
  const heads = await listSessionHeads(
    () => Promise.resolve([{ sessionId: "old-1", cwd: "/repo/a" }]),
    () => [{ sessionId: "live-1", cwd: "/repo/b" }],
    (err) => seen.push(err),
  );
  assert.deepEqual(heads.map((h) => h.sessionId), ["old-1", "live-1"]);
  assert.equal(seen.length, 0);
});

test("mergeSessionHeads: neither list is favoured for ORDER, only live wins on a shared id", () => {
  assert.deepEqual(mergeSessionHeads([], []), []);
  assert.deepEqual(
    mergeSessionHeads([{ sessionId: "a", cwd: "/x" }], []),
    [{ sessionId: "a", cwd: "/x" }],
    "persisted alone still surfaces",
  );
  assert.deepEqual(
    mergeSessionHeads([], [{ sessionId: "a", cwd: "/x" }]),
    [{ sessionId: "a", cwd: "/x" }],
    "live alone still surfaces",
  );
});

test("reconcileChannels attaches a session that ONLY the persisted listing reports - exactly what main.ts now feeds it", async () => {
  const root = await makeRoot();
  const { registry, attaches } = fakeRegistry();
  // Mirrors main.ts's real wiring: sessionPersistence.list() (durable
  // history) merged with sessions.list() (live only) via mergeSessionHeads.
  // Nothing is live here - the session is on disk only, which is exactly
  // the C1 gap: feeding the reconcile from `sessions.list()` alone would
  // report zero sessions and never attach it.
  const persistedOnly = mergeSessionHeads(
    [{ sessionId: "session-from-disk", cwd: root }],
    [],
  );
  const out = await reconcileChannels({ registry, root, sessions: persistedOnly });
  const workbench = out.channels.find((c) => c.isRoot)!;
  assert.deepEqual(attaches, [`${workbench.workspaceId}:session-from-disk`], "a persisted-only session is attached");
  assert.deepEqual(out.ungrouped, [], "it is not left ungrouped just because it was never live");
});

/* ---------- the routes (Task 7) ---------- */

function fakeRes(): { out: { status: number; body: string }; res: ServerResponse } {
  const out = { status: 0, body: "" };
  const res = {
    writeHead(status: number) { out.status = status; return res; },
    end(body?: string | Buffer) { out.body = String(body ?? ""); return res; },
  };
  return { out, res: res as unknown as ServerResponse };
}

function getReq(host?: string): IncomingMessage {
  return { headers: host === undefined ? {} : { host }, method: "GET" } as unknown as IncomingMessage;
}

function postReq(body: string, host = "127.0.0.1:3090"): IncomingMessage {
  const req = Readable.from([Buffer.from(body)]) as unknown as IncomingMessage;
  (req as { headers: unknown }).headers = { host, "content-type": "application/json" };
  (req as { method: string }).method = "POST";
  return req;
}

async function routesFor(root: string): Promise<Map<string, WebRoute>> {
  const { registry } = fakeRegistry();
  const routes: WebRoute[] = [];
  registerChannelRoutes({ register: (route) => routes.push(route) }, {
    registry, root,
    listSessions: async () => [],
  });
  return new Map(routes.map((r) => [r.path, r]));
}

test("routes: exactly one path, and it refuses a forged Host FIRST", async () => {
  const routes = await routesFor(await makeRoot());
  assert.deepEqual([...routes.keys()], ["/data/channels.json"]);
  for (const [path, route] of routes) {
    const forged = fakeRes();
    await route.handler(postReq('{"name":"x"}', "evil.example.com"), forged.res);
    assert.equal(forged.out.status, 403, path);
    assert.equal(forged.out.body, '{"ok":false,"error":"forbidden"}', `${path} echoes nothing`);
  }
});

/** The retired overview's path, spelled in parts so a search of the tree for it finds no reader. */
const OVERVIEW = ["", "data", "channels", "overview"].join("/");

test("POST of the channel overview is not mounted", async () => {
  const rec = recorder();
  registerChannelRoutes(rec, { registry: fakeRegistry().registry, root: await makeRoot(), listSessions: async () => [] });
  assert.deepEqual(rec.paths(), ["/data/channels.json"]);
  await assert.rejects(rec.call(OVERVIEW, { method: "POST", json: { workspaceId: "ws-1" } }), /no route is registered/);
});

test("routes: the listing carries channels, the ungrouped count, the archive set, and (empty) preset hints", async () => {
  const routes = await routesFor(await makeRoot());
  const ok = fakeRes();
  await routes.get("/data/channels.json")!.handler(getReq("127.0.0.1:3090"), ok.res);
  assert.equal(ok.out.status, 200);
  const payload = JSON.parse(ok.out.body) as { ok: boolean; channels: { name: string }[]; ungrouped: unknown[]; archived: unknown[]; presets: unknown };
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.channels.map((c) => c.name), ["workbench"]);
  assert.deepEqual(payload.ungrouped, []);
  assert.deepEqual(payload.archived, []);
  assert.deepEqual(payload.presets, {}, "present even when no session names a preset");
});

/* ---------- the preset hints (dsh 0.2: the list summary lost `agentPreset`) ---------- */

test("presetHintsOf: every head that names a preset, by session id; blank and absent are left out", () => {
  assert.deepEqual(presetHintsOf([
    { sessionId: "room", cwd: "/c", agentPreset: "gravit" },
    { sessionId: "m1", cwd: "/c", agentPreset: "buffett" },
    { sessionId: "plain", cwd: "/c" },
    { sessionId: "blank", cwd: "/c", agentPreset: "" },
  ]), { room: "gravit", m1: "buffett" });
  assert.deepEqual(presetHintsOf([]), {});
});

test("presetHintsOf: a session id is a plain key, never the object's prototype", () => {
  const hints = presetHintsOf([{ sessionId: "__proto__", agentPreset: "buffett" }]);
  assert.equal(Object.getPrototypeOf(hints), Object.prototype);
  assert.equal(Object.hasOwn(hints, "__proto__"), true);
  assert.equal(JSON.parse(JSON.stringify(hints)).__proto__, "buffett");
});

test("routes: the listing's presets come from the same merged heads the reconcile ran on - live winning over persisted", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  const routes: WebRoute[] = [];
  registerChannelRoutes({ register: (route) => routes.push(route) }, {
    registry, root,
    // The shape main.ts feeds: persisted heads (from snapshot headers) merged with live ones.
    listSessions: () => listSessionHeads(
      async () => [
        { sessionId: "cold-bot", cwd: root, agentPreset: "buffett" },
        { sessionId: "re-pointed", cwd: root, agentPreset: "gravit" },
      ],
      () => [{ sessionId: "re-pointed", cwd: root, agentPreset: "speculator" }, { sessionId: "live-host", cwd: root }],
      () => { throw new Error("the durable listing did not fail here"); },
    ),
  });
  const out = fakeRes();
  await routes.find((r) => r.path === "/data/channels.json")!.handler(getReq("127.0.0.1:3090"), out.res);
  assert.equal(out.out.status, 200);
  const payload = JSON.parse(out.out.body) as { presets: Record<string, string>; channels: { isRoot: boolean; sessionIds: string[] }[] };
  assert.deepEqual(payload.presets, { "cold-bot": "buffett", "re-pointed": "speculator" });
  // The same read fed the reconcile: the cold bot session attached to the workbench.
  assert.deepEqual(payload.channels.find((c) => c.isRoot)!.sessionIds, ["cold-bot", "re-pointed", "live-host"]);
});

test("channels.json names each session's strategy from its cwd", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  const routes: WebRoute[] = [];
  registerChannelRoutes({ register: (route) => routes.push(route) }, {
    registry, root,
    listSessions: async () => [
      { sessionId: "id1", cwd: join(root, "strategies", "s1") },
      { sessionId: "deep", cwd: join(root, "strategies", "a", "b") },
      { sessionId: "home", cwd: root },
      { sessionId: "none" },
      { sessionId: "__proto__", cwd: join(root, "strategies", "s2") },
      { sessionId: "drill", cwd: join(root, "strategies", "room-drill") },
      { sessionId: "template", cwd: join(root, "strategies", "_template") },
      { sessionId: "mood", cwd: join(root, "strategies", "市场情绪") },
    ],
  });
  const out = fakeRes();
  await routes.find((r) => r.path === "/data/channels.json")!.handler(getReq("127.0.0.1:3090"), out.res);
  assert.equal(out.out.status, 200);
  const payload = JSON.parse(out.out.body) as { strategies: Record<string, string> };
  assert.equal(Object.getPrototypeOf(payload.strategies), Object.prototype);
  assert.equal(Object.hasOwn(payload.strategies, "__proto__"), true, "a session id is a plain key");
  const { ["__proto__"]: proto, ...rest } = payload.strategies;
  assert.equal(proto, "s2");
  assert.deepEqual(rest, { id1: "s1", drill: "room-drill" },
    "only a cwd that is exactly strategies/<name> with a strategy's name; the root, a deeper folder, no cwd, _template and 市场情绪 name none");
});

test("routes: a body that cannot be serialized answers one clean 500 with fixed text, never a head and then a throw", async () => {
  const root = await makeRoot();
  const { registry } = fakeRegistry();
  const routes: WebRoute[] = [];
  registerChannelRoutes({ register: (route) => routes.push(route) }, {
    registry, root,
    // a head no channel adopts rides the listing's `ungrouped` verbatim: a value JSON.stringify refuses
    listSessions: async () => [{ sessionId: "stray", cwd: "/nowhere", size: 1n }] as never,
  });
  const byPath = new Map(routes.map((r) => [r.path, r]));
  // a response that refuses a second head, as Node's does once the first is written
  const heads: number[] = [];
  let sent = "";
  const res = {
    writeHead(status: number) {
      if (heads.length > 0) throw Object.assign(new Error("Cannot write headers after they are sent"), { code: "ERR_HTTP_HEADERS_SENT" });
      heads.push(status);
      return res;
    },
    end(chunk?: string) { sent = String(chunk ?? ""); return res; },
  };
  await byPath.get("/data/channels.json")!.handler(getReq("127.0.0.1:3090"), res as unknown as ServerResponse);
  assert.deepEqual(heads, [500]);
  assert.deepEqual(JSON.parse(sent), { ok: false, error: "response could not be serialized" });
});

test("the channel roster routes are gone: none of the three POSTs is registered", async () => {
  const routes = await routesFor(await makeRoot());
  for (const path of ["/data/channels", "/data/channels/agents", "/data/channels/bots"]) {
    assert.equal(routes.has(path), false, `${path} answers the web server's own 404`);
  }
});
