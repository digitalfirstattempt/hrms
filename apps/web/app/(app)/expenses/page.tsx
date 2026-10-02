import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("expenses");

export default function Page() {
  return <ModulePlaceholder slug="expenses" />;
}
