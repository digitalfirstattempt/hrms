import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { SettingsView } from "./_components/settings-view";

export const metadata = moduleMetadata("settings");

// The view reads the open section from the URL (`?section`, `useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <SettingsView />
    </Suspense>
  );
}
