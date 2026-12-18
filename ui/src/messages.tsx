import { useEffect, useRef } from "react";
import { Composer, type Draft } from "@/components/composer";
import { TaskRail } from "./messages/task-rail";
import { OrderPreview, type Decision } from "./order-preview";

const question = "NVDA is down hard on the SEC headline. If you see a level worth a starter position on paper, propose it.";
const bubble = "max-w-4/5 self-end rounded-lg bg-secondary px-4 py-2.5 [overflow-wrap:anywhere]";

export function Messages({ decision, decide, messages, onSend }: {
  decision: Decision;
  decide: (next: Decision) => void;
  messages: Draft[];
  onSend: (message: Draft) => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (messages.length && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages]);

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-[65px] shrink-0 items-center gap-3 border-b border-border px-4 sm:px-6">
          <h1 className="text-heading">gravit</h1>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-2 py-0.5 text-caption text-brand-ink">
            <span className="size-1.5 rounded-full bg-brand-ink" />Working
          </span>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6" ref={scroll}>
          <div className="mx-auto flex max-w-[840px] flex-col gap-5">
            <p className="text-center text-caption text-muted-foreground">Today <time>09:41</time></p>
            <p className={bubble}>{question}</p>
            <div className="flex flex-col gap-3">
              <p className="text-body-lg">
                I would not chase it at the open. A limit at{" "}
                <span data-num className="rounded-sm bg-secondary px-1.5 py-px text-[13px] text-brand-ink">$120.00</span>{" "}
                sits under the last close and keeps the size small. This is a paper order, and it waits for your call.
              </p>
              <OrderPreview decision={decision} decide={decide} />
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
        <footer className="px-4 pt-2 pb-4 sm:px-6">
          <div className="mx-auto flex max-w-[840px] flex-col gap-2">
            <Composer onSend={onSend} />
            <div className="flex flex-wrap gap-2 text-caption text-muted-foreground">
              <span className="rounded-full bg-secondary px-2 py-0.5"><span data-num>1</span> turn · <span data-num>2</span> steps · <span data-num>40</span> tok/s</span>
              <span className="rounded-full bg-secondary px-2 py-0.5"><span data-num>18.2k</span> tokens</span>
            </div>
          </div>
        </footer>
      </main>
      <TaskRail decision={decision} />
    </div>
  );
}
