// face/src/follow-shape.ts
/**
 * A follow's shapes (spec 2026-12-04-followed-company-news-design.md §5.3b): what a follow and its proposal hold, the
 * check a version passes before it is stored, a listing's symbol in the Market's own form, a follow's key, a version's
 * hash, the rule the watch goes by when the book holds no news rule (§5.3), and the phone line of a store that cannot be
 * read (§5.15). The store - its file, its lock and its ledger - is src/follows.ts, which re-exports all of this.
 *
 * MODULE WEIGHT. A leaf: it imports node:crypto, src/symbols.ts (itself a leaf) and types alone - never src/desk.ts nor
 * src/follows.ts - so a news module that src/desk.ts reaches may take a follow's key or a listing's shape from here
 * without an import cycle (tests/follows.test.ts probes it).
 * @module
 */
import { createHash } from "node:crypto";
import type { NewsRule } from "./desk-book.ts";
import type { FollowName } from "./news-match.ts";
import type { Origin } from "./routines.ts";
import { CN_SYMBOL_RE, SYMBOL_RE } from "./symbols.ts";

/** The store's file, in the desk's directory beside `routines.json`. */
export const FOLLOWS_FILE = "follows.json";
/** The acts' ledger, beside the store. */
export const FOLLOWS_LEDGER = "follows.jsonl";
/** The most follows the store keeps. */
export const FOLLOWS_MAX = 40;
/** The most proposals pending at once. */
export const FOLLOW_PROPOSALS_MAX = 10;
/** The longest name, in characters. */
export const FOLLOW_NAME_MAX = 60;
/** The most names a follow is matched by. */
export const FOLLOW_NAMES_MAX = 10;
/** The shortest name a follow is matched by, in characters. */
export const FOLLOW_MATCH_MIN = 2;
/** The longest name a follow is matched by, in characters. */
export const FOLLOW_MATCH_MAX = 40;
/** The longest note, in characters. */
export const FOLLOW_NOTE_MAX = 200;
/** How far back a follow's last pushed story is looked for. */
export const FOLLOW_LAST_WINDOW_MS = 30 * 86_400_000;

/** What a follow is (decision 13). */
export const FOLLOW_KINDS: readonly FollowName["kind"][] = Object.freeze(["company", "share", "index", "person"]);
/** Where a follow trades: a market the Market quotes, or none. A person has no listing at all (`null`). */
export const FOLLOW_LISTINGS: readonly NonNullable<FollowName["listing"]>[] = Object.freeze(["US", "HK", "KR", "TW", "CN", "index", "unlisted"]);

/** A market the Market quotes: where a listed follow trades, its `symbol` there. */
export type Listing = "US" | "HK" | "KR" | "TW" | "CN" | "index";

/** A confirmed follow: what the operator confirmed on a card. `sha256` is its version's {@link followSha}; `proposal`
 * the proposal that set that version, `origin` where it was asked for and `confirmedAt` when it was confirmed. */
export interface Follow extends FollowName {
  sha256: string;
  proposal: string;
  origin: Origin;
  confirmedAt: string;
}

/** A follow waiting for the operator's confirmation, or settled one way or another. `replaces` names the follow a
 * confirmation changes in place - or, with `remove`, stops following, the proposal then holding that follow's version
 * and sha256 -; `follow` the follow it made, changed or stopped. */
export interface FollowProposal {
  id: string;
  name: string;
  kind: Follow["kind"];
  listing: Follow["listing"];
  symbol?: string;
  names: string[];
  note?: string;
  sha256: string;
  replaces?: string;
  remove?: boolean;
  origin: Origin;
  proposedAt: string;
  state: "pending" | "confirmed" | "dismissed" | "superseded" | "expired";
  settledAt?: string;
  follow?: string;
}

/** What a follow is, as the operator confirms it: what {@link followSha} hashes. */
export type FollowVersion = Pick<Follow, "name" | "kind" | "listing" | "symbol" | "names" | "note">;

/** The whole store, as `follows.json` holds it. */
export interface FollowStore {
  version: 1;
  follows: Follow[];
  proposals: FollowProposal[];
}

/** An act refused: `invalid` input, a `limit` reached, an `unknown` id, a proposal in the wrong `state` or a name
 * already followed, or an `unreadable` store. */
export class FollowError extends Error {
  constructor(readonly code: "invalid" | "limit" | "unknown" | "state" | "unreadable", message: string) {
    super(message);
    this.name = "FollowError";
  }
}

/** A proposal's fields as a tool or a route hands them in, unchecked. */
export interface FollowInput {
  name?: unknown;
  kind?: unknown;
  listing?: unknown;
  symbol?: unknown;
  names?: unknown;
  note?: unknown;
  replaces?: unknown;
  remove?: unknown;
}

const FOLLOW_ID = /^f_[0-9a-f]{8}$/;
const PROPOSAL_ID = /^fp_[0-9a-f]{8}$/;
/** Whether `v` is a follow's id: `f_` and eight lowercase hex digits. */
export const isFollowId = (v: unknown): v is string => typeof v === "string" && FOLLOW_ID.test(v);
/** Whether `v` is a follow proposal's id: `fp_` and eight lowercase hex digits. */
export const isFollowProposalId = (v: unknown): v is string => typeof v === "string" && PROPOSAL_ID.test(v);

/* ---------- a listing's symbol ---------- */

/** Printable ASCII alone: a symbol is checked as typed before its case changes, so no letter of another script folds
 * into one (`ß` is no `SS`). */
const PRINTABLE_ASCII = /^[!-~]+$/;
/** The regions of the Market's world list of indices (market/src/live/world-indices.ts). */
const INDEX_REGIONS: readonly string[] = ["us", "cn", "hk", "jp", "kr", "tw", "in", "eu"];
const INDEX_CODE = /^([a-z]{2}):([a-z0-9]{2,12})$/;

/** Each listing's symbol in the Market's form (market/src/reads.ts and live/*-parse.ts), or null. */
const SHAPES: Readonly<Record<Listing, (s: string) => string | null>> = {
  /* a ticker in capitals */
  US: (s) => (SYMBOL_RE.test(s.toUpperCase()) ? s.toUpperCase() : null),
  /* one to five digits, padded to five: 700 is 00700 */
  HK: (s) => (/^\d{1,5}$/.test(s) ? s.padStart(5, "0") : null),
  /* six digits or capitals, kept as they are */
  KR: (s) => (/^[0-9A-Z]{6}$/.test(s.toUpperCase()) ? s.toUpperCase() : null),
  /* four to six digits or capitals */
  TW: (s) => (/^[0-9A-Z]{4,6}$/.test(s.toUpperCase()) ? s.toUpperCase() : null),
  /* six digits */
  CN: (s) => (CN_SYMBOL_RE.test(s) ? s : null),
  /* <region>:<id> lower-cased, as the Market's list names an index */
  index: (s) => {
    const code = INDEX_CODE.exec(s.toLowerCase());
    return code !== null && INDEX_REGIONS.includes(code[1] ?? "") ? code[0] : null;
  },
};

/**
 * `symbol` on `listing` in the Market's form - `nvda` on US is `NVDA`, `700` on HK `00700`, `JP:N225` an index's
 * `jp:n225` - or null when it is not of that listing's shape. Its ends are trimmed first.
 * @param listing - the market it trades on.
 * @param symbol - the symbol as typed.
 */
export function listingSymbol(listing: Listing, symbol: string): string | null {
  if (!Object.hasOwn(SHAPES, listing)) return null;
  const s = symbol.trim();
  return PRINTABLE_ASCII.test(s) ? SHAPES[listing](s) : null;
}

/**
 * The key a follow is judged, alerted and recorded under (spec §5.3b): a US follow's US ticker, else its id.
 * @param f - the follow's id, listing and symbol.
 */
export function followKey(f: Pick<FollowName, "id" | "listing" | "symbol">): string {
  return f.listing === "US" && f.symbol !== undefined && SYMBOL_RE.test(f.symbol) ? f.symbol : f.id;
}

/* ---------- the version check ---------- */

/** Three characters that draw blank though Unicode does not call them ignorable: the braille pattern blank, the musical
 * symbol null notehead and the object replacement character, each built from its code point. */
const DRAWN_BLANK = [0x2800, 0x1d159, 0xfffc].map((cp) => String.fromCodePoint(cp)).join("");
/** One character a name, a matched name and a note may not hold: a control character (CR, LF, VT, FF, NEL, a tab, NUL,
 * ESC, DEL and the rest), a format character (a direction override or isolate, a zero-width character), the Unicode
 * line or paragraph separator, a character Unicode leaves invisible (Default_Ignorable_Code_Point: a Hangul filler, a
 * combining grapheme joiner, a variation selector), or one of {@link DRAWN_BLANK} - so each is one line of what it
 * shows, and shows all it holds. */
const TEXT_UNSAFE = `[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}${DRAWN_BLANK}]`;
const TEXT_UNSAFE_RE = new RegExp(TEXT_UNSAFE, "u");
/** Each run of {@link TEXT_UNSAFE} characters, for folding a text into one line of what it shows. */
const TEXT_UNSAFE_RUNS_RE = new RegExp(`${TEXT_UNSAFE}+`, "gu");
/** `s` on one line, every run of characters a text may not hold one space, trimmed: a part of a record's own text in a
 * refusal, which reaches the phone, the page and the model. */
const shownText = (s: string): string => s.replace(TEXT_UNSAFE_RUNS_RE, " ").trim();
/** The dot-like characters the news judge's `field()` makes spaces (src/news-judge.ts `SEPARATOR_DOTS_RE`, heavy: the
 * same list, pinned by tests/follows.test.ts): the middle dot, the Greek ano teleia, the bullet, the hyphenation point,
 * the bullet operator, the dot operator, the katakana middle dot and the halfwidth katakana middle dot. */
export const SEPARATOR_DOT_CODE_POINTS: readonly number[] = Object.freeze([0xb7, 0x387, 0x2022, 0x2027, 0x2219, 0x22c5, 0x30fb, 0xff65]);
const DOTS = `[${SEPARATOR_DOT_CODE_POINTS.map((cp) => String.fromCodePoint(cp)).join("")}]`;
/** The shape of the separator between the parts of the phone's first line and of the judge's lines, ` · ` (U+00B7
 * MIDDLE DOT): one of {@link SEPARATOR_DOT_CODE_POINTS} with whitespace beside it, or one at either end of a text. A
 * name or a matched name may not hold it; a dot joining two parts with no space, as Chinese writes a foreign name, is no
 * separator and stays. */
const DOT_SEPARATOR_RE = new RegExp(`^${DOTS}|${DOTS}$|\\s${DOTS}|${DOTS}\\s`, "u");
/** What a market-wide story is labelled and about: src/news-text.ts `NEWS_MARKET_LABEL` (heavy: copied, pinned by
 * tests/follows.test.ts) and src/news-ledger.ts `NewsStory.about`'s `market`. No follow is named either, compared
 * without case: its pushes would open with the market-wide label and its cards file under it. */
const MARKET_WIDE_NAMES: readonly string[] = ["大盘", "market"];

/** Whether `s` is `min` to `max` characters long, counted by code point as src/routines.ts counts its limits. */
const within = (s: string, min: number, max: number): boolean => {
  const n = Array.from(s).length;
  return n >= min && n <= max;
};
/** `s` cut to `max` characters (code points). */
const cutTo = (s: string, max: number): string => Array.from(s).slice(0, max).join("");

/** Whether `v` is absent: left out, or null as JSON writes an absent value. */
const isAbsent = (v: unknown): v is undefined | null => v === undefined || v === null;
/** Whether a symbol is absent: left out, null, or nothing but spaces. */
const isBlank = (v: unknown): boolean => isAbsent(v) || (typeof v === "string" && v.trim() === "");

const NAME_REFUSAL = `A follow's name is 1 to ${FOLLOW_NAME_MAX} characters.`;
const NAMES_REFUSAL = `A follow is matched by 1 to ${FOLLOW_NAMES_MAX} names, each ${FOLLOW_MATCH_MIN} to ${FOLLOW_MATCH_MAX} characters on one line.`;
const NOTE_REFUSAL = `A follow's note is at most ${FOLLOW_NOTE_MAX} characters.`;
const NAME_PLAIN_REFUSAL = "A follow's name holds no control, format or invisible character and no line break.";
const NOTE_PLAIN_REFUSAL = "A follow's note holds no control, format or invisible character and no line break.";
/** The refusal of a separator's dot ({@link DOT_SEPARATOR_RE}) in `field`. */
const dotRefusal = (field: string): string => `${field} must not hold " · " (a middle dot or a dot like it, with a space beside it or at either end).`;
const NAME_DOT_REFUSAL = dotRefusal("A follow's name");
const NAMES_DOT_REFUSAL = dotRefusal("A name a follow is matched by");
const MARKET_NAME_REFUSAL = "A follow is not named 大盘 or market: the market-wide news goes by those.";

/**
 * A follow's version checked and in its one form, or the sentence refusing it - in this order: the name (in its NFKC
 * form, trimmed, 1 to 60 characters, none of them a control, format or invisible character or a line or paragraph
 * separator, no dot of {@link SEPARATOR_DOT_CODE_POINTS} in the shape of the separator ` · `, and neither `大盘` nor
 * `market`); the kind; the listing, which pairs with the kind (a company any but `index`, a share a market, an index
 * `index`, a person none: `null`); the symbol, absent when there is no listing and of the listing's shape
 * ({@link listingSymbol}) when there is; the names it is matched by (1 to 10, each in its NFKC form, trimmed, 2 to 40
 * characters held to the name's characters, each once - compared without case, the first kept - in order); the note
 * (trimmed, at most 200 characters held to the name's characters but that any dot may stand in it, a blank one absent),
 * which a person's follow needs. The name and the names are kept in the form the matcher reads them (src/news-match.ts
 * `nameIn`, NFKC), so a card shows what is matched; the note, which nothing matches, keeps its own (a full-width comma
 * stays one). These texts reach the judge's input and the phone's lines, so none holds what would break a line, hide or
 * reorder what it shows, or forge a part of the phone's first line; a middle dot joining two parts, as Chinese writes a
 * foreign name (as headlines write it too), stays. A character is a code point; null is absent, and so is a blank
 * symbol.
 * @param input - the fields as handed in.
 */
export function checkFollowVersion(input: FollowInput): { ok: true; version: FollowVersion } | { ok: false; error: string } {
  const refuse = (error: string): { ok: false; error: string } => ({ ok: false, error });

  if (typeof input.name !== "string") return refuse(NAME_REFUSAL);
  const name = input.name.normalize("NFKC").trim();
  if (!within(name, 1, FOLLOW_NAME_MAX)) return refuse(NAME_REFUSAL);
  if (TEXT_UNSAFE_RE.test(name)) return refuse(NAME_PLAIN_REFUSAL);
  if (DOT_SEPARATOR_RE.test(name)) return refuse(NAME_DOT_REFUSAL);
  if (MARKET_WIDE_NAMES.includes(name.toLowerCase())) return refuse(MARKET_NAME_REFUSAL);

  const kind = FOLLOW_KINDS.find((k) => k === input.kind);
  if (kind === undefined) return refuse("kind must be company, share, index or person.");

  let listing: FollowVersion["listing"] = null;
  if (kind === "person") {
    if (!isAbsent(input.listing)) return refuse("A person has no listing.");
  } else {
    const given = FOLLOW_LISTINGS.find((l) => l === input.listing);
    if (given === undefined) return refuse("listing must be US, HK, KR, TW, CN, index or unlisted.");
    if (kind === "company" && given === "index") return refuse("A company is listed on US, HK, KR, TW or CN, or unlisted.");
    if (kind === "share" && (given === "index" || given === "unlisted")) return refuse("A share is listed on US, HK, KR, TW or CN.");
    if (kind === "index" && given !== "index") return refuse("An index's listing is index.");
    listing = given;
  }

  let symbol: string | undefined;
  if (listing === null || listing === "unlisted") {
    if (!isBlank(input.symbol)) return refuse("An unlisted follow names no symbol.");
  } else {
    if (isBlank(input.symbol)) return refuse("A listed follow names its symbol.");
    const shaped = typeof input.symbol === "string" ? listingSymbol(listing, input.symbol) : null;
    if (shaped === null) {
      /* the symbol as typed, folded to one line of what it shows and cut: it may be a hand-edited file's */
      const typed = cutTo(shownText(typeof input.symbol === "string" ? input.symbol : String(input.symbol)), 12);
      return refuse(`${typed === "" ? "That" : typed} is not a ${listing} symbol.`);
    }
    symbol = shaped;
  }

  if (!Array.isArray(input.names) || input.names.length < 1 || input.names.length > FOLLOW_NAMES_MAX) return refuse(NAMES_REFUSAL);
  const names: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.names as unknown[]) {
    if (typeof raw !== "string") return refuse(NAMES_REFUSAL);
    const text = raw.normalize("NFKC").trim();
    if (!within(text, FOLLOW_MATCH_MIN, FOLLOW_MATCH_MAX) || TEXT_UNSAFE_RE.test(text)) return refuse(NAMES_REFUSAL);
    if (DOT_SEPARATOR_RE.test(text)) return refuse(NAMES_DOT_REFUSAL);
    const folded = text.toLowerCase();
    if (seen.has(folded)) continue;
    seen.add(folded);
    names.push(text);
  }

  let note: string | undefined;
  if (!isAbsent(input.note)) {
    if (typeof input.note !== "string") return refuse(NOTE_REFUSAL);
    const text = input.note.trim();
    if (!within(text, 0, FOLLOW_NOTE_MAX)) return refuse(NOTE_REFUSAL);
    if (TEXT_UNSAFE_RE.test(text)) return refuse(NOTE_PLAIN_REFUSAL);
    note = text === "" ? undefined : text;
  }
  if (kind === "person" && note === undefined) return refuse("A person's follow needs a note naming the companies it bears on.");

  return {
    ok: true,
    version: { name, kind, listing, ...(symbol === undefined ? {} : { symbol }), names, ...(note === undefined ? {} : { note }) },
  };
}

/**
 * A follow version's hash: sha256, hex, of the JSON of its name, kind, listing, symbol, names and note in that order -
 * an absent listing, symbol or note as `null`.
 * @param version - the version.
 */
export function followSha(version: FollowVersion): string {
  const text = JSON.stringify({
    name: version.name, kind: version.kind, listing: version.listing ?? null, symbol: version.symbol ?? null,
    names: version.names, note: version.note ?? null,
  });
  return createHash("sha256").update(text).digest("hex");
}

/* ---------- the implied rule and the phone line ---------- */

/** `value` frozen to its leaves. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const part of Object.values(value)) frozen(part);
    Object.freeze(value);
  }
  return value;
}

/** The news rule the watch goes by when the book holds none (spec §5.3): every follow is judged, with no other name,
 * no market-wide news, and a brief for a pushed company story. Frozen. */
export const IMPLIED_NEWS_RULE: NewsRule = frozen<NewsRule>({
  file: FOLLOWS_FILE, index: 0, id: "follows", kind: "news", symbols: { holdings: false, levels: false, symbols: [] },
  annotate: false, urgent: false, market: false, aliases: {}, brief: true,
});

/** The longest phone line, in characters (code points), as the news step's lines are cut (src/news-text.ts). */
const LINE_MAX = 500;
/** Every run of line breaks, made one space so a line stays one. */
const LINE_BREAKS_RE = /[\n\r\v\f\x85\p{Zl}\p{Zp}]+/gu;

/**
 * The phone line said when the store cannot be read (spec §5.15), saying what is judged until it reads: with no follow
 * held, none; with some held from an earlier read, those go on (the watch keeps its last good read, as it keeps a book
 * file's); the rule's own names go on either way. One line, cut to 500 characters (code points) with a `…`, as the news
 * step's own lines are.
 * @param error - why the store cannot be read: {@link FollowError}'s message.
 * @param held - how many follows the watch still holds from its last good read.
 */
export function followsUnreadableLine(error: string, held: number): string {
  const judged = held > 0 ? `读得到之前沿用此前读到的 ${held} 个关注` : "读得到之前不判断任何关注的名字";
  const chars = [...`关注列表 ${FOLLOWS_FILE} 读不了（${error}），${judged}；规则里的名字照常`.replace(LINE_BREAKS_RE, " ")];
  return chars.length <= LINE_MAX ? chars.join("") : `${chars.slice(0, LINE_MAX - 1).join("")}…`;
}
