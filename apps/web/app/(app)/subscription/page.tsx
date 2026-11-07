import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { SubscriptionView } from "./_components/subscription-view";

export const metadata = moduleMetadata("subscription");

export default function Page() {
  return <SubscriptionView />;
}
