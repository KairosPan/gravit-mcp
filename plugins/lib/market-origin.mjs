// face/plugins/lib/market-origin.mjs
/**
 * Where the in-process plugins reach the market (the service in the repo's `market/`, 127.0.0.1:4821): its default
 * address and the check that a configured address is an origin alone. The event analog and Lunhui read through it.
 */

export const DEFAULT_MARKET_URL = "http://127.0.0.1:4821";

/**
 * An http(s) URL with no user, path other than "/", query or fragment → its origin.
 * @param {unknown} raw
 * @returns {string}
 */
export function marketOrigin(raw) {
  if (typeof raw !== "string" || raw === "") throw new TypeError(`the market's address is a URL string, not ${JSON.stringify(raw)}`);
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new TypeError(`the market's address is not a URL: ${raw}`);
  }
  const wrong =
    url.protocol !== "http:" && url.protocol !== "https:" ? `its scheme ${url.protocol} (http or https)`
    : url.username || url.password ? "a user"
    : url.pathname !== "/" ? `a path ${url.pathname}`
    : url.search || raw.includes("?") ? "a query"
    : url.hash || raw.includes("#") ? "a fragment"
    : null;
  if (wrong) throw new TypeError(`the market's address is an origin alone, and ${raw} has ${wrong}`);
  return url.origin;
}
