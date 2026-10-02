import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("candidates");

export default function Page() {
  return <ModulePlaceholder slug="candidates" />;
}
