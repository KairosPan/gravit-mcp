// face/src/upstream.ts
/** The face's one set of cached reads of the Market and the Account, made once per process and shared by every tool
 * and the desk: the Market's `explore`, `quotes` and `candles` (src/market-proxy.ts), the Account's `identity`,
 * `holdings` and `GET /api/account` (src/account-proxy.ts). Each read keeps its answer for its TTL and asks the service
 * once per query in flight; a service that does not answer is `{ unreachable }`, never a throw.
 * @module
 */
import { accountReadOf, type AccountReader } from "./account-proxy.ts";
import { marketReads } from "./market-proxy.ts";
import type { UpstreamRouteRead } from "./upstream-proxy.ts";

export interface Upstream {
  explore: UpstreamRouteRead;
  quotes: UpstreamRouteRead;
  candles: UpstreamRouteRead;
  identity: UpstreamRouteRead;
  holdings: UpstreamRouteRead;
  account: AccountReader;
}

/** The reads over the Market at `marketUrl` and the Account at `accountUrl`. */
export function createUpstream(o: { marketUrl: string; accountUrl: string; fetch?: typeof fetch; now?: () => number }): Upstream {
  const market = marketReads({ url: o.marketUrl, ...(o.fetch === undefined ? {} : { fetch: o.fetch }), ...(o.now === undefined ? {} : { now: o.now }) });
  const deps = { url: o.accountUrl, ...(o.fetch === undefined ? {} : { fetch: o.fetch }), ...(o.now === undefined ? {} : { now: o.now }) };
  const routeRead = (route: "identity" | "holdings"): UpstreamRouteRead => {
    const reads = accountReadOf(route, deps);
    return (query, fresh = false) => reads.read(query, fresh);
  };
  const account = accountReadOf("account", deps);
  return {
    ...market,
    identity: routeRead("identity"),
    holdings: routeRead("holdings"),
    account: { read: (fresh = false) => account.read("", fresh) },
  };
}
