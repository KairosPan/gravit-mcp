/** The face's entry point: boot the dsh tree, mount the client, hold the port.
 *
 * This module owns everything `boot.ts` deliberately left to it — process
 * lifetime above all. `bootFace` installs no signal handlers and no
 * `installFailLoud` (boot.ts, divergence 4); this entry installs app-boot's own
 * `installFailLoud` verbatim, before the boot it guards, exactly where the CLI
 * does (NEW apps/cli/src/profile-boot.ts:282-284).
 *
 * Configuration comes from environment variables. There is no
 * argument parsing on purpose: `bootFace` hands the tree an empty command line,
 * so a flag here would be a second, divergent notion of "the face's arguments".
 * @module
 */
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { installModelSelection } from "@deepseek-ai/dsh-agent";
import { installFailLoud, StartupError } from "@deepseek-ai/dsh-app-boot";
import { resolveDshHome } from "@deepseek-ai/dsh-home-paths";
import { bootFace, type BootedFace } from "./boot.ts";
import { listBots, registerBotRoutes } from "./bots.ts";
import { installBotRuntime, registerBotRuntimeRoutes } from "./bot-runtime.ts";
import { readBotJournal } from "./bot-journal.ts";
import { BOTS_ROOT, faceBind } from "./overlay.ts";
import { isTrustedDataRequest } from "./http.ts";
import { registerLunhuiViewRoute, type LunhuiViewService } from "./lunhui-view.ts";
import { registerAnalogViewRoute, type AnalogViewService } from "./analog-view.ts";
import { registerAccountProxy } from "./account-proxy.ts";
import { registerMarketProxy } from "./market-proxy.ts";
import { composedMarketRow } from "./market-row.ts";
import { composedMemoryRow } from "./memory-row.ts";
import { memoryOpener } from "./memory.ts";
import { createAlertLessons } from "./memory-alert.ts";
import { readBriefMemory } from "./memory-brief.ts";
import { installMemoryClock, memoryClockEnabled, type MemoryClock } from "./memory-clock.ts";
import { createMemoryGate, followAnswers, gateAccount, type GateNote, type MemoryGate } from "./memory-gate.ts";
import { registerMemoryGateRoutes } from "./memory-gate-routes.ts";
import { createMemoryScreen } from "./memory-screen.ts";
import { registerMemoryScreenRoutes } from "./memory-screen-routes.ts";
import { createStrategyReads, registerStrategyRoutes } from "./strategy-routes.ts";
import { createMemoryActs } from "./memory-acts.ts";
import { registerMemoryActsRoutes } from "./memory-acts-routes.ts";
import { priceFacts } from "./memory-facts.ts";
import { createLunhuiLessons } from "./memory-lunhui.ts";
import { registerMemoryLunhuiRoute } from "./memory-lunhui-routes.ts";
import { composedSeatRow, seatUrl, type SeatEntryLike } from "./account-seat.ts";
import { registerSeatRoute } from "./seat.ts";
import { claimsOf, deskDir, installDesk, type DeskHandle } from "./desk.ts";
import type { DeliverOpts, DeskConversationCtxLike } from "./desk-conversation.ts";
import { resolveDeskRoute } from "./desk-session.ts";
import { conversationDir, conversationFence, installConversation, type ConversationCtxLike, type ConversationHandle } from "./conversation.ts";
import { installRouter, installTasks, phoneConversation, routerEnabled, type TasksCtxLike, type TasksHandle } from "./tasks.ts";
import { rosterBots } from "./task-worker.ts";
import { callStrategy, reportStatusReader, strategyNames, workerStrategy } from "./strategy-memory.ts";
import { lunhuiStrategyReader, wireLunhui } from "./lunhui.ts";
import { createPhoneClient, type PhoneClient } from "./phone.ts";
import { announceCard } from "./card-notice.ts";
import { marketQuotes } from "./market-quotes.ts";
import { wireReadThrough } from "./readthrough.ts";
import { registerStatic, type IndexAuth } from "./static.ts";
import { readMeta, registerSessionRoutes } from "./sessions.ts";
import { openSearchIndexOrFresh, type SearchIndex } from "./search-index.ts";
import { registerFileRoutes } from "./files.ts";
import { makeSearch, readEventsFrom, registerSearchRoutes, unavailableSearch, type StoredSession } from "./search.ts";
import type { StoredEvent } from "./search-text.ts";
import { listSessionHeads, registerChannelRoutes, type RegistryLike } from "./channels.ts";
import { hasExec, lunhuiMounted, panelDeps, readAgentsMeta, registerPanelRoutes } from "./panels.ts";
import { PLUGINS_ROOT, readAbilities, registerAbilityRoutes } from "./abilities.ts";
import { installRoom, placeOf, registerRoomRoutes, type RoomContextLike } from "./room.ts";
import { ensureRoster } from "./roster.ts";
import { registerRosterRoutes } from "./roster-routes.ts";

/** Diagnostic label, the same string boot.ts uses for `BIN`. Not imported
 * because boot.ts does not export it, and it is a label rather than a contract:
 * what matters is that a stack from the face never reads as one from `dsh`. */
const BIN = "gravit-face";

/* `||`, not `??`, on both — mirroring setup.ts. An env var exported empty is
 * one the operator meant to leave at its default, and `??` would take it
 * literally: `FACE_PROFILE=""` resolves to `$DSH_HOME/profiles` itself, and
 * `FACE_PORT=""` is `Number("") === 0`, which asks the OS for a free port — a
 * face whose URL silently moves on every restart. `"0"` is a non-empty string,
 * so deliberately asking for an OS-assigned port still works. */
const port = Number(process.env.FACE_PORT || 3090);
const profileName = process.env.FACE_PROFILE || "face";

/* Resolved from this module, never from the working directory: `npm start` runs
 * in face/, but the entry must find its own sibling client/ wherever it is
 * launched from. */
const moduleDir = dirname(fileURLToPath(import.meta.url));
const clientDir = join(moduleDir, "..", "client");

/* The workbench repo root: this file is face/src/main.ts, so up two.
 *
 * Anchor the PROCESS here, before `bootFace` below, because two things the face
 * never configures follow the working directory and nothing else. The
 * `SessionController` that replaced 0.1.1's `ApiProxyService` still hardcodes
 * `process.cwd()` as its default project directory, with no config key to
 * override it (`new SessionCommandController(ctx, this.agents, process.cwd())`,
 * NEW packages/api/session-controller/src/index.ts:139), so that is the
 * project directory every `session/create` without an explicit `cwd` or
 * `workspaceId` inherits — and dsh-base's sandbox workspace root is that same
 * directory (`sandbox-policy.workspaceRoot: !!js process.cwd()`, NEW
 * packages/bundle/base/cordis.patch.yml:229-233). Left at the cwd of
 * `cd face && npm start`, both would be `face/`, which is wrong in BOTH
 * directions: the agent could rewrite the face's own source un-asked while a
 * write to `strategies/` — its actual arena — needed a Gate-2 escalation. Spec
 * section 3.2 commits `cwd` = the workbench repo root; this is where that
 * commitment is kept.
 *
 * Safe against the other cwd reader in the boot path: `loadLayeredEnv` reads
 * `<cwd>/.env`, and no `.env` exists at either face/ or the repo root (the
 * repo's keys live in the differently-named `.env.deepseek` / `.env.alpaca`,
 * which are sourced by the operator, never auto-loaded). Every other path the
 * face resolves — `clientDir` above, boot.ts's `INSTALL_ANCHOR` — is
 * module-relative and does not move with this. */
process.chdir(join(moduleDir, "..", ".."));

/** The booted tree's disposer, once there is a tree. Left `undefined` until
 * then so the failure handlers below can be installed BEFORE the boot they
 * guard — a rejection thrown while plugins are still initializing is exactly
 * the case `installFailLoud` exists for, and a handler installed afterwards
 * would miss it. */
let dispose: (() => Promise<void>) | undefined;

/** The room engine's own unwind (the `dispatch` tool, the room projection, the
 * root bus listener and every armed member deadline). Separate from `dispose`
 * because the engine is installed ON the booted tree rather than by it, and a
 * deadline that outlives the process's stop can still cancel a member. */
let disposeRoom: (() => void) | undefined;
let disposeData: (() => void) | undefined;
/** The desk (desk.ts), once it is mounted. Both exits below end its run first -
 * the ledger's `shutdown`, with the code the exit asked for - and only then
 * release the room engine, the data routes and the tree, so a disposer that
 * throws cannot cost the run its `shutdown` line. */
let desk: DeskHandle | undefined;
/** The conversation (src/conversation.ts) and its tasks (src/tasks.ts), unless `FACE_ROUTER=0`. Both exits dispose
 * the tasks, then the conversation, before the desk. */
let conversation: ConversationHandle | undefined;
let tasks: TasksHandle | undefined;
/** The Account proxy's own unwind (src/account-proxy.ts): its kept answers and every open stream's upstream. Run AFTER the
 * tree's dispose, once the web server has stopped and no browser can open another stream through it; idempotent. */
let disposeProxy: (() => void) | undefined;
/** The face's search index (src/search.ts), once it is open: closed with the data routes, before the tree. */
let searchIndex: SearchIndex | undefined;
/** The market proxy's own unwind (src/market-proxy.ts), run beside the account's, for the same reason. */
let disposeMarketProxy: (() => void) | undefined;
/** The memory gate (src/memory-gate.ts), disposed beside the proxies it reads through: its kept calls and races. */
let memoryGate: MemoryGate | undefined;
/** The gate's following of the owner's answers and the seat's results (src/memory-gate.ts `followAnswers`), undone
 * right before the gate is disposed. */
let stopFollowingAnswers: (() => void) | undefined;
/** The memory's reconcile clock (src/memory-clock.ts), unless `FACE_MEMORY_RECONCILE=0`: both exits clear its timers
 * first, before anything is torn down, and wait for no run. */
let memoryClock: MemoryClock | undefined;

/** Tear the tree down, then leave with `code`. A dispose that rejects still
 * exits, and says why: a signal the process has already acknowledged must not
 * end in a hang. The exit is unconditional for the same reason boot.ts keeps
 * `ctx.appExit` a bare `process.exit` — against a request to stop, a hard exit
 * beats waiting on an unbounded teardown. */
async function shutdown(code: number): Promise<void> {
  try {
    memoryClock?.dispose();
    /* the phone first: no text is taken that a disposed conversation would refuse; the outlet stays for its last answers */
    await desk?.quiesce();
    await tasks?.dispose();
    await conversation?.dispose();
    await desk?.dispose(code);
    disposeRoom?.();
    disposeData?.();
    searchIndex?.close();
    await dispose?.();
    disposeProxy?.();
    disposeMarketProxy?.();
    stopFollowingAnswers?.();
    memoryGate?.dispose();
  } catch (err) {
    console.error(`${BIN}: dispose failed during shutdown:`, err);
    code ||= 1;
  }
  process.exit(code);
}

/* 130 is the shell's convention for "terminated by SIGINT" (128 + 2); a SIGTERM
 * is an orderly stop and leaves 0 — the CLI's own mapping (NEW
 * apps/cli/src/profile-boot.ts:275-281). */
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => void shutdown(sig === "SIGINT" ? 130 : 0));
}

/* app-boot's own process guard, replacing the hand-rolled `unhandledRejection`
 * handler 0.1.1 needed. Load-bearing, not cosmetic: under 0.2.0's best-effort
 * startup the Loader "derives and drops a rejected promise after a fiber
 * fails", and `installFailLoud` skips exactly the reasons boot's startup audit
 * already folded into its diagnostic (NEW packages/boot/app-boot/src/
 * index.ts:606-631, 715-716) — a naive handler would turn that expected echo
 * into a second, misleading fatal report. It also covers `uncaughtException`
 * (:720), writes one labelled `util.inspect` diagnostic, awaits `release`
 * under a 2 s bound, and exits 1 (:679-728). `release` unwinds what this entry
 * installed on the tree before the tree itself. */
installFailLoud(BIN, process, async () => {
  memoryClock?.dispose();
  /* the phone first: no text is taken that a disposed conversation would refuse; the outlet stays for its last answers */
  await desk?.quiesce();
  await tasks?.dispose();
  await conversation?.dispose();
  await desk?.dispose(1);
  disposeRoom?.();
  disposeData?.();
  searchIndex?.close();
  await dispose?.();
  disposeProxy?.();
  disposeMarketProxy?.();
  stopFollowingAnswers?.();
  memoryGate?.dispose();
});

/* A `StartupError` is dsh's own grouped diagnostic for a required entry that
 * did not activate (failed plugins with their packages and stacks, plugins
 * waiting on services; NEW packages/boot/app-boot/src/index.ts:801-817,
 * 886-907): its message IS the report, so print it plain and exit. `bootFace`
 * has already disposed the tree. Anything else rethrows into `installFailLoud`
 * above, which prints it in full. */
let booted: BootedFace;
/* The desk's switch (read here, before the boot, because Gate 2's card notice is armed inside it), and the
 * account's send the notice goes through - set once the phone client is built below; a card raised before
 * that is one line. Only a face with the desk on phones a card (plan B1a ruling 10): a second face on a
 * scratch home (FACE_DESK=0) never does. The notice is words only (src/card-notice.ts): no button, no link. */
const deskEnabled = process.env.FACE_DESK !== "0";
let cardPhone: PhoneClient | undefined;
try {
  /* `deferReady`: the gateway admits no `/api/remote.mux` stream until this
   * entry calls `booted.commitReady()` - LAST, after every route below is
   * mounted. A tab still holding its 30-day cookie reconnects the moment the
   * gateway admits it, and its first `onReady` reads `/data/*`; committing
   * inside `bootFace` would let it find those routes missing (boot.ts
   * divergence 5; critique-boot-and-composition observation 3). */
  booted = await bootFace({
    profileName,
    port,
    deferReady: true,
    ...(deskEnabled ? { onCardAsked: (name: string, args: unknown, note?: GateNote) => announceCard(cardPhone, name, args, note) } : {}),
  });
} catch (err) {
  if (err instanceof StartupError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
dispose = booted.dispose;
/* The browser sign-in (static.ts). `connection` is the dsh-client-connection
 * service — a REQUIRED startup entry upstream and ACTIVE by bootFace's own row
 * audit, so a miss here means the service key itself moved: refuse rather than
 * serve a `/` that could never mint the cookie `/api` now demands. */
const connection = booted.ctx.get("connection") as
  | (IndexAuth & { authenticatedUrl(baseUrl: string): string })
  | undefined;
if (connection === undefined) {
  throw new Error(`${BIN}: the connection service is missing - / could not sign the browser in`);
}
registerStatic(booted.ctx.webServer, clientDir, connection);
/* The face reaches no market host of its own: quotes, search, the China
 * ranking and candles are the Account's, read through the proxy below
 * (tests/no-market-hosts.test.ts pins it). A sealed Lunhui run's view model
 * (src/lunhui-view.ts), read through the plugin's `lunhuiRuns` service as
 * provided at the moment of each request — the face imports nothing from
 * plugins/. Behind http.ts's `/data` fence. */
const disposeView = registerLunhuiViewRoute(booted.ctx.webServer, {
  isTrusted: isTrustedDataRequest,
  runs: () => booted.ctx.get("lunhuiRuns") as LunhuiViewService | undefined,
});
/* A stored analog view (src/analog-view.ts), read through the plugin's
 * `analogViews` service as provided at the moment of each request. */
const disposeAnalogView = registerAnalogViewRoute(booted.ctx.webServer, {
  isTrusted: isTrustedDataRequest,
  views: () => booted.ctx.get("analogViews") as AnalogViewService | undefined,
});
disposeData = () => { disposeView(); disposeAnalogView(); };
/* The Account's reads for the screens (src/account-proxy.ts) and the seat's
 * standing for its box (src/seat.ts): loopback reads of the Account at the URL
 * of the `mcp-account` row AS COMPOSED — an operator patch may have pointed it
 * elsewhere, renamed the seat or disabled the row — so neither reports an
 * Account or a seat the face did not mount; the proxy follows the same row as
 * the box, and a disabled row disables both. The box finds the seat under the
 * row's seat name and reads through the proxy's own `account` reader, so
 * /data/seat.json and /data/account share one upstream read. Neither touches a
 * key or a home. */
const seatLoader = booted.ctx.get("loader") as { entries(): Iterable<SeatEntryLike> } | undefined;
const seatRow = seatLoader === undefined ? undefined : composedSeatRow(seatLoader.entries());
const proxy = registerAccountProxy(booted.ctx.webServer, seatRow === undefined ? {} : seatRow.disabled ? { disabled: true } : { url: seatRow.url });
disposeProxy = proxy.dispose;
registerSeatRoute(
  booted.ctx.webServer,
  seatRow === undefined
    ? { reader: proxy.reader }
    : seatRow.disabled ? { disabled: true } : { url: seatRow.url, seatName: seatRow.seatName, reader: proxy.reader },
);
/* The market's public reads and stream for the screens and the desk's quotes (src/market-proxy.ts): loopback reads of
 * the market at the URL of the `mcp-market` row AS COMPOSED, as the account's half follows the seat row. A disabled
 * market row disables the market half alone (503 `disabled`); the account's routes keep answering. */
const marketRow = seatLoader === undefined ? undefined : composedMarketRow(seatLoader.entries());
const marketProxy = registerMarketProxy(booted.ctx.webServer, marketRow === undefined ? {} : marketRow.disabled ? { disabled: true } : { url: marketRow.url });
disposeMarketProxy = marketProxy.dispose;
/* The memory as the tree composed its `mcp-memory` row (src/memory-row.ts): an operator patch may have re-pointed its
 * install or its home, or disabled it, and the face's own reads follow the row, not the environment. Built once, for
 * the owner-name fence's binding right after it, the reconcile clock below and the brief. */
const openMemory = memoryOpener(seatLoader === undefined ? undefined : composedMemoryRow(seatLoader.entries()));
/* The memory's owner-name fence (src/memory-guard.ts) was armed inside the boot's `prepare` (boot.ts divergence 11),
 * with nothing in place and nothing checkable; its parts are bound here, where they first exist. It reads the
 * conversation when each call arrives, so with no conversation (FACE_ROUTER=0, or not yet opened) nothing qualifies. */
booted.bindMemoryFence({ conversation: () => conversation, open: openMemory });
/* The memory gate (src/memory-gate.ts): before Gate 2 asks a seat write's card it asks the memory which lessons apply
 * to the order, over the Account proxy's in-process reads and the price facts from the Market's quote and daily bars
 * (src/memory-facts.ts); Gate 2 reads it through the parts bound here (boot.ts divergence 12), and its two routes serve
 * the kept view and take the owner's override. It follows the root's session events and tool results, so the owner's
 * answer to each card it checked is registered in the memory by the face's own code; it watches a Guard-mode card
 * through the account reader's pending cards, and reads the Account's overview in process once a card leaves them. */
const gateFactReads = { quotes: marketQuotes({ explore: marketProxy.explore, quotes: marketProxy.quotes }), candles: marketProxy.candles };
const gate = createMemoryGate({
  open: openMemory,
  facts: (symbol, market, opts) => priceFacts(gateFactReads, symbol, market, opts),
  account: gateAccount({ reader: proxy.reader, positions: proxy.positions, market: proxy.market, overview: proxy.overview }),
  log: (line) => { console.error(`${BIN}: ${line}`); },
  /* the owner's answer carries the strategy the session works under: its cwd's, when the memory has opened it. The
   * live session's header first, else the persisted one; both listings are declared below and read only when an
   * answer is written, after the boot. */
  strategyOf: callStrategy({ open: openMemory, root: process.cwd(), cwdOf: sessionCwd }),
});
memoryGate = gate;
booted.bindOrderRecall(gate);
stopFollowingAnswers = followAnswers(booted.ctx, gate);
registerMemoryGateRoutes(booted.ctx.webServer, { gate: () => gate });
/* The owner's memory screen (src/memory-screen.ts): four reads of the memory through the same opener, each bounded,
 * none of them writing; a fault or a late read is the route's fixed refusal and one line here. */
const memoryScreen = createMemoryScreen({ open: openMemory });
registerMemoryScreenRoutes(booted.ctx.webServer, { screen: () => memoryScreen, log: (line) => { console.error(`${BIN}: ${line}`); } });
/* The Desk Memory panel's strategies (src/strategy-routes.ts): the cards and one strategy's record from the memory, each
 * bounded as the screen's reads are, with the working folder's runs and files (never made here) and the tasks under it. */
const strategyReads = createStrategyReads({ open: openMemory, root: process.cwd(), tasks: () => (tasks === undefined ? Promise.resolve([]) : tasks.ops.list()) });
registerStrategyRoutes(booted.ctx.webServer, { reads: () => strategyReads, log: (line) => { console.error(`${BIN}: ${line}`); } });
/* The owner's acts on the memory (src/memory-acts.ts): what an act acts on and the attest to sign, then the signed
 * envelope forwarded to the Account through the proxy's in-process exchange, and on its yes the memory's own act over
 * the same opener; the face holds no key and checks no signature. */
const memoryActs = createMemoryActs({ open: openMemory, exchange: proxy.exchange, log: (line) => { console.error(`${BIN}: ${line}`); } });
registerMemoryActsRoutes(booted.ctx.webServer, { acts: () => memoryActs, log: (line) => { console.error(`${BIN}: ${line}`); } });
/* The channel picker's data (sidebar + landing page) and the new-channel copy
 * action. `process.cwd()` is the workbench repo root — the chdir above put it
 * there. `dshHome` is resolved the same way every other route family here
 * resolves it (sessions.ts, panels.ts): independently, from the same
 * unchanging env state, rather than threaded as a shared value.
 *
 * `workspaceRegistry`, `sessions` and `sessionPersistence` are read through
 * `ctx.get`, not property access: `dsh-workspace`, `dsh-session` and
 * `dsh-session-persistence` each declare a
 * `declare module "@deepseek-ai/cordis" { interface Context { ... } }`
 * augmentation for their service, but nothing in this program imports any of
 * those packages' TYPES (only their names, in comments and strings) - so tsc
 * never loads those augmentations and never learns `Context` carries them.
 * Same cast-through-`get` pattern boot.ts and panels.ts already use for
 * `approval`/`userQuestions`/`skills`/`tools`/`loader`. */
const dshHome = resolveDshHome(undefined);
const workspaceRegistry = booted.ctx.get("workspaceRegistry") as RegistryLike;
const sessions = booted.ctx.get("sessions") as {
  list(): { id: unknown; header: { cwd?: string; agentPreset?: string } }[];
};
/* `sessionPersistence` is guaranteed present whenever `workspaceRegistry` is:
 * the registry's own `static inject` names it as a hard dependency
 * (NEW packages/workspace/workspace/src/index.ts:171), so Cordis cannot have
 * composed the registry above without it. C1: `sessions.list()` alone answers
 * "All live sessions" (NEW packages/core/session/src/index.ts:1232-1235) —
 * sessions loaded into THIS process — never the durable history, so feeding
 * the reconcile from it alone strands every session that is not live at the
 * moment the sidebar polls in `ungrouped` (measured: 15 channel-eligible
 * sessions on disk, 5 attached). `sessionPersistence.list()` is the durable
 * listing; `mergeSessionHeads` unions it with the live one, live winning, the
 * same order `dsh-workspace`'s own bootstrap indexes them in.
 *
 * 0.2.0 changed what that listing RETURNS, silently: snapshots
 * `{header, revision, eventCount?, sizeBytes?}` instead of bare headers (NEW
 * packages/session/session-persistence/src/index.ts:50-58, 201; commit
 * bec6805d6a). Read the id off a snapshot's top level and every durable
 * session becomes `sessionId: "undefined"` with no error anywhere. The
 * workspace registry maps the same way (`snapshots.map(snapshot =>
 * snapshot.header)`, NEW packages/workspace/workspace/src/index.ts:824-827).
 *
 * Both listings also carry the header's `agentPreset`: `session/list` rows lost
 * their `agentPreset` field at 0.2.0 (NEW packages/api/session-controller/src/
 * types.ts:177-188), and a cold pre-upgrade session's projection cache holds
 * only the title hint, so the persisted header is the client's fallback for
 * bucketing bots vs gravit (PLAN S8 "Server support for the client":
 * `/data/channels.json` gains `presets: Record<sessionId, agentPreset>` built
 * from these heads). A header's preset is the one it was CREATED with; a live
 * re-selection shows in the projection, which the client prefers. */
const sessionPersistence = booted.ctx.get("sessionPersistence") as {
  list(): Promise<readonly StoredSession[]>;
  open(id: string, access: "read"): Promise<{
    read(offset?: number, length?: number): Promise<{ events: readonly StoredEvent[] }>;
    [Symbol.asyncDispose](): Promise<void>;
  }>;
};
/** The working folder of session `id`: the live session's header, else the persisted header's; undefined when
 *  neither lists it. Read by the memory gate's `strategyOf` above. */
async function sessionCwd(id: string): Promise<string | undefined> {
  const live = sessions.list().find((s) => String(s.id) === id);
  if (live !== undefined) return live.header.cwd;
  return (await sessionPersistence.list()).find((s) => String(s.header.id) === id)?.header.cwd;
}
/* Bots: the preset roster's view comes from the live service the overlay
 * mounted (boot.ts asserts it is there); the directories are read from disk. */
const agentPresets = booted.ctx.get("agentPresets") as { list(): Promise<{ id: string; broken?: string }[]> };
/* The face's own declarations (src/bot-presets.ts, PLAN S6): dsh 0.2.0 reads
 * no bot directory itself, so `bootFace` declared every `bots/<id>/` but the
 * default, and this handle re-declares one when the operator saves it. */
const botPresets = booted.botPresets;
/** Every bot row the routes, rooms, channels and bot runtime read: the
 * directories on disk, dsh's roster, and the face's own declaration failures
 * as broken reasons - one reader, so no surface can show a bot another hides. */
const allBots = () => listBots(BOTS_ROOT, () => agentPresets.list(), botPresets.errors);
/* Only a bin with a recipe can become an `agent_<bin>` tool (`hasExec`), so only those are worth
 * seeding into a roster. */
const connectedBins = async (): Promise<string[]> => (await readAgentsMeta(dshHome)).connected
  .map((row) => row.bin).filter((bin) => hasExec(bin));
/* The one roster (one-entry plan 4): seeded or turned from v1 once, here, before the agent tools
 * sync below; a file it cannot read is left as it is and refuses every agent and bot. A failure
 * to reach the file is said and the boot goes on - the roster's readers fail closed. */
try {
  const ensured = await ensureRoster(dshHome, await connectedBins());
  if (ensured.corrupt) console.error(`${BIN}: roster: unreadable, every agent and bot refused`);
  else if (ensured.migrated === "v1") console.log(`${BIN}: roster: migrated v1`);
  else if (ensured.migrated === "seeded") console.log(`${BIN}: roster: seeded`);
} catch (err) {
  console.error(`${BIN}: roster: the roster file could not be checked at boot:`, err);
}
registerRosterRoutes(booted.ctx.webServer, { home: dshHome });
registerChannelRoutes(booted.ctx.webServer, {
  registry: workspaceRegistry,
  root: process.cwd(),
  listSessions: () => listSessionHeads(
    async () => (await sessionPersistence.list()).map((s) => ({
      sessionId: String(s.header.id), cwd: s.header.cwd, agentPreset: s.header.agentPreset,
    })),
    () => sessions.list().map((s) => ({ sessionId: String(s.id), cwd: s.header.cwd, agentPreset: s.header.agentPreset })),
    (err) => console.error(`${BIN}: the durable session listing failed; this listing groups only live sessions:`, err),
  ),
  /* the same live row tree panelDeps wraps, read on each request: whether include:lunhui-runs
   * is active now, not at boot */
  lunhuiMounted: () => {
    const loader = booted.ctx.get("loader") as { entries(): Parameters<typeof lunhuiMounted>[0] } | undefined;
    return loader === undefined ? false : lunhuiMounted(loader.entries());
  },
  /* Discover's modules: the memory's strategies by name, bounded */
  strategyNames: strategyNames(openMemory),
});
/* Delete + archive, which the host's own Remote surface still lacks a delete
 * for (no delete Remote in session-controller or workspace-controller at
 * 0.2.0-rc.2, nor in session-controller at 0.2.1-rc.5). `root` is the same repo-root commitment `registerChannelRoutes`
 * above got, and for the same reason: `deleteSession` refuses any session
 * whose header cwd falls outside it — ids are unique across every project
 * under `$DSH_HOME/sessions/`, not just this repo's. `hostArchive` is the
 * already-resolved `workspaceRegistry`, reused here rather than re-fetched:
 * its `archivedSessionIds` is what tells `setArchived` an un-archive click is
 * one the face leaves to the host (PLAN D14). */
registerSessionRoutes(booted.ctx.webServer, { root: process.cwd(), home: dshHome, hostArchive: workspaceRegistry });
/* Search (src/search.ts): the face's own SQLite index under `$DSH_HOME/face/`,
 * beside `archived.json`, brought up to date from the durable listing at each
 * search. `root` and the deleted set are the same commitments the session
 * routes above hold: another project's session, or one the operator deleted,
 * is never indexed. A cache never keeps the console down: a corrupt or
 * other-schema file is replaced, and when even a fresh one will not open (a
 * failed mkdir included) the face boots without search, the route answering
 * its fixed 500 line. */
await mkdir(join(dshHome, "face"), { recursive: true }).catch(() => undefined);
searchIndex = openSearchIndexOrFresh(join(dshHome, "face", "search-index.sqlite"), (line) => console.error(`${BIN}: ${line}`));
registerSearchRoutes(booted.ctx.webServer, searchIndex === undefined ? unavailableSearch() : makeSearch({
  root: process.cwd(),
  index: searchIndex,
  list: () => sessionPersistence.list(),
  read: (id, from) => readEventsFrom(sessionPersistence, id, from),
  deleted: async () => new Set((await readMeta(dshHome)).deleted),
}));
/* The `@` picker's listing (src/files.ts): the repository's files and folders, the key files and other worktrees skipped. */
registerFileRoutes(booted.ctx.webServer, { root: process.cwd() });
registerBotRoutes(booted.ctx.webServer, {
  botsRoot: BOTS_ROOT,
  listPresets: () => agentPresets.list(),
  declarationErrors: botPresets.errors,
  /* dsh 0.2.0 never re-reads bots/<id>/ (0.1.1 re-read it on every mount): a
   * create or save must re-declare the bot's preset before the route answers,
   * or the saved soul reaches nothing until a restart (src/bots.ts
   * BotRouteDeps.onBotChanged). Old conversations keep the revision they
   * joined; new ones get the saved files. */
  onBotChanged: (id) => botPresets.redeclare(id),
});
const botRuntime = installBotRuntime(booted.ctx, allBots, {
  readJournal: (id) => readBotJournal(BOTS_ROOT, id),
});
registerBotRuntimeRoutes(booted.ctx.webServer, botRuntime);
/* Rooms: the engine lives on the ROOT context (a root-created member is a
 * runtime root, so it can ask the operator a question; a root listener sees
 * every session). A room needs no channel (one-entry plan 4): `placeFor`
 * names the caller's folder against the repository root, and a member session
 * is created in that folder, attached to no workspace. The booted ctx carries
 * `sessionController` (the overlay's session-controller row), which the engine
 * resumes cold rooms through. */
const deps = panelDeps(booted.ctx, process.cwd());
const roomRoot = process.cwd();
const room = installRoom({
  ctx: booted.ctx as unknown as RoomContextLike,
  home: dshHome,
  placeFor: (cwd) => placeOf(roomRoot, cwd),
  listBots: allBots,
});
disposeRoom = () => { room.dispose(); botRuntime.dispose(); };
registerRoomRoutes(booted.ctx.webServer, room);
/* The master rail's feeds: in-process reads of the booted tree (skills /
 * tools / loader), plus the local-agent roster — awaited, because every agent
 * already on the roster is registered as a tool for gravit before the face
 * reports itself up. */
await registerPanelRoutes(booted.ctx.webServer, deps);
/* Discover's abilities (abilities.ts): every `face/plugins/<folder>/ability.json`, read once
 * here; a refused declaration is one stderr line and left out, never a stopped boot. The
 * listing reads the same tree as the panels, beside the declarations and the ids of the roles
 * under roles/ (the library bootFace read, `booted.roles`, not read again). */
const declared = readAbilities(PLUGINS_ROOT);
for (const { file, field, rule } of declared.refused) console.error(`${BIN}: ability left out - ${file}: ${field} - ${rule}`);
registerAbilityRoutes(booted.ctx.webServer, {
  ...deps,
  abilities: declared.abilities,
  roleIds: new Set(booted.roles.map((role) => role.id)),
});
/* The desk (desk.ts): `/data/desk/status`, the Desk panel's
 * `POST /data/desk/pause` (it only pauses; a terminal resumes) and the two
 * desk tools always - every `gravit-desk` agent gets `desk_quotes` over the
 * Market's quotes in both markets (src/market-quotes.ts, the proxy's explore and quotes reads) and `desk_state` (desk-tools.ts), so an old desk conversation
 * keeps its tools in a face with the desk off; the ledger's `boot` and the
 * sleep watch unless `FACE_DESK=0`, the switch for a second face beside the
 * service (docs/superpowers/specs/2026-10-19-always-on-gravit-design.md §5.2), which
 * runs on a scratch home with `FACE_DESK=0` (face/README.md, "Run as a
 * service") - the ledger assumes one desk-enabled face per home. Mounted here,
 * after `bootFace` bound the port, so a face that lost the port never writes a
 * `boot`. `ready` is deliberately not awaited: the ledger must never delay
 * readiness, and `dispose` orders the `shutdown` after the `boot` anyway.
 *
 * With the desk on, `installDesk` also creates the desk conversation's owner
 * (desk-conversation.ts) - the outlet and the pause's choke point. With
 * `FACE_ROUTER=0`, or once a conversation that could not be installed is bound
 * as none, it is started without being awaited: the desk session - cwd
 * `desk/journal/` under the repo root this process chdir'd to - is ensured and
 * supervised, and answers the phone. Otherwise (`router`) the phone waits for
 * `desk.bindRouter` below and reaches gravit's one conversation, and the desk
 * session is never opened. Its
 * model route is `FACE_DESK_MODEL`, validated as a bot's route is and falling
 * back to the default with one line (`resolveDeskRoute`); only a desk that is on
 * resolves one. `installModelSelection` is dsh-agent's, wrapped the way room.ts's
 * own default wraps it.
 *
 * And with the desk on and the `mcp-account` row not disabled, the phone bridge
 * (phone-bridge.ts) runs - on the one conversation once bound, else on the desk's: the operator's phone, through the
 * account at the row's URL - the proxy's - which holds the networks' tokens,
 * long-polls them and keeps an inbox the bridge reads (phone.ts). The face holds
 * no network's token. A disabled row, and there is no bridge and the status says
 * `phone: none (the account's half is off)`.
 *
 * With the desk on, the standing orders' clock (schedule.ts) runs on that
 * conversation too, loaded on first use: `standing.yml` beside the ledger, fired
 * on the XNYS calendar (src/market-clock.ts). */
/* The account's inbox and send for the desk's phone: the same URL the proxy reads, and none when the row is disabled. */
const phone = seatRow === undefined ? createPhoneClient({ url: seatUrl() }) : seatRow.disabled ? undefined : createPhoneClient({ url: seatRow.url });
cardPhone = phone;
const deskRoute = deskEnabled
  ? await resolveDeskRoute(booted.ctx as unknown as RoomContextLike, process.env.FACE_DESK_MODEL, console.log)
  : undefined;
/* The Market's quotes, the desk's and the read-through's: read-through (src/readthrough.ts) is wired with them, the
 * desk's own symbols and the XNYS clock whether the desk is on or off, so a task's `read_through` works either way. */
const quotes = marketQuotes({ explore: marketProxy.explore, quotes: marketProxy.quotes });
wireReadThrough(booted.ctx, { quotes, root: process.cwd() });
/* The Lunhui rows' strategies (src/lunhui.ts): each read from the memory, its working folder made under strategies/;
 * until this wiring the rows refuse every strategy. */
wireLunhui(booted.ctx, lunhuiStrategyReader({ open: openMemory, root: process.cwd() }));
/* The owner's lessons on a price alert (src/memory-alert.ts), asked by the watch as `gravit-face` once the alert is
 * sent, over the memory and the Market's bars; handed to the desk whether it is on or off. */
const lessons = createAlertLessons({ open: openMemory, candles: marketProxy.candles, log: (line) => { console.error(`${BIN}: ${line}`); } });
/* A fresh Lunhui run's leaders as the owner's memory is asked about them (src/memory-lunhui.ts), once per run as
 * `gravit-face`, over the runs service as provided at each read and the gate's price facts; the answers are kept
 * under the harness home, whose directory is made at the first write. Behind http.ts's `/data` fence. */
const lunhuiLessons = createLunhuiLessons({
  dir: join(dshHome, "face", "memory", "lunhui"),
  view: async (strategy, run) => {
    const runs = booted.ctx.get("lunhuiRuns") as LunhuiViewService | undefined;
    if (runs === undefined) throw Object.assign(new Error("lunhui not mounted"), { code: "NOT_MOUNTED" });
    return runs.view(strategy, run, { modules: [] });
  },
  open: openMemory,
  facts: (code) => priceFacts(gateFactReads, code, "CN"),
  log: (line) => { console.error(`${BIN}: ${line}`); },
});
registerMemoryLunhuiRoute(booted.ctx.webServer, { store: () => lunhuiLessons, isTrusted: isTrustedDataRequest });
desk = installDesk(booted.ctx.webServer, {
  home: dshHome,
  enabled: deskEnabled,
  ctx: booted.ctx,
  quotes,
  memory: () => readBriefMemory(openMemory),
  strategyStatus: reportStatusReader(openMemory),
  root: process.cwd(),
  route: deskRoute,
  sessionCtx: booted.ctx as unknown as DeskConversationCtxLike,
  installModelSelection: (agentCtx, ref) => installModelSelection(agentCtx as unknown as Context, ref),
  ...(phone === undefined ? {} : { phone }),
  /* the one conversation is coming: the phone waits for it (desk.bindRouter below), and the desk session is never
   * opened unless its install fails */
  router: routerEnabled(process.env),
  /* the watch (src/watch.ts) on the production defaults: the wall clock, the face's calendars, SEC's filings only once
   * ALPHA_EDGAR_USER_AGENT names a contact, and the news step over the Market's news reads and the desk's route */
  watchRow: {},
  /* the news step's quiet window: the Account's identity, read in process through its route's cache */
  identity: () => proxy.identity(""),
  /* the news rule's holdings: the Account's holdings and seat reads, in process through their routes' caches, and the
   * seat's name as the tree composed its row - reads only (src/news-holdings.ts); none for a disabled row, as the phone,
   * and the rule's holdings are then the file's alone */
  ...(seatRow?.disabled === true ? {} : { account: { holdings: proxy.holdings, account: proxy.reader, ...(seatRow === undefined ? {} : { seatName: seatRow.seatName }) } }),
  /* a follow listed abroad, its price: the Market's quotes read, in process (src/follow-listing.ts) */
  listing: { explore: marketProxy.explore, quotes: marketProxy.quotes },
  lessons,
});
console.log(`${BIN}: desk: ${desk.enabled ? `ledger at ${deskDir(dshHome)}` : "rows disabled (FACE_DESK=0)"}`);
/* The memory's reconcile clock (src/memory-clock.ts), beside the desk: two minutes from now and every eight hours, as
 * `gravit-face`, each run one line on the face's stderr; it never holds up or fails anything. */
if (memoryClockEnabled()) {
  memoryClock = installMemoryClock({ open: openMemory, log: (line) => { console.error(`${BIN}: ${line}`); } });
}
/* The conversation and its tasks (docs/superpowers/specs/2026-11-08-one-entry-router-design.md), unless
 * `FACE_ROUTER=0`: gravit's one router session on `gravit-router` in `$DSH_HOME/face/conversation/`, found again
 * through the desk's ledger and supervised (src/conversation.ts), ensured here before any route can use it - a
 * conversation the face cannot open or trust is one line and the face starts without it (installRouter) - then the tasks over its
 * workers (src/tasks.ts): the five task tools, the two routine tools, the two follow tools (`follow_propose`,
 * `follow_list`) and `news_stories` (src/news-tools.ts), `task_report`, `GET /data/tasks`, the relays, the boot's recovery notes,
 * the stalls. Its route is `FACE_ROUTER_MODEL`, read as `FACE_DESK_MODEL` is; the workers run on the same route. The
 * root is this process's cwd, as the desk's is. */
if (routerEnabled(process.env)) {
  const deskConversation = desk.conversation;
  const routerRoute = await resolveDeskRoute(booted.ctx as unknown as RoomContextLike, process.env.FACE_ROUTER_MODEL, console.log);
  const routerInstall = (agentCtx: object, ref: Parameters<typeof installModelSelection>[1]) => installModelSelection(agentCtx as unknown as Context, ref);
  const router = await installRouter({
    conversation: () => installConversation({
      ctx: booted.ctx as unknown as ConversationCtxLike,
      home: dshHome,
      route: routerRoute,
      installModelSelection: routerInstall,
      /* the desk's deliver, the pause's choke point: a phone turn's answer and a phone task's report go back to the
       * phone through it; with the desk off there is none, and nothing is sent */
      ...(deskConversation === undefined ? {} : { deliver: (text: string, opts: DeliverOpts) => deskConversation.deliver(text, opts) }),
      /* what a turn claimed and has not logged, for the carry over a shutdown */
      onClaimed: claimsOf(booted.ctx),
    }),
    tasks: (held) => installTasks(booted.ctx.webServer, {
      ctx: booted.ctx as unknown as TasksCtxLike,
      root: process.cwd(),
      route: routerRoute,
      installModelSelection: routerInstall,
      conversation: held,
      /* a bot task's bot: on the one roster, listed and unbroken (src/task-worker.ts `rosterBots`) */
      bots: rosterBots(dshHome, allBots),
      /* a strategy task's strategy: one the memory knows, its folder strategies/<name> made on demand */
      strategy: workerStrategy(openMemory, process.cwd()),
      ...(desk?.enabled ? { deskLines: () => desk!.lines() } : {}),
      /* the routine and follow tools' stores, the desk's home, the desk on or off */
      home: dshHome,
      /* a listed follow is checked against the Market's own reads, in process */
      listing: { explore: marketProxy.explore, quotes: marketProxy.quotes },
      isTrusted: isTrustedDataRequest,
    }),
    fence: () => conversationFence(conversationDir(dshHome)),
  });
  if ("sessionId" in router) {
    conversation = router.conversation;
    tasks = router.tasks;
    console.log(`${BIN}: conversation: ${router.sessionId} on ${routerRoute.provider}/${routerRoute.model}`);
  }
  /* the phone reaches the conversation from here on; a conversation that could not be installed leaves it the desk
   * session's, as with FACE_ROUTER=0 */
  desk.bindRouter("sessionId" in router ? phoneConversation(router.conversation, router.tasks.ops) : undefined);
  /* (the conversation answers what a graceful stop carried only once bound, the outlet set - src/desk.ts) */
} else {
  console.log(`${BIN}: conversation: off (FACE_ROUTER=0)`);
}
/* Every route is mounted: only now may the gateway admit a browser stream
 * (bootFace was told `deferReady`). It re-checks that the root is still
 * active and throws otherwise - into `installFailLoud` above, which releases
 * the tree and exits 1 rather than serving a face that can never stream. */
booted.commitReady();
/* The URL line belongs to the shell, not to the webserver plugin (which states
 * outright that it never prints). This is that shell. Host and port are read
 * back off the service rather than off the config, so an OS-assigned port
 * reports the port that actually bound.
 *
 * The URL carries `?token=`: the per-process launch token Connection mints
 * (32 random bytes, new on every start; NEW packages/client/connection/src/
 * browser-auth.ts:52-58, 223-227), the ONLY input that mints the browser
 * cookie (static.ts). The upstream printer does the same (NEW
 * packages/bundle/web-app/src/index.ts:252-289). The cookie is bound to the
 * exact authority — `127.0.0.1:3090` and `localhost:3090` are two sign-ins
 * (browser-auth.ts:69-78, 106-108) — and its signing secret persists in the
 * credentials store, so it survives restarts for its 30 days. */
/* Under FACE_BIND (the agent box) the bound host is not where a browser goes:
 * the URL stays loopback, where the box publishes the port, and the line
 * names the bind instead. */
const bind = faceBind();
const widened = bind !== "127.0.0.1";
const baseUrl = `http://${widened ? "127.0.0.1" : booted.ctx.webServer.host}:${booted.ctx.webServer.port}/`;
console.log(
  `${BIN}: ${connection.authenticatedUrl(baseUrl)} (profile: ${profileName})` +
    (widened ? ` · listening on ${bind}` : ""),
);
console.log(
  `${BIN}: the ?token= is a per-process secret: it mints a 30-day cookie for this host:port;` +
    ` later visits to the plain URL work`,
);
console.log(`${BIN}: rooms: dispatch registered; caps ${JSON.stringify(room.caps)}`);
