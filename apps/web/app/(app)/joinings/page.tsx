import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { JoiningsView } from "./_components/joinings-view";

export const metadata = moduleMetadata("joinings");

// The view reads the month and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <JoiningsView />
    </Suspense>
  );
}
