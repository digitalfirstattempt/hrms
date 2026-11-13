import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { PlatformNotificationsView } from "./_components/platform-notifications-view";

export const metadata = moduleMetadata("platform-notifications");

export default function Page() {
  return <PlatformNotificationsView />;
}
