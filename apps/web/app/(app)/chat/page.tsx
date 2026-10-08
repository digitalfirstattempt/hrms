import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("chat");

export default function Page() {
  return <ModulePlaceholder slug="chat" />;
}
