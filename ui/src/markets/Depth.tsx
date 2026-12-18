import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Quote } from "./fixtures";
import { isAsia, isEvent, numeric, valuation } from "./model";
import { fundingRates, holdings, sessions, snapshot, venueQuotes } from "./depth-data";
import "./depth.css";

type Props = { quote: Quote };
type Snapshot = ReturnType<typeof snapshot>;

function Fields({ values }: { values: Record<string, string> }) {
  return (
    <dl>
      {Object.entries(values).map(([name, text]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd data-num={/\d/.test(text) || undefined}>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AsiaStats({ quote }: Props) {
  const [more, setMore] = useState(false);
  const session = sessions[quote.id];
  if (!session) return null;
  return (
    <section aria-label="Session statistics" className="asia-stats">
      <div className="flex items-center gap-3">
        <Fields values={{ Open: session.open, High: session.high, Low: session.low, Turnover: quote.vol }} />
        <button aria-expanded={more} onClick={() => setMore(!more)} className="depth-link">
          {more ? "Less" : "More"} <ChevronDown size={13} />
        </button>
      </div>
      {more && <Fields values={session.extra} />}
    </section>
  );
}

function MoreRows({ expanded, toggle, label, children }: {
  expanded: boolean; toggle: () => void; label: string; children: ReactNode;
}) {
  return (
    <div className="depth-footer">
      <span>{children}</span>
      <button className="depth-link" aria-expanded={expanded} onClick={toggle}>
        {label} <ChevronDown size={13} />
      </button>
    </div>
  );
}

function OrderBook({ quote, book }: Props & { book: Snapshot }) {
  const [expanded, setExpanded] = useState(false);
  const rows = book.levels.slice(0, expanded ? 10 : 5);
  const max = Math.max(...rows.flatMap(row => [row.bidSize, row.askSize]));
  const unit = isEvent(quote) ? "" : " (USD)";
  return (
    <>
      <div className="depth-book" role="table" aria-label="Order book">
        <div role="row" className="depth-head">
          <div role="columnheader">{book.sizeLabel}</div>
          <div role="columnheader">Bid{unit}</div>
          <div role="columnheader">Ask{unit}</div>
          <div role="columnheader">{book.sizeLabel}</div>
        </div>
        {rows.map(row => (
          <div role="row" key={row.bid} data-num>
            <div role="cell">
              <i style={{ width: 50 * row.bidSize / max + "%" }} />
              {book.formatSize(row.bidSize)}
            </div>
            <div role="cell" className="text-up-text">{row.bid}</div>
            <div role="cell" className="text-down-text">{row.ask}</div>
            <div role="cell">
              <i style={{ width: 50 * row.askSize / max + "%" }} />
              {book.formatSize(row.askSize)}
            </div>
          </div>
        ))}
      </div>
      <MoreRows expanded={expanded} toggle={() => setExpanded(!expanded)} label={expanded ? "Show 5 levels" : "Show 10 levels"}>
        {quote.source} · <time>16:00:00 ET</time>
      </MoreRows>
    </>
  );
}

function LatestTrades({ quote, book }: Props & { book: Snapshot }) {
  const [expanded, setExpanded] = useState(false);
  const rows = book.trades.slice(0, expanded ? 20 : 5);
  const max = Math.max(...rows.map(row => row.quantity));
  const unit = isEvent(quote) ? "" : " (USD)";
  return (
    <>
      <div className="overflow-x-auto">
        <table className="depth-trades" aria-label="Latest trades">
          <thead>
            <tr><th>Time (ET)</th><th>Taker</th><th>Price{unit}</th><th>{book.sizeLabel}</th><th>Value (USD)</th></tr>
          </thead>
          <tbody>
            {rows.map(({ time, taker, price, quantity, notional }) => {
              const color = taker === "Buy" ? "text-up-text" : taker === "Sell" ? "text-down-text" : "text-muted-foreground";
              return (
                <tr key={time}>
                  <td className="text-muted-foreground">{time}</td>
                  <td className={color}>{taker}</td>
                  <td>{price}</td>
                  <td>
                    <span className="depth-amount">
                      <span className={color}><i style={{ width: (100 * quantity / max) + "%" }} /></span>
                      {book.formatSize(quantity)}
                    </span>
                  </td>
                  <td>{notional}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <MoreRows expanded={expanded} toggle={() => setExpanded(!expanded)} label={expanded ? "Show 5 trades" : "Show 20 trades"}>
        {quote.source} · {isEvent(quote) ? "Yes contract" : quote.symbol + (quote.form.startsWith("Perp") ? " perpetual" : " / USD")}
      </MoreRows>
    </>
  );
}

const basis = (unit: number) => unit === 1e10 ? "$10B per $1" : unit === 1e9 ? "$1B per $1" : "Per share";

export function VenueBreakdown({ quote }: Props) {
  return (
    <div className="venue-breakdown">
      <table aria-label="Contract prices">
        <thead>
          <tr><th>Venue</th><th>Contract price</th><th>Basis</th><th>Implied valuation</th></tr>
        </thead>
        <tbody>
          {quote.legs?.map(leg => (
            <tr key={leg.venue}>
              <td>{leg.venue}</td>
              <td data-num>${numeric(leg.quote)}<small>{basis(leg.unit)}</small></td>
              <td>{basis(leg.unit)}</td>
              <td data-num>{valuation(leg.implied ?? undefined)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[13px] text-muted-foreground py-2.5">
        {quote.legs && quote.legs.length > 1 && "Valuation is the median of these estimates. "}
        24h change from {quote.source}.
      </p>
    </div>
  );
}

function Venues({ quote, book }: Props & { book: Snapshot }) {
  if (isEvent(quote)) return (
    <p className="text-muted-foreground py-3">{quote.source} · Yes contract · {quote.tag ? "Last quote before close" : "Dec 11, 2026 · 16:00 ET"}</p>
  );
  if (quote.legs) return <VenueBreakdown quote={quote} />;
  const venues = venueQuotes(quote, book.difference);
  const eligible = venues.filter(v => v.access === "Connected" || v.access === "Paper");
  const lowest = Math.min(...eligible.map(v => v.ask ?? Infinity));
  const display = (n?: number) => n == null ? "—" : numeric(n, quote.digits);
  return (
    <>
      <table className="depth-venues" aria-label="Across venues">
        <thead>
          <tr><th>Venue / Pair</th><th>Price</th><th>Bid</th><th>Ask</th><th>Spread</th><th>Access</th></tr>
        </thead>
        <tbody>
          {venues.map(v => (
            <tr key={v.name}>
              <td>{v.name} <span className="text-muted-foreground text-xs">{v.pair}</span></td>
              <td data-num data-label="Price">{display(v.price)}</td>
              <td data-num data-label="Bid">{display(v.bid)}</td>
              <td data-num data-label="Ask">
                <span className={v.ask === lowest && eligible.includes(v) ? "depth-best" : undefined}>{display(v.ask)}</span>
              </td>
              <td data-num data-label="Spread">{display(v.ask != null && v.bid != null ? v.ask - v.bid : undefined)}</td>
              <td><span className={v.access === "Paper" ? "depth-paper" : undefined}>{v.access}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      {eligible.length > 1 && <div className="depth-footer depth-key">
        <span className="depth-best inline-block size-3 border border-brand-border" /> Lowest ask among tradable venues.
      </div>}
    </>
  );
}

function Funding({ quote }: Props) {
  const [expanded, setExpanded] = useState(false);
  if (quote.id !== "BTC-PERP") return <p className="py-3 text-muted-foreground">No funding payments yet.</p>;
  return (
    <>
      <table className="depth-funding" aria-label="Funding payments">
        <thead>
          <tr><th>Time (ET)</th><th>Venue</th><th>Position</th><th>Funding rate</th><th>Payment (USD)</th></tr>
        </thead>
        <tbody>
          {fundingRates.slice(0, expanded ? 10 : 5).map((rate, i) => {
            const time = String(16 - i).padStart(2, "0") + ":00";
            return (
              <tr key={time}>
                <td><time>{time}</time></td>
                <td>Momentum <span className="depth-paper">Paper</span></td>
                <td data-num>Long 0.15 BTC</td>
                <td data-num>{rate.toFixed(4)}%</td>
                <td className={rate < 0 ? "text-up-text" : undefined}>
                  {rate < 0 ? "Received" : "Paid"} <span data-num>${numeric(Math.abs(rate) * 0.15 * quote.close / 100)}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <MoreRows expanded={expanded} toggle={() => setExpanded(!expanded)} label={expanded ? "Show 5 payments" : "Show 10 payments"}>
        BTC-PERP · Dec 11, 2026
      </MoreRows>
    </>
  );
}

function Statement({ quote }: Props) {
  const [entries, setEntries] = useState(false);
  const item = holdings[quote.id];
  const perp = quote.form.startsWith("Perp");
  if (!item) return (
    <p className="py-3 text-muted-foreground">
      No recent activity for {isEvent(quote) ? "this event" : quote.symbol + (perp ? "-PERP" : "")}.
    </p>
  );
  return (
    <div className="depth-statement">
      <div className="py-3">Momentum <span className="depth-paper">Paper</span></div>
      <Fields values={perp
        ? { Position: item.position, Notional: item.value, "Entry price": item.basis, "Unrealized P&L": item.total }
        : { Holding: item.position, "Market value": item.value, "Average cost": item.basis, "Total cost": item.total }} />
      <div className="depth-entry">
        <span>Open order</span><span>Limit buy <span data-num>{item.order}</span></span><span>You</span>
      </div>
      <div className="depth-entry">
        <span>Agent activity</span><span>gravit bought <span data-num>{item.agent}</span></span><time>Dec 10 · 15:43</time>
      </div>
      <div className="depth-footer">
        Statement
        <button className="depth-link" aria-expanded={entries} onClick={() => setEntries(!entries)}>
          Recent entries <ChevronDown size={13} />
        </button>
      </div>
      {entries && <>
        <div className="depth-entry">
          <time>Dec 10 · 15:43</time><span>Bought <span data-num>{item.agent}</span></span><span>gravit · Filled</span>
        </div>
        <div className="depth-entry">
          <time>Dec 8 · 10:28</time><span>Bought <span data-num>{item.owner}</span></span><span>You · Filled</span>
        </div>
      </>}
    </div>
  );
}

function MyActivity({ quote }: Props) {
  const [panel, setPanel] = useState("");
  const item = holdings[quote.id];
  const open = panel === "activity";
  const fees = panel === "funding";
  return (
    <section aria-label="My activity" className="depth-mine">
      <div className="depth-activity-toggle">
        <button aria-expanded={open} onClick={() => setPanel(open ? "" : "activity")}>
          My activity <ChevronDown size={13} />
        </button>
        {!open && (item ? (
          <span className="depth-summary">
            <span className="depth-paper">Paper</span> <span data-num>{item.position} · {item.value}</span> 1 open order
          </span>
        ) : <span className="depth-summary">No open positions or orders</span>)}
        {quote.form.startsWith("Perp") && (
          <button aria-expanded={fees} onClick={() => setPanel(fees ? "" : "funding")}>
            Funding <ChevronDown size={13} />
          </button>
        )}
      </div>
      {open && <Statement quote={quote} />}
      {fees && <Funding quote={quote} />}
    </section>
  );
}

function BookTabs({ quote }: Props) {
  const [tab, setTab] = useState("Order book");
  const book = snapshot(quote);
  const lastTab = isEvent(quote) ? "Source" : "Across venues";
  if (quote.tag === "Closed") return <Venues quote={quote} book={book} />;
  if (quote.tab === "stocks" && quote.form === "Spot & shares") return (
    <>
      <div className="depth-tabs">
        <span>Order book</span><span className="text-sm text-muted-foreground">Top of book only</span>
        <span className="depth-spread">{quote.source} · <time>15:59:59 ET</time></span>
      </div>
      <div className="depth-top">
        <span>Best bid <span data-num className="text-up-text">${numeric(quote.close - 0.01)}</span></span>
        <span>Best ask <span data-num className="text-down-text">${numeric(quote.close + 0.01)}</span></span>
        <span>Spread <span data-num className="text-foreground">$0.02</span></span>
      </div>
    </>
  );
  return (
    <>
      <div className="depth-tabs" role="group" aria-label="Trading data">
        {["Order book", "Latest trades", lastTab].map(name => (
          <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>
        ))}
        {tab === "Order book" && (
          <span className="depth-spread">Spread <span data-num className="text-foreground">{book.spread}</span></span>
        )}
      </div>
      {tab === "Order book" && <OrderBook quote={quote} book={book} />}
      {tab === "Latest trades" && <LatestTrades quote={quote} book={book} />}
      {tab === lastTab && <Venues quote={quote} book={book} />}
    </>
  );
}

export function Depth({ quote }: Props) {
  if (isAsia(quote) || quote.tab === "compute" || quote.tab === "indices") return null;
  return (
    <section key={quote.id} className="market-depth" aria-label="Market data">
      <BookTabs quote={quote} />
      <MyActivity quote={quote} />
    </section>
  );
}
