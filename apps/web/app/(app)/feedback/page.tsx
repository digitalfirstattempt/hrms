import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("feedback");

export default function Page() {
  return <ModulePlaceholder slug="feedback" />;
}
