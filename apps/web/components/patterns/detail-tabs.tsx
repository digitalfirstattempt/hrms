"use client";

import type { LucideIcon } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useListParams } from "@/lib/list-params";

export type DetailTab = {
  /** The `?tab=` value; the first tab (Overview) has none in the URL. */
  value: string;
  label: string;
  icon: LucideIcon;
  /** Shown as "Jobs (3)"; `0` shows "(0)", leave it out for no count. */
  count?: number;
  content: React.ReactNode;
};

/** The URL key the open tab lives under. */
export const DETAIL_TAB_KEY = "tab";

/** The tab to open for a `?tab=` value: a known value, else the first tab (Overview). */
export function detailTabValue(raw: string | null | undefined, tabs: readonly Pick<DetailTab, "value">[]): string {
  return tabs.find((tab) => tab.value === raw)?.value ?? tabs[0]?.value ?? "";
}

/** "Candidates (3)", or the plain label without a count. */
export function detailTabLabel(label: string, count?: number): string {
  return count === undefined ? label : `${label} (${count})`;
}

/**
 * The tab row of a detail page (PT-11, T-2385, D-22385): icon, label and an optional count per tab, the open tab in
 * `?tab=` so a link or Back reopens it. Overview comes first and keeps the URL clean. The row scrolls sideways on a phone.
 */
export function DetailTabs({ tabs, label }: { tabs: DetailTab[]; label: string }) {
  const { get, setParams } = useListParams();
  if (tabs.length === 0) return null;
  const value = detailTabValue(get(DETAIL_TAB_KEY), tabs);
  const first = tabs[0]?.value;
  return (
    <Tabs value={value} onValueChange={(next) => setParams({ [DETAIL_TAB_KEY]: next === first ? null : next })}>
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <TabsList variant="line" aria-label={label} className="w-max border-b">
          {tabs.map(({ value: tabValue, label: tabLabel, icon: Icon, count }) => (
            <TabsTrigger key={tabValue} value={tabValue} className="shrink-0">
              <Icon aria-hidden="true" />
              {detailTabLabel(tabLabel, count)}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {tabs.map((tab) => (
        <TabsContent key={tab.value} value={tab.value} className="pt-2">
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
