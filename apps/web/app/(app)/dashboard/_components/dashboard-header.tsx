"use client";

import { CalendarDays } from "lucide-react";
import { PageHeader } from "@/components/patterns/page-header";
import { formatBusinessDay, hourInIndia, todayInIndia } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { dashboardSubtitle, greeting } from "./greeting";

/** The Figma dashboard header: a greeting by India time, a line per role and today's date. */
export function DashboardHeader() {
  const me = useCurrentUser();
  return (
    <PageHeader
      title={greeting(hourInIndia(), me.name)}
      description={dashboardSubtitle(me.role)}
      actions={
        <p className="tabular flex h-9 items-center gap-2 rounded-lg border bg-card px-3 text-sm font-medium">
          <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" />
          {formatBusinessDay(todayInIndia())}
        </p>
      }
    />
  );
}
