import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { SettingsView } from "./_components/settings-view";

export const metadata = moduleMetadata("settings");

export default function Page() {
  return <SettingsView />;
}
