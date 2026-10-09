import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { FollowUpsView } from "./_components/follow-ups-view";

export const metadata = moduleMetadata("follow-ups");

// The view reads the due window and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <FollowUpsView />
    </Suspense>
  );
}
