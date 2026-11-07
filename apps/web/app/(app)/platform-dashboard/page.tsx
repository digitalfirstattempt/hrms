import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { PlatformDashboardView } from "./_components/platform-dashboard-view";

export const metadata = moduleMetadata("platform-dashboard");

export default function Page() {
  return <PlatformDashboardView />;
}
