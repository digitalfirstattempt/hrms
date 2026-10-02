import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("leads");

export default function Page() {
  return <ModulePlaceholder slug="leads" />;
}
