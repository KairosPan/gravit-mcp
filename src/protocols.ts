/** gravit's protocols - prose files under `dsh/profile/` that tell gravit how to drive a set of
 * tools, each mounted as a section of its own (modules spec A9, §5.10). One ships: `memory.md`,
 * mounted as `gravit:memory`, says what only this host knows about the memory's tools; it is gated
 * on {@link MEMORY_PROBE}, the recall tool, and held to {@link MEMORY_MAX_BYTES} by its reader.
 * {@link readProtocols} reads it where `composeFace` renders gravit's default preset (src/boot.ts),
 * beside the cycle, and hands it to `gravitRows` (src/roles.ts) as the `gravit` row's `protocols`
 * key; `bootFace` hands the same one ({@link readMemoryProtocol}) to the conversation's preset
 * (src/router-preset.ts). `plugins/gravit.js` registers each as a section a ROOT or FORK session
 * that can call the probe reads - gravit's, and a `subagent_fork` child's. A role child, a bot or
 * any other delegated child is told nothing.
 *
 * Read as `readCycle` reads `cycle.md` (src/cycle.ts): trimmed, capped at
 * {@link PROTOCOL_MAX_BYTES} raw bytes inclusive, and refused path-first when missing, unreadable,
 * empty or oversized. One refusal more: the section does not interpolate, but a protocol carries
 * no `{{` (spec §5.10), so the text never reads as a template to a later editor.
 * @module
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** `dsh/profile/`, resolved from this module, never from the working directory (cycle.ts does the same). */
export const PROTOCOLS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dsh", "profile");

/** The memory's protocol: what only this host knows about the memory's tools (memory-connect plan 1), its file,
 * section name and probe - the recall tool by the name the `mcp-memory` row registers it under
 * (`mcp__<server>__<raw>`, src/memory-row.ts), so the section reads only where that row mounted and the
 * assembling scope may call it - and its own budget, which {@link readMemoryProtocol} enforces. */
export const MEMORY_FILE = "memory.md";
export const MEMORY_PATH = join(PROTOCOLS_DIR, MEMORY_FILE);
export const MEMORY_SECTION = "gravit:memory";
export const MEMORY_PROBE = "mcp__memory__memory_recall";
export const MEMORY_MAX_BYTES = 1000;

/** The largest protocol file, in bytes as `wc -c` counts them (spec §5.10). A whole number of
 * three-byte characters, for tests/protocols.test.ts. */
export const PROTOCOL_MAX_BYTES = 3000;

/** A protocol as the `gravit` row's config carries it: the section's name, the tool whose
 * visibility gates it, and the text. */
export interface Protocol {
  name: string;
  probe: string;
  text: string;
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** Every refusal opens with the absolute path of the file it is about, as src/cycle.ts's do. */
const refusal = (file: string, reason: string, cause?: unknown): Error =>
  new Error(`${file}: ${reason}`, cause === undefined ? undefined : { cause });

/** A protocol's text, trimmed. Throws an `Error` whose message opens with the absolute path of
 * `path` when the file is missing, cannot be read, is empty, is over `maxBytes` (raw bytes,
 * inclusive; {@link PROTOCOL_MAX_BYTES} unless a protocol has a smaller budget of its own), or
 * contains `{{`. */
export function readProtocol(path: string, maxBytes: number = PROTOCOL_MAX_BYTES): string {
  const file = resolve(path);
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    throw refusal(file, missing ? "the protocol file is missing" : `cannot be read: ${messageOf(error)}`, error);
  }
  const text = bytes.toString("utf8").trim();
  if (text === "") throw refusal(file, "the protocol is empty");
  if (bytes.length > maxBytes) throw refusal(file, `is ${bytes.length} bytes; the limit is ${maxBytes}`);
  if (text.includes("{{")) throw refusal(file, "contains {{, which a protocol may not");
  return text;
}

/** The memory's protocol, read from `dir` (default {@link PROTOCOLS_DIR}) and refused as
 * {@link readProtocol} refuses, path-first, with {@link MEMORY_MAX_BYTES} as its cap. gravit's
 * default preset carries it through {@link readProtocols}; the conversation's preset carries it
 * directly (src/router-preset.ts). */
export function readMemoryProtocol(dir: string = PROTOCOLS_DIR): Protocol {
  return { name: MEMORY_SECTION, probe: MEMORY_PROBE, text: readProtocol(join(dir, MEMORY_FILE), MEMORY_MAX_BYTES) };
}

/** Every shipped protocol, read from `dir` (default {@link PROTOCOLS_DIR}; tests point it at a
 * fixture): the memory's alone, gated on {@link MEMORY_PROBE}. The order is the sections' order
 * (plugins/gravit.js). */
export function readProtocols(dir: string = PROTOCOLS_DIR): Protocol[] {
  return [readMemoryProtocol(dir)];
}
