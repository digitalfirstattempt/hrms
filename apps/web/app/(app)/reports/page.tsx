import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("reports");

export default function Page() {
  return <ModulePlaceholder slug="reports" />;
}
