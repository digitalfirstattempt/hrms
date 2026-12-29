import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { NotificationsView } from "./_components/notifications-view";

// Not a `NavItem`: the page opens from the bell's "View all" (T-2387a, D-22387a).
export const metadata: Metadata = { title: "Notifications" };

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <NotificationsView />
    </Suspense>
  );
}
