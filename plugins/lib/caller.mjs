// face/plugins/lib/caller.mjs
/**
 * The caller gate the in-process plugins share: whether a tool's caller is a delegated child. The event analog, the
 * read-through and Lunhui refuse such a caller.
 */

/**
 * Whether the caller is a delegated child: a `subagent` session that is not a seeded fork - the
 * mirror of `gravit.js`'s `isRootOrFork`, reading the header as `src/agents.ts` reads the caller.
 * @param {any} exec the tool's execution context
 */
export function callerIsChild(exec) {
  return exec?.agent?.session?.header?.origin === "subagent" && exec.agent.session.header.isSeeded !== true;
}
