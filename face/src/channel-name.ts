/** A channel's name: the rule standing.ts reads an order's `dir: strategies/<name>` by (a strategy's own name is
 * strategy-memory.ts's `STRATEGY_NAME`; nothing creates a folder by this rule any more). A leaf - it imports nothing -
 * so a reader of the rule loads none of channels.ts's routes.
 * @module
 */

/** Exactly a channel directory name: one path segment of letters and digits
 * in ANY script (a Chinese name is a name) plus `-` and `_`, 1-41 code
 * points, opening with a letter or digit - so `.`/`..`, dotfiles, separators,
 * spaces and control characters never reach a path. Compared in NFC, so one
 * word typed in two normalizations is one directory. */
export const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_-]{0,40}$/u;
