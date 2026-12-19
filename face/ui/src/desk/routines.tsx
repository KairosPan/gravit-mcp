import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { dim, link, panel, pill, type DeskProps } from "./ui";

const initial = [
  {
    name: "Idea screening", active: true, next: "10:30",
    schedule: <>Trading days, every <span data-num>30</span> min, <time>08:30–16:00</time> ET · <span data-num>16</span> runs a day</>,
    instruction: "Review quotes and headlines for unusual moves in the watchlist. Summarize the findings in the Feed.",
    runs: [
      ["09:30", "Succeeded", "Two watchlist updates in the morning report."],
      ["09:00", "Failed", "Timed out after 10 min."],
      ["08:30", "Succeeded", "No unusual moves on the watchlist."],
    ],
  },
  {
    name: "Close recap", active: false, next: "16:10",
    schedule: <>Trading days at <time>16:10</time> ET · <span data-num>1</span> run a day</>,
    instruction: "Recap the day’s biggest watchlist moves and summarize the closing prices in the Feed.",
    runs: [],
  },
];

export function Routines({ onAsk, showFeed }: DeskProps & { showFeed: () => void }) {
  const { search } = useLocation();
  const [routines, setRoutines] = useState(initial);
  const [open, setOpen] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [tested, setTested] = useState("");
  const [session, setSession] = useState("");
  return (
    <div className="text-[13px] [&_[data-num]]:text-[12px] [&_time]:text-[12px]">
      <div className="mt-[3px] mb-[17px] flex flex-wrap items-center gap-x-3 text-[13px]/5 text-muted-foreground">
        Tokens today
        <span className="h-[5px] w-20 overflow-hidden rounded-full bg-accent @sm:w-[100px]">
          <span className="block h-full w-1/4 rounded-full bg-brand-ink" />
        </span>
        <span data-num><span className="text-foreground">2,500,000</span> / 10,000,000</span>
      </div>
      <div className="grid gap-2.5">
        {routines.map((r) => (
          <article key={r.name} className={panel + " px-3 @lg:pr-5 @lg:pl-4"}>
            <div className="flex flex-wrap items-center gap-x-3 pb-3 @lg:flex-nowrap @lg:gap-x-[22px] @lg:pb-0">
              <button aria-expanded={open === r.name} onClick={() => {
                setOpen(open === r.name ? "" : r.name);
                setDeleting(false);
                setSession("");
                setTested("");
              }} className="flex min-h-[74px] basis-full items-center gap-3 py-3 text-left @lg:flex-1">
                <ChevronRight size={16} className={"shrink-0 text-muted-foreground " + (open === r.name ? "rotate-90" : "")} />
                <span className="grid gap-[3px]">
                  <span className="text-[16px]/[22px]">{r.name}</span>
                  <span className="text-[13px]/[18px] text-muted-foreground">{r.schedule}</span>
                </span>
              </button>
              <span className="ml-auto text-muted-foreground">{r.active ? <>Next　<time className="text-foreground">{r.next} ET</time></> : "Paused"}</span>
              <button role="switch" aria-checked={r.active} aria-label={r.name}
                onClick={() => setRoutines(routines.map(item => item === r ? { ...r, active: !r.active } : item))}
                className="flex h-[22px] w-[38px] shrink-0 rounded-full bg-input p-[3px] aria-checked:justify-end aria-checked:bg-brand">
                <span className={"size-4 rounded-full shadow-sm " + (r.active ? "bg-primary-foreground" : "bg-background")} />
              </button>
            </div>
            {open === r.name && (
              <div className="border-t border-border pt-[15px] pb-[17px] @lg:ml-7">
                <h3 className={dim}>Instruction</h3>
                <p className="mt-1 mb-4 text-body">{r.instruction}</p>
                <h3 className={dim}>Run history · ET</h3>
                {!r.runs.length && <p>No runs yet</p>}
                {r.runs.map(([time, status, note]) => (
                  <div key={time} className="mt-1 border-b border-border py-1.5 last-of-type:border-b-0">
                    <div className="grid grid-cols-[55px_1fr_auto] items-center gap-2 @xl:grid-cols-[63px_112px_1fr_auto]">
                      <time>{time}</time>
                      <span className={"justify-self-start rounded-[6px] px-2 py-0.5 text-caption " + (status === "Failed" ? "bg-down-soft text-down-text" : "bg-brand-soft text-brand-ink")}>{status}</span>
                      <span className="order-last col-span-full text-sm @xl:order-none @xl:col-auto">{note}</span>
                      <button className={link} aria-expanded={session === time} onClick={() => setSession(session === time ? "" : time)}>
                        {session === time ? "Close session" : "Open its session ↗"}
                      </button>
                    </div>
                    {session === time && <p className="mt-2 rounded-md bg-muted p-3">Sample run · {r.name} · {time} ET<br />{r.instruction}<br />{note}</p>}
                  </div>
                ))}
                {tested === r.name && <p role="status" className="mt-2 bg-muted p-2">Test preview · {r.runs[0]?.[2] ?? "No closing data in this sample."}</p>}
                <div className="mt-3 flex flex-wrap items-center gap-2.5">
                  {deleting ? (
                    <>
                      <span className="mr-auto">Delete {r.name}?</span>
                      <button className={pill} onClick={() => setDeleting(false)}>Keep</button>
                      <button className={pill + " text-down-text"} onClick={() => setRoutines(routines.filter(item => item !== r))}>Delete</button>
                    </>
                  ) : (
                    <>
                      <button className={pill} onClick={() => setTested(r.name)}>Test</button>
                      <button className={pill} onClick={() => onAsk(`Edit routine · ${r.name}`)}>Edit with gravit</button>
                      <button className="ml-auto py-1 text-down-text" onClick={() => setDeleting(true)}>Delete</button>
                    </>
                  )}
                </div>
              </div>
            )}
          </article>
        ))}
        <article className="flex min-h-[58px] flex-wrap items-center gap-x-4 rounded-[14px] border border-border bg-muted px-3 py-2 @lg:pr-5 @lg:pl-11">
          <span className="mr-auto text-[16px]">pre-close</span>
          <span className="text-muted-foreground">Next <time>15:30</time> ET</span>
          <span className="rounded-[6px] bg-secondary px-2 py-0.5 text-caption text-muted-foreground">Terminal</span>
        </article>
      </div>
      <p className={dim + " mt-[18px]"}>
        Create routines in <Link className={link} to={{ pathname: "/messages", search }}>Messages</Link>. Reports appear in the <button className={link} onClick={showFeed}>Feed</button>.
      </p>
    </div>
  );
}
