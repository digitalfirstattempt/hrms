import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("invoices");

export default function Page() {
  return <ModulePlaceholder slug="invoices" />;
}
