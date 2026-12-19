// face/src/routines.ts
/** What is left of gravit-agent's routines (an instruction a fresh desk agent ran on a clock: every run a model turn,
 * not in gravit-mcp): the lifetimes and the origin the follow store shares with them (src/follows.ts).
 * @module
 */

/** How long a proposal waits for the owner's answer before it lapses. */
export const PROPOSAL_TTL_MS = 7 * 86_400_000;
/** How long a settled proposal is kept, for the page's history. */
export const SETTLED_KEEP_MS = 30 * 86_400_000;

/** Where a proposal came from. */
export type Origin = { kind: "web" } | { kind: "phone"; network: string };
