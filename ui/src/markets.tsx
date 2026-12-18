import { ChevronDown, Search, Star } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import type { Draft } from "@/components/composer";
import { ThemeSwitch } from "@/theme";
import { categories, quotes, type Quote, type Category } from "./markets/fixtures";
import { defaults, isEvent, marketView, type Filters, type Sort } from "./markets/model";
import { QuoteTable } from "./markets/QuoteTable";
import { Detail } from "./markets/Detail";
import "./markets/markets.css";

const initialStars = ["BTC", "NVDA", "BTC-PERP", "perp:xyz:EUR", "perp:xyz:GOLD", "kalshi:KXFED-DEMO"];
const watchKey = "gravit-preview.watchlist";
function readWatchlist() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(watchKey) ?? "null");
    if (Array.isArray(saved)) return new Set<string>(saved);
  } catch { /* Use the sample watchlist if storage isn't available. */ }
  return new Set(initialStars);
}

function Filter({ name, value, options, select, main }: {
  name: string; value: string; options?: string[]; select?: (value: string) => void; main?: string;
}) {
  const label = (v: string) => v === "Main" && main ? "Main · " + main : v;
  return (
    <label className="market-filter">
      <span>{name}</span>{label(value)}
      {options && <><ChevronDown size={12} />
        <select aria-label={name} value={value} onChange={e => select?.(e.target.value)}>
          {options.map(s => <option key={s} value={s}>{label(s)}</option>)}
        </select>
      </>}
    </label>
  );
}

function List({ stars, toggle, open, initial }: {
  stars: Set<string>; toggle: (id: string) => void; open: (q: Quote) => void; initial?: Quote;
}) {
  const [tab, setTab] = useState<Category>(initial?.tab ?? "watchlist");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Filters>(() => ({
    ...defaults, region: initial?.region ?? "US", source: initial && !initial.primary ? "All" : "Main",
  }));
  const [searchSort, setSearchSort] = useState<Sort>("volume");
  const active = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const search = query.trim();
  const { region, form, source } = filters;
  const sort = search ? searchSort : filters.sort;
  const { rows, regions, forms, sources, main } = marketView(tab, { ...filters, sort }, search, stars);
  const showFilters = !search && tab !== "watchlist";
  const split = showFilters && (tab === "compute" || tab === "preipo");
  const prices = split ? rows.filter(q => !isEvent(q)) : rows;
  const events = split ? rows.filter(isEvent) : [];
  const grouped = split && tab === "compute";
  const canClose = showFilters && rows.length > 1 && rows.every(isEvent);
  const sorts: [Sort, string][] = [
    ["volume", showFilters && (tab === "indices" || (grouped && prices.length > 0)) ? "Default" : "Most traded"],
    ["movers", "Biggest moves"],
  ];
  if (canClose) sorts.push(["closing", "Closing soonest"]);

  useLayoutEffect(() => {
    const selected = active.current!;
    const strip = selected.parentElement!;
    function reveal() {
      const left = selected.offsetLeft - strip.scrollLeft;
      if (left < 0 || left + selected.offsetWidth > strip.clientWidth) {
        strip.scrollLeft = selected.offsetLeft - (strip.clientWidth - selected.offsetWidth) / 2;
      }
    }
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    reveal();
    return () => observer.disconnect();
  }, [tab]);

  function choose(next: Category) {
    if (next !== tab) setFilters(defaults);
    setQuery("");
    setTab(next);
  }
  function clear() {
    setQuery("");
    input.current?.focus();
  }
  const table = { stars, toggle, open, tab: search ? "watchlist" as const : tab };
  const note = grouped ? "Ornn indices · Daily settles · — Change unavailable" :
    search ? "" : tab === "macro" ? "Prices in cents · Closing dates in ET" :
    tab === "indices" ? "vs. previous close" : tab === "fx" ? "24h volume in USD" :
    tab === "preipo" && prices.length ? "Expand a company to compare contract prices." : "";

  return (
    <>
      <header className="market-heading">
        <h1>Markets</h1>
        <label><Search size={16} />
          <input ref={input} type="search" aria-label="Search markets" placeholder="Search markets"
            value={query} onKeyDown={e => { if (e.key === "Escape") clear(); }}
            onChange={e => { if (!search) setSearchSort("volume"); setQuery(e.target.value); }} />
        </label>
        <ThemeSwitch />
      </header>
      <div className="market-tabs" role="group" aria-label="Market categories">
        {(Object.keys(categories) as Category[]).map(id => (
          <button key={id} ref={tab === id ? active : undefined} aria-pressed={tab === id} onClick={() => choose(id)}>
            {id === "watchlist" && <Star size={14} />}{categories[id]}
          </button>
        ))}
      </div>
      <div className="market-bar">
        {search && <div className="market-result" role="status">
          <span>{rows.length} {rows.length === 1 ? "result" : "results"} for “{search}”</span>
          <button onClick={clear}>Back to {categories[tab]}</button>
        </div>}
        {showFilters && <div className="market-filters">
          {regions.length > 1 && <Filter name="Region" value={region} options={regions}
            select={region => setFilters({ ...defaults, region })} />}
          {tab === "indices" ? <>
            <Filter name="Form" value="Spot" /><Filter name="Source" value="Indices" />
          </> : <>
            <Filter name="Form" value={form} options={["All", ...forms]}
              select={form => setFilters({ region, form, sort: "volume", source: form === "All" ? "Main" : "All" })} />
            {grouped && form !== "Event" ? <Filter name="Source" value={form === "All" ? "Ornn + event contracts" : "Ornn"} /> :
              <Filter name="Source" main={main} value={source}
                options={[...(form === "All" ? ["Main"] : []), "All", ...sources]}
                select={source => setFilters({ ...filters, source, sort: sort === "closing" ? "volume" : sort })} />}
          </>}
        </div>}
        {rows.length > 1 && <div className="market-segment" role="group" aria-label="Sort markets">
          {sorts.map(([id, label]) => <button key={id} aria-pressed={id === sort}
            onClick={() => search ? setSearchSort(id) : setFilters({ ...filters, sort: id })}>{label}</button>)}
        </div>}
      </div>
      {!rows.length && <p role="status" className="py-10 text-center text-muted-foreground">
        {search ? "No matching markets." : tab === "watchlist" ? "No starred markets yet." : "No sample quotes for these filters."}
      </p>}
      {grouped && sort !== "movers" ? <>
        <QuoteTable {...table} group="GPU rental" rows={prices.filter(q => q.gpu)} />
        <QuoteTable {...table} group="Token prices" rows={prices.filter(q => !q.gpu)} />
      </> : <QuoteTable {...table} group={grouped ? "Compute indices" : undefined} rows={prices} />}
      <QuoteTable {...table} group="Event contracts" rows={events} />
      <footer className="market-note">Sample data{!grouped && "   ·   Dec 11, 2026"}{note && "   ·   " + note}</footer>
    </>
  );
}

export default function Markets({ onSend }: { onSend: (message: Draft) => void }) {
  const { id } = useParams();
  const { search, state } = useLocation();
  const navigate = useNavigate();
  const [stars, setStars] = useState(readWatchlist);
  const list = useRef<HTMLElement>(null);
  const origin = useRef<{ top: number; focus: HTMLElement | null } | null>(null);
  const quote = quotes.find(q => q.id === id && q.form !== "Event");
  function toggle(id: string) {
    const next = new Set(stars);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setStars(next);
    try { localStorage.setItem(watchKey, JSON.stringify([...next])); } catch { /* Session only. */ }
  }
  function open(q: Quote) {
    const row = list.current!.querySelector<HTMLElement>(`[data-row="${q.id}"] .quote-link`);
    origin.current = { top: list.current!.scrollTop, focus: row };
    navigate({ pathname: "/markets/" + q.id, search }, { state: { venues: q.legs?.map(l => l.venue) } });
  }
  useLayoutEffect(() => {
    if (!quote && origin.current) {
      list.current!.scrollTop = origin.current.top;
      origin.current.focus?.focus({ preventScroll: true });
      origin.current = null;
    }
  }, [quote]);
  return (
    <>
      <main className="markets" ref={list} hidden={!!quote}>
        <div className="market-list">
          <List initial={quote} {...{ stars, toggle, open }} />
        </div>
      </main>
      {quote && <Detail key={quote.id} {...{ quote, stars, toggle, onSend }} venues={state?.venues}
        back={() => navigate({ pathname: "/markets", search }, { replace: true })} />}
    </>
  );
}
