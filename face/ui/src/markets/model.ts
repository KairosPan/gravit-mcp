import { categories, quotes, type Category, type Quote } from "./fixtures.ts";

export type Sort = "volume" | "movers" | "closing";
export type Filters = { region: string; form: string; source: string; sort: Sort };
export const defaults: Filters = { region: "US", form: "All", source: "Main", sort: "volume" };
const distinct = (items: string[]) => [...new Set(items)];
export const numeric = (n: number, digits = 2) => n.toLocaleString("en-US", {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
});
export const sign = (n: number) => n > 0 ? "+" : n < 0 ? "−" : "";
export const cents = (n?: number | null) => n == null ? "—" : `${+n.toFixed(1)}¢`;
export const valuation = (n?: number) => n == null ? "—" :
  n >= 1e12 ? `$${(n / 1e12).toFixed(3)}T` : `$${(n / 1e9).toFixed(2)}B`;
export const previous = (q: Quote) => q.previous ?? q.close / (1 + (q.pct ?? 0) / 100);
export const priceAt = (q: Quote, n: number) => q.tab === "macro" ? cents(n) :
  q.price.split(/\d/)[0] + numeric(n, q.digits);
export const isEvent = (q: Quote) => q.tab === "macro" || q.form === "Event";
export const isAsia = (q: Quote) => q.tab === "stocks" && q.region !== "US";

export function matches(q: Quote, query: string) {
  return [q.name, q.symbol, q.alias, q.kind, q.form, q.source, q.category, q.region, q.id,
    categories[q.tab], q.tab, ...(q.legs?.map(l => l.venue) ?? [])]
    .join(" ").toLowerCase().includes(query.toLowerCase());
}

// The two Hyperliquid feeds cover the same market. Do not double count their turnover.
const venueGroup = (venue: string) => venue === "trade.xyz" ? "Hyperliquid" : venue;

export function summarize(q: Quote, source: string): Quote | undefined {
  if (!q.legs) return;
  const legs = q.legs.filter(l => source === "All" ||
    (source === "Main" || source === "Hyperliquid" ? venueGroup(l.venue) === "Hyperliquid" : l.venue === source));
  if (!legs.length) return;
  const values = legs.flatMap(l => l.implied == null ? [] : [l.implied]).sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const implied = values.length ? (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2 : undefined;
  const volumes = new Map<string, number>();
  for (const l of legs) {
    const key = venueGroup(l.venue);
    volumes.set(key, Math.max(l.volume, volumes.get(key) ?? 0));
  }
  const millions = [...volumes.values()].reduce((a, b) => a + b, 0);
  return { ...q, source: legs[0].venue, pct: legs[0].pct, implied, legs,
    volume: millions / 1000, vol: `$${millions.toFixed(1)}M` };
}

export function marketView(tab: Category, filters: Filters, search: string, stars: Set<string>) {
  const { region, form, source, sort } = filters;
  const all = quotes.filter(q => q.tab === tab);
  const regions = distinct(all.flatMap(q => q.region ? [q.region] : []));
  const regional = all.filter(q => regions.length < 2 || q.region === region);
  const forms = distinct(regional.map(q => q.form));
  const scoped = regional.filter(q => form === "All" || q.form === form);
  const sources = distinct(scoped.flatMap(q => q.legs?.map(l => l.venue) ?? [q.source]));
  const main = tab === "macro" ? "Kalshi + Polymarket" : tab === "preipo" ? "Hyperliquid" :
    tab === "stocks" && region === "US" && form === "All" ? "US stocks" :
    scoped.find(q => q.primary)?.source ?? sources[0];
  let rows: Quote[];
  if (search || tab === "watchlist") {
    rows = quotes.filter(q => search ? matches(q, search) : stars.has(q.id)).map(q => {
      if (!q.legs) return q;
      const venue = q.legs.find(l => l.venue.toLowerCase() === search.toLowerCase())?.venue;
      const summary = summarize(q, venue ?? "Main");
      const leg = summary?.legs?.[0];
      return summary && leg ? { ...summary, price: "$" + numeric(leg.quote), close: leg.quote } : q;
    });
  } else rows = scoped.flatMap(q => {
    if (q.legs) return summarize(q, source) ?? [];
    if (source === "Main") return q.primary || form !== "All" ? [q] : [];
    return source === "All" || q.source === source ? [q] : [];
  });

  if (sort === "movers") {
    rows.sort((a, b) => (b.pct == null ? -1 : Math.abs(b.pct)) - (a.pct == null ? -1 : Math.abs(a.pct)));
  } else if (sort === "closing") {
    const end = (q: Quote) => q.tag ? Infinity : q.end ?? Date.parse(q.closing ?? "");
    rows.sort((a, b) => end(a) - end(b));
  } else if (search || (tab !== "indices" && tab !== "compute")) {
    rows.sort((a, b) => b.volume - a.volume);
  }
  return { rows, regions, forms, sources, main };
}
