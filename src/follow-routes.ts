// face/src/follow-routes.ts
/** The follows' routes, the follow card's and the Following list's and nothing else's (spec
 * 2026-12-04-followed-company-news-design.md §5.3b, §5.14): `GET /data/desk/follows`, the store's read
 * ({@link followsStatus}); the card's two answers on a proposal, `POST /data/desk/follows/confirm { proposal }` →
 * `{ follow, proposal }` - a second confirm of a confirmed proposal answers the same, changing nothing - and `POST
 * /data/desk/follows/dismiss { proposal }` → `{ proposal }`; and the list's Stop, `POST /data/desk/follows/remove { id }`
 * → `{ follow }`. The three acts are src/follows.ts'. No tool calls them, and the page's click is the only caller the
 * face ships; every route sits behind the browser fence of src/http.ts as the routines' do. That fence stops a page in
 * another site, not a program on this machine: anything that can make a request here - a shell turn of gravit's
 * included, with no Origin, or one it sets to the face's own - can call these acts, as it can the routines' cards.
 * What bounds a follow confirmed that way is the news cap, the quiet hours, MUTE and OFF, its row on the Following list
 * with Stop, and its `confirmed` line in `follows.jsonl`.
 *
 * Refusals, worded as src/routine-routes.ts words its own: a body whose `proposal` is not a follow proposal's id, or
 * whose `id` is not a follow's id, is `400` with a fixed message that does not echo it; an act's {@link FollowError}
 * answers by its code - `invalid` and `state` 400, `unknown` 404, `limit` 409, `unreadable` 503 - its message as
 * `error`, but a confirm's `limit` says `limit` alone, the card wording it; anything else thrown (a lock that timed out)
 * is http.ts's fixed 500. An unreadable store is never written over: src/follows.ts refuses every act on it, and the
 * read says why instead of showing an empty list.
 *
 * Light by rule (tests/desk-weight.test.ts): src/desk.ts imports this module, which imports src/desk-feed.ts (which
 * src/desk.ts imports itself, for the Feed's route), src/follows.ts, src/http.ts, src/news-ledger.ts and
 * src/routines.ts - each light - and types.
 * @module
 */
import type { IncomingMessage } from "node:http";
import { readNewsLines } from "./desk-feed.ts";
import {
  FOLLOW_LAST_WINDOW_MS, FollowError, followKey, isFollowId, isFollowProposalId, loadFollows,
  type Follow, type FollowOps, type FollowProposal,
} from "./follows.ts";
import { fencedGet, fencedPost, HttpError, isTrustedDataRequest } from "./http.ts";
import { lastSentByAbout, type NewsRecord } from "./news-ledger.ts";
import { PROPOSAL_TTL_MS } from "./routines.ts";
import type { RouteRegistrar } from "./static.ts";

/** A story sent: when, and the line the phone was given. */
type Sent = { t: string; line: string };

/** A follow as the page shows it: its store fields, its `key` ({@link followKey}) and, when there is one, its `last`
 * story sent ({@link lastSentByKey}). */
export interface FollowView extends Follow {
  key: string;
  last?: Sent;
}

/** A proposal as the page shows it: its store fields - `state` read `expired` once a pending one is past
 * {@link PROPOSAL_TTL_MS} - and, while it waits to change or stop a follow the store holds, that follow's name. */
export interface FollowProposalView extends FollowProposal {
  replacesName?: string;
}

/** The read: the store's load, its follows and its proposals - none of either when it cannot be read. */
export interface FollowsStatus {
  load: { ok: true } | { ok: false; error: string };
  follows: FollowView[];
  proposals: FollowProposalView[];
}

/** The status an act's refusal answers, by its code. */
const STATUS_OF: Record<FollowError["code"], number> = { invalid: 400, state: 400, unknown: 404, limit: 409, unreadable: 503 };

/** `act`'s answer, a {@link FollowError} turned into its {@link HttpError} - a `limit` saying `limit` alone when
 * `limitWord` is set; any other throw passes on. */
async function mapped<T>(act: () => Promise<T>, limitWord = false): Promise<T> {
  try {
    return await act();
  } catch (err) {
    if (err instanceof FollowError) throw new HttpError(STATUS_OF[err.code], limitWord && err.code === "limit" ? "limit" : err.message);
    throw err;
  }
}

/** The body's `proposal`, which must be a follow proposal's id; the refusal never echoes it. */
function proposalOf(body: Record<string, unknown>): string {
  if (!isFollowProposalId(body.proposal)) throw new HttpError(400, "proposal must be a follow proposal's id");
  return body.proposal;
}

/** The body's `id`, which must be a follow's id; the refusal never echoes it. */
function idOf(body: Record<string, unknown>): string {
  if (!isFollowId(body.id)) throw new HttpError(400, "id must be a follow's id");
  return body.id;
}

/** How long a fold of one parse of `news.jsonl` answers: the 30 days' edge moves by at most this before a story that
 * left them drops off. */
const FOLD_KEEP_MS = 60_000;
/** The last fold of each parse, by the parse's records: src/desk-feed.ts {@link readNewsLines} answers one array while
 * the file's size and mtime hold, so a fold lives exactly as long as its parse - and is made again once
 * {@link FOLD_KEEP_MS} has passed since it was made. */
const folds = new WeakMap<readonly NewsRecord[], { at: number; last: Map<string, Sent> }>();

/**
 * Each key's last line sent, from `news.jsonl` (the plan's decision 8, as the controller's rulings A25 and fix round 1
 * read it): src/news-ledger.ts {@link lastSentByAbout} over {@link FOLLOW_LAST_WINDOW_MS} - the one reading the news
 * status rows' `last` shares - a push, an update, or a story held by the quiet hours and delivered in a catch-up that
 * went; a story held and never sent shows nothing. The records are src/desk-feed.ts {@link readNewsLines}': parsed
 * again only when the file's size or mtime moved (the card's and the list's poll asks every 15 s, and the ledger runs to
 * 50 MB before it rotates), the Feed's news cards sharing the one parse; an absent or unreadable file is no record. The
 * fold is made once a parse and kept for {@link FOLD_KEEP_MS} (the final review's M4: on a full ledger it took 100 ms
 * of the watch's event loop at every read).
 * @param home - the harness home.
 * @param now - the time of the read, ms since the epoch.
 */
async function lastSentByKey(home: string, now: number): Promise<Map<string, Sent>> {
  const records = await readNewsLines(home);
  const kept = folds.get(records);
  if (kept !== undefined && now >= kept.at && now - kept.at < FOLD_KEEP_MS) return kept.last;
  const last = lastSentByAbout(records, FOLLOW_LAST_WINDOW_MS, now);
  folds.set(records, { at: now, last });
  return last;
}

/**
 * The page's read of the store in `home` at `now`: the load; the follows in the store's order, each with its key and
 * its last story sent within {@link FOLLOW_LAST_WINDOW_MS} - none, never a failed read, when `news.jsonl` cannot be
 * read -; the proposals newest first by `proposedAt` (of two at one instant, the later in the store first), a pending
 * one past {@link PROPOSAL_TTL_MS} read `expired` (the plan's decision 6: the next act's sweep settles it; the read
 * writes nothing), and a waiting change's or removal's `replacesName` while the store holds that follow. A store that
 * cannot be read is its load's error with no follows and no proposals, never an empty store.
 * @param home - the harness home.
 * @param now - the time of the read, ms since the epoch.
 */
export async function followsStatus(home: string, now: number): Promise<FollowsStatus> {
  const load = await loadFollows(home);
  if (!load.ok) return { load: { ok: false, error: load.error }, follows: [], proposals: [] };
  const { store } = load;
  let last = new Map<string, Sent>();
  if (store.follows.length > 0) {
    try {
      last = await lastSentByKey(home, now);
    } catch {
      /* news.jsonl unreadable: no follow shows a last story, and the read still answers */
    }
  }
  const follows: FollowView[] = store.follows.map((f) => {
    const key = followKey(f);
    const sent = last.get(key);
    return { ...f, key, ...(sent === undefined ? {} : { last: sent }) };
  });
  const held = new Map(store.follows.map((f) => [f.id, f.name]));
  const proposals: FollowProposalView[] = store.proposals
    .map((p, order) => ({ p, order }))
    .sort((a, b) => (a.p.proposedAt < b.p.proposedAt ? 1 : a.p.proposedAt > b.p.proposedAt ? -1 : b.order - a.order))
    .map(({ p }) => {
      const state = p.state === "pending" && now - Date.parse(p.proposedAt) > PROPOSAL_TTL_MS ? "expired" : p.state;
      const replacesName = state === "pending" && p.replaces !== undefined ? held.get(p.replaces) : undefined;
      return { ...p, state, ...(replacesName === undefined ? {} : { replacesName }) };
    });
  return { load: { ok: true }, follows, proposals };
}

/**
 * Mount the follows' read, the card's two answers and the list's Stop behind the browser fence, through http.ts's
 * {@link fencedGet} and {@link fencedPost}.
 * @param webServer - the host webserver service, or a test recorder.
 * @param deps - `ops`, the store's acts; `home`, the harness home the read reads; `now`, the read's clock (default
 *   `Date.now`); `isTrusted`, the fence (default {@link isTrustedDataRequest}).
 * @throws when a path is already registered.
 */
export function registerFollowRoutes(
  webServer: RouteRegistrar,
  deps: { ops: FollowOps; home: string; now?: () => number; isTrusted?: (req: IncomingMessage) => boolean },
): void {
  const isTrusted = deps.isTrusted ?? isTrustedDataRequest;
  const now = deps.now ?? Date.now;
  webServer.register({
    kind: "exact",
    path: "/data/desk/follows",
    handler: fencedGet(isTrusted, () => followsStatus(deps.home, now())),
  });
  webServer.register({
    kind: "exact",
    path: "/data/desk/follows/confirm",
    handler: fencedPost(isTrusted, async (body) => {
      const proposal = proposalOf(body);
      return mapped(() => deps.ops.confirm(proposal), true);
    }),
  });
  webServer.register({
    kind: "exact",
    path: "/data/desk/follows/dismiss",
    handler: fencedPost(isTrusted, async (body) => {
      const proposal = proposalOf(body);
      return { proposal: await mapped(() => deps.ops.dismiss(proposal)) };
    }),
  });
  webServer.register({
    kind: "exact",
    path: "/data/desk/follows/remove",
    handler: fencedPost(isTrusted, async (body) => {
      const id = idOf(body);
      return { follow: await mapped(() => deps.ops.remove(id)) };
    }),
  });
}
