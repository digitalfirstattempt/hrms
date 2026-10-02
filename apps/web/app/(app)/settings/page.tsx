import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("settings");

export default function Page() {
  return <ModulePlaceholder slug="settings" />;
}
