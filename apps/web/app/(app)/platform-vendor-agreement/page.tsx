import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { VendorAgreementView } from "./_components/vendor-agreement-view";

export const metadata = moduleMetadata("platform-vendor-agreement");

export default function Page() {
  return <VendorAgreementView />;
}
