import { ModulePlaceholder, moduleMetadata } from "@/components/patterns/module-placeholder";

export const metadata = moduleMetadata("payroll");

export default function Page() {
  return <ModulePlaceholder slug="payroll" />;
}
