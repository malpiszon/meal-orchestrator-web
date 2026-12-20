import type { ReactNode } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PlanTab } from "@/types";

interface PlanTabsProps {
  defaultTab: PlanTab;
  /** "This week" panel, server-rendered by Astro and passed as a named slot. */
  current?: ReactNode;
  /** "Next week" panel, server-rendered by Astro and passed as a named slot. */
  upcoming?: ReactNode;
}

/** Puts the open tab in the URL as `?tab=`, keeping its other params and hash: no reload, no history entry. */
function rememberTab(tab: string): void {
  const url = new URL(window.location.href);
  url.searchParams.set("tab", tab);
  window.history.replaceState(window.history.state, "", url);
}

/**
 * Switches between the two server-rendered weeks. Both panels are force-mounted and only hidden when
 * inactive, so both weeks are in the server HTML; the active one is readable before hydration. The open tab is
 * kept in the URL, which the dashboard reads (`openPlanTab`), so a reload renders the same tab.
 */
export default function PlanTabs({ defaultTab, current, upcoming }: PlanTabsProps) {
  return (
    <Tabs defaultValue={defaultTab} onValueChange={rememberTab} className="gap-4">
      <TabsList className="w-full">
        <TabsTrigger value="current">This week</TabsTrigger>
        <TabsTrigger value="upcoming">Next week</TabsTrigger>
      </TabsList>
      <TabsContent value="current" forceMount className="data-[state=inactive]:hidden">
        {current}
      </TabsContent>
      <TabsContent value="upcoming" forceMount className="data-[state=inactive]:hidden">
        {upcoming}
      </TabsContent>
    </Tabs>
  );
}
