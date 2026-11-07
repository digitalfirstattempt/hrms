"use client";

import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { UsageAnalyticsPanel } from "@/components/patterns/usage-analytics-panel";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/lib/session";
import { useUsageAnalytics } from "./queries";

/** Usage analytics (T-829, F-096, D-760) for the agency's Owner. The API decides who reads it; this only hides things. */
export function UsageAnalyticsView() {
  const me = useCurrentUser();
  const item = findNavItem("usage-analytics", me.role);
  if (!item || !canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open usage analytics. Only the owner can.`} />;
  }
  return <Body title={item.title} description={item.purpose} />;
}

function Body({ title, description }: { title: string; description: string }) {
  const { data, error, refetch } = useUsageAnalytics();
  return (
    <>
      <PageHeader title={title} description={description} />
      {error ? <LoadError error={error} onRetry={refetch} /> : !data ? <Skeleton className="h-64" /> : <UsageAnalyticsPanel data={data} />}
    </>
  );
}
