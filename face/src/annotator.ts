// face/src/annotator.ts
/** What is left of gravit-agent's annotation lane (a dsh desk agent per alert, explaining a move or checking a plan; it
 * needs a model and is not in gravit-mcp): the shape of the watch's annotation post, the lane's interface - which the
 * watch takes as optional, and gravit-mcp never gives - and two words the Feed's and the news tool's records use.
 * @module
 */
import type { DeskConversation, PostResult } from "./desk-conversation.ts";
import type { ReadThroughAsk, ReadThroughEvent } from "./readthrough-lane.ts";

/** The most characters of a reply the `annotated` note keeps. */
export const ANNOTATED_TEXT_MAX = 2_000;
/** The phone's line for an annotation that ended, was cancelled, or never started, before it said anything. */
export const NO_CHECK = "the desk's check of this alert ended with no text";

/** The watch's annotation post: the conversation's post, and the read-through it asks for - `asks`, the events a
 * direction may be given for; `later`, the events one was already given for. */
export type AnnotationPost = Parameters<DeskConversation["post"]>[0] & { readThrough?: { asks: ReadThroughAsk[]; later: ReadThroughEvent[] } };

/** An annotation lane as the watch posts to it. */
export interface Annotator {
  post(input: AnnotationPost): Promise<PostResult>;
  idle(): Promise<void>;
  dispose(): Promise<void>;
}
