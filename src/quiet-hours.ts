// face/src/quiet-hours.ts
/** The quiet window, read in process (spec 2026-12-04-followed-company-news-design.md §5.9): the news step holds a
 * non-urgent push inside the operator's quiet hours and lists it in one catch-up after them, so the face reads the
 * window itself rather than learn of it from the Account's `{held}` answer alone.
 *
 * THE RULE ({@link quietHolds}) is the Account's (account/src/portfolio/identity/kinds.ts `quietHolds`), redeclared here
 * but for its kind's type - the face does not import the account's package - and tied to it by tests/quiet-hours.test.ts,
 * which reads both files as text, as tests/phone-bridge.test.ts ties src/phone.ts `WIRE_ID`. Its clock is the Account's
 * own New York minute, copied with it: the face and the Account must hold the same minutes.
 *
 * THE WINDOW ({@link quietOfIdentity}) is the Account's identity answer (`GET /api/account/identity`, which
 * src/account-proxy.ts reads in process through its route's cache): its `quiet`, `{ from, to }` on New York's clock or
 * `null` for off; or the reason it could not be read, in which case the step sends (§5.9: "If the window cannot be
 * read, the push is sent").
 *
 * MODULE WEIGHT. Light: no import but a type.
 * @module
 */
import type { UpstreamAnswer } from "./upstream-proxy.ts";

/** Quiet hours: two times of day, `HH:MM` on New York's clock; `from` after `to` crosses midnight. */
export interface QuietWindow { from: string; to: string }

/** The window as read: the Account's (`null` for off), or why it could not be read. */
export type QuietRead = { ok: true; quiet: QuietWindow | null } | { ok: false; reason: string };

/** Is the "HH:MM" a time of day? */
const isClock = (s: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

const NEW_YORK = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** the minute of the day on New York's wall clock */
function newYorkMinute(at: number): number {
  const parts = NEW_YORK.formatToParts(new Date(at));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return (hour % 24) * 60 + minute;
}

/** the kinds quiet hours never hold */
const ALWAYS_GOES: ReadonlySet<string> = new Set<string>(["chat", "urgent", "watchdog", "device"]);

/** Do quiet hours hold a message of this kind back at this time? `quiet` null is off; so is a window whose two ends are not times of day
 * or are the same. A window with `from` after `to` crosses midnight; `to` is not part of it. */
export function quietHolds(kind: string, at: number, quiet: { from: string; to: string } | null): boolean {
  if (ALWAYS_GOES.has(kind) || !quiet) return false;
  if (!isClock(quiet.from) || !isClock(quiet.to) || quiet.from === quiet.to) return false;
  const from = minutesOf(quiet.from);
  const to = minutesOf(quiet.to);
  const now = newYorkMinute(at);
  return from < to ? now >= from && now < to : now >= from || now < to;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * The window in the Account's identity answer.
 * @param answer - the identity read's answer (src/account-proxy.ts `identity`).
 * @returns `{ ok: true, quiet }` from a 2xx whose JSON body carries `quiet`, `{ from, to }` as strings (any other key of
 * it, `zone` among them, left out) or `null`; else `{ ok: false, reason }`: `the Account did not answer: <code>`, `the
 * Account answered <status>`, or `the Account's identity answer has no quiet` for any other body.
 */
export function quietOfIdentity(answer: UpstreamAnswer): QuietRead {
  if (!("status" in answer)) return { ok: false, reason: `the Account did not answer: ${answer.unreachable}` };
  if (answer.status < 200 || answer.status >= 300) return { ok: false, reason: `the Account answered ${answer.status}` };
  const none: QuietRead = { ok: false, reason: "the Account's identity answer has no quiet" };
  let body: unknown;
  try {
    body = JSON.parse(answer.body);
  } catch {
    return none;
  }
  if (!isObject(body)) return none;
  const quiet = body.quiet;
  if (quiet === null) return { ok: true, quiet: null };
  if (!isObject(quiet) || typeof quiet.from !== "string" || typeof quiet.to !== "string") return none;
  return { ok: true, quiet: { from: quiet.from, to: quiet.to } };
}
