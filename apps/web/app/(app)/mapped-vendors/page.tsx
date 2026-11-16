import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { MappedVendorsView } from "./_components/mapped-vendors-view";

export const metadata = moduleMetadata("mapped-vendors");

// The view reads the page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <MappedVendorsView />
    </Suspense>
  );
}
