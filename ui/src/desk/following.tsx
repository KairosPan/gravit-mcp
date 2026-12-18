import { ArrowUpRight, ChevronDown, CircleAlert } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { dim, link, panel, pill } from "./ui";

const sources = [
  ["Benzinga", "Set NEWS_ALPACA_KEY_ID and NEWS_ALPACA_SECRET_KEY in .env.news"],
  ["Finnhub", "Set NEWS_FINNHUB_KEY in .env.news"],
  ["Nasdaq"], ["Cailian Press"], ["Futu"], ["Eastmoney"], ["Sina Finance"], ["Tonghuashun"],
];

type Follow = {
  name: string;
  type: string;
  terms: string;
  origin?: string;
  warning?: boolean;
  story?: [string, string];
};

const follows: Follow[] = [
  { name: "OpenAI", type: "Unlisted", terms: "OpenAI · 奥特曼 · Sam Altman · ChatGPT", story: ["12-10 09:14", "开发者大会公布新一轮 API 更新计划"] },
  { name: "腾讯控股", type: "HK", terms: "腾讯控股 · 腾讯 · TENCENT · 00700.HK · 0700.HK" },
  { name: "Sam Altman", type: "Person", terms: "Sam Altman · 奥特曼" },
  { name: "Nikkei 225", type: "Index", terms: "Nikkei 225 · 日经225" },
];

const tracked: Follow[] = [
  { name: "NVDA", type: "US", terms: "NVDA · NVIDIA · 英伟达", origin: "rules.yml", story: ["12-09 14:02", "英伟达更新数据中心产品路线图"] },
  { name: "CRWV", type: "US", terms: "CRWV · CoreWeave", origin: "rules.yml", warning: true },
  { name: "INTC", type: "US", terms: "INTC · Intel · 英特尔", origin: "rules.yml" },
  { name: "SPY", type: "US", terms: "SPY · State Street SPDR S&P 500 ETF Trust", origin: "holdings", warning: true },
  { name: "AAPL", type: "US", terms: "AAPL · Apple", origin: "levels", warning: true },
];

function Status({ active, label }: { active: boolean; label: string }) {
  return (
    <span className={dim + " inline-flex items-center gap-1.5"}>
      <span className={"size-[7px] rounded-full " + (active ? "bg-brand-ink" : "bg-input")} />{label}
    </span>
  );
}

export function SourceToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const off = sources.filter(([, reason]) => reason).length;
  return (
    <button className="ml-auto flex min-h-9 flex-wrap items-center gap-2 text-sm text-muted-foreground hover:text-foreground @lg:gap-3"
      onClick={onToggle} aria-expanded={open} aria-controls="desk-sources">
      News sources
      {open && <><Status active label={`${sources.length - off} active`} /><Status active={false} label={`${off} off`} /></>}
      <ChevronDown size={14} className={open ? "rotate-180" : ""} />
    </button>
  );
}

function Subject({ entry }: { entry: Follow }) {
  return (
    <>
      <h3 className="flex flex-wrap items-center gap-x-2 text-[16px]">
        {entry.name}<span className="text-caption text-muted-foreground">{entry.type}</span>
      </h3>
      <div className="order-last col-span-full min-w-0 @xl:order-none @xl:col-auto">
        <p className={dim}>
          {entry.terms.split(/(\d+(?:\.HK)?)/g).map((part, i) => i % 2
            ? <span key={i} data-num className="text-[12px]">{part}</span> : part)}
          {entry.warning && (
            <span className="ml-4 inline-flex items-center gap-1 text-caption"><CircleAlert size={13} />No Chinese name</span>
          )}
        </p>
        {entry.story && (
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2.5 text-sm">
            <time className="text-caption text-muted-foreground">{entry.story[0]} ET</time>
            <span lang="zh">{entry.story[1]}</span>
          </p>
        )}
      </div>
    </>
  );
}

const row = "grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-[11px] @xl:grid-cols-[180px_minmax(0,1fr)_auto]";
const group = panel + " divide-y divide-border px-3 @lg:px-[18px]";
const label = "mb-2.5 flex flex-wrap items-center justify-between gap-x-3 px-0.5 text-[17px]/6";

export function Following({ sourcesOpen }: { sourcesOpen: boolean }) {
  const { search } = useLocation();
  const [items, setItems] = useState(follows);
  const [confirm, setConfirm] = useState("");
  return (
    <div className="mt-[7px]">
      <div id="desk-sources" hidden={!sourcesOpen} className="mb-[18px] divide-y divide-border rounded-[14px] border border-border bg-muted px-4 py-[7px]">
        {sources.map(([name, reason]) => (
          <div key={name} className="grid min-h-[35px] grid-cols-[1fr_auto] items-center gap-x-3 py-1 text-sm @xl:grid-cols-[176px_105px_1fr]">
            <span>{name}</span>
            <Status active={!reason} label={reason ? "Off" : "Active"} />
            {reason && <span className="col-span-full text-caption text-muted-foreground [overflow-wrap:anywhere] @xl:col-auto">{reason}</span>}
          </div>
        ))}
      </div>
      <section>
        <div className={label}>
          <h2>Your follows</h2>
          <Link className={link + " inline-flex items-center gap-1"} to={{ pathname: "/messages", search }}>Add via Messages <ArrowUpRight size={13} /></Link>
        </div>
        <div className={group}>
          {items.length === 0 && <p className={dim + " py-4"}>No follows yet.</p>}
          {items.map((entry) => (
            <article key={entry.name} className={row + " min-h-14"}>
              <Subject entry={entry} />
              <button aria-label={`Stop following ${entry.name}`} className={pill + " min-w-[62px] text-muted-foreground disabled:invisible"}
                disabled={confirm === entry.name} onClick={() => setConfirm(entry.name)}>Stop</button>
              {confirm === entry.name && (
                <div className="order-last col-span-full mt-2.5 flex flex-wrap items-center gap-2 rounded-md bg-secondary px-3 py-2.5 text-sm">
                  <span className="mr-auto">Stop following {entry.name}?</span>
                  <button className={pill} onClick={() => setConfirm("")}>Keep</button>
                  <button className="rounded-full border border-down-border bg-down-soft px-3 py-1 text-[13px] text-down-text"
                    onClick={() => { setItems(items.filter(item => item !== entry)); setConfirm(""); }}>Stop</button>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>
      <section className="mt-[22px]">
        <div className={label}><h2>Tracked automatically</h2><span className={dim}>Read-only</span></div>
        <div className={group}>
          {tracked.map((entry) => (
            <article key={entry.name} className={row + " min-h-12"}>
              <Subject entry={entry} />
              <span className="rounded-[6px] bg-secondary px-2 py-[3px] text-caption text-muted-foreground">{entry.origin}</span>
            </article>
          ))}
          <div className={row + " min-h-12"}><span>Market-wide</span><Status active label="On" /></div>
        </div>
      </section>
    </div>
  );
}
