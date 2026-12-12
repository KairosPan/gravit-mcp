import { Check, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GravitIcon } from "@/components/brand";
import { Composer, type Draft } from "@/components/composer";
import { Button } from "@/components/ui/button";
import { OrderPreview, type Decision } from "./order-preview";

const history = [
  { title: "Stop-loss first, then size", when: "Fri" },
  { title: "INTC guidance read-through", when: "Thu" },
];

function Details({ decision, close }: { decision: Decision; close: () => void }) {
  const [query, setQuery] = useState("");
  const matches = (title: string) => title.toLowerCase().includes(query.trim().toLowerCase());
  const waiting = decision === "pending";
  const tasks = [
    {
      title: "Buy a little NVDA",
      section: waiting ? "Waiting on you" : "Done today",
      detail: waiting ? "Needs your approval" : decision === "approved" ? "Approved" : "Declined",
    },
    { title: "Read the tape", section: "Running", detail: <>Step <span data-num>2</span> · cn-market</> },
    { title: "Pre-open scan", section: "Done today", detail: null },
  ].filter(({ title }) => matches(title));
  const past = history.filter(({ title }) => matches(title));

  return (
    <aside id="details" aria-label="Search, tasks and history"
      className="flex w-[300px] max-w-full shrink-0 flex-col gap-5 overflow-y-auto border-l border-border bg-background p-4 max-[1079px]:absolute max-[1079px]:inset-y-0 max-[1079px]:right-0 max-[1079px]:z-20 max-[1079px]:shadow-lg">
      <div className="flex items-center gap-2">
        <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-secondary px-3 text-muted-foreground focus-within:border-ring">
          <Search className="size-4 shrink-0" />
          <input type="search" id="search-conversations" aria-label="Search conversations" placeholder="Search conversations"
            value={query} onChange={(event) => setQuery(event.target.value)}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground" />
          {!query && <kbd className="rounded-[6px] border border-border bg-background px-1.5 text-[11px] max-[1079px]:hidden">⌃⌥K</kbd>}
        </label>
        <Button className="min-[1080px]:hidden" variant="ghost" size="icon-sm" aria-label="Close details" onClick={close}><X /></Button>
      </div>
      <section className="flex flex-col gap-2.5">
        <h2 className="text-[17px]/6">Tasks under way</h2>
        {["Waiting on you", "Running", "Done today"].map((section) => {
          const items = tasks.filter((task) => task.section === section);
          if (!items.length) return null;
          const urgent = section === "Waiting on you";
          return (
            <div key={section} className="flex flex-col gap-2.5">
              <h3 className="text-caption text-muted-foreground">{section}</h3>
              {items.map(({ title, detail }) => (
                <div key={title} className={`flex items-center gap-2.5 rounded-md border px-3 py-2.5 ${urgent ? "border-warn-border bg-warn-soft" : "border-border"}`}>
                  {section === "Done today" ? <Check size={16} className="text-muted-foreground" /> :
                    <span className={`size-2 shrink-0 rounded-full ${urgent ? "bg-warn-text" : "bg-brand-ink"}`} />}
                  <div className={section === "Done today" ? "text-muted-foreground" : ""}>
                    {title}
                    {detail && <p className={`text-caption ${urgent ? "text-warn-text" : "text-muted-foreground"}`}>{detail}</p>}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
        {!tasks.length && <p className="text-muted-foreground">No matching tasks.</p>}
      </section>
      <section className="mt-auto flex flex-col gap-1 border-t border-border pt-3">
        <h2 className="flex items-center justify-between text-[17px]/6">
          History<span data-num className="text-caption text-muted-foreground">{query ? past.length : 56}</span>
        </h2>
        {past.map(({ title, when }) => (
          <div key={title} className="flex items-center justify-between gap-2 py-2">
            <span className="truncate">{title}</span><span className="text-caption text-muted-foreground">{when}</span>
          </div>
        ))}
        {!past.length && <p className="text-muted-foreground">No matching conversations.</p>}
      </section>
    </aside>
  );
}

const question = "NVDA is down hard on the SEC headline. If you see a level worth a starter position on paper, propose it.";
const bubble = "max-w-4/5 self-end rounded-lg bg-secondary px-4 py-2.5 [overflow-wrap:anywhere]";

export function Messages({ decision, decide, messages, onSend }: {
  decision: Decision;
  decide: (next: Decision) => void;
  messages: Draft[];
  onSend: (message: Draft) => void;
}) {
  const [details, setDetails] = useState(() => matchMedia("(min-width: 1080px)").matches);
  const scroll = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  function close() {
    setDetails(false);
    toggle.current?.focus();
  }

  useEffect(() => {
    const wide = matchMedia("(min-width: 1080px)");
    const resize = () => setDetails(wide.matches);
    function keydown(event: KeyboardEvent) {
      if (event.key === "Escape" && details && !wide.matches) close();
      if (event.code === "KeyK" && event.altKey && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        setDetails(true);
        requestAnimationFrame(() => document.getElementById("search-conversations")?.focus());
      }
    }
    wide.addEventListener("change", resize);
    window.addEventListener("keydown", keydown);
    return () => {
      wide.removeEventListener("change", resize);
      window.removeEventListener("keydown", keydown);
    };
  }, [details]);

  useEffect(() => {
    if (messages.length && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages]);

  return (
    <>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-border px-4 py-3.5 sm:px-6">
          <h1 className="text-heading">gravit</h1>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-2 py-0.5 text-caption text-brand-ink">
            <span className="size-1.5 rounded-full bg-brand-ink" />Working
          </span>
          <Button size="sm" variant="outline" ref={toggle} className="ml-auto" aria-expanded={details}
            aria-controls={details ? "details" : undefined} onClick={() => setDetails(!details)}>Details</Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto" ref={scroll}>
          <div className="mx-auto flex max-w-[760px] flex-col gap-5 p-4 sm:p-6">
            <p className="text-center text-caption text-muted-foreground">Today <time>09:41</time></p>
            <p className={bubble}>{question}</p>
            <div className="flex items-start gap-3">
              <GravitIcon className="size-7 shrink-0" />
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <p className="text-body-lg">
                  I would not chase it at the open. A limit at{" "}
                  <span data-num className="rounded-sm bg-secondary px-1.5 py-px text-[13px] text-brand-ink">$120.00</span>{" "}
                  sits under the last close and keeps the size small. This is a paper order, and it waits for your call.
                </p>
                <OrderPreview decision={decision} decide={decide} />
              </div>
            </div>
            {messages.map(({ text, context, attachment }, index) => (
              <div key={index} className={bubble}>
                {context && <p className="text-caption text-brand-ink">{context}</p>}
                {attachment && <p className="text-caption text-muted-foreground">{attachment}</p>}
                {text}
              </div>
            ))}
          </div>
        </div>
        <footer className="mx-auto flex w-full max-w-[760px] flex-col gap-2 px-4 pt-2 pb-4 sm:px-6">
          <Composer onSend={onSend} />
          <div className="flex flex-wrap gap-2 text-caption text-muted-foreground">
            <span className="rounded-full bg-secondary px-2 py-0.5"><span data-num>1</span> turn · <span data-num>2</span> steps · <span data-num>40</span> tok/s</span>
            <span className="rounded-full bg-secondary px-2 py-0.5"><span data-num>18.2k</span> tokens</span>
          </div>
        </footer>
      </main>
      {details && (
        <>
          <button aria-label="Dismiss details" tabIndex={-1} onClick={close} className="absolute inset-0 z-10 bg-overlay min-[1080px]:hidden" />
          <Details decision={decision} close={close} />
        </>
      )}
    </>
  );
}
