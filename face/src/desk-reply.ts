/* The reply reader: one stored gravit reply into { headline, basis, text, sources }, leniently (the Feed's
 * reading). Pure: it imports only the sources parser. Texts pass through as written, never rewritten. */
import { splitSources, type SourceRef } from "./desk-sources.ts";

/** The basis label's rule: a basis is at most this many characters. */
export const BASIS_MAX = 40;

export interface ReplyParts { headline: string; basis: string | null; text: string; sources: SourceRef[] }

/** Whether `line` starts with the ticker `symbol`, a whole one: `AMD` is not the start of `AMDL`. */
export const startsWithSymbol = (line: string, symbol: string): boolean =>
  line.startsWith(symbol) && !/^[A-Za-z0-9]/.test(line.slice(symbol.length));

/** `line` without markdown's bold markers (`**`): a headline, a basis or a cause is drawn as plain text, and a bold
 * line still starts with its ticker. The Feed drill (2026-11-26) found them drawn as written. */
export const unbold = (line: string): string => line.replaceAll("**", "");

/** The first line, trimmed and {@link unbold}ed, of `text` that starts with `symbol`. */
export function causeOf(text: string, symbol: string): string | undefined {
  for (const line of text.split("\n")) {
    const l = unbold(line).trim();
    if (startsWithSymbol(l, symbol)) return l;
  }
  return undefined;
}

const isBlank = (l: string): boolean => l.trim() === "";

/** `text` without the read-through blocks the annotator appends: a paragraph whose first line starts `推演：` or
 * `推演 · ` goes, to its next blank line or the end. A later `推演（… 已给）：` line stays. */
export function dropReadThroughBlocks(text: string): string {
  const out: string[] = [];
  let atStart = true;
  let dropping = false;
  for (const line of text.split("\n")) {
    if (isBlank(line)) {
      dropping = false;
      atStart = true;
      out.push(line);
      continue;
    }
    if (atStart) {
      atStart = false;
      const l = line.trim();
      if (l.startsWith("推演：") || l.startsWith("推演 · ")) {
        dropping = true;
        while (out.length > 0 && isBlank(out[out.length - 1]!)) out.pop();
      }
    }
    if (!dropping) out.push(line);
  }
  return out.join("\n");
}

/** One stored reply read: see the Feed's spec. `passSymbols` are the symbols the pass alerted on. */
export function readReply(text: string, passSymbols: readonly string[], opts: { dropReadThrough?: boolean } = {}): ReplyParts {
  const lines = text.split("\n");
  const first = lines.findIndex((l) => !isBlank(l));
  if (first < 0) return { headline: "", basis: null, text: "", sources: [] };
  const top = unbold(lines[first]!).trim();
  let headline = top;
  let basis: string | null = null;
  let rest = first + 1;
  if (passSymbols.some((s) => startsWithSymbol(top, s)) && top.includes(" · ")) {
    headline = top.slice(top.indexOf(" · ") + 3).trim();
    const next = unbold(lines[first + 1] ?? "").trim();
    if (next !== "" && Array.from(next).length <= BASIS_MAX
      && !/^(?:[·-]|来源|推演)/.test(next) && !passSymbols.some((s) => startsWithSymbol(next, s))) {
      basis = next;
      rest = first + 2;
    }
  }
  let body = lines.slice(rest).join("\n");
  if (opts.dropReadThrough) body = dropReadThroughBlocks(body);
  const split = splitSources(body);
  const kept = split.body.split("\n");
  while (kept.length > 0 && isBlank(kept[0]!)) kept.shift();
  while (kept.length > 0 && isBlank(kept[kept.length - 1]!)) kept.pop();
  return { headline, basis, text: kept.join("\n"), sources: split.sources };
}
