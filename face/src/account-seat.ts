// face/src/account-seat.ts
/** Where the face reaches the Account (the service in the repo's `account/`) and which seat's paper venues it reads:
 * `FACE_ACCOUNT_URL`, else 127.0.0.1:4820; the seat is `GRAVIT_SEAT`, else `gravit-mcp`, the seat gravit-mcp's hub
 * mounts. In gravit-agent this module composed the dsh `mcp-account` row for the face's own `gravit` seat; gravit-mcp's
 * hub mounts the seat's MCP itself, and the face only reads.
 * @module
 */

/** The seat whose paper venues the news rule leaves out of the owner's holdings (src/news-holdings.ts). */
export const ACCOUNT_SEAT_NAME = process.env.GRAVIT_SEAT || "gravit-mcp";
export const DEFAULT_SEAT_URL = "http://127.0.0.1:4820";

/** The running Account, from the environment or the default. */
export function seatUrl(): string {
  return process.env.FACE_ACCOUNT_URL || DEFAULT_SEAT_URL;
}
