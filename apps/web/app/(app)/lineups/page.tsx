import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { LineupsView } from "./_components/lineups-view";

export const metadata = moduleMetadata("lineups");

// The view reads its search, outcome and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <LineupsView />
    </Suspense>
  );
}
