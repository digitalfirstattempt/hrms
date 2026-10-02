import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("vendors");

export default function Page() {
  return <ModulePlaceholder slug="vendors" />;
}
