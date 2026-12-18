import { Check, ChevronDown, ChevronRight, History, ListChecks, Search, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { Decision } from "@/order-preview";

const history = [
  { title: "Stop-loss first, then size", when: "Fri" },
  { title: "INTC guidance read-through", when: "Thu" },
];

const groups = ["Waiting on you", "Running", "Done today"] as const;
type Task = {
  group: typeof groups[number];
  title: string;
  status: ReactNode;
  notes: ReactNode;
};

function tasksFor(decision: Decision): Task[] {
  return [
    {
      group: decision === "pending" ? "Waiting on you" : "Done today",
      title: "Buy a little NVDA",
      status: decision === "pending" ? "Needs your approval" : decision === "approved" ? "Approved" : "Declined",
      notes: (
        <>
          <p>Paper · Day limit order</p>
          <p><span data-num>2</span> NVDA at <span data-num>$120.00</span> · Est. cost <span data-num>$240.00</span></p>
        </>
      ),
    },
    {
      group: "Running",
      title: "Read the tape",
      status: <>Step <span data-num>2</span> · cn-market</>,
      notes: <><p>Check the opening range</p><p>Compare sector volume</p></>,
    },
    {
      group: "Done today",
      title: "Pre-open scan",
      status: <time>09:31</time>,
      notes: <p>Scan complete. No pending actions.</p>,
    },
  ];
}

function TaskCard({ task }: { task: Task }) {
  const done = task.group === "Done today";
  const waiting = task.group === "Waiting on you";
  const color = done ? "text-muted-foreground" : waiting ? "border border-brand-border/85 bg-brand-soft/85" : "border border-border";
  const row = done ? "min-h-8 gap-[7px] pr-3 pl-2 hover:bg-muted" : "min-h-[50px] gap-2.5 px-[11px] py-[7px] hover:bg-foreground/2";

  return (
    <details className={`group shrink-0 rounded-[10px] ${color}`}>
      <summary className={`flex cursor-pointer list-none items-center rounded-[9px] -outline-offset-2 [&::-webkit-details-marker]:hidden ${row}`}>
        {done ? <Check size={14} /> : <span className="size-[7px] shrink-0 rounded-full bg-brand-ink" />}
        <span className="min-w-0 flex-1">
          <span className={`block truncate leading-[19px] group-open:whitespace-normal group-open:[overflow-wrap:anywhere] ${done ? "text-[13px]" : ""}`}>
            {task.title}
          </span>
          {!done && <span className={`block text-caption ${waiting ? "text-brand-ink" : "text-muted-foreground"}`}>{task.status}</span>}
        </span>
        {done ? <span className="text-[11px]">{task.status}</span> :
          <ChevronDown size={14} className="text-muted-foreground opacity-75 group-open:rotate-180 group-hover:opacity-100" />}
      </summary>
      <div className="mr-3 mb-[11px] ml-7 space-y-1 border-t border-foreground/10 pt-2 text-[12px]/[18px] text-muted-foreground">
        {task.notes}
      </div>
    </details>
  );
}

const desktop = "(min-width: 1080px)";
const panel = "flex w-80 max-w-full shrink-0 flex-col border-l border-border bg-background p-4 pb-3 text-sm";

export function TaskRail({ decision }: { decision: Decision }) {
  const [wide, setWide] = useState(() => matchMedia(desktop).matches);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const matches = ({ title }: { title: string }) => title.toLowerCase().includes(term);
  const tasks = tasksFor(decision).filter(matches);
  const past = history.filter(matches);

  useEffect(() => {
    const media = matchMedia(desktop);
    function resize() {
      setWide(media.matches);
      setOpen(false);
    }
    function keydown(event: KeyboardEvent) {
      if (event.code !== "KeyK" || !event.altKey || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      if (search.current) search.current.focus();
      else setOpen(true);
    }
    media.addEventListener("change", resize);
    window.addEventListener("keydown", keydown);
    return () => {
      media.removeEventListener("change", resize);
      window.removeEventListener("keydown", keydown);
    };
  }, []);

  const content = (
    <>
      <div className="flex items-center gap-2">
        <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-border bg-muted px-2.5 text-[13px]/[18px] text-muted-foreground focus-within:border-ring">
          <Search size={15} />
          <input ref={search} type="search" id="search-conversations" aria-label="Search conversations" placeholder="Search conversations"
            aria-keyshortcuts="Meta+Alt+K Control+Alt+K" value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setExpanded(Boolean(event.target.value.trim()));
            }}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground" />
          {wide && !query && <kbd className="rounded-[5px] border border-border bg-background px-1 text-[11px]/4">⌥⌘K</kbd>}
        </label>
        {!wide && <Dialog.Close asChild><Button variant="ghost" size="icon-sm" aria-label="Close tasks"><X /></Button></Dialog.Close>}
      </div>
      <h2 className="mt-[19px] mb-[13px] text-body">Tasks under way</h2>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {groups.map((group) => {
          const items = tasks.filter((task) => task.group === group);
          if (!items.length) return null;
          return (
            <section key={group} className="mb-4 flex flex-col gap-2">
              <h3 className="text-caption text-muted-foreground">{group}</h3>
              {items.map((task) => <TaskCard key={task.title} task={task} />)}
            </section>
          );
        })}
        {!tasks.length && <p className="text-[13px] text-muted-foreground">No matching tasks.</p>}
      </div>
      <button className="mt-2 flex min-h-11 shrink-0 items-center gap-[9px] border-t border-border px-1 pt-1.5 text-muted-foreground hover:text-brand-ink"
        aria-expanded={expanded} aria-controls="recent-conversations" onClick={() => setExpanded(!expanded)}>
        <History size={16} />
        <span className="flex-1 text-left text-foreground">History</span>
        <span data-num className="text-caption">{term ? past.length : 56}</span>
        <ChevronRight size={14} className={expanded ? "-rotate-90" : ""} />
      </button>
      <section id="recent-conversations" aria-label="Recent conversations" hidden={!expanded}
        className="max-h-1/3 overflow-y-auto px-1 text-[13px]">
        {past.map(({ title, when }) => (
          <div key={title} className="flex items-center justify-between gap-2 py-1.5">
            <span className="truncate">{title}</span><span className="text-caption text-muted-foreground">{when}</span>
          </div>
        ))}
        {!past.length && <p className="text-muted-foreground">No matching conversations.</p>}
      </section>
    </>
  );

  if (wide) return <aside aria-label="Tasks" className={panel}>{content}</aside>;
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button variant="ghost" size="icon-sm" className="absolute top-3.5 right-4 sm:right-6" aria-label="Open tasks"><ListChecks /></Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-20 bg-overlay" />
        <Dialog.Content className={`${panel} fixed inset-y-0 right-0 z-30 shadow-lg`} aria-describedby={undefined}>
          <Dialog.Title className="sr-only">Tasks</Dialog.Title>
          {content}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
