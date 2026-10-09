"use client";

import { TriangleAlert } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Button } from "@/components/ui/button";

/** Fallback for a page in the staff app that failed to render. The shell (sidebar, topbar) stays. */
export default function AppError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <EmptyState
      icon={TriangleAlert}
      title="Something went wrong"
      hint="This page couldn't load. Try again, or come back in a few minutes."
      action={<Button onClick={() => retry()}>Try again</Button>}
    />
  );
}
