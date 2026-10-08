import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("interviews");

export default function Page() {
  return <ModulePlaceholder slug="interviews" />;
}
