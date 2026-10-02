import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("clients");

export default function Page() {
  return <ModulePlaceholder slug="clients" />;
}
