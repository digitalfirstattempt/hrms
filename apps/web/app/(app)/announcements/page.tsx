import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("announcements");

export default function Page() {
  return <ModulePlaceholder slug="announcements" />;
}
