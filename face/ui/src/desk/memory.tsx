import { ArrowRight } from "lucide-react";
import { useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { dim, link, panel, pill } from "./ui";

const strategies = [
  {
    id: "lunhui-s01-repair", name: "S01 主线核心分歧修复", status: "Researching", day: 10,
    conclusion: "板块核心股率先反弹，跟随上涨的个股仍少。", next: "补齐分时数据，核对次日的板块表现。",
    metrics: { 样本: 24, 待复核: 4 }, decisions: 8, measured: 5,
  },
  {
    id: "lunhui-s02-rotation", name: "S02 板块轮动确认", status: "Paper", day: 9,
    conclusion: "新板块的成交量增加，涨幅集中在少数个股。", next: "对比三个交易日内上涨个股的占比。",
    metrics: { 样本: 32, 待复核: 6 }, decisions: 12, measured: 9,
  },
  {
    id: "earnings-drift", name: "财报后价格延续性", status: "Researching", day: 8,
    conclusion: "盘前和盘后发布的财报，次日价格反应不同。", next: "按公告发布时间分组，重新计算样本中位数。",
    metrics: { 公告: 46, 分组: 2 }, decisions: 6, measured: 4,
  },
  {
    id: "opening-range", name: "开盘区间与全天波动", status: "Idea", day: 7,
    conclusion: "开盘半小时的振幅，可能与全天波动范围有关。", next: "先核对交易日历，单列提前收市的日期。",
    metrics: {}, decisions: 0, measured: 0,
  },
];

const card = panel + " flex min-w-0 flex-col gap-2.5 px-3 py-4 [overflow-wrap:anywhere] @lg:px-[18px]";
const row = "flex flex-wrap items-center gap-2";
const inset = "grid gap-[5px] rounded-[10px] bg-muted px-3.5 py-3 dark:bg-secondary";
const chip = "rounded-[6px] px-2 py-0.5 text-[12px]/[17px] ";
const positive = chip + "bg-brand-soft text-brand-ink";
const neutral = chip + "bg-secondary text-muted-foreground";
const notice = chip + "bg-info-soft text-info-text";

function Strategies() {
  return (
    <div className="grid gap-3.5 @3xl:grid-cols-2">
      {strategies.map(s => (
        <article key={s.id} className={card}>
          <div className={row}>
            <h3 className="text-[17px]/6">{s.name}</h3>
            <span className={s.status === "Idea" ? neutral : s.status === "Paper" ? notice : positive}>{s.status}</span>
            <span className="ml-auto text-caption text-muted-foreground">Dec <span data-num>{s.day}</span></span>
          </div>
          <span data-num className="-mt-[7px] mb-0.5 text-[12px]/[18px] text-muted-foreground">{s.id}</span>
          <dl className="grid gap-x-2 gap-y-1 @xs:grid-cols-[74px_1fr] @xs:gap-y-2.5">
            <dt className={dim}>{s.status === "Idea" ? "Thesis" : "Conclusion"}</dt>
            <dd lang="zh" className="text-[15px]/[23px]">{s.conclusion}</dd>
            <dt className={dim}>Next</dt>
            <dd lang="zh" className="text-[15px]/[23px]">{s.next}</dd>
          </dl>
          <div className={row + " mt-auto min-h-6"}>
            {Object.entries(s.metrics).map(([key, value]) => (
              <span key={key} className="rounded-[6px] bg-muted px-[9px] py-0.5 text-[12px]/[18px] text-muted-foreground dark:bg-secondary">
                {key} <span data-num className="text-foreground">{value}</span>
              </span>
            ))}
          </div>
          <footer className={row + " border-t border-border pt-[11px]"}>
            <span className={dim + " [&_[data-num]]:text-caption [&_[data-num]]:text-foreground"}>
              {s.decisions ? <><span data-num>{s.decisions}</span> decisions · <span data-num>{s.measured}</span> measured</> : "No decisions under it yet"}
            </span>
            <button disabled title="Strategy records are unavailable in this preview" className="ml-auto inline-flex items-center gap-1 text-sm text-brand-ink">
              Open record <ArrowRight size={14} />
            </button>
          </footer>
        </article>
      ))}
    </div>
  );
}

// These actions change only the demo cards, never the operator's memory.
function Actions({ choices, onChoose }: { choices: string[]; onChoose: (action: string) => void }) {
  const [confirm, setConfirm] = useState("");
  return (
    <div className={row + " border-t border-border pt-3"}>
      {confirm ? (
        <>
          <span className={dim}>{confirm} in this preview?</span>
          <button className={pill} onClick={() => setConfirm("")}>Cancel</button>
          <button className={pill} onClick={() => { onChoose(confirm); setConfirm(""); }}>Confirm</button>
        </>
      ) : choices.map(action => (
        <button className={pill} key={action} onClick={() => setConfirm(action)}>{action}…</button>
      ))}
    </div>
  );
}

const lessons = [
  { id: "no-chasing", date: "Nov 14", text: "Do not chase a name up eight percent in five sessions", rule: "avoid buying or adding", status: "Armed" },
  { id: "trim-into-strength", date: "Nov 10", text: "Trim a third into a gap up", rule: "trim", status: "Changed since armed" },
];

function Lesson({ lesson }: { lesson: typeof lessons[number] }) {
  const [state, setState] = useState(lesson.status);
  const [more, setMore] = useState(false);
  const changed = state === "Changed since armed";
  return (
    <article className={card}>
      <div className={row + " gap-x-3"}>
        <h3 data-num className="text-caption">{lesson.id}</h3>
        <span className={changed ? notice : state === "Armed" ? positive : neutral}>{state}</span>
        <span className={dim + " ml-auto"}>armed {lesson.date}</span>
      </div>
      <p className={dim}>Caveat · {lesson.rule} · US</p>
      <p>“{lesson.text}”</p>
      {changed && <button aria-expanded={more} className={link + " self-start"} onClick={() => setMore(!more)}>{more ? "Hide change" : "See the change"}</button>}
      {changed && more && <p className={dim}>Previously armed · Trim a quarter into a gap up.</p>}
      <div className={row}>
        <span className={dim}>Fired 6 · followed 4 · overridden 1 · seen 6 · no decision 1</span>
        {lesson.id === "no-chasing" && <button className={pill} aria-expanded={more} onClick={() => setMore(!more)}>Cases</button>}
      </div>
      {lesson.id === "no-chasing" && (
        <div className={inset + " text-[13px]"}>
          {more && <p className="border-b border-border pb-2">NVDA · followed on Nov 14　 AMD · overridden on Nov 13</p>}
          <p className={dim}>Checks</p>
          <div className={row}><code>change_5d_pct &gt; 8</code><span className={positive}>computed</span>Change over five sessions, in percent.</div>
          <p className={dim}>The latest quote is compared with the daily close five full sessions before the last one.</p>
          <div className={row + " mt-1 border-t border-border pt-2"}>
            <code>sector == semis</code><span className={neutral}>not computed</span>The sector assigned by the owner.
          </div>
        </div>
      )}
      {(changed || state === "Armed") && (
        <Actions choices={changed ? ["Arm", "Retire", "Discard"] : ["Retire"]} onChoose={action => {
          setState(action === "Arm" ? "Armed" : action === "Retire" ? "Retired" : "Discarded");
          setMore(false);
        }} />
      )}
    </article>
  );
}

const decisions = [
  {
    symbol: "NVDA", id: "d-20261114-0a1b2c3d", date: "Nov 14", author: "owner · by gravit-face", action: "buy", status: "Open",
    note: "这次更新同时调整了营收预期和交付时间。", risk: "下一次财报再次推迟交付时间。",
    words: "单独记录这次财报，月末再复盘。", outcomes: ["after 5 sessions +3.20% (+1.10% against the benchmark)", "after 20 sessions -0.40%"],
  },
  {
    symbol: "AMD", id: "d-20261113-1b2c3d4e", date: "Nov 13", author: "agent · by gravit", action: "pass", status: "Reviewed",
    note: "公告没有披露新的交付数据。",
  },
  {
    symbol: "INTC", id: "d-20261112-9b1cf329", date: "Nov 12", author: "owner · by gravit-face", action: "pass", status: "Open",
    note: "先复核公告的原始数据。",
  },
];

function Decisions() {
  const [symbol, setSymbol] = useState("");
  const [older, setOlder] = useState(false);
  const [voided, setVoided] = useState<string[]>([]);
  const matching = decisions.filter(d => d.symbol.includes(symbol.trim().toUpperCase()));
  return (
    <div className="grid gap-3">
      <input type="search" aria-label="Symbol" placeholder="Symbol" value={symbol} onChange={e => setSymbol(e.target.value)}
        className="min-h-9 w-[240px] max-w-full rounded-[10px] border border-border bg-card px-3 text-sm" />
      {!matching.length && <p role="status">No matching decisions.</p>}
      {matching.slice(0, older ? matching.length : 2).map(d => (
        <section key={d.id} className="grid min-w-0 gap-3">
          <h3 className="text-[17px] text-brand-ink">{d.symbol}</h3>
          <article className={card}>
            <div className={row + " gap-x-3"}>
              <span className={dim}>{d.date}</span>
              <span className={dim}>{d.author}</span>
              <span>{d.action}</span>
              <span data-num className="text-caption text-muted-foreground">{d.id}</span>
              <span className={(voided.includes(d.id) ? neutral : positive) + " ml-auto"}>{voided.includes(d.id) ? "Voided" : d.status}</span>
            </div>
            <p lang="zh">“{d.note}”</p>
            {d.risk && <p className={dim}>Wrong if <span lang="zh">{d.risk}</span></p>}
            {d.words && <div><h4 className={dim}>In your words</h4><p lang="zh">“{d.words}”</p></div>}
            {d.outcomes && (
              <ul data-num className="grid gap-0.5 text-[12px]/[21px] text-muted-foreground">
                {d.outcomes.map(o => <li key={o}>{o}</li>)}
              </ul>
            )}
            {!voided.includes(d.id) && <Actions choices={["Void"]} onChoose={() => setVoided([...voided, d.id])} />}
          </article>
        </section>
      ))}
      {!older && matching.length > 2 && <button className={pill + " justify-self-start"} onClick={() => setOlder(true)}>Show older</button>}
    </div>
  );
}

function Proposal({ retire = false }: { retire?: boolean }) {
  const [action, setAction] = useState("");
  const [rule, setRule] = useState("Do not buy a gap up of six percent on the open");
  const pending = !action || action === "Edit";
  return (
    <article className={card}>
      <h3 className="text-body-lg">{retire ? "Retire" : "New lesson"} <span data-num className="text-caption">{retire ? "gap-fade" : "chase-gap"}</span></h3>
      <p className={dim}>Proposed by gravit on Nov 15</p>
      <p>“{retire ? "It has not fired in a year" : "Two gap-up buys on the open gave back their gain by noon"}”</p>
      {!retire && (
        <>
          <p className={dim}>Evidence · d-20261103-0a1b2c3d, d-20261105-1b2c3d4e</p>
          <div className={inset}>
            <p className={dim}>The card as it would be written</p>
            <p className={dim}>Red line · avoid buying · US</p>
            {action === "Edit" ? (
              <form className="grid gap-2" onSubmit={e => {
                e.preventDefault();
                const text = String(new FormData(e.currentTarget).get("rule")).trim();
                if (text) { setRule(text); setAction(""); }
              }}>
                <textarea required name="rule" aria-label="Lesson" className="rounded-md border border-input bg-card p-2" defaultValue={rule} />
                <div className={row}>
                  <button className={pill}>Save draft</button>
                  <button className={pill} type="button" onClick={() => setAction("")}>Cancel</button>
                </div>
              </form>
            ) : <p>“{rule}”</p>}
            <h4 className={dim}>Checks</h4>
            <p><code>change_1d_pct &gt;= 6</code></p>
            <p><code>session in open, pre</code></p>
            <h4 className={dim}>Definitions</h4>
            <p className={dim}><code>change_1d_pct</code> Change since the last close, in percent.</p>
            <p className={dim}><code>session</code> The part of the trading day the order is placed in.</p>
          </div>
        </>
      )}
      {!action && <Actions choices={retire ? ["Accept", "Reject"] : ["Accept", "Reject", "Edit"]} onChoose={setAction} />}
      {!pending && <p role="status" className={dim}>{action === "Accept" ? "Accepted" : "Rejected"} in this preview.</p>}
    </article>
  );
}

function Health() {
  const ledgers = { decisions: 12, recalls: 40, outcomes: 31, proposals: 3, owner: 5 };
  const facts = [
    ["price", "The last price, to two decimals, from the Market’s quote."],
    ["change_1d_pct", "The last price over the previous close, in percent."],
    ...[5, 20, 60].map(n => [`change_${n}d_pct`, `Change in percent from the close ${n} full sessions before the last full one to the latest quote.`]),
    ["held", "Whether the venue’s account holds the symbol."],
    ["unrealized_pct", "A long position’s last price relative to its entry price, in percent."],
  ];
  return (
    <div className="grid gap-3 [&_h3]:text-body-lg [&_[data-num]]:text-[12px]">
      <section className={card}><h3>Home</h3><span data-num>/demo/memory</span></section>
      <section className={card}>
        <h3>Ledgers</h3>
        <ul className="divide-y divide-border">
          {Object.entries(ledgers).map(([name, count]) => (
            <li className={row + " py-2 first:pt-0 last:pb-0"} key={name}>
              <span data-num className="w-[153px]">{name}.jsonl</span>
              <span data-num className="text-muted-foreground">{count} lines</span>
              <span className={positive + " ml-auto"}>sound</span>
            </li>
          ))}
        </ul>
      </section>
      <section className={card}>
        <h3>Price source</h3><span data-num>http://127.0.0.1:4821</span>
        <p className={dim}>Last asked Dec 10 10:43 · answered</p>
      </section>
      <section className={card}>
        <h3>The face’s facts</h3>
        <dl className="grid gap-[5px]">
          {facts.map(([name, meaning]) => (
            <div key={name} className="grid gap-x-4 @sm:grid-cols-[145px_1fr]">
              <dt data-num>{name}</dt><dd className={dim}>{meaning}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

export function Memory() {
  const [section, setSection] = useState("Strategies");
  return (
    <Tabs value={section} onValueChange={setSection} className="gap-4">
      <TabsList aria-label="Memory" variant="line"
        className="w-full justify-start gap-3 overflow-x-auto rounded-none border-b border-border p-0 group-data-[orientation=horizontal]/tabs:h-auto @sm:gap-7">
        {["Strategies", "Lessons", "Decisions", "Waiting", "Health"].map(label => (
          <TabsTrigger key={label} value={label}
            className="h-auto flex-none rounded-none border-0 border-b-2 px-0 pt-[5px] pb-2.5 text-[13px]/[22px] text-muted-foreground data-[state=active]:border-brand-ink data-[state=active]:bg-transparent data-[state=active]:text-brand-ink data-[state=active]:shadow-none @sm:text-[15px]">
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="Strategies"><Strategies /></TabsContent>
      <TabsContent value="Lessons" forceMount hidden={section !== "Lessons"}>
        <div className="grid gap-3">{lessons.map(lesson => <Lesson key={lesson.id} lesson={lesson} />)}</div>
      </TabsContent>
      <TabsContent value="Decisions" forceMount hidden={section !== "Decisions"}><Decisions /></TabsContent>
      <TabsContent value="Waiting" forceMount hidden={section !== "Waiting"}>
        <div className="grid gap-3">
          <Proposal /><Proposal retire />
          <section className={inset}>
            <h3 className="text-body-lg">Decisions past their horizon with no review</h3>
            <span data-num className="text-caption">d-20261112-9b1cf329</span>
          </section>
          <p className={dim}>One decision has no invalidation condition.</p>
        </div>
      </TabsContent>
      <TabsContent value="Health"><Health /></TabsContent>
    </Tabs>
  );
}
