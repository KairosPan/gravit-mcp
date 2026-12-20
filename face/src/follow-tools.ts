// face/src/follow-tools.ts
/**
 * The conversation's two follow tools - `follow_propose` and `follow_list` - after its routine tools
 * (src/routine-tools.ts) on the conversation agent's own tool layer (spec 2026-12-04-followed-company-news-design.md
 * §5.3b).
 *
 * `follow_propose` adds nothing: it stores a pending proposal (src/follows.ts `FollowOps.propose`) - a follow, a change
 * to one, or its stop -, and its answer is what the card the operator confirms or dismisses in the browser is drawn
 * from. It runs only in a turn the operator's message opened ({@link OPERATOR_ONLY}, checked first, so a refused call
 * reaches neither the store nor the Market); then the face's secret check reads the name, the symbol, each name and the
 * note, and a call carrying a secret is refused in a sentence that never echoes it ({@link FOLLOW_CARRIES_SECRET}),
 * before anything is stored. A stop goes straight to the store, which takes the follow's own version. Any other
 * proposal is checked as the store checks it (src/follow-shape.ts `checkFollowVersion`, its refusal as it is); a listed
 * one is then asked of the Market (src/follow-listing.ts `checkListing`) and refused in words when the Market lists no
 * such symbol or could not be asked - nothing is stored, and an unlisted one never asks -; found, it takes the Market's
 * symbol and, for a new follow listed outside the US, the Market's name for it among its names when there is room (the
 * plan's decision 4; the listing's own forms are added where the news is matched, never stored). A change keeps the
 * names it is given, so a name the operator dropped stays dropped. A `FollowError` from the store reaches the model as
 * its message (dsh hands a thrown error to the model as "Error: <message>").
 *
 * `follow_list` reads the store and sweeps nothing: a card waiting longer than the store's proposal lifetime
 * (src/routines.ts `PROPOSAL_TTL_MS`, which src/follows.ts expires by) is left out, as the store's next act will expire it.
 *
 * When to follow is told to gravit by `follow_propose`'s own description alone: no prompt file names these tools.
 *
 * No tool here confirms, dismisses or removes a follow, and nothing here calls the store's acts that do: the follows'
 * routes call them (src/follow-routes.ts), and the page's click is the only caller of those the face ships - though
 * anything that can make a request on this machine, a shell turn of gravit's included, can call them, as it can the
 * routines'. The tools are handed the store's `propose` alone (tests/follow-tools.test.ts reads this file for it too).
 * @module
 */
import type { TaskOrigin } from "./conversation.ts";
import type { DeskToolDefinition } from "./desk-tools.ts";
import { checkListing, listingForms, listingLabel, type ListingReads } from "./follow-listing.ts";
import {
  checkFollowVersion, FOLLOW_KINDS, FOLLOW_LISTINGS, FOLLOW_MATCH_MAX, FOLLOW_MATCH_MIN, FOLLOW_NAME_MAX, FOLLOW_NAMES_MAX, FOLLOW_NOTE_MAX,
  FollowError, loadFollows, type FollowOps, type FollowProposal, type FollowVersion, type Listing,
} from "./follows.ts";
import { PROPOSAL_TTL_MS } from "./routines.ts";

/** What `follow_propose` throws when the name, the symbol, a name or the note carries a secret. */
export const FOLLOW_CARRIES_SECRET = "the follow carries a secret; say it without the key";
/** What `follow_propose` throws for a listed follow when the face was given no Market reads to check it with. */
export const FOLLOW_NO_MARKET = "the Market's reads are not wired here, so a listed follow cannot be checked; tell the operator";

/** What the tools close over: the harness home, whose store `follow_list` reads; `operatorTurn()`, read on every
 * proposal; `turnOrigin()`, the proposal's origin (`web` when absent); `hasSecret`, the face's secret check over one
 * text; `listing`, the Market's two reads a listed follow is checked against (absent: a listed follow is refused
 * with {@link FOLLOW_NO_MARKET}); and `now`, the clock a waiting card's age is judged by (`Date.now` when absent). */
export interface FollowToolDeps {
  home: string;
  operatorTurn: () => boolean;
  turnOrigin?: () => TaskOrigin;
  hasSecret: (text: string) => boolean;
  listing?: ListingReads;
  now?: () => number;
}

/** A propose call refused outside the operator's turn (gravit-agent's src/task-tools.ts, word for word). gravit-mcp's
 * MCP server has no turns: it hands `operatorTurn: () => true`, and the client's own approval stands in its place. */
export const OPERATOR_ONLY = "this runs only in a turn the operator's message opened; tell the operator instead";

/** The longest symbol a call hands in, in characters: a share's code, or an index's `<region>:<id>` (the world list's
 * longest, `kr:kospi200`, is 11). */
const SYMBOL_MAX = 12;

const asJson = (_args: unknown, value: unknown): { type: "text"; text: string }[] => [{ type: "text", text: JSON.stringify(value) }];
const objectOf = (args: unknown): Record<string, unknown> => (args !== null && typeof args === "object" ? (args as Record<string, unknown>) : {});

const KIND_SCHEMA = { type: "string", enum: [...FOLLOW_KINDS] };
/** A listing as an answer carries it: one of the store's, or null for a person. */
const LISTING_OUT = { oneOf: [{ type: "string", enum: [...FOLLOW_LISTINGS] }, { type: "null" }] };
const NAMES_OUT = { type: "array", items: { type: "string" } };

/** The refusal of a listed follow the Market could not be asked about, `reason` the proxy's code or its words. */
const notChecked = (listing: Listing, symbol: string, reason: string): string =>
  `The Market could not check ${symbol} on ${listing} (${reason}); nothing was proposed. Try again shortly.`;

/**
 * `version` with the Market's name for its listing appended to its names (the plan's decision 4), or `version` as it
 * is when there is no room under {@link FOLLOW_NAMES_MAX}, the name is blank or already among them, or it is a code
 * rather than a name: digits alone, the symbol, its id after a region, a form a source writes the listing in or the
 * label a price line calls it, or the code before such a form's dot (a source with no name for a share answers its
 * code, and a bare code would match unrelated numbers) - each compared without case -, or when the face's secret check
 * flags it, or the store's own check would not take it as a name to match (2 to 40 characters on one line).
 */
function withMarketName(
  version: FollowVersion, listing: Exclude<Listing, "US">, symbol: string, marketName: string, hasSecret: (text: string) => boolean,
): FollowVersion {
  const name = marketName.trim();
  const folded = name.toLowerCase();
  const codes = [symbol, symbol.slice(symbol.indexOf(":") + 1), listingLabel(listing, symbol), ...listingForms(listing, symbol)]
    .flatMap((code) => [code, code.split(".")[0] ?? code]);
  const taken = [...version.names, ...codes].map((text) => text.toLowerCase());
  if (name === "" || /^\d+$/.test(name) || version.names.length >= FOLLOW_NAMES_MAX || taken.includes(folded) || hasSecret(name)) return version;
  const checked = checkFollowVersion({ ...version, names: [...version.names, name] });
  return checked.ok ? checked.version : version;
}

/** A proposal as `follow_propose` answers it: what the card draws, absent fields left out. */
const answerOf = (p: FollowProposal): Record<string, unknown> => ({
  ok: true, proposal: p.id, sha256: p.sha256, name: p.name, kind: p.kind, listing: p.listing, names: [...p.names],
  ...(p.symbol === undefined ? {} : { symbol: p.symbol }),
  ...(p.note === undefined ? {} : { note: p.note }),
  ...(p.replaces === undefined ? {} : { replaces: p.replaces }),
  ...(p.remove === true ? { remove: true } : {}),
});

/** The two tools over the store's `propose` - the one act they are handed -, in this order. */
export function followToolDefinitions(ops: Pick<FollowOps, "propose">, deps: FollowToolDeps): DeskToolDefinition[] {
  const now = deps.now ?? Date.now;

  /** `version` as the Market lists it: an unlisted one or a person's as it is; a listed one checked, refused when the
   * Market lists no such symbol or could not be asked, else with the Market's symbol and - for a new follow (`isNew`)
   * outside the US - its name. */
  async function asListed(version: FollowVersion, isNew: boolean): Promise<FollowVersion> {
    const { listing, symbol } = version;
    if (listing === null || listing === "unlisted" || symbol === undefined) return version;
    if (deps.listing === undefined) throw new Error(FOLLOW_NO_MARKET);
    const check = await checkListing(deps.listing, listing, symbol);
    if ("unreachable" in check) throw new Error(notChecked(listing, symbol, check.unreachable));
    if (!check.found) throw new Error(`the Market lists no ${listing} ${symbol}: ${check.refusal}`);
    const found = { ...version, symbol: check.symbol };
    return listing === "US" || !isNew ? found : withMarketName(found, listing, check.symbol, check.name, deps.hasSecret);
  }

  const propose: DeskToolDefinition = {
    name: "follow_propose",
    description:
      "Propose following a name's news: a company listed anywhere or nowhere, a share, an index or a person. " +
      "Use it when the operator asks to follow something's news, to watch it, or to stop following it (then replaces with remove: true). " +
      "Only in a turn the operator's message opened. " +
      "It adds nothing: the operator sees a card in the browser and confirms it there. Until they do, nothing changes: never say it is done. " +
      "kind is company, share, index or person. " +
      "listing is US, HK, KR, TW, CN or index with symbol as the Market writes it (NVDA, 00700, 005930, 2330, 600519, jp:n225), or unlisted; a person has none and needs a note naming the companies it bears on. " +
      "names are 1 to 10 names it is matched by in Chinese and English news, people and products included (OpenAI, 奥特曼, Sam Altman, ChatGPT). " +
      "replaces is the id of the follow this changes. " +
      "A price threshold is not a follow: the operator writes it in desk/rules.yml.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1, maxLength: FOLLOW_NAME_MAX },
        kind: KIND_SCHEMA,
        listing: { type: "string", enum: [...FOLLOW_LISTINGS] },
        symbol: { type: "string", minLength: 1, maxLength: SYMBOL_MAX },
        names: {
          type: "array", minItems: 1, maxItems: FOLLOW_NAMES_MAX,
          items: { type: "string", minLength: FOLLOW_MATCH_MIN, maxLength: FOLLOW_MATCH_MAX },
        },
        note: { type: "string", maxLength: FOLLOW_NOTE_MAX },
        replaces: { type: "string" },
        remove: { type: "boolean" },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean", const: true },
          proposal: { type: "string" },
          sha256: { type: "string" },
          name: { type: "string" },
          kind: KIND_SCHEMA,
          listing: LISTING_OUT,
          names: NAMES_OUT,
          symbol: { type: "string" },
          note: { type: "string" },
          replaces: { type: "string" },
          remove: { type: "boolean", const: true },
        },
        required: ["ok", "proposal", "sha256", "name", "kind", "listing", "names"],
        additionalProperties: false,
      },
      render: asJson,
    },
    timeoutMs: 15_000,
    async execute(args) {
      if (!deps.operatorTurn()) throw new Error(OPERATOR_ONLY);
      const { name, kind, listing, symbol, names, note, replaces, remove } = objectOf(args);
      /* the secret check before the store and the Market: a value that is no string the store refuses on its own */
      for (const text of [name, symbol, ...(Array.isArray(names) ? names : []), note]) {
        if (typeof text === "string" && deps.hasSecret(text)) throw new Error(FOLLOW_CARRIES_SECRET);
      }
      const origin = deps.turnOrigin?.() ?? { kind: "web" as const };
      /* null is absent, as the store reads it */
      const isNew = replaces === undefined || replaces === null;
      const replacing = isNew ? {} : { replaces };
      if (remove === true) return answerOf(await ops.propose({ ...replacing, remove: true, origin }));
      const checked = checkFollowVersion({ name, kind, listing, symbol, names, note });
      if (!checked.ok) throw new FollowError("invalid", checked.error);
      return answerOf(await ops.propose({ ...(await asListed(checked.version, isNew)), ...replacing, origin }));
    },
    presentCall: (args) => {
      const { name, replaces, remove } = objectOf(args);
      /* a stop is titled by the follow it stops: it carries no name of its own */
      const title = remove === true ? `Propose stop: ${String(replaces ?? "")}` : `Propose follow: ${String(name ?? "")}`;
      return { card: "generic", title, kind: "read" };
    },
  };

  const list: DeskToolDefinition = {
    name: "follow_list",
    description: "The names the operator follows and the cards still waiting: ids, names, kinds, listings, what each is matched by.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: "object",
        properties: {
          follows: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" }, name: { type: "string" }, kind: KIND_SCHEMA, listing: LISTING_OUT, names: NAMES_OUT,
                symbol: { type: "string" }, note: { type: "string" },
              },
              required: ["id", "name", "kind", "listing", "names"],
              additionalProperties: false,
            },
          },
          pending: {
            type: "array",
            items: {
              type: "object",
              properties: { proposal: { type: "string" }, name: { type: "string" }, replaces: { type: "string" }, remove: { type: "boolean", const: true } },
              required: ["proposal", "name"],
              additionalProperties: false,
            },
          },
          error: { type: "string" },
        },
        additionalProperties: false,
      },
      render: asJson,
    },
    timeoutMs: 15_000,
    async execute() {
      const load = await loadFollows(deps.home);
      if (!load.ok) return { error: load.error };
      const at = now();
      /* still waiting: pending and no older than the store's sweep allows */
      const waiting = (p: FollowProposal): boolean => p.state === "pending" && at - Date.parse(p.proposedAt) <= PROPOSAL_TTL_MS;
      return {
        follows: load.store.follows.map((f) => ({
          id: f.id, name: f.name, kind: f.kind, listing: f.listing, names: [...f.names],
          ...(f.symbol === undefined ? {} : { symbol: f.symbol }), ...(f.note === undefined ? {} : { note: f.note }),
        })),
        pending: load.store.proposals.filter(waiting).map((p) => ({
          proposal: p.id, name: p.name, ...(p.replaces === undefined ? {} : { replaces: p.replaces }), ...(p.remove === true ? { remove: true } : {}),
        })),
      };
    },
    presentCall: () => ({ card: "generic", title: "Follows", kind: "read" }),
  };
  return [propose, list];
}
