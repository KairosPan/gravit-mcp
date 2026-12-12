import { Search } from "lucide-react";
import { useState } from "react";

type Quote = {
  symbol: string;
  name: string;
  price: string;
  percent: number;
  change: string;
  source: string;
  region: string;
  form: string;
};

// The fixture order is the “Most traded” order. Preserve the board's reported rounding.
function stock(symbol: string, name: string, price: string, percent: number, change: string, source = "Nasdaq", region = "US"): Quote {
  return { symbol, name: `${name} · ${region} stocks`, price, percent, change, source, region, form: "Spot & shares" };
}

const stocks = [
  stock("NVDA", "Nvidia", "$127.53", 1.56, "1.96"),
  stock("AAPL", "Apple", "$338.65", -0.81, "2.78"),
  stock("MSFT", "Microsoft", "$439.91", -0.38, "1.69"),
  stock("AMZN", "Amazon", "$252.39", 1, "2.50"),
  stock("GOOGL", "Alphabet", "$268.85", -1.15, "3.13"),
  stock("META", "Meta", "$687.34", 5.85, "38.00"),
  stock("TSLA", "Tesla", "$349.17", 0.37, "1.30"),
  stock("AVGO", "Broadcom", "$350.80", 8.72, "28.14"),
  stock("DIS", "Disney", "$115.20", 1.05, "1.20", "NYSE"),
  stock("SHOP", "Shopify", "C$150.50", -1.15, "1.75", "Toronto", "Canada"),
  { ...stock("NVDA-PERP", "Nvidia", "$128.00", 1.41, "1.78", "trade.xyz"), form: "Perpetuals" },
];

const crypto = [
  { symbol: "BTC", name: "Bitcoin", price: "$88,120.00", percent: 1.29, change: "1,120.00", source: "Coinbase", region: "Global", form: "Spot & shares" },
  { symbol: "ETH", name: "Ether", price: "$2,870.50", percent: -2.03, change: "59.50", source: "Coinbase", region: "Global", form: "Spot & shares" },
];

const categories: Record<string, Quote[]> = {
  Watchlist: [stocks[0], stocks[5], crypto[0]],
  Crypto: crypto,
  Stocks: stocks,
  Indices: [
    { symbol: "SPX", name: "S&P 500", price: "$6,492.31", percent: 0.5, change: "32.30", source: "Cboe", region: "US", form: "Index" },
  ],
  Commodities: [
    { symbol: "GC", name: "Gold · troy ounce", price: "$3,865.90", percent: -0.27, change: "10.50", source: "COMEX", region: "Global", form: "Futures" },
  ],
  Compute: [
    { symbol: "H100", name: "GPU · hourly rate", price: "$2.80", percent: 3.7, change: "0.10", source: "Cloud", region: "US", form: "Hourly" },
  ],
  FX: [
    { symbol: "EUR/USD", name: "Euro / US dollar", price: "$1.1025", percent: -0.23, change: "0.0025", source: "OTC", region: "Global", form: "Spot" },
  ],
  "Pre-IPO": [
    { symbol: "ORBIT", name: "Orbit Aerospace", price: "$215.00", percent: 2.38, change: "5.00", source: "Secondary", region: "US", form: "Shares" },
  ],
  "Macro & events": [
    { symbol: "FED", name: "Rate cut · next meeting", price: "$0.58", percent: -3.33, change: "0.02", source: "Kalshi", region: "US", form: "Event" },
  ],
};

const filterLabels = { region: "Region", form: "Form", source: "Source" };
type Filter = keyof typeof filterLabels;
const defaultFilters = { region: "US", form: "Spot & shares", source: "Nasdaq" };
const all = { region: "", form: "", source: "" };

function MarketRow({ quote }: { quote: Quote }) {
  const up = quote.percent > 0;
  return (
    <tr className="hover:bg-muted">
      <th scope="row" className="text-left">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-caption">
            {quote.symbol[0]}
          </span>
          <span className="flex flex-col">
            <span className="text-[1.0625rem] leading-[1.375rem]">{quote.symbol}</span>
            <span className="text-caption text-muted-foreground">{quote.name}</span>
          </span>
        </div>
      </th>
      <td data-num className="text-[13px]">{quote.price}</td>
      <td>
        <span data-num className={`inline-flex items-center rounded-full px-2 py-0.5 text-[13px] leading-4 ${up ? "bg-up-soft text-up-text" : "bg-down-soft text-down-text"}`}>
          <span className="sr-only">{up ? "Up" : "Down"}</span>
          <span aria-hidden="true">{up ? "▲" : "▼"}&nbsp;</span>{Math.abs(quote.percent).toFixed(2)}%
        </span>
      </td>
      <td data-num className={`text-[13px] ${up ? "text-up-text" : "text-down-text"}`}>
        {up ? "+" : "−"}{quote.change}
      </td>
      <td><span className="text-caption text-muted-foreground">{quote.source} · close</span></td>
    </tr>
  );
}

export function Markets() {
  const [category, setCategory] = useState("Stocks");
  const [filters, setFilters] = useState(defaultFilters);
  const [sort, setSort] = useState("Most traded");
  const [query, setQuery] = useState("");
  const quotes = categories[category];
  const filterKeys = Object.keys(filterLabels) as Filter[];
  const search = query.trim().toLowerCase();
  const rows = quotes.filter((quote) =>
    filterKeys.every((key) => !filters[key] || quote[key] === filters[key]) &&
    `${quote.symbol} ${quote.name}`.toLowerCase().includes(search),
  );
  if (sort === "Biggest moves") rows.sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent));

  function selectCategory(next: string) {
    setCategory(next);
    setFilters(next === "Stocks" ? defaultFilters : all);
    setQuery("");
  }

  function selectFilter(key: Filter, value: string) {
    // Changing a broader filter releases the narrower filters, e.g. Canada clears Nasdaq.
    if (key === "region") setFilters({ ...all, region: value });
    if (key === "form") setFilters({ ...filters, form: value, source: "" });
    if (key === "source") setFilters({ ...filters, source: value });
  }

  return (
    <main className="relative min-w-0 flex-1 overflow-y-auto px-4 pt-5 pb-24 md:px-8">
      <div className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center gap-4">
          <h1 className="flex-1 text-title">Markets</h1>
          <label className="flex h-10 w-full max-w-full items-center gap-2 rounded-md border border-input bg-secondary px-3 text-muted-foreground focus-within:ring-2 focus-within:ring-ring sm:w-80">
            <Search className="size-4 shrink-0" aria-hidden="true" />
            <input
              type="search" aria-label="Search markets" placeholder="Search markets"
              className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
              value={query} onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </header>
        <div role="group" aria-label="Market categories" className="flex gap-6 overflow-x-auto border-b border-border">
          {Object.keys(categories).map((name) => (
            <button
              key={name} type="button" aria-label={name} aria-pressed={name === category}
              className="border-b-2 border-transparent py-2.5 whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:-outline-offset-2 aria-pressed:border-brand-ink aria-pressed:text-foreground"
              onClick={() => selectCategory(name)}
            >
              {name === "Watchlist" ? "★" : name}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {filterKeys.map((key, index) => {
            const options = quotes.filter((quote) =>
              filterKeys.slice(0, index).every((parent) => !filters[parent] || filters[parent] === quote[parent]),
            );
            const label = (value: string) => key === "source" && value === "Nasdaq" ? "Main · Nasdaq" : value || "All";
            return (
              <label key={key} className="relative inline-flex min-h-9 items-center gap-1.5 rounded-full border border-input bg-background px-3 text-sm shadow-xs hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
                <span className="text-muted-foreground">{filterLabels[key]}</span>
                <span aria-hidden="true">{label(filters[key])}</span>
                <select
                  aria-label={filterLabels[key]} value={filters[key]}
                  className="absolute inset-0 size-full cursor-pointer rounded-full opacity-0"
                  onChange={(event) => selectFilter(key, event.target.value)}
                >
                  <option value="">All</option>
                  {[...new Set(options.map((quote) => quote[key]))].map((value) => (
                    <option key={value} value={value}>{label(value)}</option>
                  ))}
                </select>
              </label>
            );
          })}
          <div role="group" aria-label="Sort markets" className="flex gap-1 rounded-full bg-secondary p-1 sm:ml-auto">
            {["Most traded", "Biggest moves"].map((name) => (
              <button
                key={name} type="button" aria-pressed={name === sort} onClick={() => setSort(name)}
                className="min-h-8 rounded-full px-3.5 text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
              >
                {name}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto rounded-lg border border-border bg-card shadow-xs">
          <table aria-label={category} className="w-full min-w-[640px] border-separate border-spacing-0 text-right whitespace-nowrap [&_td]:px-5 [&_td]:py-3 [&_th]:px-5 [&_th]:py-3 [&_tr:not(:last-child)>*]:border-b [&_tr>*]:border-border">
            <thead>
              <tr className="text-muted-foreground [&>th]:border-b">
                <th scope="col" className="w-[40%] text-left"><span className="text-caption">Market</span></th>
                <th scope="col" className="w-[17%]"><span className="text-caption">Price</span></th>
                <th scope="col" className="w-[15%]"><span className="text-caption">Change</span></th>
                <th scope="col" className="w-[12%]"><span className="text-caption">Change, $</span></th>
                <th scope="col" className="w-[16%]"><span className="text-caption">Source</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((quote) => <MarketRow key={quote.symbol} quote={quote} />)}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-left text-muted-foreground">
                    No matching markets.{" "}
                    <button type="button" className="text-brand-ink underline" onClick={() => { setFilters(all); setQuery(""); }}>
                      Clear filters and search
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-caption text-muted-foreground">Closing prices of Fri Dec <span data-num>11</span> · Sample data</p>
      </div>
    </main>
  );
}
