import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("ai");

export default function Page() {
  return <ModulePlaceholder slug="ai" />;
}
