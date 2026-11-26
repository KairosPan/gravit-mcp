/* The sources parser: reads gravit's 来源 blocks (the block form and today's one line) into source refs.
 * Pure, and it imports nothing: the desk's weight test counts what importing desk.ts loads. */

export interface SourceRef { outlet: string; time?: string; title?: string; url?: string }

export const SOURCES_MAX = 12;
const URL_MAX = 2000;
const OUTLET_MAX = 200;
const TITLE_MAX = 300;

const HEAD = /^[ \t]*(?:\*\*)?来源(?:\*\*)?[:：](?:\*\*)?(.*)$/;
const ENTRY = /^[ \t]*[-*•·][ \t](.*)$/;
const DOT_SPLIT = /\s+·\s*|\s*·\s+/;

const DATE = "(?:\\d{4}-)?\\d{1,2}-\\d{2}";
const CLOCK = "\\d{1,2}:\\d{2}(?::\\d{2})?";
const STAMP = `(?:${DATE}(?: ${CLOCK})?|${CLOCK})(?:[–-]${CLOCK})?(?: ET)?`;
const TIME_TAIL = new RegExp(`^(.*?)\\s+(${STAMP}(?:\\s*[/／]\\s*${STAMP})*)$`);
const TIME_ALONE = new RegExp(`^${STAMP}(?:\\s*[/／]\\s*${STAMP})*$`);
const PAREN_LINK = /[(（]\s*(https?:\/\/[^)）\s]+)\s*[)）]\s*$/i;

function cut(s: string, max: number): string {
  const points = Array.from(s);
  return points.length > max ? points.slice(0, max - 1).join("") + "…" : s;
}

/** The link as written, when `new URL` reads it as http(s) and it is short enough; otherwise undefined. */
function validUrl(s: string): string | undefined {
  if (s.length > URL_MAX) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? s : undefined;
  } catch {
    return undefined;
  }
}

/** A part that is a link alone, as written: bare, in angle brackets or markdown. */
function linkForm(part: string): { raw: string; text?: string } | undefined {
  let m = /^https?:\/\/\S+$/i.exec(part);
  if (m) return { raw: part };
  m = /^<([a-z][a-z0-9+.-]*:\/\/\S*)>$/i.exec(part);
  if (m) return { raw: m[1] };
  m = /^\[([^\]]*)\]\((.+)\)$/.exec(part);
  if (m) return { raw: m[2].trim(), text: m[1].trim() };
  return undefined;
}

/** An outlet with its time and its parenthesized link, taken out of one text. */
function outletOf(text: string): { outlet: string; time?: string; url?: string } {
  let rest = text.trim();
  let url: string | undefined;
  const p = PAREN_LINK.exec(rest);
  if (p) {
    url = validUrl(p[1]);
    rest = rest.slice(0, p.index).trim();
  }
  const m = TIME_ALONE.test(rest) ? null : TIME_TAIL.exec(rest);
  if (m && m[1].trim() !== "" && (!/\d:\d\d/.test(m[2]) || /\sET$/.test(m[2]))) {
    return { outlet: m[1].trim(), time: m[2], ...(url ? { url } : {}) };
  }
  return { outlet: rest, ...(url ? { url } : {}) };
}

function make(outlet: string, time: string | undefined, title: string | undefined, url: string | undefined): SourceRef | undefined {
  if (outlet === "" && !title && !url) return undefined;
  const ref: SourceRef = { outlet: cut(outlet, OUTLET_MAX) };
  if (time) ref.time = time;
  if (title) ref.title = cut(title, TITLE_MAX);
  if (url) ref.url = url;
  return ref;
}

/** A whitespace run reads as one space before any pattern sees it: DOT_SPLIT and TIME_TAIL each retry a run from every
 * place in it, so a long run (a reply padded with spaces) would cost its length squared. */
const RUN = /\s+/g;

function partsOf(text: string): string[] {
  return text.replace(RUN, " ").trim().split(DOT_SPLIT).map((s) => s.trim());
}

function readEntry(text: string): SourceRef | undefined {
  const parts = partsOf(text);
  const first = outletOf(parts[0] ?? "");
  let url = first.url;
  const titles: string[] = [];
  let linkText: string | undefined;
  let linked = false;
  for (const part of parts.slice(1)) {
    if (part === "" || part === "·") continue;
    const link = linkForm(part);
    if (!link) { titles.push(part); continue; }
    if (linked) continue;
    linked = true;
    const valid = validUrl(link.raw);
    if (valid && !url) { url = valid; linkText = link.text; }
  }
  const title = titles.length > 0 ? titles.join(" · ") : linkText || undefined;
  return make(first.outlet === "·" ? "" : first.outlet, first.time, title, url);
}

function readLine(text: string): SourceRef[] {
  const out: SourceRef[] = [];
  for (const part of partsOf(text)) {
    if (part === "" || part === "·") continue;
    const link = linkForm(part);
    if (link) {
      const prev = out[out.length - 1];
      const valid = validUrl(link.raw);
      if (prev && !prev.url && valid) prev.url = valid;
      continue;
    }
    const o = outletOf(part);
    const ref = make(o.outlet, o.time, undefined, o.url);
    if (ref) out.push(ref);
  }
  return out;
}

function same(a: SourceRef, b: SourceRef): boolean {
  if (a.url || b.url) return a.url === b.url;
  return a.outlet === b.outlet && a.time === b.time;
}

/** Every 来源 block of `text` (block form or today's one-line form): the text without them, and their sources, in order,
 * duplicates dropped, at most SOURCES_MAX. A text with none is `{ body: text, sources: [] }`. */
export function splitSources(text: string): { body: string; sources: SourceRef[] } {
  const pieces = text.split(/(\r\n|\n)/);
  const lines: string[] = [];
  const seps: string[] = [];
  for (let i = 0; i < pieces.length; i += 2) { lines.push(pieces[i]); seps.push(pieces[i + 1] ?? ""); }
  const drop = new Set<number>();
  const all: SourceRef[] = [];
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    const head = HEAD.exec(lines[i]);
    if (!head) continue;
    found = true;
    drop.add(i);
    if (head[1].trim() !== "") all.push(...readLine(head[1]));
    let j = i + 1;
    let entries = 0;
    for (;;) {
      const entry = j < lines.length ? ENTRY.exec(lines[j]) : null;
      if (entry) {
        const ref = readEntry(entry[1]);
        if (ref) all.push(ref);
        drop.add(j);
        entries++;
        j++;
      } else if (entries > 0 && j + 1 < lines.length && lines[j].trim() === "" && ENTRY.test(lines[j + 1])) {
        drop.add(j);
        j++;
      } else break;
    }
    i = j - 1;
  }
  if (!found) return { body: text, sources: [] };
  const sources: SourceRef[] = [];
  for (const ref of all) if (!sources.some((s) => same(s, ref))) sources.push(ref);
  let body = "";
  for (let i = 0; i < lines.length; i++) if (!drop.has(i)) body += lines[i] + seps[i];
  return { body: body.trimEnd(), sources: sources.slice(0, SOURCES_MAX) };
}

/** The links of `sources`, in order; none for `undefined` (plan 1's addition, for the store's enqueue). */
export function linksOf(sources: readonly SourceRef[] | undefined): string[] {
  const out: string[] = [];
  for (const s of sources ?? []) if (s.url) out.push(s.url);
  return out;
}
