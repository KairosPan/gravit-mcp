// face/src/follows.ts
/** The follows' store and its acts (spec 2026-12-04-followed-company-news-design.md §5.3b). A follow is a company, a
 * share, an index or a person whose news the operator confirmed on a card; a proposal is a follow, a change to one or
 * its stop, waiting for that confirmation. Both live in one file, `follows.json` in the desk's directory
 * ({@link deskDir}) beside `routines.json`, and this module is the one place they are kept and changed, as
 * src/routines.ts keeps the routines: every act reads the file, sweeps it, checks, and writes it whole (a temp file
 * renamed over it) under one file lock on its path, then appends its lines to `follows.jsonl` beside it. A file that
 * cannot be read, does not parse or fails its check loads as unreadable - never as a store with no follows - and then
 * every act refuses and writes nothing: the operator's file is never written over.
 *
 * No tool confirms, dismisses or removes a follow: a tool only proposes. {@link FollowOps.confirm}, `dismiss` and
 * `remove` are called by the follows' routes (src/follow-routes.ts), and the page's click - on the card or the Following
 * list - is the only caller of those the face ships; but anything that can make a request on this machine, a shell turn
 * of gravit's included, can call them, as it can the routines' (src/follow-routes.ts says what bounds a follow
 * confirmed that way). A proposal's texts are checked here for their lengths, counts and characters
 * ({@link checkFollowVersion}); the face's secret check reads them first, in the tool that proposes.
 *
 * Light by rule: it imports `desk.ts`, `routines.ts`, the leaf `follow-shape.ts` - whose shapes it re-exports, so a
 * news module takes them from the leaf with no cycle -, the atomic-write package and node built-ins, and
 * `news-match.ts` for a type alone. The leaf test in tests/follows.test.ts probes both in a fresh node, as
 * tests/desk-weight.test.ts probes the pause switch: this module resolves no js-yaml and no `desk-book.ts`, and the
 * leaf, loaded alone, resolves nothing of src/ but itself and `symbols.ts`.
 * @module
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { withFileLock, writeFileAtomic } from "@deepseek-ai/dsh-atomic-write";
import { appendRecord, deskDir } from "./desk.ts";
import {
  checkFollowVersion, FOLLOW_PROPOSALS_MAX, FollowError, FOLLOWS_FILE, FOLLOWS_LEDGER, FOLLOWS_MAX, followSha, isFollowId, isFollowProposalId,
  type Follow, type FollowInput, type FollowProposal, type FollowStore, type FollowVersion,
} from "./follow-shape.ts";
import type { FollowName } from "./news-match.ts";
import { PROPOSAL_TTL_MS, SETTLED_KEEP_MS, type Origin } from "./routines.ts";

export * from "./follow-shape.ts";

/** The acts on the store. Every act first sweeps it ({@link FollowOps.sweep}); a refused act writes nothing, its
 * sweep included. */
export interface FollowOps {
  /** A new pending proposal: a follow, a change to one (`replaces`), or its stop (`remove: true` with `replaces`, the
   * proposal then holding that follow's version and sha256). */
  propose(input: FollowInput & { origin: Origin }): Promise<FollowProposal>;
  /** A pending proposal confirmed: a follow made, changed in place or stopped; a second call answers the same and
   * changes nothing. A stop answers the follow it stopped as the stop recorded it - its id, version and sha256, with
   * the stop's own proposal, origin and time - so a second confirm, which finds it gone, answers the same. A change or a
   * stop supersedes every other card waiting on its follow; a new follow, every other card waiting to follow the same
   * name or key as a new follow (it could only be refused: two cards for one name, the final review's I1). */
  confirm(proposal: string): Promise<{ follow: Follow; proposal: FollowProposal }>;
  /** A pending proposal dismissed; a dismissed one answers itself. */
  dismiss(proposal: string): Promise<FollowProposal>;
  /** A follow stopped from the Following list, every card still waiting to change or stop it superseded. */
  remove(id: string): Promise<Follow>;
  /** Pending proposals older than {@link PROPOSAL_TTL_MS} expired; ones settled longer than {@link SETTLED_KEEP_MS} removed. */
  sweep(): Promise<void>;
}

/** One line of {@link FOLLOWS_LEDGER}. A stop's proposal and confirmation say `remove`. */
interface LedgerLine {
  t: string;
  kind: "proposed" | "confirmed" | "dismissed" | "superseded" | "expired" | "removed";
  proposal?: string;
  follow?: string;
  sha256?: string;
  remove?: true;
}
type Line = Omit<LedgerLine, "t">;

/** The store as loaded, or why it could not be. */
type FollowsLoad = { ok: true; store: FollowStore } | { ok: false; error: string };

const STATES: readonly FollowProposal["state"][] = ["pending", "confirmed", "dismissed", "superseded", "expired"];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const isOrigin = (v: unknown): v is Origin => isRecord(v) && (v.kind === "web" || (v.kind === "phone" && typeof v.network === "string"));
/** `o` with its own fields alone. */
const originOf = (o: Origin): Origin => (o.kind === "web" ? { kind: "web" } : { kind: "phone", network: o.network });

/** `v`'s version: its name, kind, listing, symbol, names and note, in that order, absent ones left out. */
const versionOf = (v: FollowVersion): FollowVersion => ({
  name: v.name, kind: v.kind, listing: v.listing, ...(v.symbol === undefined ? {} : { symbol: v.symbol }),
  names: [...v.names], ...(v.note === undefined ? {} : { note: v.note }),
});

/** A record read back, or the check it failed in the face's own words (the version check's sentence, whose only part of
 * the record's text - a symbol - comes folded to one line and cut). */
type Checked<T> = { ok: true; value: T } | { ok: false; why: string };
const failed = (why: string): { ok: false; why: string } => ({ ok: false, why });

/** `v` as a follow, its version checked as a proposal's is and in its one form - a text edited by hand loads trimmed and
 * in its NFKC form, a short Hong Kong code padded - and its `sha256` recomputed from it; or the check it failed. */
function followOf(v: unknown): Checked<Follow> {
  if (!isRecord(v)) return failed("it is not an object.");
  if (!isFollowId(v.id)) return failed("its id is not f_ and eight lowercase hex digits.");
  const checked = checkFollowVersion(v);
  if (!checked.ok) return failed(checked.error);
  const { version } = checked;
  if (!isFollowProposalId(v.proposal)) return failed("its proposal is not fp_ and eight lowercase hex digits.");
  if (!isOrigin(v.origin)) return failed("its origin is not web or a phone network.");
  if (!isIso(v.confirmedAt)) return failed("its confirmedAt is not a time.");
  return { ok: true, value: { id: v.id, ...version, sha256: followSha(version), proposal: v.proposal, origin: originOf(v.origin), confirmedAt: v.confirmedAt } };
}

/** `v` as a proposal, its version checked as {@link followOf} checks a follow's and its `sha256` recomputed from it; or
 * the check it failed. */
function proposalOf(v: unknown): Checked<FollowProposal> {
  if (!isRecord(v)) return failed("it is not an object.");
  if (!isFollowProposalId(v.id)) return failed("its id is not fp_ and eight lowercase hex digits.");
  const checked = checkFollowVersion(v);
  if (!checked.ok) return failed(checked.error);
  const { version } = checked;
  if (!isOrigin(v.origin)) return failed("its origin is not web or a phone network.");
  if (!isIso(v.proposedAt)) return failed("its proposedAt is not a time.");
  if (!(STATES as readonly unknown[]).includes(v.state)) return failed("its state is not pending, confirmed, dismissed, superseded or expired.");
  if (v.replaces !== undefined && !isFollowId(v.replaces)) return failed("its replaces is not a follow's id.");
  if (v.remove !== undefined && typeof v.remove !== "boolean") return failed("its remove is not true or false.");
  if (v.remove === true && v.replaces === undefined) return failed("a stop names the follow it stops in replaces.");
  if (v.settledAt !== undefined && !isIso(v.settledAt)) return failed("its settledAt is not a time.");
  if (v.follow !== undefined && !isFollowId(v.follow)) return failed("its follow is not a follow's id.");
  if ((v.state === "pending") !== (v.settledAt === undefined)) return failed("a pending proposal has no settledAt, a settled one has one.");
  return {
    ok: true,
    value: {
      id: v.id, ...version, sha256: followSha(version),
      ...(v.replaces === undefined ? {} : { replaces: v.replaces as string }),
      ...(v.remove === true ? { remove: true } : {}),
      origin: originOf(v.origin), proposedAt: v.proposedAt, state: v.state as FollowProposal["state"],
      ...(v.settledAt === undefined ? {} : { settledAt: v.settledAt as string }),
      ...(v.follow === undefined ? {} : { follow: v.follow as string }),
    },
  };
}

/** The store's text checked, or the sentence saying why it is not one. */
function parseStore(text: string): FollowsLoad {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `${FOLLOWS_FILE} is not JSON: ${(err as Error).message}` };
  }
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.follows) || !Array.isArray(raw.proposals)) {
    return { ok: false, error: `${FOLLOWS_FILE} is not a version 1 store.` };
  }
  /* which record failed, and which check: a hand edit that fails for a character no one can see can be found */
  const follows: Follow[] = [];
  for (const [i, f] of raw.follows.entries()) {
    const follow = followOf(f);
    if (!follow.ok) return { ok: false, error: `${FOLLOWS_FILE}: follow ${i + 1} fails its check: ${follow.why}` };
    follows.push(follow.value);
  }
  const proposals: FollowProposal[] = [];
  for (const [i, p] of raw.proposals.entries()) {
    const proposal = proposalOf(p);
    if (!proposal.ok) return { ok: false, error: `${FOLLOWS_FILE}: proposal ${i + 1} fails its check: ${proposal.why}` };
    proposals.push(proposal.value);
  }
  if (new Set(follows.map((f) => f.id)).size !== follows.length || new Set(proposals.map((p) => p.id)).size !== proposals.length) {
    return { ok: false, error: `${FOLLOWS_FILE} holds one id twice.` };
  }
  return { ok: true, store: { version: 1, follows, proposals } };
}

/** The store's path in `home`. */
const storePath = (home: string): string => join(deskDir(home), FOLLOWS_FILE);

/**
 * The store, checked. An absent file is an empty store, not an error; a file that cannot be read or does not parse, or
 * whose shape or any follow's or proposal's check fails, is `{ ok: false }` with the sentence saying why - for a record,
 * which one and the check it failed (`follows.json: follow 2 fails its check: <the check's words>`).
 * @param home - the harness home.
 */
export async function loadFollows(home: string): Promise<FollowsLoad> {
  let text: string;
  try {
    text = await readFile(storePath(home), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { ok: true, store: { version: 1, follows: [], proposals: [] } };
    return { ok: false, error: `${FOLLOWS_FILE} could not be read: ${(err as NodeJS.ErrnoException).code ?? (err as Error).message}` };
  }
  return parseStore(text);
}

/**
 * The store's follows, for the news step: what it judges by name. Rejects with a {@link FollowError} `unreadable`
 * whose message is the load's sentence when the store cannot be read - never an empty list.
 * @param home - the harness home.
 */
export async function followNames(home: string): Promise<readonly FollowName[]> {
  const load = await loadFollows(home);
  if (!load.ok) throw new FollowError("unreadable", load.error);
  return load.store.follows;
}

/** A fresh id, `prefix` and eight hex characters, none of `taken`. */
function freshId(prefix: "f_" | "fp_", taken: ReadonlySet<string>): string {
  for (;;) {
    const id = `${prefix}${randomBytes(4).toString("hex")}`;
    if (!taken.has(id)) return id;
  }
}

/** Where a listed follow trades, as one key: its listing and its symbol there; undefined for one with no listing. */
const listedAs = (v: Pick<FollowName, "listing" | "symbol">): string | undefined =>
  v.listing === null || v.listing === "unlisted" || v.symbol === undefined ? undefined : `${v.listing} ${v.symbol}`;

/** The follow, other than `except`, that `version` would follow again (the plan's decision 3): one of its listing and
 * symbol - for a US follow, its key ({@link followKey}) -, or one of its name compared without case. */
function followedAs(follows: readonly Follow[], version: FollowVersion, except: string | undefined): Follow | undefined {
  const name = version.name.toLowerCase();
  const listed = listedAs(version);
  return follows.find((f) => f.id !== except && (f.name.toLowerCase() === name || (listed !== undefined && listedAs(f) === listed)));
}

/** The refusal of a version already followed by `twin`. */
const alreadyFollowed = (twin: Follow): FollowError =>
  new FollowError("state", `${twin.name} is already followed (${twin.id}); change it with replaces`);

/** The refusal of a proposal that is not pending: an expired one has expired. */
const notPending = (p: FollowProposal): FollowError =>
  new FollowError("state", p.state === "expired" ? `Proposal ${p.id} has expired.` : `Proposal ${p.id} is ${p.state}, not pending.`);

/** The follow `id` stopped, as the stop `p` recorded it at `t` (see {@link FollowOps.confirm}). */
const stoppedAs = (p: FollowProposal, id: string, t: string): Follow => ({
  id, ...versionOf(p), sha256: p.sha256, proposal: p.id, origin: p.origin, confirmedAt: t,
});

/**
 * The sweep every act begins with (the plan's decision 6): a pending proposal older than {@link PROPOSAL_TTL_MS}
 * expired, one settled longer than {@link SETTLED_KEEP_MS} removed - its lines, and whether it changed anything.
 */
function sweepIn(store: FollowStore, t: string): { changed: boolean; lines: Line[] } {
  const at = Date.parse(t);
  const lines: Line[] = [];
  for (const p of store.proposals) {
    if (p.state !== "pending" || at - Date.parse(p.proposedAt) <= PROPOSAL_TTL_MS) continue;
    p.state = "expired";
    p.settledAt = t;
    lines.push({ kind: "expired", proposal: p.id });
  }
  const kept = store.proposals.filter((p) => p.settledAt === undefined || at - Date.parse(p.settledAt) <= SETTLED_KEEP_MS);
  const pruned = kept.length !== store.proposals.length;
  store.proposals = kept;
  return { changed: lines.length > 0 || pruned, lines };
}

/** Every pending proposal `which` picks, superseded at `t`: their lines. */
function supersede(store: FollowStore, t: string, which: (p: FollowProposal) => boolean): Line[] {
  const lines: Line[] = [];
  for (const p of store.proposals) {
    if (p.state !== "pending" || !which(p)) continue;
    p.state = "superseded";
    p.settledAt = t;
    lines.push({ kind: "superseded", proposal: p.id });
  }
  return lines;
}

/** A card that changes or stops the follow `id`. */
const changing = (id: string) => (p: FollowProposal): boolean => p.replaces === id;
/** A card for a new follow that `made` already follows ({@link followedAs}: its name without case, or its listing and
 * symbol): its confirm could only be refused (the final review's I1, two cards for one name). */
const twinOf = (made: Follow) => (p: FollowProposal): boolean => p.replaces === undefined && followedAs([made], p, undefined) !== undefined;

/**
 * The acts on the store in `home`.
 * @param deps.home - the harness home.
 * @param deps.now - the clock, ms since the epoch; `Date.now` by default.
 * @param deps.log - where a failed ledger append is said; `console.error` by default.
 */
export function followOps(deps: { home: string; now?: () => number; log?: (line: string) => void }): FollowOps {
  const { home } = deps;
  const now = deps.now ?? Date.now;
  const path = storePath(home);

  /**
   * One act: under the store's lock, load it (refusing an unreadable one), sweep it, let `change` check and change it,
   * write it whole when the sweep or `change` changed it, then append the lines of both after the lock. A refusal
   * thrown by `change` writes nothing.
   */
  async function act<T>(change: (store: FollowStore, t: string) => { result: T; write: boolean; lines: Line[] }): Promise<T> {
    await mkdir(deskDir(home), { recursive: true });
    const done = await withFileLock(path, async () => {
      const t = new Date(now()).toISOString(); // read under the lock: a queued act is timed when it runs
      const load = await loadFollows(home);
      if (!load.ok) throw new FollowError("unreadable", load.error);
      const swept = sweepIn(load.store, t);
      const out = change(load.store, t);
      if (swept.changed || out.write) await writeFileAtomic(path, `${JSON.stringify(load.store, null, 2)}\n`, { mode: 0o600 });
      return { result: out.result, lines: [...swept.lines, ...out.lines], t };
    });
    for (const line of done.lines) await appendRecord(home, FOLLOWS_LEDGER, { t: done.t, ...line }, { log: deps.log });
    return done.result;
  }

  /** The proposal `id` in `store`, or a refusal. */
  const proposalIn = (store: FollowStore, id: string): FollowProposal => {
    const p = store.proposals.find((x) => x.id === id);
    if (p === undefined) throw new FollowError("unknown", `No proposal ${id}.`);
    return p;
  };
  /** The follow `id` a proposal names to change or stop, or a refusal. */
  const replacedIn = (store: FollowStore, id: unknown): Follow => {
    const f = store.follows.find((x) => x.id === id);
    if (f === undefined) throw new FollowError("unknown", `No follow ${String(id)} to replace.`);
    return f;
  };
  /** Every id a new follow must not take: the follows', and every one a proposal names. */
  const followIds = (store: FollowStore): Set<string> =>
    new Set([...store.follows.map((f) => f.id), ...store.proposals.flatMap((p) => [p.replaces, p.follow].filter(isFollowId))]);

  return {
    propose: (input) => act((store, t) => {
      if (!isOrigin(input.origin)) throw new FollowError("invalid", "origin must be web or a phone network.");
      let version: FollowVersion;
      let sha256: string;
      let replaces: string | undefined;
      const remove = input.remove === true;
      if (remove) {
        if (input.replaces === undefined || input.replaces === null) throw new FollowError("invalid", "remove needs replaces: the follow to stop.");
        const target = replacedIn(store, input.replaces);
        version = versionOf(target);
        sha256 = target.sha256;
        replaces = target.id;
      } else {
        const checked = checkFollowVersion(input);
        if (!checked.ok) throw new FollowError("invalid", checked.error);
        version = checked.version;
        if (input.replaces !== undefined && input.replaces !== null) replaces = replacedIn(store, input.replaces).id;
        const twin = followedAs(store.follows, version, replaces);
        if (twin !== undefined) throw alreadyFollowed(twin);
        sha256 = followSha(version);
      }
      if (store.proposals.filter((p) => p.state === "pending").length >= FOLLOW_PROPOSALS_MAX) {
        throw new FollowError("limit", `At most ${FOLLOW_PROPOSALS_MAX} proposals wait for confirmation at once.`);
      }
      const proposal: FollowProposal = {
        id: freshId("fp_", new Set(store.proposals.map((p) => p.id))),
        ...version, sha256,
        ...(replaces === undefined ? {} : { replaces }),
        ...(remove ? { remove: true } : {}),
        origin: originOf(input.origin), proposedAt: t, state: "pending",
      };
      store.proposals.push(proposal);
      return { result: proposal, write: true, lines: [{ kind: "proposed", proposal: proposal.id, sha256, ...(remove ? { remove: true as const } : {}) }] };
    }),

    confirm: (id) => act((store, t) => {
      const proposal = proposalIn(store, id);
      if (proposal.state === "confirmed") {
        const made = proposal.follow;
        if (proposal.remove === true && made !== undefined && proposal.settledAt !== undefined) {
          return { result: { follow: stoppedAs(proposal, made, proposal.settledAt), proposal }, write: false, lines: [] };
        }
        const follow = store.follows.find((f) => f.id === made);
        if (follow === undefined) throw new FollowError("state", `Proposal ${id} was confirmed; its follow has since been removed.`);
        return { result: { follow, proposal }, write: false, lines: [] };
      }
      if (proposal.state !== "pending") throw notPending(proposal);
      const version = versionOf(proposal);
      const target = proposal.replaces;
      let follow: Follow;
      if (target !== undefined) {
        const index = store.follows.findIndex((f) => f.id === target);
        if (index < 0) throw new FollowError("unknown", `Follow ${target}, which proposal ${id} replaces, has been removed.`);
        if (proposal.remove === true) {
          store.follows.splice(index, 1);
          follow = stoppedAs(proposal, target, t);
        } else {
          const twin = followedAs(store.follows, version, target);
          if (twin !== undefined) throw alreadyFollowed(twin);
          follow = { id: target, ...version, sha256: proposal.sha256, proposal: proposal.id, origin: proposal.origin, confirmedAt: t };
          store.follows[index] = follow;
        }
      } else {
        const twin = followedAs(store.follows, version, undefined);
        if (twin !== undefined) throw alreadyFollowed(twin);
        if (store.follows.length >= FOLLOWS_MAX) throw new FollowError("limit", `At most ${FOLLOWS_MAX} follows are kept; stop following one first.`);
        follow = { id: freshId("f_", followIds(store)), ...version, sha256: proposal.sha256, proposal: proposal.id, origin: proposal.origin, confirmedAt: t };
        store.follows.push(follow);
      }
      proposal.state = "confirmed";
      proposal.settledAt = t;
      proposal.follow = follow.id;
      const lines: Line[] = [
        { kind: "confirmed", proposal: proposal.id, follow: follow.id, sha256: proposal.sha256, ...(proposal.remove === true ? { remove: true as const } : {}) },
      ];
      lines.push(...supersede(store, t, target !== undefined ? changing(target) : twinOf(follow)));
      return { result: { follow, proposal }, write: true, lines };
    }),

    dismiss: (id) => act((store, t) => {
      const proposal = proposalIn(store, id);
      if (proposal.state === "dismissed") return { result: proposal, write: false, lines: [] };
      if (proposal.state !== "pending") throw notPending(proposal);
      proposal.state = "dismissed";
      proposal.settledAt = t;
      return { result: proposal, write: true, lines: [{ kind: "dismissed", proposal: id }] };
    }),

    remove: (id) => act((store, t) => {
      const follow = store.follows.find((f) => f.id === id);
      if (follow === undefined) throw new FollowError("unknown", `No follow ${id}.`);
      store.follows = store.follows.filter((f) => f.id !== id);
      return { result: follow, write: true, lines: [{ kind: "removed", follow: id }, ...supersede(store, t, changing(id))] };
    }),

    sweep: () => act(() => ({ result: undefined, write: false, lines: [] })),
  };
}
