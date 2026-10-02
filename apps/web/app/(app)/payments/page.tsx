import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("payments");

export default function Page() {
  return <ModulePlaceholder slug="payments" />;
}
