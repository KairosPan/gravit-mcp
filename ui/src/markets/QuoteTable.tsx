import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Star } from "lucide-react";
import { VenueBreakdown } from "./Depth";
import { type Category, type Quote } from "./fixtures";
import { cents, isAsia, isEvent, previous, priceAt, sign, valuation } from "./model";

export type Watch = { stars: Set<string>; toggle: (id: string) => void };
type TableProps = Watch & {
  rows: Quote[]; tab: Category; open: (quote: Quote) => void;
  group?: "GPU rental" | "Token prices" | "Compute indices" | "Event contracts";
};

export function WatchButton({ quote: q, stars, toggle }: Watch & { quote: Quote }) {
  if (q.local) return null;
  return (
    <button className="quote-watch" aria-label={`Watch ${q.name} on ${q.source}`}
      aria-pressed={stars.has(q.id)} onClick={e => { e.stopPropagation(); toggle(q.id); }}>
      <Star size={14} strokeWidth={2} fill={stars.has(q.id) ? "currentColor" : "none"} />
    </button>
  );
}

function Movement({ q }: { q: Quote }) {
  const n = q.pct;
  if (n == null) return <>—</>;
  return (
    <span className={`quote-badge ${n > 0 ? "positive" : n < 0 ? "negative" : ""}`}>
      {n !== 0 && <span aria-label={n > 0 ? "Up" : "Down"}>{n > 0 ? "▲" : "▼"}</span>}
      {isEvent(q) ? cents(Math.abs(n)) : Math.abs(n).toFixed(2) + "%"}
    </span>
  );
}

function MarketName({ q, tab, group }: Pick<TableProps, "tab" | "group"> & { q: Quote }) {
  const event = isEvent(q);
  const long = tab === "indices" || tab === "commodities" || isAsia(q);
  const pair = q.tab === "fx";
  const name = event ? q.form === "Event" && q.tab === "compute" ? "Ornn H100 at $2.25 or lower by Dec 31?" : q.name :
    group ? q.name.replace(" tokens", "") : long || tab === "preipo" ? q.name : pair ? q.symbol + "/USD" : q.symbol;
  const sub = event ? null : long ? [q.symbol, isAsia(q) && q.alias].filter(Boolean).join(" · ") :
    tab === "preipo" || group ? null : q.tab === "compute" ? q.kind : q.name;
  const mixed = tab === "watchlist";
  return (
    <span className={`quote-name ${event ? "question" : ""}`}>
      <b data-num={q.gpu || (pair && !mixed) || undefined}>{name}</b>
      {sub && <small>{sub}</small>}
      {!event && (mixed || tab === "crypto" || q.form === "Perpetuals") && <span className="quote-tag">{q.kind}</span>}
      {event && (
        <small className={mixed ? "" : "quote-mobile"}>
          <span className="quote-mobile">{q.source} · </span>{q.tag || q.date || q.closing || "Dec 31"}{mixed && " · Yes"}
        </small>
      )}
    </span>
  );
}

type Column = { key: string; title: ReactNode; cell: (q: Quote) => ReactNode };

function columnsFor({ tab, group, rows }: TableProps): Column[] {
  const price: Column = { key: "price", title: "Price", cell: q => <>{q.price}{q.per && <small className="quote-unit">{q.per}</small>}</> };
  const move: Column = { key: "move", title: "24h", cell: q => <Movement q={q} /> };
  const source: Column = { key: "source", title: "Source", cell: q => q.source };
  const volume: Column = { key: "volume", title: "Volume", cell: q => q.vol.endsWith(" contracts")
    ? <>{q.vol.split(" ")[0]} <small>contracts</small></> : q.vol };
  const change: Column = { key: "change", title: "Change", cell: q => {
    const diff = q.close - previous(q);
    return <span className={diff >= 0 ? "text-up-text" : "text-down-text"}>{sign(diff)}{priceAt(q, Math.abs(diff))}</span>;
  } };
  if (group === "Event contracts") return [{ ...price, title: "Yes" }, move, volume, source];
  if (group) {
    const flat = group === "Compute indices";
    return [
      { ...price, title: flat ? "Price" : "USD " + rows[0].per, cell: q => flat ? price.cell(q) : q.price },
      { ...move, title: <>vs. <span className="quote-wide">previous </span>settle</> },
    ];
  }
  switch (tab) {
    case "indices": return [{ ...price, title: "Level" }, change, { ...move, title: "Change %" }, source];
    case "macro": return [
      { ...price, title: "Yes" }, { key: "no", title: "No", cell: q => cents(q.no) },
      { ...move, title: "Yes 24h" }, volume, { key: "date", title: "Closes", cell: q => q.tag || q.date }, source,
    ];
    case "commodities": return [{ ...price, title: "Price (USD)" }, move, volume];
    case "fx": return [{ ...price, title: "Price (USD)" }, { ...change, title: "24h change" }, { ...move, title: "24h %" }, volume];
    case "preipo": return [
      { ...price, title: <><span className="quote-wide">Implied valuation</span><span className="valuation-short">Valuation</span></>, cell: q => valuation(q.implied) },
      move, volume, { ...source, title: "24h source" },
    ];
    case "stocks": if (isAsia(rows[0])) return [price, { ...move, title: "Today" }, { ...volume, title: "Turnover" }, source];
  }
  if (rows.some(q => q.local || q.id === "600519")) move.title = "Change";
  return [price, move, volume, source];
}

function Row({ q, table, columns }: { q: Quote; table: TableProps; columns: Column[] }) {
  const [expanded, setExpanded] = useState(false);
  const row = useRef<HTMLTableRowElement>(null);
  const [span, setSpan] = useState(columns.length + 1);
  useLayoutEffect(() => {
    if (!expanded) return;
    // Hidden table cells don't count toward a spanning row on compact layouts.
    const tr = row.current!;
    const measure = () => setSpan(Array.from(tr.cells).filter(cell => cell.offsetWidth).length);
    const observer = new ResizeObserver(measure);
    observer.observe(tr);
    measure();
    return () => observer.disconnect();
  }, [expanded, columns.length]);
  const info = q.form === "Event";
  const showLegs = table.tab === "preipo" && !!q.legs;
  const choose = () => info ? setExpanded(!expanded) : table.open(q);
  return (
    <>
      <tr ref={row} data-row={q.id} onClick={choose}>
        <th scope="row">
          <div className="quote-id">
            <WatchButton {...table} quote={q} />
            <button className="quote-link" aria-expanded={info ? expanded : undefined} onClick={e => { e.stopPropagation(); choose(); }}>
              <MarketName q={q} tab={table.tab} group={table.group} />
              {info && <ChevronDown size={13} />}
            </button>
            {showLegs && <button aria-expanded={expanded} className="quote-more"
              aria-label={`${expanded ? "Hide" : "Show"} quotes for ${q.name}`}
              onClick={e => { e.stopPropagation(); setExpanded(!expanded); }}><ChevronDown size={13} /></button>}
          </div>
        </th>
        {columns.map(c => <td key={c.key} className={`quote-${c.key}`}>{c.cell(q)}</td>)}
      </tr>
      {expanded && <tr><td colSpan={span} className="quote-extra">
        {showLegs ? <VenueBreakdown quote={q} /> :
          <p>{q.name} · {q.source} · Closes {q.closing ?? "Dec 31, 2026, 23:59 UTC"} · 24h volume {q.vol}</p>}
      </td></tr>}
    </>
  );
}

export function QuoteTable(props: TableProps) {
  const { tab, rows, group } = props;
  if (!rows.length) return null;
  const columns = columnsFor(props);
  const label = group ?? ({ macro: "Event", preipo: "Company", fx: "Pair" } as Partial<Record<Category, string>>)[tab] ?? "Market";
  const perpetual = !group && ["fx", "commodities", "preipo"].includes(tab);
  return (
    <div className="quote-frame">
      <table className="quote-table" aria-label={group ?? "Markets"} data-kind={group ?? tab}>
        <thead><tr>
          <th scope="col" className={rows.some(q => !q.local) && !group ? "quote-pad" : ""}>
            {group ? <span className="quote-group">{label}</span> : label}
            {perpetual && <span className="quote-wide"> · Perpetuals</span>}
            {group && rows[0].settle && group !== "Compute indices" &&
              <span className="quote-settle">Ornn · Settled <span data-num>{rows[0].date}</span></span>}
          </th>
          {columns.map(c => <th key={c.key} scope="col" className={`quote-${c.key}`}>{c.title}</th>)}
        </tr></thead>
        <tbody>{rows.map(q => <Row key={q.id} q={q} table={props} columns={columns} />)}</tbody>
      </table>
    </div>
  );
}
