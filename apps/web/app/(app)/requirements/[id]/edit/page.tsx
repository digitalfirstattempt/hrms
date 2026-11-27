import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { RequirementWizardPage } from "../../_components/requirement-wizard-page";

export const metadata = moduleMetadata("requirements");

// Edit requirement as a full-page wizard (T-2386, D-22386).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <RequirementWizardPage id={id} />
    </Suspense>
  );
}
