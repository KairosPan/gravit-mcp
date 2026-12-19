// face/src/seat.ts
/** A seat's standing at the Account, read from the Account's `GET /api/account` body: its paper venues, its limits,
 * its cards ({@link seatView}). The news rule leaves the seat's paper venues out of the owner's holdings
 * (src/news-holdings.ts). In gravit-agent this module also served the page's `/data/seat.json`; gravit-mcp has no page.
 * @module
 */

export interface SeatLimit {
  scope: string;
  allow: string[];
  perOrderUsd: number | null;
  budgetUsd: number | null;
  spentUsd: number;
  reservedUsd: number;
  leftUsd: number | null;
  validUntil: number | null;
  expired: boolean;
}

export interface SeatVenue {
  id: string;
  name: string;
  paper: boolean;
  usd: number | null;
  frontLine?: string;
  stale?: boolean;
  notServed?: string;
}

export interface SeatCard {
  id: string;
  usd: number | null;
  reason?: string;
  expiresAt?: string;
}

/** `unknown`: a listed key whose status the face does not know — never read as admitted. */
export type SeatStatus = "absent" | "knocking" | "admitted" | "expired" | "revoked" | "unknown";

export interface SeatStanding {
  name: string;
  status: SeatStatus;
  address?: string;
  validUntil?: number;
  limits: SeatLimit[];
}

export interface SeatView {
  ok: true;
  url: string;
  reachable: boolean;
  error?: string;
  asOf?: string;
  mode?: "guard" | "open";
  writes?: { on: boolean; capUsd: number | null };
  cardMinutes?: number;
  seat?: SeatStanding;
  venues?: SeatVenue[];
  cards?: SeatCard[];
  others?: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A time as the Account sends it — an ISO string (`exchange.ts:1488` at 133b9a7) — or a number, in milliseconds. */
const ms = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
};
const sameName = (v: unknown, name: string): boolean => typeof v === "string" && v.trim().toLowerCase() === name.trim().toLowerCase();

/** A limit's `allow`: the Account's list, or a comma-joined string as the owner typed it. */
function allowOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter((s) => s !== "");
  return [];
}

/** The Account's `/api/account` body reduced to the seat's standing. Total:
 * any shape gives a view — an odd one gives empty lists and `absent`. */
export function seatView(account: unknown, seatName: string, url: string, nowMs: number): SeatView {
  const a = isRecord(account) ? account : {};
  const keys = rows(a.keys);
  const requests = rows(a.requests);
  const spend = rows(a.spend);
  const cards = rows(a.cards);
  const venues = rows(a.venues);

  /* The Account keeps retired keys in `keys[]` and appends a new one when a
   * seat is re-admitted under the same name (`state.ts:360-366` at 133b9a7),
   * so the standing is the best of the name's keys: an `ok` key, else a
   * request knocking (a new key beside an old one), else an expired one, else
   * a revoked one, else a listed key whose status the face does not know —
   * never read as admitted. The limits and the cards are that key's, by
   * address: a retired key's are not the seat's. */
  const named = keys.filter((k) => sameName(k.name, seatName));
  const knocking = requests.some((r) => sameName(r.name, seatName));
  const key = named.find((k) => k.status === "ok")
    ?? (knocking ? undefined : named.find((k) => k.status === "expired") ?? named.find((k) => k.status === "revoked") ?? named[0]);
  let status: SeatStatus = knocking && key === undefined ? "knocking" : "absent";
  let address: string | undefined;
  let validUntil: number | undefined;
  if (key !== undefined) {
    status = key.status === "ok" ? "admitted" : key.status === "expired" ? "expired" : key.status === "revoked" ? "revoked" : "unknown";
    address = str(key.address);
    validUntil = ms(key.validUntil) ?? undefined;
  }
  const own = (row: Record<string, unknown>): boolean =>
    address !== undefined && typeof row.agent === "string" && row.agent.toLowerCase() === address.toLowerCase();

  const limits: SeatLimit[] = spend.filter(own).map((l) => {
    const budget = num(l.budgetUsd);
    const spent = num(l.spentUsd) ?? 0;
    const reserved = num(l.reservedUsd) ?? 0;
    return {
      scope: str(l.scope) ?? "",
      allow: allowOf(l.allow),
      perOrderUsd: num(l.perPaymentUsd),
      budgetUsd: budget,
      spentUsd: spent,
      reservedUsd: reserved,
      leftUsd: budget === null ? null : Math.max(0, budget - spent - reserved),
      validUntil: ms(l.validUntil),
      expired: l.expired === true,
    };
  });

  const mine = cards.filter(own);
  const seatCards: SeatCard[] = mine.map((c) => {
    const card: SeatCard = { id: str(c.id) ?? "", usd: num(c.usd) };
    const reason = str(c.reason);
    if (reason !== undefined) card.reason = reason;
    const expiresAt = str(c.expiresAt);
    if (expiresAt !== undefined) card.expiresAt = expiresAt;
    return card;
  });

  const venueRows: SeatVenue[] = venues.map((v) => {
    const id = str(v.id) ?? "";
    const row: SeatVenue = { id, name: str(v.name) ?? id, paper: v.paper === true, usd: num(v.usd) };
    const frontLine = str(v.frontLine);
    if (frontLine !== undefined) row.frontLine = frontLine;
    /* The Account's `stale` is its words for why (`exchange.ts:1661` at 133b9a7: `stale?: string`), `true` on a holdings row. */
    if (v.stale === true || (typeof v.stale === "string" && v.stale.trim() !== "")) row.stale = true;
    const said = isRecord(v.notServed) ? str(v.notServed.said) : undefined;
    if (said !== undefined) row.notServed = said;
    return row;
  });

  const writesRow = isRecord(a.connectLive) && isRecord(a.connectLive.writes) ? a.connectLive.writes : undefined;
  const view: SeatView = {
    ok: true,
    url,
    reachable: true,
    asOf: new Date(nowMs).toISOString(),
    writes: { on: writesRow?.on === true, capUsd: writesRow === undefined ? null : num(writesRow.capUsd) },
    seat: { name: seatName, status, limits },
    venues: venueRows,
    cards: seatCards,
    others: cards.length - mine.length,
  };
  if (a.mode === "guard" || a.mode === "open") view.mode = a.mode;
  const cardMinutes = isRecord(a.modeRules) ? num(a.modeRules.cardMinutes) : null;
  if (cardMinutes !== null) view.cardMinutes = cardMinutes;
  if (address !== undefined) view.seat!.address = address;
  if (validUntil !== undefined) view.seat!.validUntil = validUntil;
  return view;
}
