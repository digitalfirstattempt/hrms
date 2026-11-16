import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { RegistrationLinksView } from "../_components/registration-links-view";

export const metadata: Metadata = { title: "Vendor registration links" };

// The view reads its filters from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <RegistrationLinksView />
    </Suspense>
  );
}
