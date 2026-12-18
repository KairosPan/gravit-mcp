import { ArrowUp, ChevronLeft, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useRef, useState } from "react";
import type { Draft } from "@/components/composer";
import { ThemeSwitch } from "@/theme";
import { Chart } from "./Chart";
import { AsiaStats, Depth } from "./Depth";
import { categories, type Quote } from "./fixtures";
import { cents, isAsia, numeric, previous, priceAt, sign, summarize, valuation } from "./model";
import { OptionChain } from "./OptionChain";
import { WatchButton, type Watch } from "./QuoteTable";
import "./detail.css";

function stats(q: Quote) {
  if (q.settle) {
    const month = q.history!.slice(0, 30);
    return [
      ["Previous settle", q.pct == null ? "—" : priceAt(q, previous(q))],
      ["30-day high", priceAt(q, Math.max(...month))], ["30-day low", priceAt(q, Math.min(...month))],
      ...(q.id === "cmp:h100" ? [["Current value", "$2.69 · Nov 22, 05:01 UTC"]] : []),
    ];
  }
  if (q.session) return ["Previous close", "Open", "High", "Low"].map((key, i) =>
    [key, priceAt(q, [previous(q), ...q.session!][i])]);
  return [];
}

const venuesByRegion: Record<string, string> = {
  "China A": "A-share · Tencent", "Hong Kong": "HKEX", "Korea": "KRX", "Taiwan": "TWSE",
};

function metadata(q: Quote) {
  if (q.tab === "macro") return [q.source, q.category, (q.tag ? "Closed " : "Closes ") + q.deadline];
  if (q.settle) return [q.kind, q.source, "Latest settle " + q.date + ", 2026"];
  if (q.tab === "indices") return ["Index", q.region, "Closed", "Dec 11, 2026", q.source];
  if (isAsia(q)) return [venuesByRegion[q.region!], "Closed", "Dec 11, 2026"];
  const label = q.tab === "fx" ? "FX perpetual" : q.tab === "preipo" ? "Pre-IPO perpetual" :
    q.tab === "commodities" ? "USD perpetual" : q.form.startsWith("Perp") ? q.symbol + " perpetual" :
    q.tab === "crypto" ? q.symbol + " / USD" : "Regular session";
  return [q.source, label, "Dec 11, 2026", "ET"];
}

function QuoteHeader({ quote: q }: { quote: Quote }) {
  const delta = q.close - previous(q);
  const macro = q.tab === "macro";
  const basis = q.settle ? "vs. previous settle" : q.tab === "indices" || isAsia(q) ? "vs. prev. close" : "24h";
  return (
    <>
      <div className="quote-values">
        {macro && <span className="text-muted-foreground">Yes</span>}
        <strong data-num>{q.price}</strong>{q.per && <span>{q.per}</span>}
        {q.pct != null && <span data-num className={q.pct >= 0 ? "text-up-text" : "text-down-text"}>
          {macro ? sign(q.pct) + cents(Math.abs(q.pct)) : <>
            {!q.per && !q.legs && sign(delta) + priceAt(q, Math.abs(delta)) + " "}
            {sign(q.pct)}{Math.abs(q.pct).toFixed(2)}%
          </>}
        </span>}
        <small>{q.pct == null ? "— " : ""}{basis}</small>
        {macro && <span className="quote-no-price">No <span data-num>{cents(q.no)}</span></span>}
      </div>
      {q.legs && <div className="quote-meta">Implied valuation <span data-num>{valuation(q.implied)}</span>
        {q.legs.length > 1 && " · Median of " + q.legs.length + " venues"}</div>}
      <div className="quote-meta">{metadata(q).join("   ·   ")}</div>
    </>
  );
}

function contract(q: Quote, venues?: string[]) {
  if (!q.legs) return q;
  const summary = summarize(q, venues?.length === 1 ? venues[0] : venues?.length === q.legs.length ? "All" : "Main") ?? q;
  const leg = summary.legs![0];
  return { ...summary, price: "$" + numeric(leg.quote), close: leg.quote };
}

type Props = Watch & {
  quote: Quote; venues?: string[]; back: () => void; onSend: (message: Draft) => void;
};

export function Detail({ quote, venues, back, onSend, ...watch }: Props) {
  const q = contract(quote, venues);
  const [range, setRange] = useState(q.settle || q.tab === "indices" ? "3M" : "1D");
  const [options, setOptions] = useState(false);
  const [draft, setDraft] = useState<string>();
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const macro = q.tab === "macro";
  const tickerFirst = !isAsia(q) && (q.tab === "crypto" || q.tab === "stocks");
  const name = tickerFirst ? q.symbol + (q.form.startsWith("Perp") ? "-PERP" : "") : q.name;
  const sub = macro || q.settle ? "" : tickerFirst ? q.name : q.form === "Perp" ? q.symbol + "-PERP" :
    isAsia(q) && q.local ? q.symbol + "   " + q.alias : q.symbol;
  const info = stats(q);
  const context = options ? "NVDA options" : [name, q.source, range].join(" · ");
  const question = options ? "What stands out in the NVDA option chain?" : macro ?
    `What moved the Yes price for “${q.name}” over ${range} on ${q.source}?` :
    `What drove ${name}’s price action over the ${range} period ending ${q.settle || q.tag ? q.date : "Dec 11"}, 2026?`;
  function ask(text: string) {
    setDraft(text);
    setCopied(false);
  }

  return (
    <main className="markets">
      <div className="market-detail">
        <div className="market-crumb">
          <button onClick={back}><ChevronLeft size={14} />Markets</button>
          <span>/</span>{options ? <button onClick={() => setOptions(false)}>NVDA</button> : categories[q.tab]}{isAsia(q) && " / " + q.region}
          <small>Sample data</small><ThemeSwitch />
        </div>
        <header>
          <div className="market-title" data-event={macro || undefined}>
            <div className="market-symbol">
              <h1>{options ? "NVDA options" : name}</h1>
              {!options && <>{sub && <span data-num={!tickerFirst || undefined}>{sub}</span>}
                <WatchButton {...watch} quote={q} /></>}
            </div>
            <div className="market-actions">
              {q.id === "NVDA" && !options && <button onClick={() => setOptions(true)}>Options</button>}
              <button onClick={() => ask(question)}>Ask gravit</button>
            </div>
          </div>
          {options ? <>
            <div className="quote-values"><strong data-num>{q.price}</strong></div>
            <div className="quote-meta">Nasdaq · Last trade <time>Dec 11, 2026 · 16:00 ET</time></div>
          </> : <QuoteHeader quote={q} />}
        </header>
        {options ? <OptionChain /> : <>
          <AsiaStats quote={q} />
          {!!info.length && <dl className="quote-stats">
            {info.map(([key, value]) => <div key={key}><dt>{key}</dt><dd data-num>{value}</dd></div>)}
          </dl>}
          <Chart quote={q} range={range} change={setRange} ask={ask} />
          <Depth quote={q} />
        </>}
      </div>
      <Dialog.Root open={draft != null} onOpenChange={open => { if (!open) setDraft(undefined); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-20 bg-overlay" />
          <Dialog.Content className="fixed top-1/2 left-1/2 z-30 max-h-[90dvh] w-[420px] max-w-[calc(100%-32px)] -translate-1/2 overflow-y-auto rounded-lg border border-border bg-card p-4 shadow-lg">
            <div className="mb-3 flex items-center justify-between gap-2">
              <Dialog.Title className="text-heading">Ask gravit</Dialog.Title>
              <Dialog.Close aria-label="Close" className="grid size-8 place-items-center"><X size={16} /></Dialog.Close>
            </div>
            <Dialog.Description className="text-sm text-brand-ink">{context}</Dialog.Description>
            <textarea ref={field} className="my-3 min-h-32 w-full resize-y rounded-md border border-border p-3 text-base"
              aria-label="Question" value={draft ?? ""} onChange={e => { setDraft(e.target.value); setCopied(false); }} />
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="mr-auto text-muted-foreground">Offline draft</span>
              <button type="button" disabled={!draft?.trim()} className="rounded-md bg-secondary px-3 py-2"
                onClick={async () => {
                  try { await navigator.clipboard.writeText(draft ?? ""); setCopied(true); }
                  catch { field.current?.select(); }
                }}>{copied ? "Copied" : "Copy draft"}</button>
              <button type="button" disabled={!draft?.trim()} className="flex items-center gap-1 rounded-md bg-brand px-3 py-2 text-primary-foreground"
                onClick={() => onSend({ text: draft!.trim(), context })}>Messages <ArrowUp size={14} /></button>
            </div>
            <details className="mt-4 text-sm text-muted-foreground">
              <summary className="cursor-pointer">Related conversations</summary>
              <div className="mt-2 flex justify-between">{name} · weekly moves <time>14:25</time></div>
              <div className="mt-2 flex justify-between">{name} · outlook <time>Dec 9</time></div>
            </details>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </main>
  );
}
