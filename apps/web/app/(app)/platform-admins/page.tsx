import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { PlatformAdminsView } from "./_components/platform-admins-view";

export const metadata = moduleMetadata("platform-admins");

// The change list reads its page from the URL (`useSearchParams`), so the view renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <PlatformAdminsView />
    </Suspense>
  );
}
