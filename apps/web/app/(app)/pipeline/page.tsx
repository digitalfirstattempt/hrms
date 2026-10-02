import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("pipeline");

export default function Page() {
  return <ModulePlaceholder slug="pipeline" />;
}
