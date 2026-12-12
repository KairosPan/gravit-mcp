/** The Desk's Feed: gravit's own output read back from the desk's ledgers as cards, newest first. An alert card is
 * one annotation pass - the alerts a post named, a row each, and the reason gravit wrote for it (the `annotated`
 * line) - or, for an alert with no pass of its own, a card under its own id. A card whose check is still running is
 * pending; a later alert of the same symbol and New York day that has nothing of its own folds into that day's latest
 * card. The ledgers' guards and cached reads live here.
 *
 * Data only: texts pass through as written - the server never escapes; the page words everything. Reads only: no
 * network, no picture `enqueue`, nothing written. A line the guards refuse - torn, half written, of another shape - is
 * skipped, so a bad line never fails a read.
 *
 * src/desk.ts loads this module and this module reads the ledgers through src/desk.ts:
 * neither uses the other at module top level, so the cycle is safe. The watch's modules and the picture store are
 * named for their types alone (tests/desk-weight.test.ts). */
import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { ANNOTATED_TEXT_MAX, NO_CHECK } from "./annotator.ts";
import { ALERTS_FILE, deskDir, EVENTS_FILE, readEvents, readRecords } from "./desk.ts";
import type { PictureStore } from "./desk-pictures.ts";
import { causeOf, readReply, unbold } from "./desk-reply.ts";
import { SOURCES_MAX, splitSources, type SourceRef } from "./desk-sources.ts";
import { etDate } from "./et.ts";
import { fencedGet, HttpError, isTrustedDataRequest } from "./http.ts";
import { ROUTINES_LEDGER } from "./routines.ts";
import type { RouteRegistrar } from "./static.ts";

/* ---------- the wire ---------- */

export interface FeedSource { outlet: string; time?: string; title?: string; url?: string; host?: string; picture?: string }
export interface FeedAlertRow {
  id: string; t: string; symbol: string; market: string;
  kind: "move" | "gap" | "level" | "filing";
  movePct: number | null; price: number | null;
  /** phase "pre" is "pre", "after" is "post", else null; "overnight" is never sent (the watch has no such phase). */
  session: "pre" | "post" | "overnight" | null;
  nth: number;
  delivery: "sent" | "queued" | "undelivered" | "pending" | "held";
  network: "imessage" | "telegram" | "slack" | null;
  cause?: string;
  held?: FeedHeld;
  label: string;
  threshold: number | null;
}
export interface FeedReason { headline: string; basis: string | null; text: string; sources: FeedSource[]; sessionId: string; pages: number; outcome: string; cut: boolean }
export interface FeedDirection { peers: string[]; verdict: string; logic: string }
export interface FeedAlertItem {
  kind: "alert"; id: string; t: string; updatedAt: string; alerts: FeedAlertRow[]; pending: boolean;
  reason?: FeedReason; direction?: FeedDirection; folded?: { count: number; lastT: string; lastPrice: number | null };
}
export interface FeedReportItem {
  kind: "report"; id: string; t: string; updatedAt: string; routine: { id: string; name: string };
  headline: string; body: string; sources: FeedSource[]; earlier: { t: string; headline: string }[];
}
export interface FeedAnswer { items: Array<FeedAlertItem | FeedReportItem>; hasMore: boolean }
export type FeedItem = FeedAlertItem | FeedReportItem;

/** How long a pass with no reply stays pending, from its first alert: a check a restart cut off ends after this, unless
 * the next face closes it first with its `annotated` record of outcome `restart` (src/watch.ts THE CUT REASONS), which
 * the Feed reads as any reply - its `reason.outcome` `restart`, its `sessionId` empty for a post that never opened. */
export const PENDING_MAX_MS = 1_800_000;

/** Why the gate held an alert back, as its `suppressed` says. */
export type FeedHeld = "cooldown" | "cap" | "muted" | "off" | "window";

/** What the Feed reads of the picture store: its lookup, and its version (moves whenever a lookup may answer otherwise).
 * A lookup with no version cannot say it held, so the built Feed is never kept for it. */
export type PictureLookup = Pick<PictureStore, "lookup"> & Partial<Pick<PictureStore, "version">>;

/* ---------- the records ---------- */

type Trigger = { type: FeedAlertRow["kind"]; rule?: string; pct?: unknown; price?: unknown };
export type AlertLine = {
  t: string; kind: "alert"; id: string; pass: string; market: string; symbol: string; label: string;
  trigger: Trigger; quote?: { chgPct?: unknown; price?: unknown } | null; decision: "send" | "suppressed"; suppressed?: string;
  phase?: unknown; annotate?: unknown; plan?: unknown;
};
export type DeliveredLine = { t: string; kind: "delivered"; id: string; delivery: { sent?: unknown; queued?: unknown; undelivered?: unknown }; replayed?: unknown };
export type AnnotationLine = { t: string; kind: "annotation"; pass: string; alerts?: unknown; result?: unknown };
export type AnnotatedLine = {
  t: string; kind: "annotated"; pass: string; sessionId: string; outcome: string; text: string;
  directions?: unknown; cut?: unknown; sources?: unknown;
};
export type AlertsLine = AlertLine | DeliveredLine | AnnotationLine | AnnotatedLine;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const isFiniteNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const TRIGGERS: ReadonlySet<unknown> = new Set(["move", "gap", "level", "filing"]);
const HELD: ReadonlySet<unknown> = new Set(["cooldown", "cap", "muted", "off", "window"]);
const NETWORKS: ReadonlySet<unknown> = new Set(["imessage", "telegram", "slack"]);

/** Whether `x` is one of the four lines of `alerts.jsonl` the Feed and News read, by the fields they require of each; a
 * `batch` line, and any other, is not. */
export function isAlertsLine(x: unknown): x is AlertsLine {
  if (!isObject(x) || !isText(x.t)) return false;
  switch (x.kind) {
    case "alert":
      return isText(x.id) && isText(x.pass) && isText(x.market) && isText(x.symbol) && x.symbol !== "" && isText(x.label)
        && isObject(x.trigger) && TRIGGERS.has(x.trigger.type) && (x.trigger.rule === undefined || isText(x.trigger.rule))
        && (x.quote === undefined || x.quote === null || isObject(x.quote))
        && (x.decision === "send" || x.decision === "suppressed");
    case "delivered":
      return isText(x.id) && isObject(x.delivery);
    case "annotation":
      return isText(x.pass);
    case "annotated":
      return isText(x.pass) && isText(x.sessionId) && isText(x.outcome) && isText(x.text);
    default:
      return false;
  }
}

/** A `report` line of `routines.jsonl`, by the fields read of it. */
export type ReportLine = { t: string; kind: "report"; key: string; routine: string; name: string; headline: string; body: string; sources?: unknown };

/** Whether `x` is a {@link ReportLine}; a run's other lines and an act's are not. */
export function isReportLine(x: unknown): x is ReportLine {
  return isObject(x) && x.kind === "report" && isText(x.t) && isText(x.key) && isText(x.routine) && isText(x.name)
    && isText(x.headline) && isText(x.body);
}

/** A `direction` line of `directions.jsonl` (the read-through's record, plugins/readthrough/lib/record.mjs
 * `DirectionEntry`), by the fields read of it; `noDirection` absent is read as null. */
export type DirectionLine = { kind: "direction"; id: string; logic: string; peers: { symbol: string; reason: string }[]; noDirection: string | null };

/** Whether `x` is a {@link DirectionLine}; a `sent` line and any other are not. */
export function isDirectionLine(x: unknown): x is DirectionLine {
  return isObject(x) && x.kind === "direction" && isText(x.id) && isText(x.logic) && Array.isArray(x.peers)
    && x.peers.every((p) => isObject(p) && isText(p.symbol) && isText(p.reason))
    && (x.noDirection === undefined || x.noDirection === null || isText(x.noDirection));
}

/* ---------- the cached reads ---------- */

/** The last parse of a desk ledger `file` per home, valid while its size and mtime hold. */
type ParseCache<T> = Map<string, { key: string; records: T[] }>;
async function readCached<T>(cache: ParseCache<T>, home: string, file: string, guard: (x: unknown) => x is T): Promise<T[]> {
  let key = "absent";
  try {
    const st = await stat(join(deskDir(home), file));
    key = `${st.size}:${st.mtimeMs}`;
  } catch { /* absent or unreadable: readRecords decides */ }
  const hit = cache.get(home);
  if (hit !== undefined && hit.key === key) return hit.records;
  const { records } = await readRecords(home, file, guard);
  cache.set(home, { key, records });
  return records;
}
const alertsCache: ParseCache<AlertsLine> = new Map();
const reportCache: ParseCache<ReportLine> = new Map();

/** The lines of `alerts.jsonl` the guard keeps, parsed again only when its size or mtime moved.
 * @returns rejects when the file exists but cannot be read; an absent one is empty. */
export function readAlertsLines(home: string): Promise<AlertsLine[]> {
  return readCached(alertsCache, home, ALERTS_FILE, isAlertsLine);
}

/** The `report` lines of `routines.jsonl`, parsed again only when its size or mtime moved.
 * @returns rejects when the file exists but cannot be read; an absent one is empty. */
export function readReportLines(home: string): Promise<ReportLine[]> {
  return readCached(reportCache, home, ROUTINES_LEDGER, isReportLine);
}

/** The pages each session opened - one entry a session, its `desk-fetch` events counted - per home, valid while the
 * size and mtime of `events.jsonl` hold: the events themselves are never kept. */
const pagesCache = new Map<string, { key: string; pages: { sessionId: string; pages: number }[] }>();
export async function readPages(home: string): Promise<{ sessionId: string; pages: number }[]> {
  let key = "absent";
  try {
    const st = await stat(join(deskDir(home), EVENTS_FILE));
    key = `${st.size}:${st.mtimeMs}`;
  } catch { /* absent or unreadable: readEvents decides */ }
  const hit = pagesCache.get(home);
  if (hit !== undefined && hit.key === key) return hit.pages;
  const counts = new Map<string, number>();
  for (const e of (await readEvents(home)).events) if (e.kind === "desk-fetch") counts.set(e.sessionId, (counts.get(e.sessionId) ?? 0) + 1);
  const pages = [...counts].map(([sessionId, n]) => ({ sessionId, pages: n }));
  pagesCache.set(home, { key, pages });
  return pages;
}

/** The read-through's record directory under the home: copied from src/readthrough.ts `readThroughPatches`'
 * `recordDir`, and pinned to it by tests/desk-feed.test.ts (the face imports nothing from `plugins/`). */
export const READ_THROUGH_DIR = ["face", "readthrough"] as const;
/** The record's file name: copied from plugins/readthrough/lib/record.mjs `RECORD_FILE`, pinned the same way. */
export const DIRECTIONS_FILE = "directions.jsonl";

const directionsCache = new Map<string, { key: string; map: ReadonlyMap<string, DirectionLine> }>();
/** No directions: one map, so an absent record leaves the built Feed kept ({@link deskFeed}). */
const NO_DIRECTIONS: ReadonlyMap<string, DirectionLine> = new Map();

/** The read-through's directions by id, the last line of an id winning, parsed again only when the size or mtime of
 * `directions.jsonl` moved. A line that is not JSON or not a {@link DirectionLine} is skipped. The file is the
 * read-through row's, not the desk's: an absent or unreadable one is an empty map, never a failure. */
export async function readDirections(home: string): Promise<ReadonlyMap<string, DirectionLine>> {
  const file = join(home, ...READ_THROUGH_DIR, DIRECTIONS_FILE);
  try {
    const st = await stat(file);
    const key = `${st.size}:${st.mtimeMs}`;
    const hit = directionsCache.get(home);
    if (hit !== undefined && hit.key === key) return hit.map;
    const map = new Map<string, DirectionLine>();
    for (const line of (await readFile(file, "utf8")).split("\n")) {
      if (line.trim() === "") continue;
      let x: unknown;
      try { x = JSON.parse(line); } catch { continue; }
      if (isDirectionLine(x)) map.set(x.id, x);
    }
    directionsCache.set(home, { key, map });
    return map;
  } catch {
    directionsCache.delete(home);
    return NO_DIRECTIONS;
  }
}

/* ---------- the view ---------- */

/** An alert's word for its delivery: held back by the gate (with the gate's word when it is one), else what its
 * `delivered` line says, else pending. */
export function deliveryOf(a: AlertLine, d: DeliveredLine | undefined): { delivery: FeedAlertRow["delivery"]; held?: FeedHeld } {
  if (a.decision === "suppressed") return { delivery: "held", ...(HELD.has(a.suppressed) ? { held: a.suppressed as FeedHeld } : {}) };
  if (d === undefined) return { delivery: "pending" };
  const { sent, queued, undelivered } = d.delivery;
  if (Array.isArray(sent) && sent.length > 0) return { delivery: "sent" };
  if (queued === true) return { delivery: "queued" };
  if (isText(undelivered)) return { delivery: "undelivered" };
  return { delivery: "pending" };
}

const nonBlank = (s: unknown): s is string => isText(s) && s.trim() !== "";

/** One source as the page draws it: a link kept only when `new URL` reads it as http(s), with its host (no leading
 * `www.`) and the store's picture; the store's title and site stand in only where gravit wrote none. A link that is not
 * http(s) is never looked up. */
export function feedSourceOf(ref: SourceRef, pictures?: PictureLookup): FeedSource {
  let url: string | undefined;
  let host: string | undefined;
  if (isText(ref.url)) {
    try {
      const u = new URL(ref.url);
      if (u.protocol === "http:" || u.protocol === "https:") {
        url = ref.url;
        host = u.hostname.replace(/^www\./, "");
      }
    } catch { /* not a link: none kept */ }
  }
  const known = url === undefined ? undefined : pictures?.lookup(url);
  const title = nonBlank(ref.title) ? ref.title : nonBlank(known?.title) ? known.title : undefined;
  const outlet = nonBlank(ref.outlet) ? ref.outlet : nonBlank(known?.site) ? known.site : "";
  return {
    outlet,
    ...(isText(ref.time) ? { time: ref.time } : {}),
    ...(title === undefined ? {} : { title }),
    ...(url === undefined ? {} : { url }),
    ...(host === undefined ? {} : { host }),
    ...(nonBlank(known?.id) ? { picture: known.id } : {}),
  };
}

/** A record's `sources` as refs: the entries with a string `outlet`, their other fields kept only when strings;
 * `undefined` when it is not an array. */
function recordSources(x: unknown): SourceRef[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out: SourceRef[] = [];
  for (const e of x) {
    if (!isObject(e) || !isText(e.outlet)) continue;
    out.push({
      outlet: e.outlet,
      ...(isText(e.time) ? { time: e.time } : {}),
      ...(isText(e.title) ? { title: e.title } : {}),
      ...(isText(e.url) ? { url: e.url } : {}),
    });
  }
  return out;
}

/** The network of a delivered line's first `sent` id: an older record's number is Telegram's; `<net>:<id>` gives `net`
 * when it is one the face sends on. */
function networkOf(d: DeliveredLine | undefined): FeedAlertRow["network"] {
  const sent = d?.delivery.sent;
  if (!Array.isArray(sent) || sent.length === 0) return null;
  const first: unknown = sent[0];
  if (typeof first === "number") return "telegram";
  if (!isText(first)) return null;
  const at = first.indexOf(":");
  const net = at < 0 ? "" : first.slice(0, at);
  return NETWORKS.has(net) ? net as FeedAlertRow["network"] : null;
}

function sessionOf(a: AlertLine): FeedAlertRow["session"] {
  if (a.market !== "us") return null;
  return a.phase === "pre" ? "pre" : a.phase === "after" ? "post" : null;
}

function thresholdOf(a: AlertLine): number | null {
  const kind = a.trigger.type;
  const v = kind === "move" || kind === "gap" ? a.trigger.pct : kind === "level" ? a.trigger.price : undefined;
  return isFiniteNumber(v) ? v : null;
}

const priceOf = (a: AlertLine): number | null => (isFiniteNumber(a.quote?.price) ? a.quote.price : null);

/** The latest of ISO instants `ts`, as written. */
function latestOf(ts: readonly string[]): string {
  let best = ts[0]!;
  for (const t of ts.slice(1)) if (Date.parse(t) > Date.parse(best)) best = t;
  return best;
}

type PassState = "answered" | "pending" | "unanswered";

/** A card while it is built. */
type Card = {
  id: string; pass?: string; pending: boolean;
  rows: FeedAlertRow[]; alerts: AlertLine[];
  folded?: { count: number; lastT: string; lastPrice: number | null };
};

/**
 * The Feed's alert cards from the lines of `alerts.jsonl`, newest first by `t`, ties by `id` ascending.
 *
 * Joins: the last `delivered` line per id and the last `annotated` line per pass win; an alert's annotation is the last
 * `annotation` line whose `alerts` names it (a folded post names several), and its pass that annotation's `pass`, else
 * its own when an `annotated` line has it and no `annotation` line has that pass (older records), else none - an
 * empty pass is never a key, and an alert of a tick its pass's annotation does not name is no part of that pass. A
 * pass with an `annotated` line is answered; one with none is pending while its last annotation was not refused and its first
 * alert is younger than {@link PENDING_MAX_MS}, else unanswered. An alert with no pass is pending under its own pass
 * while it waits for its post (sent, to be annotated, a US move or gap or a plan to check, not undelivered nor
 * replayed, its pass young), else lone.
 *
 * Alerts are placed in time order, stable on file order: answered and pending ones join their pass's card and never
 * fold; an unanswered or lone one folds into the latest card of its symbol and New York day when there is one, else
 * joins its pass's card (unanswered) or one under its own id (lone). Every row placed makes its card that latest.
 * @param input - `records`, the lines of `alerts.jsonl` (any line the guards refuse is skipped); `fetches`, the
 *   ledger's `desk-fetch` events (or a session once with its `pages` counted); `pictures`, the store a link's picture,
 *   title and site are looked up in; `now`, in ms since the epoch.
 */
export function buildFeed(input: FeedInput): FeedItem[] {
  return build(input).items;
}

type FeedInput = {
  records: readonly unknown[]; fetches: readonly { sessionId: string; pages?: number }[]; pictures?: PictureLookup; now: number;
  reports?: readonly unknown[]; directions?: ReadonlyMap<string, DirectionLine>;
};

/** {@link buildFeed}'s items, and `turnsAt`: the first instant a pending pass or a waiting alert stops being young, so the
 * same inputs build otherwise from then (Infinity when none is young). */
function build(input: FeedInput): { items: FeedItem[]; turnsAt: number } {
  const { now, pictures } = input;
  let turnsAt = Infinity;
  const alerts: AlertLine[] = [];
  const delivered = new Map<string, DeliveredLine>();
  const annotated = new Map<string, AnnotatedLine>();
  const annotationOfAlert = new Map<string, AnnotationLine>();
  const annotationOfPass = new Map<string, AnnotationLine>();
  for (const r of input.records) {
    if (!isAlertsLine(r)) continue;
    if (r.kind === "alert") alerts.push(r);
    else if (r.kind === "delivered") delivered.set(r.id, r);
    else if (r.kind === "annotated") annotated.set(r.pass, r);
    else {
      if (r.pass !== "") annotationOfPass.set(r.pass, r);
      if (Array.isArray(r.alerts)) for (const id of r.alerts) if (isText(id)) annotationOfAlert.set(id, r);
    }
  }
  const msOf = new Map<AlertLine, number>();
  for (const a of alerts) msOf.set(a, Date.parse(a.t));
  const ms = (a: AlertLine): number => {
    const v = msOf.get(a)!;
    return Number.isFinite(v) ? v : 0;
  };
  const ordered = alerts.map((a, i) => ({ a, i })).sort((x, y) => ms(x.a) - ms(y.a) || x.i - y.i).map((x) => x.a);
  /* each alert's New York day, read once (an Intl format costs microseconds, and a day is asked for three times) */
  const dayMemo = new Map<AlertLine, string>();
  const dayOf = (a: AlertLine): string => {
    let day = dayMemo.get(a);
    if (day === undefined) { day = etDate(new Date(ms(a))); dayMemo.set(a, day); }
    return day;
  };

  /* each alert's pass, and each pass's first alert */
  const passOf = new Map<AlertLine, string>();
  for (const a of alerts) {
    const ann = annotationOfAlert.get(a.id);
    if (ann !== undefined && ann.pass !== "") passOf.set(a, ann.pass);
    /* an older record's pass has no annotation line at all; once a pass has one, only the alerts it names are its */
    else if (a.pass !== "" && annotated.has(a.pass) && !annotationOfPass.has(a.pass)) passOf.set(a, a.pass);
  }
  const firstOf = (key: (a: AlertLine) => string | undefined): Map<string, number> => {
    const first = new Map<string, number>();
    for (const a of alerts) {
      const k = key(a);
      if (k === undefined || k === "") continue;
      const prev = first.get(k);
      if (prev === undefined || ms(a) < prev) first.set(k, ms(a));
    }
    return first;
  };
  const firstOfPass = firstOf((a) => passOf.get(a));
  const firstOfOwnPass = firstOf((a) => a.pass);
  const young = (first: number | undefined): boolean => {
    if (first === undefined || !(now - first < PENDING_MAX_MS)) return false;
    turnsAt = Math.min(turnsAt, first + PENDING_MAX_MS);
    return true;
  };
  const stateOf = (pass: string): PassState => {
    if (annotated.has(pass)) return "answered";
    const result = annotationOfPass.get(pass)?.result ?? "opened";
    return result !== "refused" && young(firstOfPass.get(pass)) ? "pending" : "unanswered";
  };
  const waiting = (a: AlertLine): boolean => {
    if (a.decision !== "send" || a.annotate !== true) return false;
    if (!((a.market === "us" && (a.trigger.type === "move" || a.trigger.type === "gap")) || isText(a.plan))) return false;
    const d = delivered.get(a.id);
    if (d !== undefined && (isText(d.delivery.undelivered) || d.replayed === true)) return false;
    return a.pass !== "" && young(firstOfOwnPass.get(a.pass));
  };

  /* nth: among the symbol's alerts of its New York day, held ones counted, in time order */
  const nthOf = new Map<AlertLine, number>();
  const counted = new Map<string, number>();
  for (const a of ordered) {
    const k = `${a.symbol}\n${dayOf(a)}`;
    const n = (counted.get(k) ?? 0) + 1;
    counted.set(k, n);
    nthOf.set(a, n);
  }

  const rowOf = (a: AlertLine): FeedAlertRow => {
    const kind = a.trigger.type;
    const chg = a.quote?.chgPct;
    const d = delivered.get(a.id);
    const dv = deliveryOf(a, d);
    return {
      id: a.id, t: a.t, symbol: a.symbol, market: a.market, kind,
      movePct: (kind === "move" || kind === "gap") && isFiniteNumber(chg) ? chg : null,
      price: priceOf(a),
      session: sessionOf(a),
      nth: nthOf.get(a)!,
      ...dv,
      network: dv.delivery === "sent" ? networkOf(d) : null,
      label: a.label,
      threshold: thresholdOf(a),
    };
  };

  /* placement */
  const cards = new Map<string, Card>();
  const latest = new Map<string, Card>();
  const cardFor = (id: string, pass: string | undefined, pending: boolean): Card => {
    let card = cards.get(id);
    if (card === undefined) {
      card = { id, ...(pass === undefined ? {} : { pass }), pending, rows: [], alerts: [] };
      cards.set(id, card);
    }
    return card;
  };
  const place = (card: Card, a: AlertLine): void => {
    card.rows.push(rowOf(a));
    card.alerts.push(a);
    latest.set(`${a.symbol}\n${dayOf(a)}`, card);
  };
  for (const a of ordered) {
    const pass = passOf.get(a);
    const state: PassState | "waiting" | "lone" = pass !== undefined ? stateOf(pass) : waiting(a) ? "waiting" : "lone";
    if (state === "answered" || state === "pending") {
      place(cardFor(pass!, pass, state === "pending"), a);
      continue;
    }
    if (state === "waiting") {
      place(cardFor(a.pass, a.pass, true), a);
      continue;
    }
    const into = latest.get(`${a.symbol}\n${dayOf(a)}`);
    if (into !== undefined) {
      into.folded = { count: (into.folded?.count ?? 0) + 1, lastT: a.t, lastPrice: priceOf(a) };
      continue;
    }
    if (state === "unanswered") place(cardFor(pass!, pass, false), a);
    else place(cardFor(a.id, undefined, false), a);
  }

  /* the items */
  const pagesBySession = new Map<string, number>();
  for (const f of input.fetches) pagesBySession.set(f.sessionId, (pagesBySession.get(f.sessionId) ?? 0) + (f.pages ?? 1));
  const symbolsOfPass = new Map<string, string[]>();
  for (const a of ordered) {
    const pass = passOf.get(a);
    if (pass === undefined) continue;
    const list = symbolsOfPass.get(pass) ?? [];
    if (!list.includes(a.symbol)) list.push(a.symbol);
    symbolsOfPass.set(pass, list);
  }
  /* the first of the annotated line's directions the record holds */
  const directionOf = (r: AnnotatedLine): FeedDirection | undefined => {
    if (!Array.isArray(r.directions)) return undefined;
    for (const id of r.directions) {
      const d = isText(id) ? input.directions?.get(id) : undefined;
      if (d === undefined) continue;
      return {
        peers: d.peers.map((p) => p.symbol),
        verdict: d.peers.length === 0 ? d.noDirection ?? "" : d.peers.map((p) => `${p.symbol}（${p.reason}）`).join("；"),
        logic: d.logic,
      };
    }
    return undefined;
  };
  const reasonOf = (pass: string, r: AnnotatedLine, dropReadThrough: boolean): FeedReason => {
    const reply = readReply(r.text, symbolsOfPass.get(pass) ?? [], { dropReadThrough });
    const refs = recordSources(r.sources) ?? reply.sources;
    return {
      headline: reply.headline, basis: reply.basis, text: reply.text,
      sources: refs.slice(0, SOURCES_MAX).map((ref) => feedSourceOf(ref, pictures)),
      sessionId: r.sessionId,
      pages: pagesBySession.get(r.sessionId) ?? 0,
      outcome: r.outcome === "ended" && r.text === NO_CHECK ? "no-text" : r.outcome,
      cut: r.cut === true || r.text.length >= ANNOTATED_TEXT_MAX,
    };
  };

  const items: FeedItem[] = [];
  for (const card of cards.values()) {
    const answer = card.pass === undefined ? undefined : annotated.get(card.pass);
    const rows = answer !== undefined && card.rows.length >= 2
      ? card.rows.map((row) => {
        const cause = causeOf(answer.text, row.symbol);
        return cause === undefined ? row : { ...row, cause };
      })
      : card.rows;
    const times = rows.map((r) => r.t);
    if (answer !== undefined) times.push(answer.t);
    if (card.folded !== undefined) times.push(card.folded.lastT);
    const direction = answer === undefined ? undefined : directionOf(answer);
    items.push({
      kind: "alert", id: card.id, t: rows[0]!.t, updatedAt: latestOf(times), alerts: rows,
      pending: card.pending,
      ...(answer === undefined ? {} : { reason: reasonOf(card.pass!, answer, direction !== undefined) }),
      ...(direction === undefined ? {} : { direction }),
      ...(card.folded !== undefined && card.folded.count >= 1 ? { folded: card.folded } : {}),
    });
  }

  /* report cards: a routine's runs of one New York day */
  const days = new Map<string, { routine: string; day: string; runs: { r: ReportLine; ms: number }[] }>();
  for (const r of input.reports ?? []) {
    if (!isReportLine(r)) continue;
    const ms = Date.parse(r.t);
    if (!Number.isFinite(ms)) continue;
    const day = etDate(new Date(ms));
    const key = `${r.routine}\n${day}`;
    const g = days.get(key) ?? { routine: r.routine, day, runs: [] };
    g.runs.push({ r, ms });
    days.set(key, g);
  }
  for (const g of days.values()) {
    const runs = g.runs.map((x, i) => ({ ...x, i })).sort((x, y) => x.ms - y.ms || x.i - y.i);
    const first = runs[0]!;
    const last = runs[runs.length - 1]!;
    const split = splitSources(last.r.body);
    const refs = recordSources(last.r.sources) ?? split.sources;
    items.push({
      kind: "report", id: `report:${g.routine}:${g.day}`, t: first.r.t, updatedAt: last.r.t,
      routine: { id: g.routine, name: last.r.name },
      // a headline stored before the run's split took bold out of it is unbolded here
      headline: unbold(last.r.headline), body: split.body,
      sources: refs.slice(0, SOURCES_MAX).map((ref) => feedSourceOf(ref, pictures)),
      earlier: runs.slice(0, -1).reverse().map((x) => ({ t: x.r.t, headline: unbold(x.r.headline) })),
    });
  }
  const tMs = (t: string): number => {
    const v = Date.parse(t);
    return Number.isFinite(v) ? v : 0;
  };
  items.sort((x, y) => tMs(y.t) - tMs(x.t) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return { items, turnsAt };
}

/* ---------- the query and the paging ---------- */

export const FEED_LIMIT_DEFAULT = 40;
export const FEED_LIMIT_MAX = 100;
export const FEED_BAD_QUERY = "the request's parameters do not fit";
/** `before` in ms since the epoch: the page holds items strictly older. */
export interface FeedQuery { before?: number; limit?: number }

const URL_MAX = 1024;

/** The feed route's query: `before` (exactly the form `toISOString` writes) and `limit` (1 to 100), each at most once.
 * Anything else - another parameter, a repeat, a bad escape, an over-long URL - is a 400 with a fixed message. */
export function parseFeedQuery(rawUrl: string): FeedQuery {
  const bad = (): never => { throw new HttpError(400, FEED_BAD_QUERY); };
  if (rawUrl.length > URL_MAX || /%(?![0-9a-fA-F]{2})/.test(rawUrl)) bad();
  const at = rawUrl.indexOf("?");
  const params = new URLSearchParams(at < 0 ? "" : rawUrl.slice(at + 1));
  const seen = new Set<string>();
  const out: FeedQuery = {};
  for (const [key, value] of params) {
    if ((key !== "before" && key !== "limit") || seen.has(key)) bad();
    seen.add(key);
    if (key === "before") {
      const ms = Date.parse(value);
      if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) bad();
      out.before = ms;
    } else {
      if (!/^[1-9]\d{0,2}$/.test(value) || Number(value) > FEED_LIMIT_MAX) bad();
      out.limit = Number(value);
    }
  }
  return out;
}

/** One page of a newest-first feed: the items with `t` before `before`, the first `limit` of them - except that a page
 * never splits items sharing one instant (the cursor is a time, so a split would lose the rest). If the next item
 * shares the page's last `t`, the page ends before that `t`'s first item; if that `t`'s items start the page, all of
 * them come, past `limit`. `hasMore` is true while kept items remain after the page. */
export function pageOf(items: readonly FeedItem[], before: number, limit: number): FeedAnswer {
  const ms = (t: string): number => Date.parse(t);
  const kept = items.filter((i) => ms(i.t) < before);
  let end = Math.min(limit, kept.length);
  if (end > 0 && end < kept.length && kept[end].t === kept[end - 1].t) {
    const t = kept[end].t;
    let first = end - 1;
    while (first > 0 && kept[first - 1].t === t) first--;
    if (first > 0) end = first;
    else { end = kept.length; for (let i = 0; i < kept.length; i++) if (kept[i].t !== t) { end = i; break; } }
  }
  return { items: kept.slice(0, end), hasMore: end < kept.length };
}

/* ---------- the route ---------- */

export interface FeedDeps { home: string; now?: () => number; pictures?: PictureLookup }

/** The last built Feed per home and what it was built from: the cached reads hand back the same array or map while their
 * file holds, so the same objects, the same picture version and a clock between the build and the first pending turn
 * build the same items. */
interface Built {
  records: readonly unknown[]; reports: readonly unknown[]; fetches: readonly unknown[]; directions: ReadonlyMap<string, DirectionLine>;
  pictures: PictureLookup | undefined; version: number | undefined; builtAt: number; turnsAt: number; items: FeedItem[];
}
const builtCache = new Map<string, Built>();

/** One page of the Feed from the four cached reads, the items built again only when an input moved (a ledger, the
 * pictures' version, or the clock past a pending card's turn); the page is cut per query. A desk ledger that exists
 * but cannot be read rejects. */
export async function deskFeed(deps: FeedDeps, query: FeedQuery = {}): Promise<FeedAnswer> {
  const now = (deps.now ?? Date.now)();
  const records = await readAlertsLines(deps.home);
  const reports = await readReportLines(deps.home);
  const fetches = await readPages(deps.home);
  const directions = await readDirections(deps.home);
  const { pictures } = deps;
  const version = pictures?.version?.();
  const hit = builtCache.get(deps.home);
  let items: FeedItem[];
  if (
    hit !== undefined && hit.records === records && hit.reports === reports && hit.fetches === fetches && hit.directions === directions &&
    hit.pictures === pictures && (pictures === undefined || (version !== undefined && hit.version === version)) &&
    now >= hit.builtAt && now < hit.turnsAt
  ) {
    items = hit.items;
  } else {
    const built = build({ records, fetches, reports, directions, now, ...(pictures === undefined ? {} : { pictures }) });
    builtCache.set(deps.home, { records, reports, fetches, directions, pictures, version, builtAt: now, turnsAt: built.turnsAt, items: built.items });
    items = built.items;
  }
  return pageOf(items, query.before ?? now, query.limit ?? FEED_LIMIT_DEFAULT);
}

/** Mount `GET /data/desk/feed` behind the browser fence: the fence answers first, then the query is parsed (a bad one
 * is a 400), then {@link deskFeed}; a ledger that cannot be read is a 500 with a fixed message. */
export function registerDeskFeedRoute(webServer: RouteRegistrar, deps: FeedDeps & { isTrusted?: (req: IncomingMessage) => boolean }): void {
  const isTrusted = deps.isTrusted ?? isTrustedDataRequest;
  webServer.register({ kind: "exact", path: "/data/desk/feed", handler: fencedGet(isTrusted, (req) => deskFeed(deps, parseFeedQuery(req.url ?? ""))) });
}
