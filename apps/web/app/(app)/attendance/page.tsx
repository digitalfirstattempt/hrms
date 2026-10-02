import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("attendance");

export default function Page() {
  return <ModulePlaceholder slug="attendance" />;
}
