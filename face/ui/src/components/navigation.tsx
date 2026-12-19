import {
  ArrowLeftRight, ChartLine, ChevronLeft, ChevronRight, Compass, MessageSquare, Monitor, SlidersHorizontal,
} from "lucide-react";
import { useState } from "react";
import { Popover } from "radix-ui";
import { Link, NavLink, useLocation } from "react-router-dom";
import { ThemePicker } from "@/theme";
import { Wordmark } from "./brand";

const destinations = [
  { label: "Messages", path: "/messages", Icon: MessageSquare },
  { label: "Desk", path: "/desk", Icon: Monitor },
  { label: "Markets", path: "/markets", Icon: ChartLine },
];

const item = "flex h-10 shrink-0 items-center gap-2.5 rounded-md px-3 text-muted-foreground";
const interactive = " hover:bg-accent hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:text-foreground";

function preferredRail() {
  try {
    return JSON.parse(localStorage.getItem("gravit-ui.prefs") || "{}")?.railCollapsed === true;
  } catch {
    return false;
  }
}

export function Navigation({ pending }: { pending: boolean }) {
  const { search } = useLocation();
  const [collapsed, setCollapsed] = useState(preferredRail);
  const Toggle = collapsed ? ChevronRight : ChevronLeft;
  function toggleRail() {
    setCollapsed(!collapsed);
    try {
      const prefs = JSON.parse(localStorage.getItem("gravit-ui.prefs") || "{}");
      localStorage.setItem("gravit-ui.prefs", JSON.stringify({ ...prefs, railCollapsed: !collapsed }));
    } catch {
      // The current session can still collapse the rail if storage is restricted.
    }
  }
  return (
    <nav aria-label="gravit" data-mini={collapsed} className="flex shrink-0 items-center gap-1 border-b border-border bg-muted p-2 md:w-[196px] md:data-[mini=true]:w-[68px] md:data-[mini=true]:[&_.rail-label]:hidden md:flex-col md:items-stretch md:overflow-y-auto md:border-r md:border-b-0 md:px-3 md:py-4">
      <div className={`mr-auto flex shrink-0 items-start pl-2 md:mr-0 md:h-16 md:pt-1 ${collapsed ? "md:justify-center md:pl-0" : "md:justify-between md:pl-3"}`}>
        <div className="rail-label flex flex-col gap-0.5">
          <Wordmark className="h-6 w-16 text-wordmark md:h-8 md:w-[86px]" />
          <span className="hidden text-caption text-muted-foreground md:block">Research workspace</span>
        </div>
        <button type="button" className="hidden size-8 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent md:flex"
          aria-expanded={!collapsed} aria-label={collapsed ? "Expand navigation" : "Collapse navigation"} onClick={toggleRail}>
          <Toggle size={15} />
        </button>
      </div>
      {destinations.map(({ label, path, Icon }) => (
        <NavLink key={path} to={{ pathname: path, search }} aria-label={label} title={label}
          className={item + interactive + " relative"}>
          <Icon size={16} />
          <span className="rail-label hidden flex-1 sm:inline">{label}</span>
          {pending && path === "/messages" && (
            <span data-num className={`hidden rounded-full bg-brand text-caption text-primary-foreground md:inline ${collapsed ? "absolute -top-0.5 right-0 px-1" : "px-2 py-0.5"}`}>1</span>
          )}
        </NavLink>
      ))}
      <div className="hidden flex-col gap-1 md:flex">
        <span className={item} aria-disabled="true" title="Trade"><ArrowLeftRight size={16} /><span className="rail-label">Trade</span></span>
        <span className={item} aria-disabled="true" title="Discover"><Compass size={16} /><span className="rail-label">Discover</span></span>
      </div>
      <div className="hidden min-h-6 flex-1 md:block" />
      <Popover.Root>
        <Popover.Trigger className={item + interactive} aria-label="Settings">
          <SlidersHorizontal size={16} /><span className="rail-label hidden md:inline">Settings</span>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content sideOffset={8} collisionPadding={12} align="start" aria-label="Settings"
            className="z-30 flex max-w-[calc(100vw-24px)] flex-col gap-3 rounded-lg border border-border bg-card p-4 shadow-md">
            <h2 className="text-subheading">Appearance</h2>
            <ThemePicker />
            <Link className="text-brand-ink hover:underline" to={{ pathname: "/kitchen-sink", search }}>Kitchen sink</Link>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <div title="Account" className={`hidden h-[52px] shrink-0 items-center gap-2.5 rounded-md border border-border bg-card shadow-xs md:flex ${collapsed ? "justify-center" : "px-3"}`} aria-disabled="true">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-secondary text-caption">K</span>
        <span className="rail-label flex flex-col leading-4">Account<span className="text-caption text-muted-foreground">Paper · Guard</span></span>
      </div>
    </nav>
  );
}
