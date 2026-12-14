/** The Desk's Feed: gravit's own output read back from the desk's ledgers as cards, newest first. An alert card is
 * one annotation pass - the alerts a post named, a row each, and the reason gravit wrote for it (the `annotated`
 * line) - or, for an alert with no pass of its own, a card under its own id. A card whose check is still running is
 * pending; a later alert of the same symbol and New York day that has nothing of its own folds into that day's latest
 * card. A news card is one story the news step pushed (src/news-step.ts): its push a row, its later alerts folded under
 * it as updates, the story's sources from `news.jsonl`, and the news brief (src/news-brief.ts) as its reason once
 * written; a news alert is no part of the price cards - their count, their fold or their latest. The ledgers' guards
 * and cached reads live here.
 *
 * Data only: texts pass through as written - the server never escapes; the page words everything. Reads only: no
 * network, no picture `enqueue`, nothing written. A line the guards refuse - torn, half written, of another shape - is
 * skipped, so a bad line never fails a read.
 *
 * src/desk.ts loads this module and this module reads the ledgers through src/desk.ts:
 * neither uses the other at module top level, so the cycle is safe. The watch's modules and the picture store are
 * named for their types alone; the news ledger and the news brief's words are light (tests/desk-weight.test.ts). */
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
import { NEWS_BRIEF_FOLLOWS, NEWS_BRIEF_SOURCE } from "./news-brief.ts";
import { isNewsRecord, NEWS_FILE, storiesOf, type NewsItemRecord, type NewsRecord, type NewsStory } from "./news-ledger.ts";
import { ROUTINES_LEDGER } from "./routines.ts";
import type { RouteRegistrar } from "./static.ts";

/* ---------- the wire ---------- */

export interface FeedSource { outlet: string; time?: string; title?: string; url?: string; host?: string; picture?: string }
export interface FeedAlertRow {
  id: string; t: string; symbol: string; market: string;
  /** A news push's row is `news`: its symbol the story's label (a ticker, a follow's name or `大盘`), its move, session
   * and threshold null. */
  kind: "move" | "gap" | "level" | "filing" | "news";
  movePct: number | null; price: number | null;
  /** phase "pre" is "pre", "after" is "post", else null; "overnight" is never sent (the watch has no such phase). */
  session: "pre" | "post" | "overnight" | null;
  /** Among its symbol's alerts of its New York day, held ones counted, in time order; a news row, counted among no
   * symbol's, is 1. */
  nth: number;
  delivery: "sent" | "queued" | "undelivered" | "pending" | "held";
  network: "imessage" | "telegram" | "slack" | null;
  cause?: string;
  held?: FeedHeld;
  label: string;
  threshold: number | null;
  /** A news push's row alone: its text promised a brief (it ends {@link NEWS_BRIEF_FOLLOWS}, as src/news-brief.ts
   * `briefsToday` reads it) and it was not replayed (a replay goes without the promise); absent otherwise. */
  promised?: true;
  /** A news push's row alone, held `quiet`: a `catch-up` of `news.jsonl` that went - neither dropped nor answered
   * undelivered - names it, so the phone got its line when the quiet hours ended (the final review's I3); absent
   * otherwise. */
  caughtUp?: true;
}
/** `sourcesHead` a news brief's alone: the head of its sources part as the brief wrote it (`来源：`, `**来源**：`), the line
 * src/desk-sources.ts `splitSources` takes out of the text with the sources; absent when the brief wrote none. */
export interface FeedReason {
  headline: string; basis: string | null; text: string; sources: FeedSource[]; sessionId: string; pages: number; outcome: string; cut: boolean;
  sourcesHead?: string;
}
export interface FeedDirection { peers: string[]; verdict: string; logic: string }
/** A news card's later alert of its story: its own delivery word and network (as the push row has them, but none at all
 * when held; `caughtUp` as the push row's), and the line the phone showed (its `trigger.line`); or an update the step
 * held with no alert, `held: "updates"`, its line the fact, no network. */
export interface FeedNewsUpdate { id: string; t: string; line: string; delivery: FeedAlertRow["delivery"]; held?: FeedHeld; network?: FeedAlertRow["network"]; caughtUp?: true }
/** A news card's story, from its push's trigger (src/watch-eval.ts `NewsTrigger`) and `news.jsonl`. */
export interface FeedNews {
  /** `about`: a US ticker, a follow's id or `market`; `label`: what the phone's first line names - `NVDA`, `OpenAI`, `大盘`. */
  story: string; about: string; label: string;
  category: string; certainty: string; line: string;
  /** `false` for a headline pushed without a judgment. */
  judged: boolean;
  /** The story's sources, oldest first, each `time` ISO as `news.jsonl` has it; none when the ledger holds no such story. */
  sources: FeedSource[];
  updates: FeedNewsUpdate[];
  /** The pushed item's age at first sight in whole minutes, past {@link NEWS_LATE_MS}; absent otherwise, and for a push
   * that did not go - held back, undelivered (lost to a restart, refused by the outlet, held by the Account's quiet
   * hours): only a push sent, queued or still being sent says it (the final review's M1). */
  late?: number;
}
export interface FeedAlertItem {
  kind: "alert"; id: string; t: string; updatedAt: string; alerts: FeedAlertRow[]; pending: boolean;
  reason?: FeedReason; direction?: FeedDirection; folded?: { count: number; lastT: string; lastPrice: number | null };
  /** A news card's story: the card's id is `news:<story>` and its one row the push. */
  news?: FeedNews;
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

/** How old a pushed item may be at first sight and a news card say nothing of it: past this, in whole minutes, the
 * card's `late` says how old, as the phone's `发布于 <n> 分钟前` does (src/news-text.ts `sourcesLine`). */
export const NEWS_LATE_MS = 600_000;

/** Why the gate held an alert back, as its `suppressed` says; `quiet` is a news alert's alone, held in quiet hours for
 * the catch-up. `updates` is a news update's alone: past its story's three of the New York day, recorded and shown on
 * the Desk only, with no alert (spec §5.5). */
export type FeedHeld = "cooldown" | "cap" | "muted" | "off" | "window" | "quiet" | "updates";

/** What the Feed reads of the picture store: its lookup, and its version (moves whenever a lookup may answer otherwise).
 * A lookup with no version cannot say it held, so the built Feed is never kept for it. */
export type PictureLookup = Pick<PictureStore, "lookup"> & Partial<Pick<PictureStore, "version">>;

/* ---------- the records ---------- */

/** A price, level or filing alert's trigger, by the fields read of it. */
type PriceTrigger = { type: "move" | "gap" | "level" | "filing"; rule?: string; pct?: unknown; price?: unknown };
/** A news alert's trigger (src/watch-eval.ts `NewsTrigger`), by the fields its card reads: `judged` is read as true
 * unless `false`; `items`, the item ids it was made of, only to tell an update with an alert from one without. */
type NewsTriggerLine = {
  type: "news"; story: string; about: string; decision: "push" | "update"; judged?: unknown; label: string;
  category: string; certainty: string; line: string; text: string; items?: unknown;
};
type AlertFields = {
  t: string; kind: "alert"; id: string; pass: string; market: string; symbol: string; label: string;
  quote?: { chgPct?: unknown; price?: unknown } | null; decision: "send" | "suppressed"; suppressed?: string;
  phase?: unknown; annotate?: unknown; plan?: unknown;
};
/** A price, level or filing alert: the price cards' placement takes these alone. */
type PriceAlertLine = AlertFields & { trigger: PriceTrigger };
/** A news alert: its story's news card takes it. */
type NewsAlertLine = AlertFields & { trigger: NewsTriggerLine };
export type AlertLine = PriceAlertLine | NewsAlertLine;
export type DeliveredLine = { t: string; kind: "delivered"; id: string; delivery: { sent?: unknown; queued?: unknown; undelivered?: unknown }; replayed?: unknown };
/** `post` marks a news brief's line (src/news-brief.ts `NEWS_BRIEF_SOURCE`), here as on `annotated`: a news card takes
 * a brief only from lines so marked. */
export type AnnotationLine = { t: string; kind: "annotation"; pass: string; alerts?: unknown; result?: unknown; post?: unknown };
export type AnnotatedLine = {
  t: string; kind: "annotated"; pass: string; sessionId: string; outcome: string; text: string;
  directions?: unknown; cut?: unknown; sources?: unknown; post?: unknown;
};
export type AlertsLine = AlertLine | DeliveredLine | AnnotationLine | AnnotatedLine;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const isFiniteNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
/** The price triggers; a `news` trigger is checked by {@link isNewsTrigger}. */
const TRIGGERS: ReadonlySet<unknown> = new Set(["move", "gap", "level", "filing"]);
const HELD: ReadonlySet<unknown> = new Set(["cooldown", "cap", "muted", "off", "window", "quiet"]);
const NETWORKS: ReadonlySet<unknown> = new Set(["imessage", "telegram", "slack"]);

/** Whether `x` is a news alert's trigger, by the fields its card reads: a story that is a key (not empty), a push or an
 * update, and its words as text. */
function isNewsTrigger(x: Record<string, unknown>): boolean {
  return x.type === "news" && isText(x.story) && x.story !== "" && isText(x.about) && (x.decision === "push" || x.decision === "update")
    && isText(x.label) && isText(x.category) && isText(x.certainty) && isText(x.line) && isText(x.text);
}

/** Whether `a` is a news alert. */
const isNewsAlert = (a: AlertLine): a is NewsAlertLine => a.trigger.type === "news";

/** Whether `x` is one of the four lines of `alerts.jsonl` the Feed and News read, by the fields they require of each; a
 * `batch` line, and any other, is not. A news brief's `annotation` and `annotated` lines are kept as any others are. */
export function isAlertsLine(x: unknown): x is AlertsLine {
  if (!isObject(x) || !isText(x.t)) return false;
  switch (x.kind) {
    case "alert":
      return isText(x.id) && isText(x.pass) && isText(x.market) && isText(x.symbol) && x.symbol !== "" && isText(x.label)
        && isObject(x.trigger)
        && (TRIGGERS.has(x.trigger.type) ? x.trigger.rule === undefined || isText(x.trigger.rule) : isNewsTrigger(x.trigger))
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

const newsCache: ParseCache<NewsRecord> = new Map();
/** No news record: one array, so an unreadable `news.jsonl` leaves the built Feed kept ({@link deskFeed}). */
const NO_NEWS: NewsRecord[] = [];

/** The records of `news.jsonl` its guard keeps (src/news-ledger.ts `isNewsRecord`), parsed again only when its size or
 * mtime moved. The ledger is the news step's, not the Feed's own: an absent or unreadable one is no record, never a
 * failure - a news card then has no sources. */
export async function readNewsLines(home: string): Promise<NewsRecord[]> {
  try {
    return await readCached(newsCache, home, NEWS_FILE, isNewsRecord);
  } catch {
    newsCache.delete(home);
    return NO_NEWS;
  }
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

function sessionOf(a: PriceAlertLine): FeedAlertRow["session"] {
  if (a.market !== "us") return null;
  return a.phase === "pre" ? "pre" : a.phase === "after" ? "post" : null;
}

function thresholdOf(a: PriceAlertLine): number | null {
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
  rows: FeedAlertRow[]; alerts: PriceAlertLine[];
  folded?: { count: number; lastT: string; lastPrice: number | null };
};

/** What a market-wide story's card is under: copied from src/news-text.ts `NEWS_MARKET_LABEL` (heavy), which a
 * market-wide story's label already is. */
const MARKET_WIDE_LABEL = "大盘";
/** What a market-wide story is about (src/news-ledger.ts `NewsStory.about`). */
const MARKET_WIDE = "market";

/** Whether a delivered line holds a message id the news step can reply under: its first `sent` id, as text
 * (src/news-step.ts `finish` gives a brief only for one). */
const hasSentId = (d: DeliveredLine): boolean => Array.isArray(d.delivery.sent) && isText(d.delivery.sent[0]);

/** The hold the news step records on an update past its story's three of the day: copied from src/news-step.ts
 * `PAST_UPDATES` (heavy), pinned by tests/desk-feed.test.ts. */
const PAST_UPDATES = "past 3 updates today";

/** The Account's answer to a message sent inside the operator's quiet hours: a news push or update so answered waits for the
 * catch-up (src/news-gate.ts `heldForCatchUp`, pinned by tests/desk-feed.test.ts); a price alert's is undelivered. */
const ACCOUNT_QUIET = "quiet hours";

/** A news alert's word for its delivery: {@link deliveryOf}'s, but an answer of the Account's quiet hours is held `quiet`,
 * as the gate's own hold is - the catch-up brings it. */
function newsDeliveryOf(a: AlertLine, d: DeliveredLine | undefined): { delivery: FeedAlertRow["delivery"]; held?: FeedHeld } {
  const dv = deliveryOf(a, d);
  return dv.delivery === "undelivered" && d?.delivery.undelivered === ACCOUNT_QUIET ? { delivery: "held", held: "quiet" } : dv;
}

/** The head of a sources part (src/desk-sources.ts `HEAD`, pinned by tests/desk-feed.test.ts), its text before what
 * follows the colon captured: `来源：`, `**来源**：`. */
const SOURCES_HEAD = /^[ \t]*((?:\*\*)?来源(?:\*\*)?[:：](?:\*\*)?)(.*)$/;

/** The head of the first sources part of `text` as written, trimmed; none when it has none. */
function sourcesHeadOf(text: string): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    const m = SOURCES_HEAD.exec(line);
    if (m) return m[1]!;
  }
  return undefined;
}

/** A held item record's `reason` as a {@link FeedHeld}: the day's updates spent, else the gate's word it already is;
 * none for any other. */
function itemHeldOf(reason: string | undefined): FeedHeld | undefined {
  if (reason === PAST_UPDATES) return "updates";
  return HELD.has(reason) ? reason as FeedHeld : undefined;
}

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
 *
 * News alerts (a `news` trigger) are no part of that placement - no `nth`, fold or latest of theirs: a story's alerts,
 * in time order, are one card under `news:<story>` ({@link FeedNews}). Its push is the first that is one (else its
 * first alert), its `t` the card's and its row the card's one, `promised` when its text promised a brief and it was not
 * replayed. A news alert
 * the Account answered with its quiet hours is held `quiet`, as the gate's own hold is (the catch-up brings it), and a
 * row held `quiet` - the push's or an update's - is `caughtUp` once a `catch-up` of `news.jsonl` that went (neither
 * dropped nor answered undelivered) names its alert. Its
 * `updates`, in one time order: the other alerts, each line its trigger's (what the phone showed), its delivery and
 * network the alert's (no network when held), and each update the step held with no alert - a `held` item of the story
 * with a fact that no alert of the story was made of and that did not open it (past the day's three, spec §5.5) -, its
 * `t` the item record's own (the poll that judged it, as an alert's is), its line the fact, held `updates`. The story's
 * sources are `news.jsonl`'s, none when it holds
 * no such story; its `late`, the age at first sight of the item the story was opened by, when that item was pushed and
 * the push was sent, queued or is still being sent. The
 * news brief is the `annotated` line of the pass the last `annotation` naming the push names - else of the push's own
 * pass -, both marked `post: "news-brief"`, read as a reason under the card's label (`no-text` when its first line is the
 * lane's no-text line, the invitation after it; `sourcesHead` its sources part's head as written); until it is there the card is
 * pending while its push promised one (its text ends `简报随后`), went out with a message id and not as a replay (or is
 * still being sent), and is younger than {@link PENDING_MAX_MS}. A market-wide story's card is under `大盘`.
 * @param input - `records`, the lines of `alerts.jsonl` (any line the guards refuse is skipped); `fetches`, the
 *   ledger's `desk-fetch` events (or a session once with its `pages` counted); `pictures`, the store a link's picture,
 *   title and site are looked up in; `news`, the records of `news.jsonl` (any the ledger's guard refuses is skipped);
 *   `now`, in ms since the epoch.
 */
export function buildFeed(input: FeedInput): FeedItem[] {
  return build(input).items;
}

type FeedInput = {
  records: readonly unknown[]; fetches: readonly { sessionId: string; pages?: number }[]; pictures?: PictureLookup; now: number;
  reports?: readonly unknown[]; directions?: ReadonlyMap<string, DirectionLine>; news?: readonly unknown[];
};

/** {@link buildFeed}'s items, and `turnsAt`: the first instant a pending pass, a waiting alert or a pending news card
 * stops being young, so the same inputs build otherwise from then (Infinity when none is young). */
function build(input: FeedInput): { items: FeedItem[]; turnsAt: number } {
  const { now, pictures } = input;
  let turnsAt = Infinity;
  const alerts: PriceAlertLine[] = [];
  const newsAlerts: NewsAlertLine[] = [];
  const delivered = new Map<string, DeliveredLine>();
  const annotated = new Map<string, AnnotatedLine>();
  const annotationOfAlert = new Map<string, AnnotationLine>();
  const annotationOfPass = new Map<string, AnnotationLine>();
  /* a news brief's annotation, marked `post`, by the push it names (the last one) */
  const briefAnnotationOf = new Map<string, AnnotationLine>();
  for (const r of input.records) {
    if (!isAlertsLine(r)) continue;
    if (r.kind === "alert") {
      if (isNewsAlert(r)) newsAlerts.push(r);
      else alerts.push(r);
    } else if (r.kind === "delivered") delivered.set(r.id, r);
    else if (r.kind === "annotated") annotated.set(r.pass, r);
    else {
      if (r.pass !== "") annotationOfPass.set(r.pass, r);
      if (Array.isArray(r.alerts)) {
        for (const id of r.alerts) {
          if (!isText(id)) continue;
          annotationOfAlert.set(id, r);
          if (r.post === NEWS_BRIEF_SOURCE) briefAnnotationOf.set(id, r);
        }
      }
    }
  }
  const msOf = new Map<AlertLine, number>();
  for (const a of [...alerts, ...newsAlerts]) msOf.set(a, Date.parse(a.t));
  const ms = (a: AlertLine): number => {
    const v = msOf.get(a)!;
    return Number.isFinite(v) ? v : 0;
  };
  /** `list` in time order, stable on file order. */
  const inTimeOrder = <A extends AlertLine>(list: readonly A[]): A[] =>
    list.map((a, i) => ({ a, i })).sort((x, y) => ms(x.a) - ms(y.a) || x.i - y.i).map((x) => x.a);
  const ordered = inTimeOrder(alerts);
  /* each alert's New York day, read once (an Intl format costs microseconds, and a day is asked for three times) */
  const dayMemo = new Map<PriceAlertLine, string>();
  const dayOf = (a: PriceAlertLine): string => {
    let day = dayMemo.get(a);
    if (day === undefined) { day = etDate(new Date(ms(a))); dayMemo.set(a, day); }
    return day;
  };

  /* each alert's pass, and each pass's first alert */
  const passOf = new Map<PriceAlertLine, string>();
  for (const a of alerts) {
    const ann = annotationOfAlert.get(a.id);
    if (ann !== undefined && ann.pass !== "") passOf.set(a, ann.pass);
    /* an older record's pass has no annotation line at all; once a pass has one, only the alerts it names are its */
    else if (a.pass !== "" && annotated.has(a.pass) && !annotationOfPass.has(a.pass)) passOf.set(a, a.pass);
  }
  const firstOf = (key: (a: PriceAlertLine) => string | undefined): Map<string, number> => {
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
  const waiting = (a: PriceAlertLine): boolean => {
    if (a.decision !== "send" || a.annotate !== true) return false;
    if (!((a.market === "us" && (a.trigger.type === "move" || a.trigger.type === "gap")) || isText(a.plan))) return false;
    const d = delivered.get(a.id);
    if (d !== undefined && (isText(d.delivery.undelivered) || d.replayed === true)) return false;
    return a.pass !== "" && young(firstOfOwnPass.get(a.pass));
  };

  /* nth: among the symbol's alerts of its New York day, held ones counted, in time order (news alerts are no symbol's) */
  const nthOf = new Map<PriceAlertLine, number>();
  const counted = new Map<string, number>();
  for (const a of ordered) {
    const k = `${a.symbol}\n${dayOf(a)}`;
    const n = (counted.get(k) ?? 0) + 1;
    counted.set(k, n);
    nthOf.set(a, n);
  }

  const rowOf = (a: PriceAlertLine): FeedAlertRow => {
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
  const place = (card: Card, a: PriceAlertLine): void => {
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
  /* `symbols`: the pass's, a reply's first line naming one of them is read as `<symbol> · <headline>`. A news brief
   * (`brief`): the lane's tail follows the no-text line, so its first line tells (as src/news-tools.ts reads the record);
   * its sources part's head as written comes with it */
  const reasonOf = (symbols: readonly string[], r: AnnotatedLine, dropReadThrough: boolean, brief = false): FeedReason => {
    const reply = readReply(r.text, symbols, { dropReadThrough });
    const refs = recordSources(r.sources) ?? reply.sources;
    const noText = brief ? r.text.split("\n")[0] === NO_CHECK : r.text === NO_CHECK;
    const head = brief ? sourcesHeadOf(r.text) : undefined;
    return {
      headline: reply.headline, basis: reply.basis, text: reply.text,
      sources: refs.slice(0, SOURCES_MAX).map((ref) => feedSourceOf(ref, pictures)),
      sessionId: r.sessionId,
      pages: pagesBySession.get(r.sessionId) ?? 0,
      outcome: r.outcome === "ended" && noText ? "no-text" : r.outcome,
      cut: r.cut === true || r.text.length >= ANNOTATED_TEXT_MAX,
      ...(head === undefined ? {} : { sourcesHead: head }),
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
      ...(answer === undefined ? {} : { reason: reasonOf(symbolsOfPass.get(card.pass!) ?? [], answer, direction !== undefined) }),
      ...(direction === undefined ? {} : { direction }),
      ...(card.folded !== undefined && card.folded.count >= 1 ? { folded: card.folded } : {}),
    });
  }

  /* news cards: a story's alerts, in time order, as one card */
  const byStory = new Map<string, NewsAlertLine[]>();
  for (const a of inTimeOrder(newsAlerts)) {
    const list = byStory.get(a.trigger.story);
    if (list === undefined) byStory.set(a.trigger.story, [a]);
    else list.push(a);
  }
  if (byStory.size > 0) {
    const newsRecords = (input.news ?? []).filter(isNewsRecord);
    const stories = new Map(storiesOf(newsRecords, now, now).map((s) => [s.id, s]));
    /* each story's item records by id, the first of each: the one a story was opened by gives its `late`; and each
     * story's held items with a fact, in the ledger's order: its updates the step held */
    const itemOf = new Map<string, NewsItemRecord>();
    const heldOf = new Map<string, NewsItemRecord[]>();
    for (const r of newsRecords) {
      if (r.kind !== "item" || r.story === undefined) continue;
      const key = `${r.story}\n${r.id}`;
      if (!itemOf.has(key)) itemOf.set(key, r);
      if (r.decision === "held" && r.fact !== undefined) {
        const held = heldOf.get(r.story);
        if (held === undefined) heldOf.set(r.story, [r]);
        else held.push(r);
      }
    }
    /* the alerts a catch-up that went brought: neither dropped under MUTE or OFF nor answered undelivered (the final
     * review's I3; src/news-tools.ts `catchUpsOf` reads the same records). A row held `quiet` among them says so */
    const broughtBy = new Set<string>();
    for (const r of newsRecords) {
      if (r.kind === "catch-up" && r.dropped === undefined && r.delivery !== undefined && !("undelivered" in r.delivery)) for (const a of r.alerts) broughtBy.add(a);
    }
    const caughtUpOf = (id: string, dv: { delivery: FeedAlertRow["delivery"]; held?: FeedHeld }): { caughtUp?: true } =>
      (dv.delivery === "held" && dv.held === "quiet" && broughtBy.has(id) ? { caughtUp: true } : {});
    /* only a push's item: the phone said 发布于 of no headline held back */
    const lateOf = (story: NewsStory | undefined): number | undefined => {
      const first = story === undefined ? undefined : itemOf.get(`${story.id}\n${story.firstItem}`);
      if (first === undefined || first.decision !== "push") return undefined;
      const minutes = Math.floor((Date.parse(first.seenAt) - Date.parse(first.time)) / 60_000);
      return minutes * 60_000 > NEWS_LATE_MS ? minutes : undefined;
    };
    /* a story's updates: its alerts but the push, and each held update no alert of the story was made of (past the
     * day's three: recorded, never sent, spec §5.5) - never the item the story was opened by -, in one time order */
    const updatesOf = (list: readonly NewsAlertLine[], push: NewsAlertLine, story: NewsStory | undefined, id: string): FeedNewsUpdate[] => {
      const rows: { ms: number; row: FeedNewsUpdate }[] = list.filter((a) => a !== push).map((a) => {
        const d = delivered.get(a.id);
        const dv = newsDeliveryOf(a, d);
        /* a held update went nowhere: no network at all; any other, the push row's rule */
        const network = dv.delivery === "held" ? {} : { network: dv.delivery === "sent" ? networkOf(d) : null };
        return { ms: ms(a), row: { id: a.id, t: a.t, line: a.trigger.line, ...dv, ...caughtUpOf(a.id, dv), ...network } };
      });
      const named = new Set<string>();
      for (const a of list) if (Array.isArray(a.trigger.items)) for (const item of a.trigger.items) if (isText(item)) named.add(item);
      for (const r of heldOf.get(id) ?? []) {
        if (r.fact === undefined || r.id === story?.firstItem || named.has(r.id)) continue;
        named.add(r.id);
        const held = itemHeldOf(r.reason);
        rows.push({ ms: Date.parse(r.t), row: { id: r.id, t: r.t, line: r.fact, delivery: "held", ...(held === undefined ? {} : { held }) } });
      }
      return rows.map((x, i) => ({ ...x, i })).sort((x, y) => x.ms - y.ms || x.i - y.i).map((x) => x.row);
    };
    for (const [id, list] of byStory) {
      const push = list.find((a) => a.trigger.decision === "push") ?? list[0]!;
      const { trigger } = push;
      const label = trigger.about === MARKET_WIDE ? MARKET_WIDE_LABEL : trigger.label;
      const d = delivered.get(push.id);
      const dv = newsDeliveryOf(push, d);
      /* a push a crash left unsent is replayed at the next boot without its promise (src/alert-text.ts `withoutPromise`),
       * though its recorded text keeps it: replayed, it promised the phone nothing */
      const promised = trigger.text.endsWith(NEWS_BRIEF_FOLLOWS) && d?.replayed !== true;
      const row: FeedAlertRow = {
        id: push.id, t: push.t, symbol: push.symbol, market: push.market, kind: "news",
        movePct: null, price: priceOf(push), session: null, nth: 1,
        ...dv,
        network: dv.delivery === "sent" ? networkOf(d) : null,
        label: push.label,
        threshold: null,
        ...(promised ? { promised: true as const } : {}),
        ...caughtUpOf(push.id, dv),
      };
      /* the brief: both its records marked as a news brief's */
      const named = briefAnnotationOf.get(push.id);
      const briefPass = named !== undefined && named.pass !== "" ? named.pass : push.pass;
      const answer = briefPass === "" ? undefined : annotated.get(briefPass);
      const brief = answer?.post === NEWS_BRIEF_SOURCE ? answer : undefined;
      /* a brief is still to come: promised, sent with an id to reply under (or still being sent), not replayed, young */
      const pending = brief === undefined && push.decision === "send" && promised
        && (d === undefined || (hasSentId(d) && d.replayed !== true)) && young(ms(push));
      const story = stories.get(id);
      /* how late only for a push that went, or is still going: one undelivered or held went nowhere (the final review's M1) */
      const late = dv.delivery === "sent" || dv.delivery === "queued" || dv.delivery === "pending" ? lateOf(story) : undefined;
      const updates = updatesOf(list, push, story, id);
      items.push({
        kind: "alert", id: `news:${id}`, t: push.t,
        updatedAt: latestOf([push.t, ...updates.map((u) => u.t), ...(brief === undefined ? [] : [brief.t])]),
        alerts: [row], pending,
        ...(brief === undefined ? {} : { reason: reasonOf([label], brief, false, true) }),
        news: {
          story: id, about: trigger.about, label, category: trigger.category, certainty: trigger.certainty, line: trigger.line,
          judged: trigger.judged !== false,
          sources: (story?.sources ?? []).map((s) => feedSourceOf({ outlet: s.outlet, time: s.time, title: s.title, ...(s.url === null ? {} : { url: s.url }) }, pictures)),
          updates,
          ...(late === undefined ? {} : { late }),
        },
      });
    }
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
  news: readonly unknown[];
  pictures: PictureLookup | undefined; version: number | undefined; builtAt: number; turnsAt: number; items: FeedItem[];
}
const builtCache = new Map<string, Built>();

/** One page of the Feed from the five cached reads, the items built again only when an input moved (a ledger, the
 * pictures' version, or the clock past a pending card's turn); the page is cut per query. A desk ledger that exists
 * but cannot be read rejects - but `news.jsonl`, the news step's, which is then no record ({@link readNewsLines}). */
export async function deskFeed(deps: FeedDeps, query: FeedQuery = {}): Promise<FeedAnswer> {
  const now = (deps.now ?? Date.now)();
  const records = await readAlertsLines(deps.home);
  const reports = await readReportLines(deps.home);
  const fetches = await readPages(deps.home);
  const directions = await readDirections(deps.home);
  const news = await readNewsLines(deps.home);
  const { pictures } = deps;
  const version = pictures?.version?.();
  const hit = builtCache.get(deps.home);
  let items: FeedItem[];
  if (
    hit !== undefined && hit.records === records && hit.reports === reports && hit.fetches === fetches && hit.directions === directions &&
    hit.news === news &&
    hit.pictures === pictures && (pictures === undefined || (version !== undefined && hit.version === version)) &&
    now >= hit.builtAt && now < hit.turnsAt
  ) {
    items = hit.items;
  } else {
    const built = build({ records, fetches, reports, directions, news, now, ...(pictures === undefined ? {} : { pictures }) });
    builtCache.set(deps.home, { records, reports, fetches, directions, news, pictures, version, builtAt: now, turnsAt: built.turnsAt, items: built.items });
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
