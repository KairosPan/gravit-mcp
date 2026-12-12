/**
 * A GATE 2 CARD'S LIFE: an order card (src/orders.ts, raised by src/boot.ts `armOrderGate`) left unanswered for
 * {@link ORDER_CARD_TTL_MS} is closed as NOT approved, and its seat write is refused in words gravit can read
 * ({@link expiredCardReason}). `armOrderGate` makes one {@link cardExpiry} per boot and arms it on the context its
 * ask listener arms on - the `approval` fiber - so both listeners below arm, re-arm and leave with that listener.
 *
 * WHY THIS SEAM. dsh's approval seam has no timeout: `ApprovalService.request` races only its request's `signal`, and
 * dsh-tools asks with the caller's own (`serviceAsk`, `signal: exec.signal`), which the face may not replace - the
 * execution's `signal` is readonly in `tools/pre-execute`, and so is the request's in `approval/request`. Aborting a
 * request's signal is upstream's one withdrawal: the request settles `cancelled`, its `approval/decided` is logged
 * after its `approval/asked`, and the gateway sends every tab holding the card a `cancel`, which settles it on the
 * page and takes it off the task rail as it does a card a stop ended; an answer after that finds no card. So the face
 * hands the answerers a request of its own:
 *
 * 1. THE LIFE - an `approval/request` listener, prepended. A request for an order tool (`isOrderTool`) is not handed
 *    to `next()`: the same waterfall is dispatched again, on the same scoped carrier, with a copy of the request whose
 *    `signal` joins the caller's to the card's own, and its answer is raced against the card's timer. An answer that
 *    comes first is passed on as it is - `allowed-once` is still the only grant, and the guard still finds it in the
 *    log - and so is a rejection: a stop's, whose abort reaches the copy through the joined signal and withdraws it as
 *    it withdrew the original, or a shutdown's. Either clears the timer. At the timer the call is marked expired, the
 *    card's signal aborts and the listener answers `cancelled`: the service logs it, dsh-tools denies the call, and no
 *    path turns it into an approval. The copy passes this listener through; every other request is `next()`'s,
 *    untouched. A timer that cannot be set is one line, and the card is asked as it was before it had a life.
 * 2. THE WORDS - a `tools/post-execute` listener, prepended. dsh-tools words a cancelled approval `approval for tool
 *    "<name>" was cancelled`; for an order call marked expired whose result is an error and whose caller did not stop,
 *    the listener blocks the result with `Error: <expiredCardReason>` instead. A stopped call keeps the result a stop
 *    gives it. The first result of the call takes its mark.
 *
 * WHAT ELSE SEES IT. The memory's gate (src/memory-gate.ts `followAnswers`) hears `cancelled`, as for a stop: the card
 * is answered, no override is taken after it, and nothing is written in the owner's name. The phone's card notice
 * (src/card-notice.ts) went when the card was raised and is not followed by another: the phone's last word on the card
 * is that it waits in gravit, and there the card reads closed.
 *
 * RESIDUAL. A listener prepended after this one that hands an order card on with `next()` sees it twice, the face's
 * copy second. At 0.2.1-rc.5 nothing in the composed tree listens on `approval/request` but api-remotes' forwarder,
 * which sits inside; the stand-in answerers of the face's smoke tests sit outside and answer without `next()`. A mark
 * whose call never reaches post-execute stays with its agent until the agent goes.
 * @module
 */
import { expiredCardReason, isOrderTool, ORDER_CARD_TTL_MS } from "./orders.ts";

const BIN = "gravit-face";

/** An approval request as the answerers' waterfall carries it (dsh-user-approval `ApprovalRequestEvent`, stated
 * structurally: the face does not depend on that package). Copied whole, so a field it grows is carried. */
export interface CardRequestLike {
  readonly agent?: unknown;
  readonly toolName?: unknown;
  readonly callId?: unknown;
  readonly signal?: AbortSignal;
  readonly [field: string]: unknown;
}

/** The timer a card's life runs on; tests inject their own. */
export interface CardTimers {
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
}

/** A context's bus as the two listeners use it: `on`, and the waterfall a card is dispatched again on. */
interface CardBusLike {
  on(name: string, listener: (...args: never[]) => unknown, options?: { prepend?: boolean }): () => unknown;
  waterfall(...args: unknown[]): Promise<unknown>;
}

/** A finished call as `tools/post-execute` hands it over, the fields read here. */
interface PostExecLike { name?: unknown; callId?: unknown; agent?: unknown; signal?: AbortSignal }

/** One boot's card lives: `arm` registers the two listeners on a context (see the module header). The calls marked
 * expired outlive a re-arm, so a result that lands after one is still worded. */
export interface CardExpiry {
  arm(ctx: unknown): void;
}

/**
 * The card lives of one boot (see the module header).
 * @param timers - the card's timer; src/boot.ts passes an unref'd `setTimeout` unless a test injects its own.
 * @param log - where a timer that could not be set is said; `console.error` by default.
 */
export function cardExpiry(timers: CardTimers, log: (line: string) => void = (line) => { console.error(line); }): CardExpiry {
  /** The face's own copies, which pass the life listener through. */
  const copies = new WeakSet<object>();
  /** Each agent's calls whose card expired, until their result is worded. */
  const expired = new WeakMap<object, Set<string>>();
  const keyed = (agent: unknown, callId: unknown): agent is object =>
    (typeof agent === "object" || typeof agent === "function") && agent !== null && typeof callId === "string";
  const mark = (agent: unknown, callId: unknown): void => {
    if (!keyed(agent, callId)) return;
    const calls = expired.get(agent) ?? new Set<string>();
    calls.add(callId as string);
    expired.set(agent, calls);
  };
  const take = (agent: unknown, callId: unknown): boolean => keyed(agent, callId) && expired.get(agent)?.delete(callId as string) === true;
  const clear = (timer: unknown): void => {
    try {
      timers.clearTimer(timer);
    } catch {
      /* a timer that cannot be cleared fires into a settled card */
    }
  };

  return {
    arm(ctx) {
      const bus = ctx as CardBusLike;

      bus.on("approval/request", function orderCardLife(this: unknown, req: CardRequestLike, next: () => Promise<unknown>): Promise<unknown> {
        if (copies.has(req) || typeof req.toolName !== "string" || !isOrderTool(req.toolName)) return next();
        const withdraw = new AbortController();
        const copy: CardRequestLike = { ...req, signal: req.signal === undefined ? withdraw.signal : AbortSignal.any([req.signal, withdraw.signal]) };
        copies.add(copy);
        const carrier = (typeof this === "object" && this !== null) || typeof this === "function" ? [this] : [];
        /* the promise first, then the timer, then the answerers: a timer that fires as it is set still settles the
         * card, and a card already closed is never dispatched */
        return new Promise<unknown>((resolve, reject) => {
          let settled = false;
          let timer: unknown;
          try {
            timer = timers.setTimer(() => {
              if (settled) return;
              settled = true;
              mark(req.agent, req.callId);
              withdraw.abort(new Error(`${BIN}: the order card for ${req.toolName as string} expired unanswered`));
              resolve("cancelled");
            }, ORDER_CARD_TTL_MS);
          } catch (err) {
            log(`${BIN}: an order card's life could not be timed (${err instanceof Error ? err.message : String(err)}); it waits for its answer`);
            settled = true;
            resolve(next());
            return;
          }
          if (settled) return;
          Promise.resolve()
            .then(() => bus.waterfall(...carrier, "approval/request", copy, () => Promise.resolve("unavailable")))
            .then((outcome) => {
              if (settled) return;
              settled = true;
              clear(timer);
              resolve(outcome);
            }, (err: unknown) => {
              if (settled) return;
              settled = true;
              clear(timer);
              reject(err);
            });
        });
      } as (...args: never[]) => unknown, { prepend: true });

      bus.on("tools/post-execute", (async (exec: PostExecLike, result: { isError?: unknown } | undefined, next: () => Promise<unknown>) => {
        const lapsed = typeof exec?.name === "string" && isOrderTool(exec.name) && take(exec.agent, exec.callId);
        const decision = await next();
        if (!lapsed || result?.isError !== true || exec.signal?.aborted === true) return decision;
        const contexts = (decision as { additionalContexts?: unknown[] } | undefined)?.additionalContexts;
        return {
          kind: "block",
          feedback: [{ type: "text", text: `Error: ${expiredCardReason(exec.name as string)}` }],
          ...(contexts !== undefined && contexts.length > 0 ? { additionalContexts: contexts } : {}),
        };
      }) as (...args: never[]) => unknown, { prepend: true });
    },
  };
}
