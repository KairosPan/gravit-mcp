/** The new client on a real boot: the page gravit-face serves at `/`, its
 * modules under `/client`, and the host layer (js/host/live.js over the page's
 * own api.js + mapper.js) listing, opening and reading a session over the
 * real wire — the stage-1 wiring of spec 2026-10-19 end to end. The Desk
 * screen (desk-page plan 1, desk-feed plan 3): `GET /data/desk/feed` on the
 * booted face, and `#/desk` drawn from it - the switch and the Feed - with its
 * nav item current. And, over the
 * Account's own stand-in when its install is there (`npm ci` in account/), the
 * page's Account › Identity (plan B1b): the identity read through the face's
 * proxy, drawn as its three cards, and Connect Telegram's modules served.
 *
 * ONE BOOT PER PROCESS (smoke.test.ts header): `bootFace` sets
 * `process.env.DSH_HOME`, so this is its own file. The scratch home is a
 * `mkdtemp` directory, never `~/.dsh`, and the seat is disabled.
 * @module
 */
import "./helpers/no-market.ts";
import "./helpers/no-memory.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setupFaceProfile } from "../src/setup.ts";
import { bootFace } from "../src/boot.ts";
// allowJs (tsconfig): the browser modules are imported as they ship, untranspiled.
import { call, openMux } from "../client/js/wire/api.js";
import { mapFrame } from "../client/js/wire/mapper.js";
import { createStore } from "../client/js/store.js";
import { reducers } from "../client/js/reducers/index.js";
import { emptyState } from "../client/js/data/empty.js";
import { startLive } from "../client/js/host/live.js";
import { listConversations } from "../client/js/host/sessions.js";
import { makeBotsRoot } from "./bots-fixture.ts";
import { mountClient, signIn, remote } from "./remote.ts";
import { registerAccountProxy } from "../src/account-proxy.ts";
import { freePort, standinSkip, startStandin, stopStandin, type Standin } from "./helpers/standin.ts";
import { renderAccountScreen } from "../client/js/render/account.js";
import { renderConnectDrawer } from "../client/js/render/identity.js";
import { installDesk } from "../src/desk.ts";
import { parseHash } from "../client/js/router.js";
import { renderNav } from "../client/js/render/rail.js";
import { renderDeskScreen } from "../client/js/render/desk-page.js";
import { renderBox } from "../client/js/render/box.js";
import { pageTagOf } from "../client/js/host/page-tag.js";

const gated = process.env.FACE_SMOKE !== "1";

/** Poll until `check` returns something truthy; fail naming `what` after `ms`. */
async function waitFor<T>(what: string, check: () => T | undefined | false, ms = 10_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

type Conversation = { id: string; kind: string; title: string; loaded: boolean; live: boolean; messages: unknown[] };
type State = { conversations: Conversation[]; status: { connected: boolean; line: string }; channels: { name: string; isRoot: boolean }[] };

test("gravit client smoke: the page at /, its modules under /client, and the live layer listing and opening a session on a real host", {
  skip: gated && "set FACE_SMOKE=1", timeout: 90_000,
}, async () => {
  const home = mkdtempSync(join(tmpdir(), "face-gravit-client-"));
  setupFaceProfile(home);
  const patchPath = join(home, "profiles", "face", "cordis.patch.yml");
  const patch = readFileSync(patchPath, "utf8").replace(/^\[\][ \t]*$/m, "");
  // This smoke owns a scratch profile and must not start the operator's data server.
  writeFileSync(patchPath, `${patch}\n- id: mcp-account\n  disabled: true\n`);
  // the Account's stand-in (no network, its own temporary home), when its install is there: the Identity tab reads it through the proxy
  const standin: Standin | null = standinSkip() === false ? await startStandin(await freePort()) : null;
  const { ctx, dispose } = await bootFace({ profileName: "face", port: 0, dshHome: home, botsRoot: await makeBotsRoot() });
  const proxy = standin ? registerAccountProxy(ctx.webServer, { url: standin.url }) : null;

  const scope = globalThis as Record<string, unknown>;
  const realFetch = globalThis.fetch;
  const realSocket = globalThis.WebSocket;
  const realLocation = scope.location;
  let live: ReturnType<typeof startLive> | null = null;
  try {
    mountClient(ctx);
    const port = ctx.webServer.port;
    const base = `http://127.0.0.1:${port}`;
    const cookie = await signIn(ctx, base);

    // 1. the page and its modules, as a browser would fetch them
    const page = await realFetch(`${base}/`, { headers: { cookie } });
    assert.equal(page.status, 200);
    const body = await page.text();
    assert.match(body, /<title>gravit<\/title>/);
    assert.match(body, /src="\/client\/js\/app\.js"/);
    for (const [path, type] of [["/client/js/host/live.js", "text/javascript"], ["/client/js/wire/api.js", "text/javascript"], ["/client/js/host/markets.js", "text/javascript"], ["/client/js/host/explore-join.js", "text/javascript"], ["/client/js/wire/market-stream.js", "text/javascript"], ["/client/js/host/modules-view.js", "text/javascript"], ["/client/js/host/modules.js", "text/javascript"], ["/client/js/render/modules.js", "text/javascript"], ["/client/js/host/run-sheet-view.js", "text/javascript"], ["/client/js/host/run-sheet.js", "text/javascript"], ["/client/js/render/run-sheet.js", "text/javascript"], ["/client/js/host/identity.js", "text/javascript"], ["/client/js/host/sheet-identity.js", "text/javascript"], ["/client/js/render/identity.js", "text/javascript"], ["/client/css/app.css", "text/css"]] as const) {
      const res = await realFetch(base + path);
      assert.equal(res.status, 200, path);
      assert.match(res.headers.get("content-type") ?? "", new RegExp(type), path);
    }
    assert.equal((await realFetch(`${base}/client/chat.js`)).status, 404, "the old chat page is gone");
    assert.equal((await realFetch(`${base}/client/js/wire/market-quotes.js`)).status, 404, "the face's own quote wire is gone");
    for (const path of ["/market", "/account"]) assert.equal((await realFetch(base + path)).status, 404, `${path}: the old page is gone`);

    /* 2. the browser, as far as the modules can tell: same-origin relative
     * `fetch` with the cookie attached, and a WebSocket that sends it too. */
    scope.location = { protocol: "http:", host: `127.0.0.1:${port}` };
    globalThis.fetch = ((input: string | URL | Request, init: RequestInit = {}) =>
      realFetch(new URL(String(input), base), {
        ...init,
        headers: { ...(init.headers as Record<string, string> | undefined), cookie },
      })) as typeof fetch;
    globalThis.WebSocket = class extends realSocket {
      constructor(url: string | URL) {
        super(url, { headers: { cookie } } as unknown as string[]);
      }
    } as typeof WebSocket;

    // 3. a session to list, created the way the new-message screen creates one
    const created = await remote<{ sessionId: string }>(base, cookie, "session/create", { request: {} });
    assert.equal(typeof created.sessionId, "string");

    // 4. the live layer on the real wire: ready → the list → the conversation record
    const store = createStore({ initial: emptyState(), reducers });
    const timers = { after: (ms: number, fn: () => void) => setTimeout(fn, ms) };
    live = startLive({ store, openMux, call, mapFrame, getJson: (p: string) => fetch(p).then((r) => r.json()), timers });
    const state = () => store.get() as unknown as State;
    await waitFor("the list to carry the session", () => state().conversations.some((c) => c.id === created.sessionId));
    assert.equal(state().status.connected, true);
    const conv = state().conversations.find((c) => c.id === created.sessionId)!;
    assert.equal(conv.kind, "gravit");
    assert.equal(conv.title, "Untitled");
    // a bare bootFace mounts no /data route (main.ts does), so the index is unreachable here: the list still lands, with no channels
    assert.deepEqual(state().channels, [], "a missing channel index is tolerated, not fatal");

    // the same list through the pure reader, for the record
    const raw = await remote<{ items: unknown[] }>(base, cookie, "session/list", { _request: {} });
    const read = listConversations(raw.items, { presets: {}, bots: new Map(), channelOf: () => null, rooms: new Map(), lastSeen: {}, archived: new Set(), deleted: new Set() });
    assert.ok(read.some((c: { id: string }) => c.id === created.sessionId));

    // 5. opening it: a session just created is live (its agent is attached), so the read is a follow whose snapshot is the window;
    // a cold one would be paged instead (live.test.js pins both paths against a fake host)
    assert.equal(conv.live, true, "session/create attaches the agent, so the list reports it live");
    live.open(created.sessionId);
    const opened = await waitFor("the window", () => { const c = state().conversations.find((x) => x.id === created.sessionId); return c?.loaded ? c : undefined; });
    assert.ok(Array.isArray(opened.messages));
    assert.equal(state().status.line, "", "no complaint on the status line");

    /* 6. the Desk screen (desk-page plan 1, desk-feed plan 3): `installDesk` mounts `/data/desk/status` and `/data/desk/feed`
     * (a bare bootFace mounts no /data route); the Feed read answers on this fresh home, and `#/desk` draws the Desk nav item
     * current and the screen's switch - Feed and Routines - from the two reads as the host layer would dispatch them */
    const desk = installDesk(ctx.webServer, { home, enabled: true, log: () => {} });
    try {
      await desk.ready;
      const newsRes = await realFetch(`${base}/data/desk/news`, { headers: { cookie } });
      assert.equal(newsRes.status, 200);
      const news = await newsRes.json();
      assert.equal(news.ok, true);
      assert.equal(typeof news.alerts, "object");
      assert.equal(news.alerts.total, 0, "a fresh home has no alert");
      const feedRes = await realFetch(`${base}/data/desk/feed`, { headers: { cookie } });
      assert.equal(feedRes.status, 200);
      const feed = await feedRes.json();
      assert.deepEqual(feed, { ok: true, items: [], hasMore: false }, "a fresh home has an empty Feed");
      assert.equal((await realFetch(`${base}/data/desk/feed?limit=0`, { headers: { cookie } })).status, 400, "the query reaches the route through the real server");
      const status = await (await realFetch(`${base}/data/desk/status`, { headers: { cookie } })).json();
      assert.equal(status.ok, true);
      const deskStore = createStore({ initial: emptyState(), reducers });
      deskStore.dispatch("nav", parseHash("#/desk"));
      deskStore.dispatch("deskLoaded", { data: status, at: Date.now() });
      deskStore.dispatch("deskFeedLoaded", { data: feed, at: Date.now() });
      const nav = renderNav(deskStore.get());
      assert.match(nav, /<a[^>]*href="#\/desk"[^>]*aria-current="page"|<a[^>]*aria-current="page"[^>]*href="#\/desk"/, "the Desk nav item is current");
      assert.match(nav, />Desk</);
      const screen = renderDeskScreen(deskStore.get(), Date.now());
      assert.match(screen, /role="tablist"/);
      for (const id of ["dk-tab-feed", "dk-tab-routines"]) assert.match(screen, new RegExp(`id="${id}"`), id);
      assert.match(screen, /role="tabpanel" aria-labelledby="dk-tab-feed"/, "the Feed's panel by default");
      // the gravit box on the Desk: opened on the same store, it draws its panel and composer, and the page tag names the Desk
      deskStore.dispatch("tasksLoaded", { conversation: "conv", tasks: [], at: Date.now() });
      deskStore.dispatch("boxOpen");
      const boxHtml = renderBox(deskStore.get(), Date.now());
      assert.match(boxHtml, /class="gbox-panel"/);
      assert.match(boxHtml, /id="say"/);
      assert.equal(pageTagOf(deskStore.get()), "[on screen · Desk]");
      // the page module, the box's modules and its two host modules are served to the browser too
      for (const path of ["/client/js/render/desk-page.js", "/client/js/host/desk-page-view.js", "/client/js/render/desk-feed.js", "/client/js/host/desk-feed.js",
        "/client/js/host/desk-feed-view.js", "/client/js/host/desk-feed-items.js", "/client/js/render/box.js", "/client/js/host/box-view.js", "/client/js/host/page-tag.js"]) {
        const res = await realFetch(base + path);
        assert.equal(res.status, 200, path);
      }
    } finally {
      await desk.dispose(0);
    }

    // 7. Account › Identity over the stand-in: the identity read through the face's proxy (past its cache too), drawn as the three cards
    if (standin) {
      const read = await realFetch(`${base}/data/account/identity?fresh=1`, { headers: { cookie } });
      assert.equal(read.status, 200);
      const identity = await read.json();
      assert.equal(identity.ok, true);
      const shown = createStore({ initial: emptyState(), reducers });
      shown.dispatch("nav", { screen: "account", tab: "identity" });
      shown.dispatch("identityLoaded", identity);
      const html = renderAccountScreen(shown.get(), Date.now());
      for (const card of ["gravit", "What reaches you where", "Not you"]) assert.match(html, new RegExp(`<section class="cardbox" aria-label="${card}">`), card);
      assert.match(html, /Telegram/);
      assert.match(html, /Not connected/, "a fresh stand-in has no connection");
      assert.match(html, /data-network="slack"/);
      // Slack (plan B2 Task 7): the account's manifest rides on the read, and the stand-in's read with Slack connected draws Slack's
      // row Connected and its column enabled on a page that signs, and Install app…'s sheet 1 the manifest as the account gave it
      assert.equal(typeof identity.slackManifest, "string");
      assert.match(identity.slackManifest, /socket_mode_enabled/);
      const slack = { network: "slack", speaksAs: "@gravit", talksOnlyWith: "@pan", since: new Date().toISOString(), fingerprint: "cd56ef78", state: "connected", polling: true };
      const withSlack = { ...identity, networks: [...(Array.isArray(identity.networks) ? identity.networks : []), slack], routing: { ...identity.routing, chat: ["slack"] } };
      const signed = createStore({ initial: emptyState(), reducers });
      signed.dispatch("nav", { screen: "account", tab: "identity" });
      signed.dispatch("ownerStanding", { role: "signs", kid: "a5048199a8081854" });
      signed.dispatch("identityLoaded", withSlack);
      const drawn = renderAccountScreen(signed.get(), Date.now());
      const row = drawn.match(/<div class="venue" data-network="slack">[\s\S]*?<\/div>/)?.[0] ?? "";
      assert.match(row, /Connected/);
      assert.match(row, /Speaks as @gravit/);
      // Disconnect… asks first (sign-only-money: Identity without a signature, its own sheet), no signed action drawn on the row
      assert.match(row, /data-action="askIdentityDisconnect" data-network="slack"/);
      assert.match(drawn, /<input type="checkbox" aria-label="Chat with gravit on Slack" checked data-action="identityTick" data-row="chat" data-network="slack">/);
      signed.dispatch("identityConnectOpen", "slack");
      const sheet = renderConnectDrawer(signed.get());
      assert.match(sheet, /Connect Slack · 1 of 3 · App tokens/);
      assert.match(sheet, /id="identity-manifest"[^>]*>[\s\S]*socket_mode_enabled/);
      assert.match(sheet, /id="identity-app-token"/);
      assert.match(sheet, /id="identity-bot-token"/);
    }
  } finally {
    proxy?.dispose();
    if (standin) await stopStandin(standin);
    live?.close();
    globalThis.fetch = realFetch;
    globalThis.WebSocket = realSocket;
    scope.location = realLocation;
    await dispose();
  }
});
