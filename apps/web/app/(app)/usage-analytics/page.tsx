import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { UsageAnalyticsView } from "./_components/usage-analytics-view";

export const metadata = moduleMetadata("usage-analytics");

export default function Page() {
  return <UsageAnalyticsView />;
}
