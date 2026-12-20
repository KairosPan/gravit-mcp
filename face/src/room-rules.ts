// face/src/room-rules.ts
/** What is left of gravit-agent's room rules (debates among bots on dsh, not in gravit-mcp): a standing order's
 * `model:` route parser, which src/standing.ts still reads (an order's `model` is parsed and kept, though no turn uses
 * it here), and the event and message shapes a few kept tests' fakes use.
 * @module
 */

export interface EventLike { type: string; seq: number; data?: unknown }
/** A user-role message as these rules read it (dsh-llm's `UserMessage`, structurally). */
export interface MessageLike {
  readonly id: string;
  readonly role: "user";
  readonly content: readonly { type: string; text?: string }[];
  readonly source: { readonly kind: string } & Record<string, unknown>;
}

/** `<provider>/<model>`, split once; anything else is undefined. */
export function parseModelRoute(route: string): { provider: string; model: string } | undefined {
  const at = route.indexOf("/");
  if (at <= 0 || at === route.length - 1) return undefined;
  const provider = route.slice(0, at);
  const model = route.slice(at + 1);
  if (model.includes("/")) return undefined;
  return { provider, model };
}
