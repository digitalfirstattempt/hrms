import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("tasks");

export default function Page() {
  return <ModulePlaceholder slug="tasks" />;
}
