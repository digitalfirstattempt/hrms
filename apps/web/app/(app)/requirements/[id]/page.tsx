import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { RequirementPipelineView } from "../_components/requirement-pipeline-view";

export const metadata = moduleMetadata("requirements");

// The view reads the stage filter and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <RequirementPipelineView id={id} />
    </Suspense>
  );
}
