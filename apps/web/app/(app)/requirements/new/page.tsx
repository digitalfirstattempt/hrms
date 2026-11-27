import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { RequirementWizardPage } from "../_components/requirement-wizard-page";

export const metadata = moduleMetadata("requirements");

// Add requirement as a full-page wizard (T-2386, D-22386).
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <RequirementWizardPage id={null} />
    </Suspense>
  );
}
