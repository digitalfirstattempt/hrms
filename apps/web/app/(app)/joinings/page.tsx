import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("joinings");

export default function Page() {
  return <ModulePlaceholder slug="joinings" />;
}
