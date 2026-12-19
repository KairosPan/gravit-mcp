import { useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Feed } from "./desk/feed";
import { Following, SourceToggle } from "./desk/following";
import { Memory } from "./desk/memory";
import { Routines } from "./desk/routines";
import type { DeskProps } from "./desk/ui";

export function Desk({ onAsk }: DeskProps) {
  const [view, setView] = useState("Feed");
  const [filter, setFilter] = useState("All");
  const [sources, setSources] = useState(false);

  return (
    <main className="@container min-w-0 flex-1 overflow-y-auto px-3 pt-5 pb-24 sm:px-6">
      <h1 className="sr-only">Desk</h1>
      <Tabs value={view} onValueChange={setView} className="mx-auto max-w-[900px] gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList aria-label="Desk" className="max-w-full justify-start gap-1 overflow-x-auto rounded-full bg-secondary p-1 group-data-[orientation=horizontal]/tabs:h-11">
            {["Feed", "Routines", "Following", "Memory"].map((tab) => (
              <TabsTrigger key={tab} value={tab}
                className="h-9 flex-none rounded-full border-0 px-[6px] py-0 text-[13px]/[22px] text-muted-foreground data-[state=active]:bg-card @xs:px-2 @sm:px-4 @sm:text-[15px]">
                {tab}
              </TabsTrigger>
            ))}
          </TabsList>
          {view === "Following" && <SourceToggle open={sources} onToggle={() => setSources(!sources)} />}
        </div>
        {/* Keep edits to preview fixtures while switching tabs. */}
        <TabsContent value="Feed" forceMount hidden={view !== "Feed"}>
          <Feed onAsk={onAsk} filter={filter} setFilter={setFilter} />
        </TabsContent>
        <TabsContent value="Routines" forceMount hidden={view !== "Routines"}>
          <Routines onAsk={onAsk} showFeed={() => { setFilter("Reports"); setView("Feed"); }} />
        </TabsContent>
        <TabsContent value="Following" forceMount hidden={view !== "Following"}><Following sourcesOpen={sources} /></TabsContent>
        <TabsContent value="Memory" forceMount hidden={view !== "Memory"}><Memory /></TabsContent>
      </Tabs>
    </main>
  );
}
