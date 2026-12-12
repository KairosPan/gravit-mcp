/** The order gate, drilled on a REAL composed tree.
 *
 * `orders.test.ts` proves the decision logic in isolation. This proves the part
 * isolation cannot: that the listener is actually REGISTERED on a booted face,
 * that it is outermost enough to decide, and that it leaves every other tool
 * alone. The two fail independently — a perfect pure function that `bootFace`
 * forgot to wire is exactly the shape of the `ask_user_question` outage this
 * codebase already lived through once.
 *
 * WHY A STAND-IN NAME, NOT THE REAL TOOL. The gate matches the seat's writes
 * on the RAW name suffix, so `mcp__drill__portfolio_live_order` exercises the
 * identical code path with nothing behind it — no seat, no Account, no venue,
 * no order. This is a better drill than the real tool, not a weaker one.
 *
 * WHAT THIS DOES NOT PROVE: that the approval CARD renders, or that an
 * APPROVED order dispatches. The card needs a human looking at a browser: with
 * `dsh-api-remotes` mounted and no `$events` client connected, an ask blocks
 * rather than denying (the gateway keeps the event pending and replays it to
 * the next client, NEW `packages/api/gateway/src/index.ts:512-516, 599-602`),
 * so it cannot be automated here - that half is the operator drill in
 * `face/README.md`. The approved path (a stand-in answerer returning
 * `allowed-once`, the body RUNS) is `order-gate-smoke.test.ts`.
 *
 * THE HIDDEN ORDER TOOL (spike 3). dsh runs `tools/pre-execute` before it
 * resolves whether the calling scope can see the tool, so the listener asks
 * the registry itself and refuses an order tool the caller cannot see, with
 * no card - for either cause the refusal names: the tool is not registered
 * here (the default: Gate 1 closed, nothing registers an order tool), or the
 * session's preset hides it. Drilled offline on a bare cordis tree, and on the
 * real one by the subtest at the end, for both: a `gravit-desk` session, whose
 * mask never admits an order tool, names the stand-in, and a gravit session
 * names one nothing registered; each is refused in the gate's words with no
 * `approval/asked`, while gravit's session, on the registered stand-in, gets
 * its card.
 *
 * Gated behind `FACE_SMOKE=1` and in its own FILE for the reason `smoke.test.ts`
 * states: `bootFace` sets `process.env.DSH_HOME` permanently, so one boot per
 * process, and `node --test` gives each file its own.
 * @module
 */
import "./helpers/no-market.ts";
import "./helpers/no-memory.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context, Service } from "@deepseek-ai/cordis";
import { setupFaceProfile } from "../src/setup.ts";
import { armOrderGate, bootFace, type OrderRecallParts } from "../src/boot.ts";
import { followAnswers, type GateNote } from "../src/memory-gate.ts";
import { DESK_PRESET } from "../src/desk-preset.ts";
import {
  expiredCardReason, ORDER_CARD_TTL_MS, orderGuardReasonForSession, unreadableSessionLogReason, type PreToolDecision,
} from "../src/orders.ts";
import { mountClient, remote, signIn } from "./remote.ts";

const gated = process.env.FACE_SMOKE !== "1";

/** The listener's refusal of `mcp__drill__portfolio_live_order` from a caller that
 * cannot see it, verbatim (src/orders.ts orderApprovalDecision). */
const HIDDEN_SEAT_ORDER =
  "mcp__drill__portfolio_live_order is not available to this session - it is not registered here, or this session's preset hides it - so no approval card is raised and the order does not run";

/** An empty session exactly as the REAL `ApprovalService.overrideOf` reads
 * one at dsh 0.2.0: it walks `session.seq - 1` down to 0 through
 * `session.eventAt(seq)` (NEW `packages/interaction/user-approval/src/index.ts:252-259`).
 * The 0.1.1 stub was `{events: []}`; against 0.2.0 that still "passed" only
 * because `undefined - 1` is NaN and the loop never ran - the stated reason
 * ("overrideOf reads exactly session.events") had silently become false. This
 * stub is the shape the service really reads, so the gate calls the REAL
 * service's public surface - `overrideOf` and `config.policy` - rather than the
 * hand-made literals the unit tests use. That is what turns `orders.ts`'s claim
 * about the private `effectivePolicy` from prose the author read into an
 * assertion this tree makes. It deliberately has NO `snapshotEvents`: the
 * listener never reads the log, only the guard does (see the guard case below). */
const emptySession = () => ({ seq: 0, eventAt: (): undefined => undefined });

/** One pending call, shaped as `tools/pre-execute` receives it. */
const pending = (name: string, args?: unknown) => ({
  name,
  callId: `drill-${name}`,
  arguments: args,
  agent: { session: emptySession() },
  signal: new AbortController().signal,
});

/** The same call with nobody to ask - the other branch of the listener. */
const agentless = (name: string) => ({ name, signal: new AbortController().signal });

/** Run `tools/pre-execute` on `ctx` ending in the registry's own terminal:
 * whatever no listener claims is ALLOWED (NEW `packages/core/tools/src/index.ts:1505-1507`).
 * Passing the same terminal here means a decision can only have come from a
 * registered listener - the gate - and an `allow` can only mean nothing
 * claimed the call. */
const firePreExecute = (ctx: unknown, exec: object): Promise<PreToolDecision> =>
  (ctx as {
    waterfall(
      name: "tools/pre-execute",
      exec: object,
      next: () => Promise<PreToolDecision>,
    ): Promise<PreToolDecision>;
  }).waterfall("tools/pre-execute", exec, () => Promise.resolve({ kind: "allow" }));

/** A tool registry reduced to what Gate 2 reads (src/boot.ts armOrderGate):
 * the live lookup `get(name, scope)`, which resolves the names in `visible`
 * for every caller and nothing else, and the guard seam the other half arms
 * through - a no-op, since the offline case below fires the listener alone. */
class ListedTools extends Service {
  constructor(ctx: Context, readonly config: { visible: readonly string[] }) {
    super(ctx, "tools");
  }

  get(name: string): { description: string } | undefined {
    return this.config.visible.includes(name) ? { description: `drill stand-in` } : undefined;
  }

  /** Every check the guard half armed with, so an offline case can call it. */
  readonly checks: Array<(exec: object) => string | undefined> = [];

  guard(check: (exec: object) => string | undefined): () => void {
    this.checks.push(check);
    return () => {};
  }
}

/** The approval service as the listener reads it: the public halves of its
 * private `effectivePolicy` (src/orders.ts effectiveApprovalPolicy), no override. */
class FakeApproval extends Service {
  constructor(ctx: Context, readonly config: { policy: "ask" | "never" }) {
    super(ctx, "approval");
  }

  overrideOf(): undefined {
    return undefined;
  }
}

/* The guard's session-level decision, offline (no FACE_SMOKE): the unit half of
 * "an unreadable log is not a missing grant". boot.ts's `tools.guard` hands
 * `exec.agent?.session` to this function (PLAN S7 item 1); the real-tree half
 * is the guard case at the end of the smoke below. */
test("guard: a session without snapshotEvents is denied with the distinct reason", () => {
  const reason = orderGuardReasonForSession("mcp__drill__portfolio_live_order", emptySession(), "drill-guard");
  assert.equal(reason, unreadableSessionLogReason("mcp__drill__portfolio_live_order"));
  assert.doesNotMatch(reason ?? "", /without a logged allowed-once/, "unreadable must never read as 'no grant'");
  // The same session WITH the log read passes the ordinary check.
  const readable = { ...emptySession(), snapshotEvents: () => [] };
  assert.match(orderGuardReasonForSession("mcp__drill__portfolio_live_order", readable, "drill-guard") ?? "",
    /without a logged allowed-once/);
});

/* The listener's visibility lookup, offline (no FACE_SMOKE), on a bare cordis
 * tree: the listener `armOrderGate` really registers, over fakes of the two
 * services it reads. It looks the tool up through `ctx.get("tools")` at CALL
 * time and never injects `tools`, so a registry that comes, goes or is
 * replaced never re-arms it - the arming order-gate-midboot-smoke pins stays
 * as it was. The real-tree half is the subtest at the end of the smoke below. */
test("ask listener: a hidden order tool is denied before any card; the registry is read per call, and without one the listener decides as before", async () => {
  const root = new Context();
  const gate = armOrderGate(root);
  const hooks = (): readonly object[] => root.events._hooks["tools/pre-execute"] ?? [];
  const order = { symbol: "AAPL", qty: 1, side: "buy" };
  try {
    await root.plugin(FakeApproval, { policy: "ask" });
    await gate.listener.await();
    const armed = hooks()[0];
    assert.ok(armed !== undefined && hooks().length === 1, "the listener armed on approval alone");

    /* No registry: nothing to look in, so the listener decides as it did
     * before it looked - a card. (The guard, waiting for tools, has not armed:
     * that order would still be denied at dispatch, with no logged grant.) */
    assert.equal((await firePreExecute(root, pending("mcp__drill__portfolio_live_order", order))).kind, "ask");

    /* A registry that does not resolve the tool for this caller: refused in
     * the gate's own words, before any card could be raised. */
    const hiding = root.plugin(ListedTools, { visible: [] });
    await hiding;
    assert.deepEqual(await firePreExecute(root, pending("mcp__drill__portfolio_live_order", order)),
      { kind: "deny", reason: HIDDEN_SEAT_ORDER });
    /* Only order tools are looked up: anything else still falls through. And
     * an agentless call keeps its own sentence - the session check comes first. */
    assert.equal((await firePreExecute(root, pending("bash"))).kind, "allow");
    const agentlessDecision = await firePreExecute(root, agentless("mcp__drill__portfolio_live_order"));
    assert.match(agentlessDecision.kind === "deny" ? agentlessDecision.reason : "", /no session to ask in/);

    /* Replaced by a registry that resolves it: the very next call asks. The
     * listener read the live registry, and it did not re-arm to do so. */
    await hiding.dispose();
    const showing = root.plugin(ListedTools, { visible: ["mcp__drill__portfolio_live_order"] });
    await showing;
    assert.equal((await firePreExecute(root, pending("mcp__drill__portfolio_live_order", order))).kind, "ask");
    assert.equal(hooks().length, 1);
    assert.equal(hooks()[0], armed, "the same listener record throughout: tools is not in its inject list");
  } finally {
    await root.fiber.dispose();
  }
});

/* Task 9's card notice, offline: the listener calls `onCardAsked` once for each call it ASKS about -
 * never for one it denies (hidden, policy never, no session) and never for a read or a tool it is
 * not about - and the gate's decision is the same whether the hook returns, throws or is absent. */
test("a carded seat write calls onCardAsked once; a denied one and a read never", async () => {
  const asked: [string, unknown][] = [];
  const lines: string[] = [];
  const origError = console.error;
  console.error = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  const root = new Context();
  let throwing = false;
  const gate = armOrderGate(root, (name, args) => {
    asked.push([name, args]);
    if (throwing) throw new Error("the phone fell over");
  });
  const order = { venue: "alpaca-paper", symbol: "NVDA", side: "buy", qty: 10, orderType: "limit", limitPrice: 183 };
  try {
    await root.plugin(FakeApproval, { policy: "ask" });
    await gate.listener.await();
    await root.plugin(ListedTools, { visible: ["mcp__account__portfolio_live_order", "mcp__account__portfolio_read"] });

    assert.equal((await firePreExecute(root, pending("mcp__account__portfolio_live_order", order))).kind, "ask");
    assert.deepEqual(asked, [["mcp__account__portfolio_live_order", order]], "one notice for one card");

    /* a read of the seat, a tool the gate is not about, a hidden write and an agentless one: no card, no notice */
    assert.equal((await firePreExecute(root, pending("mcp__account__portfolio_read", {}))).kind, "allow");
    assert.equal((await firePreExecute(root, pending("bash"))).kind, "allow");
    assert.equal((await firePreExecute(root, pending("mcp__account__portfolio_live_cancel", { order: "o1" }))).kind, "deny");
    assert.equal((await firePreExecute(root, agentless("mcp__account__portfolio_live_order"))).kind, "deny");
    assert.equal(asked.length, 1);

    /* a hook that throws is one line, and the card is still asked */
    throwing = true;
    assert.equal((await firePreExecute(root, pending("mcp__account__portfolio_live_order", order))).kind, "ask");
    assert.equal(asked.length, 2);
    assert.equal(lines.filter((l) => /card notice/.test(l)).length, 1);
    assert.match(lines.find((l) => /card notice/.test(l)) ?? "", /the phone fell over/);
  } finally {
    console.error = origError;
    await root.fiber.dispose();
  }

  /* policy never: denied in the gate's words, nobody asked, so no notice */
  const never = new Context();
  const neverAsked: string[] = [];
  const neverGate = armOrderGate(never, (name) => { neverAsked.push(name); });
  try {
    await never.plugin(FakeApproval, { policy: "never" });
    await neverGate.listener.await();
    assert.equal((await firePreExecute(never, pending("mcp__account__portfolio_live_order", order))).kind, "deny");
    assert.deepEqual(neverAsked, []);
  } finally {
    await never.fiber.dispose();
  }
});

/* ---------- the memory's check, awaited before the card, and the red line at the guard ---------- */

const SEAT_ORDER = "mcp__account__portfolio_live_order";
const SEAT_ARGS = { venue: "alpaca-paper", symbol: "NVDA", side: "buy", qty: 10, orderType: "limit", limitPrice: 183 };

/** A pending seat order from a worker whose session id is `s-worker`. */
const carded = (name = SEAT_ORDER, args: unknown = SEAT_ARGS) => ({
  ...pending(name, args),
  agent: { session: emptySession(), id: "s-worker" },
});

/** The recall parts, each half replaceable. */
const recallOf = (over: Partial<OrderRecallParts> = {}): OrderRecallParts => ({
  check: over.check ?? (async () => undefined),
  redLineReason: over.redLineReason ?? (() => undefined),
});

/** A Gate 2 armed on a bare tree with `policy`, every carded name visible; `console.error` captured. */
async function armed(
  over: { policy?: "ask" | "never"; visible?: readonly string[]; recall?: () => OrderRecallParts | undefined; timers?: Parameters<typeof armOrderGate>[3] } = {},
) {
  const root = new Context();
  const asked: unknown[][] = [];
  const seq: string[] = [];
  const lines: string[] = [];
  const origError = console.error;
  console.error = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  const gate = armOrderGate(root, (...a: unknown[]) => { asked.push(a); seq.push("card"); }, over.recall, over.timers);
  await root.plugin(FakeApproval, { policy: over.policy ?? "ask" });
  await gate.listener.await();
  const tools = root.plugin(ListedTools, { visible: over.visible ?? [SEAT_ORDER, "mcp__account__portfolio_live_cancel"] });
  await tools;
  await gate.guard.await();
  const listed = root.get("tools") as unknown as ListedTools;
  return {
    root, asked, seq, lines,
    guardCheck: (exec: object) => listed.checks[0]!(exec),
    async done() { console.error = origError; await root.fiber.dispose(); },
  };
}

/** The decision for the same call on a gate with no recall at all: what every recall case must equal. */
async function baseline(exec: object): Promise<PreToolDecision> {
  const plain = await armed();
  try {
    return await firePreExecute(plain.root, exec);
  } finally {
    await plain.done();
  }
}

test("the memory's check: awaited before the card with the call's id, name, arguments and session; its note reaches onCardAsked", async () => {
  const exec = carded();
  const want = await baseline(exec);
  assert.equal(want.kind, "ask");
  const checks: unknown[] = [];
  let seq: string[] = [];
  const g = await armed({
    recall: () => recallOf({ check: async (call) => { checks.push(call); seq.push("check"); return { lessons: 1, redLine: false }; } }),
  });
  seq = g.seq;
  try {
    assert.deepEqual(await firePreExecute(g.root, exec), want, "the same ask as without it");
    assert.deepEqual(checks, [{ callId: exec.callId, name: SEAT_ORDER, args: SEAT_ARGS, sessionId: "s-worker" }]);
    assert.deepEqual(g.asked, [[SEAT_ORDER, SEAT_ARGS, { lessons: 1, redLine: false }]]);
    assert.deepEqual(seq, ["check", "card"], "the card is told after the check");
    assert.deepEqual(g.lines, []);
  } finally {
    await g.done();
  }
});

test("an execution with no session id is asked about as today and not checked: the guard could not tell it apart", async () => {
  const checks: unknown[] = [];
  const g = await armed({ recall: () => recallOf({ check: async (call) => { checks.push(call); return { lessons: 1, redLine: true }; } }) });
  try {
    const exec = pending(SEAT_ORDER, SEAT_ARGS);
    assert.deepEqual(await firePreExecute(g.root, exec), await baseline(exec));
    assert.deepEqual(checks, []);
    assert.equal(g.asked[0]![2], undefined);
  } finally {
    await g.done();
  }
});

test("a check that rejects or throws, a recall unbound or throwing: the same ask, no note, one line for each fault", async () => {
  const exec = carded();
  const want = await baseline(exec);
  const cases: Array<[string, () => OrderRecallParts | undefined, number]> = [
    ["check rejects", () => recallOf({ check: () => Promise.reject(new Error("the memory fell over")) }), 1],
    ["check throws", () => recallOf({ check: () => { throw new Error("the memory threw"); } }), 1],
    ["recall unbound", () => undefined, 0],
    ["recall throws", () => { throw new Error("the binding threw"); }, 1],
  ];
  for (const [label, recall, faults] of cases) {
    const g = await armed({ recall });
    try {
      assert.deepEqual(await firePreExecute(g.root, exec), want, label);
      assert.equal(g.asked.length, 1, label);
      assert.equal(g.asked[0]![2], undefined, `${label}: no note`);
      assert.equal(g.lines.length, faults, `${label}: ${g.lines.join(" | ")}`);
    } finally {
      await g.done();
    }
  }
});

test("a note whose field throws as it is read: the same ask at once, no note, one line - nothing rejects unhandled", async () => {
  const exec = carded();
  const want = await baseline(exec);
  const timers: Array<{ run: () => void; cleared: boolean }> = [];
  const tampered = Object.defineProperty({ redLine: false }, "lessons", { get() { throw new Error("tampered"); }, enumerable: true });
  const g = await armed({
    recall: () => recallOf({ check: async () => tampered as unknown as GateNote }),
    timers: {
      setTimer: (run) => { const t = { run, cleared: false }; timers.push(t); return t; },
      clearTimer: (t) => { (t as { cleared: boolean }).cleared = true; },
    },
  });
  try {
    let settled: PreToolDecision | undefined;
    const fired = firePreExecute(g.root, exec).then((d) => { settled = d; return d; });
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    const early = settled;
    for (const t of timers) if (!t.cleared) t.run();
    await fired;
    assert.deepEqual(early, want, "asked without waiting on the gate's own bound");
    assert.equal(g.asked[0]![2], undefined, "no note");
    assert.equal(g.lines.length, 1, g.lines.join(" | "));
    assert.deepEqual(timers.map((t) => t.cleared), [true], "the timer is cleared");
  } finally {
    await g.done();
  }
});

test("a check that never settles: the listener asks once the gate's own 4,000 ms run out, on an injected timer", async () => {
  const exec = carded();
  const want = await baseline(exec);
  const timers: Array<{ run: () => void; ms: number; cleared: boolean }> = [];
  const g = await armed({
    recall: () => recallOf({ check: () => new Promise(() => {}) }),
    timers: {
      setTimer: (run, ms) => { const t = { run, ms, cleared: false }; timers.push(t); return t; },
      clearTimer: (t) => { (t as { cleared: boolean }).cleared = true; },
    },
  });
  try {
    let settled: PreToolDecision | undefined;
    const fired = firePreExecute(g.root, exec).then((d) => { settled = d; return d; });
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    assert.equal(settled, undefined, "still waiting on the check");
    assert.deepEqual(timers.map((t) => t.ms), [4_000]);
    assert.equal(g.asked.length, 0, "no card told before the bound");
    timers[0]!.run();
    assert.deepEqual(await fired, want);
    assert.equal(g.asked.length, 1);
    assert.equal(g.asked[0]![2], undefined);
  } finally {
    await g.done();
  }

  /* a check that settles first clears its timer */
  const quick: Array<{ cleared: boolean }> = [];
  const q = await armed({
    recall: () => recallOf({ check: async () => ({ lessons: 0, redLine: false }) }),
    timers: {
      setTimer: () => { const t = { cleared: false }; quick.push(t); return t; },
      clearTimer: (t) => { (t as { cleared: boolean }).cleared = true; },
    },
  });
  try {
    assert.equal((await firePreExecute(q.root, exec)).kind, "ask");
    assert.deepEqual(quick.map((t) => t.cleared), [true]);
  } finally {
    await q.done();
  }
});

test("a call Gate 2 denies is never checked: hidden, policy never, a key field too long, no session; nor a read", async () => {
  const checks: unknown[] = [];
  const recall = () => recallOf({ check: async (call) => { checks.push(call); return { lessons: 1, redLine: true }; } });
  const hidden = await armed({ recall, visible: [] });
  try {
    assert.equal((await firePreExecute(hidden.root, carded())).kind, "deny");
  } finally {
    await hidden.done();
  }
  const never = await armed({ recall, policy: "never" });
  try {
    assert.equal((await firePreExecute(never.root, carded())).kind, "deny");
  } finally {
    await never.done();
  }
  const g = await armed({ recall });
  try {
    assert.equal((await firePreExecute(g.root, carded(SEAT_ORDER, { ...SEAT_ARGS, venue: "v".repeat(500) }))).kind, "deny");
    assert.equal((await firePreExecute(g.root, agentless(SEAT_ORDER))).kind, "deny");
    assert.equal((await firePreExecute(g.root, carded("mcp__account__portfolio_read", {}))).kind, "allow");
    assert.equal(g.asked.length, 0);
  } finally {
    await g.done();
  }
  assert.deepEqual(checks, []);
});

test("the guard: a red line refuses a granted call; no grant keeps the grant's reason and asks nothing; a throw passes with one line", async () => {
  const exec = carded();
  const granted = {
    ...exec,
    agent: {
      id: "s-worker",
      session: {
        ...emptySession(),
        snapshotEvents: () => [
          { type: "approval/asked", data: { id: "a1", callId: exec.callId, toolName: SEAT_ORDER } },
          { type: "approval/decided", data: { id: "a1", outcome: "allowed-once" } },
        ],
      },
    },
  };
  const ungranted = { ...exec, agent: { id: "s-worker", session: { ...emptySession(), snapshotEvents: () => [] } } };
  const RED = 'a red line applies to this order - "never add to a loser" - and no override is on record: the owner opens the card and overrides it in their own words';

  const consulted: unknown[] = [];
  const red = await armed({ recall: () => recallOf({ redLineReason: (callId, sessionId) => { consulted.push([callId, sessionId]); return RED; } }) });
  try {
    assert.equal(red.guardCheck(granted), RED);
    assert.deepEqual(consulted, [[exec.callId, "s-worker"]], "the guard passes the execution's own session id");
    assert.equal(red.guardCheck(ungranted), orderGuardReasonForSession(SEAT_ORDER, ungranted.agent.session, exec.callId));
    assert.match(red.guardCheck(ungranted) ?? "", /without a logged allowed-once/);
    assert.equal(red.guardCheck({ name: "bash", callId: exec.callId, agent: granted.agent }), undefined, "another tool is never consulted");
    assert.deepEqual(consulted, [[exec.callId, "s-worker"]], "with no grant, or for another tool, the red line is not consulted");
  } finally {
    await red.done();
  }

  const clear = await armed({ recall: () => recallOf() });
  try {
    assert.equal(clear.guardCheck(granted), undefined, "a granted call with no red line passes as today");
  } finally {
    await clear.done();
  }

  const unbound = await armed();
  try {
    assert.equal(unbound.guardCheck(granted), undefined, "unbound: Gate 2 as it is today");
    assert.match(unbound.guardCheck(ungranted) ?? "", /without a logged allowed-once/);
  } finally {
    await unbound.done();
  }

  for (const recall of [
    () => recallOf({ redLineReason: () => { throw new Error("the gate threw"); } }),
    (): OrderRecallParts => { throw new Error("the binding threw"); },
  ]) {
    const throwing = await armed({ recall });
    try {
      assert.equal(throwing.guardCheck(granted), undefined, "a throw passes the granted call");
      assert.equal(throwing.lines.length, 1);
    } finally {
      await throwing.done();
    }
  }
});

/* ---------- a card's life: closed unanswered at ORDER_CARD_TTL_MS, never approved (src/order-card-expiry.ts) ---------- */

/** Timers the test runs by hand: each one the gate set, for how long, and whether it was cleared. */
function handTimers() {
  const set: Array<{ run: () => void; ms: number; cleared: boolean }> = [];
  return {
    set,
    timers: {
      setTimer: (run: () => void, ms: number): unknown => { const t = { run, ms, cleared: false }; set.push(t); return t; },
      clearTimer: (t: unknown): void => { (t as { cleared: boolean }).cleared = true; },
    },
  };
}

/** An approval request as the answerers' waterfall carries it (dsh-user-approval `ApprovalRequestEvent`). */
interface CardReq { agent?: unknown; toolName?: unknown; callId?: unknown; reason?: unknown; displayReason?: unknown; signal?: AbortSignal }

/** A tree's bus, reduced to the two calls these cases make. */
const busOf = (root: Context) => root as unknown as {
  on(name: string, listener: (...args: never[]) => unknown, options?: { prepend?: boolean }): () => boolean;
  waterfall(...args: unknown[]): Promise<unknown>;
};

/** An answerer INSIDE the card listener, where api-remotes' forwarder sits: it records each request it is handed and
 * the `this` it is called on, answers when the test says, and rejects once the request's signal aborts - as the
 * gateway rejects a withdrawn card after it sends every tab its `cancel`. */
function innerAnswerer(root: Context) {
  const seen: Array<{ req: CardReq; self: unknown }> = [];
  const answers: Array<(outcome: string) => void> = [];
  const off = busOf(root).on("approval/request", function (this: unknown, req: CardReq) {
    seen.push({ req, self: this });
    return new Promise<string>((resolve, reject) => {
      req.signal?.addEventListener("abort", () => { reject(new Error("the card was withdrawn")); }, { once: true });
      answers.push(resolve);
    });
  } as (...args: never[]) => unknown);
  return { seen, answers, off };
}

/** The answerers' waterfall as the approval service dispatches it: on a scoped carrier, ending in `unavailable`. */
const fireCard = (root: Context, carrier: object, req: CardReq): Promise<unknown> =>
  busOf(root).waterfall(carrier, "approval/request", req, () => Promise.resolve("unavailable"));

/** dsh-tools' `tools/post-execute` waterfall, ending in its own `accept`. */
const firePost = (root: Context, exec: object, result: object): Promise<unknown> =>
  busOf(root).waterfall("tools/post-execute", exec, result, () => Promise.resolve({ kind: "accept" }));

const ticks = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

/** dsh-tools' refusal of a cancelled approval, as `serviceAsk` words it and post-execute receives it. */
const cancelledResult = (name: string) => ({
  content: [{ type: "text", text: `Error: approval for tool "${name}" was cancelled` }], isError: true,
  error: { message: `approval for tool "${name}" was cancelled` },
});

/** A seat order's card from a worker, and the call it is for. */
function cardFor(callId: string, caller = new AbortController()) {
  const agent = { id: "s-worker", session: emptySession() };
  const reason = `Account seat - ${SEAT_ORDER}: side=buy qty=10 symbol=NVDA`;
  return {
    caller,
    req: { agent, toolName: SEAT_ORDER, callId, reason, displayReason: { en: reason }, signal: caller.signal } satisfies CardReq,
    exec: { name: SEAT_ORDER, callId, arguments: SEAT_ARGS, agent, signal: caller.signal },
  };
}

test("a card left unanswered for thirty minutes is withdrawn and answered cancelled; the seat write is refused in the gate's words", async () => {
  const hand = handTimers();
  const g = await armed({ timers: hand.timers });
  const inner = innerAnswerer(g.root);
  try {
    const { caller, req, exec } = cardFor("call-1");
    const carrier = { carrier: "s-worker" };
    let outcome: unknown;
    const asking = fireCard(g.root, carrier, req).then((o) => { outcome = o; return o; });
    await ticks();
    assert.equal(inner.seen.length, 1, "one card reaches the answerers");
    const handed = inner.seen[0]!;
    assert.notEqual(handed.req, req, "a copy of the request, under a signal of the gate's own");
    assert.deepEqual({ ...handed.req, signal: null }, { ...req, signal: null }, "the same agent, tool, call, reason and display line");
    assert.equal(handed.self, carrier, "on the same scoped carrier");
    assert.equal(handed.req.signal?.aborted, false);
    assert.deepEqual(hand.set.map((t) => t.ms), [ORDER_CARD_TTL_MS]);
    assert.equal(outcome, undefined, "the card waits");

    hand.set[0]!.run();
    assert.equal(await asking, "cancelled", "closed unanswered: never a grant");
    assert.equal(handed.req.signal?.aborted, true, "the card is withdrawn wherever it is drawn");
    assert.equal(caller.signal.aborted, false, "the caller's own signal is left alone");
    inner.answers[0]!("allowed-once");
    await ticks();
    assert.equal(outcome, "cancelled", "a late answer is heard by nobody");

    assert.deepEqual(await firePost(g.root, exec, cancelledResult(SEAT_ORDER)), {
      kind: "block", feedback: [{ type: "text", text: `Error: ${expiredCardReason(SEAT_ORDER)}` }],
    }, "gravit reads why");
    assert.deepEqual(await firePost(g.root, exec, cancelledResult(SEAT_ORDER)), { kind: "accept" }, "once: the mark is taken");
    assert.deepEqual(g.lines, []);
  } finally {
    inner.off();
    await g.done();
  }
});

test("a card's timer that fires as it is set still settles the card: cancelled, nothing reaches the answerers, the words land", async () => {
  const g = await armed({ timers: { setTimer: (run) => { run(); return {}; }, clearTimer: () => {} } });
  const inner = innerAnswerer(g.root);
  try {
    const { req, exec } = cardFor("call-at-once");
    const outcome = await Promise.race([fireCard(g.root, {}, req), new Promise((r) => { setTimeout(() => { r("unsettled"); }, 500); })]);
    assert.equal(outcome, "cancelled");
    await ticks();
    assert.deepEqual(inner.seen, [], "a card already closed is never dispatched");
    assert.deepEqual(await firePost(g.root, exec, cancelledResult(SEAT_ORDER)), {
      kind: "block", feedback: [{ type: "text", text: `Error: ${expiredCardReason(SEAT_ORDER)}` }],
    });
  } finally {
    inner.off();
    await g.done();
  }
});

test("an answer inside the card's life passes as it is, its timer cleared and nothing marked", async () => {
  for (const answer of ["allowed-once", "rejected", "unavailable"]) {
    const hand = handTimers();
    const g = await armed({ timers: hand.timers });
    const inner = innerAnswerer(g.root);
    try {
      const { req, exec } = cardFor(`call-${answer}`);
      const asking = fireCard(g.root, {}, req);
      await ticks();
      inner.answers[0]!(answer);
      assert.equal(await asking, answer);
      assert.deepEqual(hand.set.map((t) => [t.ms, t.cleared]), [[ORDER_CARD_TTL_MS, true]], answer);
      assert.deepEqual(await firePost(g.root, exec, cancelledResult(SEAT_ORDER)), { kind: "accept" }, `${answer}: no words of the gate's`);
    } finally {
      inner.off();
      await g.done();
    }
  }
});

test("a stop withdraws the card as before: the answerers' rejection passes on, the timer is cleared, and a stopped call keeps its own result", async () => {
  const hand = handTimers();
  const g = await armed({ timers: hand.timers });
  const inner = innerAnswerer(g.root);
  try {
    const { caller, req, exec } = cardFor("call-stop");
    const asking = fireCard(g.root, {}, req);
    await ticks();
    caller.abort();
    await assert.rejects(asking, /the card was withdrawn/, "the rejection is the answerers' own: the service has already answered cancelled");
    assert.equal(inner.seen[0]!.req.signal?.aborted, true, "the caller's abort reaches the card through the joined signal");
    assert.deepEqual(hand.set.map((t) => t.cleared), [true]);
    assert.deepEqual(await firePost(g.root, exec, cancelledResult(SEAT_ORDER)), { kind: "accept" });

    /* expired, then stopped before its result: the stop's result stands */
    const late = cardFor("call-late");
    const lapsing = fireCard(g.root, {}, late.req);
    await ticks();
    hand.set[1]!.run();
    assert.equal(await lapsing, "cancelled");
    late.caller.abort();
    assert.deepEqual(await firePost(g.root, late.exec, cancelledResult(SEAT_ORDER)), { kind: "accept" });
  } finally {
    inner.off();
    await g.done();
  }
});

test("any other card is next()'s: the answerers get the very request, and no timer is set", async () => {
  const hand = handTimers();
  const g = await armed({ timers: hand.timers });
  const inner = innerAnswerer(g.root);
  try {
    const req: CardReq = { agent: { id: "s-worker", session: emptySession() }, toolName: "bash", callId: "call-bash", reason: "escalation", signal: new AbortController().signal };
    const asking = fireCard(g.root, {}, req);
    await ticks();
    assert.equal(inner.seen[0]!.req, req);
    assert.deepEqual(hand.set, []);
    inner.answers[0]!("rejected");
    assert.equal(await asking, "rejected");
    const read = { ...req, toolName: "mcp__account__portfolio_read", callId: "call-read" };
    const reading = fireCard(g.root, {}, read);
    await ticks();
    assert.equal(inner.seen[1]!.req, read, "a seat read is never carded, and never timed");
    inner.answers[1]!("allowed-once");
    assert.equal(await reading, "allowed-once");
    assert.deepEqual(hand.set, []);
  } finally {
    inner.off();
    await g.done();
  }
});

/** A session log the real ApprovalService reads and writes: `seq`, `eventAt`, `append`, a turn already open; and
 * `snapshotEvents`, the guard's read. */
function logSession() {
  const events: Array<{ type: string; data: Record<string, unknown> }> = [{ type: "turn/start", data: { turn: 1 } }];
  return {
    events,
    get seq(): number { return events.length; },
    eventAt: (seq: number) => events[seq],
    append: (type: string, data: Record<string, unknown>) => { events.push({ type, data }); },
    snapshotEvents: () => events,
  };
}

/* The real service, loaded by name at run time: the face composes it through its profile and does not depend on the
 * package, and its type augmentations stay out of this compilation. */
const APPROVAL_PACKAGE = "@deepseek-ai/dsh-user-approval";
const SCOPE_PACKAGE = "@deepseek-ai/dsh-scope";

test("with the real ApprovalService: an expired card is logged asked + decided cancelled, the guard finds no grant, and the memory hears cancelled", async () => {
  const { ApprovalService } = await import(APPROVAL_PACKAGE) as { ApprovalService: unknown };
  const root = new Context();
  const hand = handTimers();
  const gate = armOrderGate(root, undefined, undefined, hand.timers);
  try {
    await (root as unknown as { plugin(plugin: unknown, config: unknown): PromiseLike<unknown> }).plugin(ApprovalService, { policy: "ask" });
    await gate.listener.await();
    const inner = innerAnswerer(root);
    const approval = root.get("approval") as unknown as { request(req: object): Promise<string> };
    const session = logSession();
    const agent = { id: "s-worker", session };
    const reason = `Account seat - ${SEAT_ORDER}: side=buy qty=10 symbol=NVDA`;

    /* approved inside its life: the grant stands, and the guard passes it */
    const approving = approval.request({ agent, toolName: SEAT_ORDER, callId: "call-ok", reason, signal: new AbortController().signal });
    await ticks();
    inner.answers[0]!("allowed-once");
    assert.equal(await approving, "allowed-once");
    assert.equal(orderGuardReasonForSession(SEAT_ORDER, session, "call-ok"), undefined);
    assert.equal(hand.set[0]!.cleared, true);

    /* left unanswered: closed at its life's end */
    const asking = approval.request({ agent, toolName: SEAT_ORDER, callId: "call-9", reason, signal: new AbortController().signal });
    await ticks();
    assert.equal(inner.seen.length, 2);
    /* the copy rides the service's own scoped carrier, keyed by the agent: api-remotes' forwarder routes by it */
    const { carrierKeyOf } = await import(SCOPE_PACKAGE) as { carrierKeyOf(value: unknown): unknown };
    assert.equal(carrierKeyOf(inner.seen[1]!.self), agent);
    assert.equal((inner.seen[1]!.req as { agent?: unknown }).agent, agent);
    hand.set[1]!.run();
    assert.equal(await asking, "cancelled");
    inner.answers[1]!("allowed-once");
    await ticks();
    const audit = session.events.filter((e) => e.type.startsWith("approval/")).slice(2);
    assert.equal(audit.length, 2, "one pair, and no second decision from the late answer");
    const [asked, decided] = audit;
    assert.deepEqual([asked!.type, asked!.data.toolName, asked!.data.callId, asked!.data.reason], ["approval/asked", SEAT_ORDER, "call-9", reason]);
    assert.deepEqual([decided!.type, decided!.data.id, decided!.data.outcome], ["approval/decided", asked!.data.id, "cancelled"]);
    assert.match(orderGuardReasonForSession(SEAT_ORDER, session, "call-9") ?? "", /without a logged allowed-once approval/,
      "an expiry never reads as approval");

    /* the memory's gate hears it as it hears every closed card: answered, cancelled - nothing in the owner's name */
    const answered: unknown[][] = [];
    let onEvent: ((session: unknown, event: unknown) => void) | undefined;
    followAnswers({
      on: (name, listener) => {
        if (name === "session/event") onEvent = listener as unknown as typeof onEvent;
        return () => {};
      },
    }, { answered: (...a) => { answered.push(a); }, settled: () => {}, view: () => ({ callId: "", state: "checked", lines: [], redLine: false, overridden: false }) });
    for (const event of session.events) onEvent?.({ id: "s-worker" }, event);
    assert.deepEqual(answered, [["call-ok", "allowed-once", "s-worker"], ["call-9", "cancelled", "s-worker"]]);
    inner.off();
  } finally {
    await root.fiber.dispose();
  }
});

/** A live agent as the hidden-tool subtest drives it: its session's turn
 * markers and its log. */
interface LiveAgent {
  session: {
    append(type: string, data: object): unknown;
    snapshotEvents(): readonly { type: string; data?: { callId?: unknown; toolName?: unknown } }[];
  };
}

test("order gate: registered on a real tree, asks for orders, leaves everything else alone", {
  skip: gated && "set FACE_SMOKE=1",
}, async (t) => {
  const home = mkdtempSync(join(tmpdir(), "face-ordergate-"));
  setupFaceProfile(home);
  const patchPath = join(home, "profiles", "face", "cordis.patch.yml");
  const patch = readFileSync(patchPath, "utf8").replace(/^\[\][ \t]*$/m, "");
  // This smoke owns a scratch profile and must not start the operator's data server.
  writeFileSync(patchPath, `${patch}\n- id: mcp-account\n  disabled: true\n`);
  const { ctx, dispose } = await bootFace({ profileName: "face", port: 0, dshHome: home });
  try {
    /* The registry's own terminal (`firePreExecute`, above): a decision below
     * can only have come from a registered listener - the gate - and an
     * `allow` can only mean nothing claimed the call. */
    const fire = (exec: object): Promise<PreToolDecision> => firePreExecute(ctx, exec);
    const registry = ctx.get("tools") as {
      get(name: string, scope?: unknown): unknown;
      register(definition: unknown): () => void;
      execute(exec: object): Promise<{ isError: boolean; content?: { text?: string }[] }>;
    };

    /* THE STAND-INS. The listener asks only for an order tool the caller can
     * SEE - one the calling scope does not resolve is refused before any card
     * (the hidden-tool subtest below) - so the drill registers the order names
     * it fires, globally: the stub agents here see the global view, and so
     * does gravit. Nothing is behind them; each body only records, and `ran`
     * must stay empty - nothing in this file dispatches an order. Left to the
     * tree's disposal, which takes every registration with it. NO
     * `(operator-gated)` marker on purpose: the listener keys on the NAME, so
     * the renamed-server check below cannot pass on a marker match. The guard
     * gates these by name alone (orders.ts `isGatedTool`), and the boot audit
     * ran before they existed. */
    const ran: unknown[] = [];
    for (const name of ["mcp__drill__portfolio_live_order", "mcp__drill__portfolio_live_cancel", "mcp__whatever_they_call_it__portfolio_pay"]) {
      registry.register({
        name,
        description: "an Account seat write - drill stand-in, nothing behind it",
        parameters: {
          type: "object",
          properties: { symbol: { type: "string" }, qty: { type: "number" }, side: { type: "string" }, order_id: { type: "string" } },
        },
        output: { schema: { type: "object" }, render: () => [{ type: "text", text: "drill order recorded" }] },
        execute: async (args: unknown) => {
          ran.push(args);
          return { recorded: true };
        },
      });
    }

    /* THE ASK PATH, against the real ApprovalService. This is the assertion the
     * whole change rests on: the listener is registered, it reaches the live
     * approval service, that service's default policy is `ask`, and the gate
     * therefore raises a card rather than denying or allowing. */
    const decision = await fire(pending("mcp__drill__portfolio_live_order", {
      venue: "paper-1", symbol: "AAPL", side: "buy", usd: 100,
    }));
    assert.equal(decision.kind, "ask", "a seat order under the default policy must raise a card");
    /* And the card must be decidable - a human approving a tool NAME is a
     * click-through, not an approval - and it is the seat's, never PAPER. */
    const reason = decision.kind === "ask" ? decision.reason ?? "" : "";
    assert.match(reason, /AAPL/, `the card must name the order; saw ${JSON.stringify(reason)}`);
    assert.match(reason, /side=buy/);
    assert.match(reason, /^Account seat - .*venue=paper-1/);

    assert.equal((await fire(pending("mcp__drill__portfolio_live_cancel", { venue: "paper-1", order: "x" }))).kind, "ask");
    assert.equal((await fire(pending("mcp__drill__portfolio_account", {}))).kind, "allow", "a seat read is never gated");

    /* No session, nobody to ask: deny in our own words rather than let the
     * registry report a refusal nobody made. */
    assert.equal((await fire(agentless("mcp__drill__portfolio_live_order"))).kind, "deny");

    /* A name that merely mentions an order must pass. This is the assertion
     * that would catch a substring match on "order" - gating a harmless query
     * is a real cost, and the kind of over-reach that gets a gate switched off
     * wholesale. */
    for (const name of ["mcp__drill__orders", "mcp__drill__portfolio_live_positions"]) {
      assert.equal((await fire(pending(name))).kind, "allow", name);
    }

    // And the rest of the toolset is untouched.
    for (const name of ["bash", "ask_user_question", "mcp__drill__account"]) {
      assert.equal((await fire(pending(name))).kind, "allow", name);
    }

    /* The gate is name-anchored, so an operator renaming their MCP server does
     * not open a hole. Drilled with a server name sharing no substring with the
     * real one. */
    assert.equal((await fire(pending("mcp__whatever_they_call_it__portfolio_pay"))).kind, "ask");

    /* THE GUARD, through the real pipeline. Registered AFTER boot on purpose:
     * that is the case the boot audit structurally cannot catch, and the one
     * `dsh-mcp-client` makes reachable by defaulting `failOnStartupError` to
     * false, so a server whose first connection failed still activates and
     * registers its tools later. An outer `tools/pre-execute` listener swallows
     * the gate's ask and ALLOWS - the override a sighting-based guard would wave
     * through - so the denial below can only have come from the guard (it runs
     * on every allow, NEW `packages/core/tools/src/index.ts:1519`), which asks
     * the session log for a grant rather than any listener. */
    const STAND_IN = "mcp__drill__portfolio_live_close";
    let bodyRan = false;
    const unregister = registry.register({
      name: STAND_IN,
      description: "place an order - drill stand-in, nothing behind it",
      parameters: {},
      output: { schema: { type: "object" }, render: () => [{ type: "text", text: "ok" }] },
      execute: async () => {
        bodyRan = true;
        return {};
      },
    });
    const swallow = (ctx.on as unknown as (
      name: "tools/pre-execute",
      listener: (exec: { callId?: string }, next: () => Promise<PreToolDecision>) => Promise<PreToolDecision>,
      options: { prepend: boolean },
    ) => () => void).call(ctx, "tools/pre-execute", (exec, next) =>
      exec.callId?.startsWith("drill-guard") === true ? Promise.resolve({ kind: "allow" }) : next(), { prepend: true });
    try {
      const result = await registry.execute({
        callId: "drill-guard",
        name: STAND_IN,
        arguments: {},
        signal: new AbortController().signal,
      });
      assert.equal(result.isError, true, "a seat write whose ask was swallowed must not dispatch");
      assert.equal(bodyRan, false, "the tool body must never run");
      assert.match(result.content?.[0]?.text ?? "", /without a logged allowed-once approval/);

      /* The same gated tool, called by an agent whose session cannot hand
       * over its log (no `snapshotEvents` - the dsh 0.2.0 drift shape). The
       * real guard must fail closed AND say why: "cannot read this session's
       * log", never the "no grant" sentence that hid the regression.
       * Integration half of the offline test above. */
      const unreadable = await registry.execute({
        callId: "drill-guard-unreadable",
        name: STAND_IN,
        arguments: {},
        agent: { session: emptySession() },
        signal: new AbortController().signal,
      });
      assert.equal(unreadable.isError, true);
      assert.equal(bodyRan, false, "the tool body must never run");
      assert.match(unreadable.content?.[0]?.text ?? "", /cannot read this session's log/);
    } finally {
      swallow();
      unregister();
    }

    /* THE HIDDEN ORDER TOOL (spike 3). dsh runs `tools/pre-execute` BEFORE it
     * resolves whether the calling scope can see the tool (dsh-tools
     * `prepareExecution`, then `dispatchToolBody`'s `ToolNotFoundError`), so a
     * call to an order tool the session cannot see used to reach the listener
     * and raise a card - which, with no browser, parks, and which, approved,
     * would fail `unknown tool` at dispatch. A session cannot see one for
     * either of two causes: its preset masks it - the desk's mask
     * (src/desk-preset.ts DESK_ALLOW) never admits an order tool - or nothing
     * registered it, which with Gate 1 closed is every session's default. Both
     * are drilled here. A subtest, not a second test: one boot per process. */
    await t.test("an order tool the session cannot see - masked by its preset, or never registered - is denied with no approval/asked event", async () => {
      const base = `http://127.0.0.1:${ctx.webServer.port}`;
      mountClient(ctx);
      const cookie = await signIn(ctx, base);
      const agents = ctx.get("agents") as { get(id: string): LiveAgent | undefined };
      /** A real session over the Remote, as the browser opens one, and its live agent. */
      const open = async (agentPreset?: string): Promise<LiveAgent> => {
        const request = agentPreset === undefined ? { cwd: home } : { cwd: home, agentPreset };
        const created = await remote<{ sessionId: string; agentPreset?: string }>(base, cookie, "session/create", { request });
        assert.equal(created.agentPreset, agentPreset ?? "gravit");
        const agent = agents.get(created.sessionId);
        assert.ok(agent !== undefined, `session/create must leave a live agent for ${created.sessionId}`);
        return agent;
      };
      const NAME = "mcp__drill__portfolio_live_order";
      const ORDER = { venue: "paper-1", symbol: "AAPL", side: "buy", usd: 100 };
      const desk = await open(DESK_PRESET);
      const gravit = await open();
      /* The premise, from the registry itself: the same global stand-in is
       * hidden from the desk by its mask and visible to gravit. */
      assert.equal(registry.get(NAME, desk), undefined, "the desk's mask hides the order stand-in");
      assert.notEqual(registry.get(NAME, gravit), undefined, "gravit's composition does not");

      /* Every card raised from here on is recorded, and answered `rejected` at
       * once, outermost (prepend) so the gateway never parks it: a regression
       * fails this subtest instead of hanging it on a card nobody can answer. */
      const cards: { toolName?: unknown; callId?: unknown }[] = [];
      const on = ctx.on as unknown as (
        name: "approval/request",
        listener: (req: { toolName?: unknown; callId?: unknown }) => Promise<string>,
        options: { prepend: boolean },
      ) => () => void;
      const offCards = on.call(ctx, "approval/request", (req) => {
        cards.push({ toolName: req.toolName, callId: req.callId });
        return Promise.resolve("rejected");
      }, { prepend: true });
      try {
        /* THE DESK: its model names the hidden tool inside an open turn, and
         * the call goes through the real registry, as the agent loop sends it. */
        desk.session.append("turn/start", { turn: 1 });
        const refused = await registry.execute({
          callId: "drill-desk-hidden", name: NAME, arguments: ORDER, agent: desk, signal: new AbortController().signal,
        });
        desk.session.append("turn/end", { turn: 1, reason: { kind: "completed" } });
        assert.equal(refused.isError, true, "a hidden order tool must not dispatch");
        assert.equal(refused.content?.[0]?.text, `Error: ${HIDDEN_SEAT_ORDER}`,
          "refused in the gate's own words - not dsh's `unknown tool`, not a rejection nobody made");
        assert.deepEqual(cards, [], "no approval card was raised for it");
        assert.equal(desk.session.snapshotEvents().some((event) => event.type === "approval/asked"), false,
          "and no approval/asked is in the desk's log");
        /* The listener's own decision, isolated from the rest of the pipeline. */
        assert.deepEqual(await fire({ ...pending(NAME, ORDER), agent: desk }), { kind: "deny", reason: HIDDEN_SEAT_ORDER });

        /* GRAVIT, the same tool on the same tree: visible, so it still asks -
         * and through the registry the card is raised, logged and answered
         * (`rejected` by the recorder), never dispatched. */
        const asked = await fire({ ...pending(NAME, ORDER), agent: gravit });
        assert.equal(asked.kind, "ask", "a gravit session calling the same tool still gets ask");
        assert.match(asked.kind === "ask" ? asked.reason ?? "" : "", /^Account seat - .*symbol=AAPL/);
        gravit.session.append("turn/start", { turn: 1 });
        const answered = await registry.execute({
          callId: "drill-gravit-visible", name: NAME, arguments: ORDER, agent: gravit, signal: new AbortController().signal,
        });
        gravit.session.append("turn/end", { turn: 1, reason: { kind: "completed" } });
        assert.match(answered.content?.[0]?.text ?? "", /the user rejected tool "mcp__drill__portfolio_live_order"/);
        assert.deepEqual(cards, [{ toolName: NAME, callId: "drill-gravit-visible" }], "exactly one card was raised: gravit's");
        assert.ok(gravit.session.snapshotEvents().some((event) =>
          event.type === "approval/asked" && event.data?.callId === "drill-gravit-visible"), "and it is in gravit's log");

        /* THE DEFAULT CONFIGURATION: Gate 1 closed, so no order tool is
         * registered at all, and gravit's model names one anyway. "Not
         * registered here" is the sentence's first cause: refused the same
         * way, with no card that could never dispatch. */
        const unregistered = "mcp__nowhere__portfolio_live_order";
        assert.equal(registry.get(unregistered, gravit), undefined, "nothing registers it");
        gravit.session.append("turn/start", { turn: 2 });
        const unseen = await registry.execute({
          callId: "drill-gravit-unregistered", name: unregistered, arguments: ORDER, agent: gravit, signal: new AbortController().signal,
        });
        gravit.session.append("turn/end", { turn: 2, reason: { kind: "completed" } });
        assert.equal(unseen.content?.[0]?.text,
          "Error: mcp__nowhere__portfolio_live_order is not available to this session - it is not registered here, or this session's preset hides it - so no approval card is raised and the order does not run");
        assert.equal(cards.length, 1, "no second card: gravit's visible order raised the only one");
        assert.equal(gravit.session.snapshotEvents().some((event) =>
          event.type === "approval/asked" && event.data?.callId === "drill-gravit-unregistered"), false);
        assert.deepEqual(ran, [], "no order body ran in this file");
      } finally {
        offCards();
      }
    });
    /* A RETIRED order tool (the alpaca-kit pair) registered by an operator's
     * leftover row: the seat is the only order path, so the listener raises
     * no card for it and the guard denies it outright on its allow, under any
     * server name, with or without a session. */
    for (const name of ["mcp__drill__place_order", "mcp__elsewhere__cancel_order"]) {
      let retiredRan = false;
      const off = registry.register({
        name,
        description: "an alpaca-kit order tool, retired - drill stand-in, nothing behind it",
        parameters: {},
        output: { schema: { type: "object" }, render: () => [{ type: "text", text: "ok" }] },
        execute: async () => {
          retiredRan = true;
          return {};
        },
      });
      try {
        for (const exec of [
          { callId: `drill-retired-${name}`, name, arguments: { symbol: "AAPL", qty: 1, side: "buy" }, signal: new AbortController().signal },
          { callId: `drill-retired-s-${name}`, name, arguments: {}, agent: { session: { ...emptySession(), snapshotEvents: () => [] } }, signal: new AbortController().signal },
        ]) {
          const result = await registry.execute(exec);
          assert.equal(result.isError, true, `${name} must not dispatch`);
          assert.match(result.content?.[0]?.text ?? "", /is a retired order tool/);
        }
        assert.equal(retiredRan, false, "a retired tool's body never runs");
      } finally {
        off();
      }
    }
  } finally {
    await dispose();
  }
});
