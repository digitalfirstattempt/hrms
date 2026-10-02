import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("performance");

export default function Page() {
  return <ModulePlaceholder slug="performance" />;
}
