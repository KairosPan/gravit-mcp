import { ArrowUp, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GravitIcon } from "./brand";
import { Button } from "./ui/button";

export type Draft = { text: string; context?: string; attachment?: string };

type ComposerProps = {
  context?: string;
  onSend: (message: Draft) => void;
};

export function Composer({ context, onSend }: ComposerProps) {
  const input = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [attachment, setAttachment] = useState("");
  const [text, setText] = useState("");
  useEffect(() => {
    if (context) input.current?.focus();
  }, [context]);

  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!text.trim() && !attachment) return;
      onSend({ text: text.trim(), context, attachment });
      setText("");
      setAttachment("");
      input.current?.focus();
    }}>
      {attachment && (
        <button type="button" className="mb-2 flex max-w-full items-center gap-2 rounded-md bg-secondary px-3 py-1 text-caption"
          onClick={() => setAttachment("")} aria-label={`Remove ${attachment}`}>
          <span className="truncate">{attachment}</span><X size={14} />
        </button>
      )}
      <div className={`flex items-center gap-2 border border-input bg-card focus-within:border-ring ${context ? "rounded-full p-1 pl-3.5" : "rounded-xl p-1.5 pl-2 shadow-xs"}`}>
        {!context && (
          <>
            <input hidden type="file" ref={file} onChange={(event) => {
              setAttachment(event.target.files?.[0]?.name ?? "");
              event.target.value = "";
            }} />
            <Button type="button" size="icon-lg" variant="ghost" className="text-muted-foreground" aria-label="Attach files" onClick={() => file.current?.click()}>
              <Paperclip />
            </Button>
          </>
        )}
        <input ref={input} aria-label="Tell gravit" placeholder="Tell gravit" value={text}
          onChange={(event) => setText(event.target.value)}
          className={`min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground ${context ? "h-10" : "h-11 text-body-lg"}`} />
        <Button type="submit" aria-label="Send" size={context ? "icon" : "icon-lg"}><ArrowUp /></Button>
      </div>
    </form>
  );
}

export function GravitBox({ context, setContext, onSend, page }: ComposerProps & {
  setContext: (context: string | undefined) => void;
  page: string;
}) {
  const launcher = useRef<HTMLButtonElement>(null);
  function close() {
    setContext(undefined);
    launcher.current?.focus();
  }
  return (
    <>
      {context && (
        <section aria-label="gravit" id="ask-gravit" onKeyDown={(event) => {
          if (event.key === "Escape") close();
        }} className="fixed right-6 bottom-24 z-10 flex max-h-[calc(100dvh-112px)] w-[360px] max-w-[calc(100%-48px)] flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-card p-4 shadow-md">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-body-lg">gravit</h2>
            <Button size="icon-sm" variant="secondary" aria-label="Close" onClick={close}><X /></Button>
          </div>
          <span className="self-start rounded-full bg-brand-soft px-2.5 py-1 text-caption text-brand-ink">{context}</span>
          <Composer onSend={onSend} context={context} />
        </section>
      )}
      <button ref={launcher} aria-label={context ? "Close gravit" : "Open gravit"}
        aria-expanded={!!context} aria-controls={context ? "ask-gravit" : undefined}
        onClick={() => context ? close() : setContext(page)}
        className="fixed right-6 bottom-6 z-10 size-14 rounded-[13px] shadow-md transition-transform hover:-translate-y-0.5">
        <GravitIcon aria-hidden="true" className="size-full" />
      </button>
    </>
  );
}
