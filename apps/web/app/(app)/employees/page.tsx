import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("employees");

export default function Page() {
  return <ModulePlaceholder slug="employees" />;
}
