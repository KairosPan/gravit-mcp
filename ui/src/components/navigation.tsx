import {
  ArrowLeftRight, ChartLine, Compass, MessageSquare, Monitor, SlidersHorizontal,
} from "lucide-react";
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

export function Navigation({ pending }: { pending: boolean }) {
  const { search } = useLocation();
  return (
    <nav aria-label="gravit" className="flex shrink-0 items-center gap-1 border-b border-border bg-muted p-2 md:w-[220px] md:flex-col md:items-stretch md:overflow-y-auto md:border-r md:border-b-0 md:px-3 md:py-4">
      <div className="mr-auto flex shrink-0 flex-col gap-0.5 pl-2 md:px-3 md:pt-1 md:pb-4">
        <Wordmark className="h-6 w-16 text-wordmark md:h-8 md:w-[86px]" />
        <span className="hidden text-caption text-muted-foreground md:block">Research workspace</span>
      </div>
      {destinations.map(({ label, path, Icon }) => (
        <NavLink key={path} to={{ pathname: path, search }} aria-label={label} title={label}
          className={item + interactive}>
          <Icon size={16} />
          <span className="hidden flex-1 sm:inline">{label}</span>
          {pending && path === "/messages" && (
            <span data-num className="hidden rounded-full bg-brand px-2 py-0.5 text-caption text-primary-foreground md:inline">1</span>
          )}
        </NavLink>
      ))}
      <div className="hidden flex-col gap-1 md:flex">
        <span className={item} aria-disabled="true"><ArrowLeftRight size={16} />Trade</span>
        <span className={item} aria-disabled="true"><Compass size={16} />Discover</span>
      </div>
      <div className="hidden min-h-6 flex-1 md:block" />
      <Popover.Root>
        <Popover.Trigger className={item + interactive} aria-label="Settings">
          <SlidersHorizontal size={16} /><span className="hidden md:inline">Settings</span>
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
      <div className="hidden h-[52px] shrink-0 items-center gap-2.5 rounded-md border border-border bg-card px-3 shadow-xs md:flex" aria-disabled="true">
        <span className="grid size-7 place-items-center rounded-full bg-secondary text-caption">K</span>
        <span className="flex flex-col leading-4">Account<span className="text-caption text-muted-foreground">Paper · Guard</span></span>
      </div>
    </nav>
  );
}
