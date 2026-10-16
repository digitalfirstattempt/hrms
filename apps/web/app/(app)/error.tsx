"use client";

import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Button } from "@/components/ui/button";

/** Fallback for a page in the staff app that failed to render. The shell (sidebar, topbar) stays. */
export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <EmptyState
      icon={TriangleAlert}
      title="Something went wrong"
      hint="This page couldn't load. Try again, or come back in a few minutes."
      action={
        <div className="flex flex-col items-center gap-3">
          <Button onClick={() => retry()}>Try again</Button>
          {error.digest && <p className="font-mono text-xs text-muted-foreground">Reference: {error.digest}</p>}
        </div>
      }
    />
  );
}
