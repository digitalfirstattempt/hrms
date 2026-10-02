import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("requirements");

export default function Page() {
  return <ModulePlaceholder slug="requirements" />;
}
