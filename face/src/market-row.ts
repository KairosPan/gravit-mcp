// face/src/market-row.ts
/** Where the face reaches the Market (the service in the repo's `market/`): `FACE_MARKET_URL`, else 127.0.0.1:4821.
 * In gravit-agent this module also composed the dsh `mcp-market` row; gravit-mcp's hub mounts the Market's MCP itself.
 * @module
 */

export const DEFAULT_MARKET_URL = "http://127.0.0.1:4821";

/** The running market service, from the environment or the default. */
export function marketUrl(): string {
  return process.env.FACE_MARKET_URL || DEFAULT_MARKET_URL;
}
