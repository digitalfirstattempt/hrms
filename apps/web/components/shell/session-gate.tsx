"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { useSession } from "@/lib/session";

/**
 * Renders the staff app only once `GET /auth/me` returns the user; with no session it sends the
 * browser to `/login?next=<this page>`. This is a UX redirect, not security: the API checks the
 * session on every request (D-006, D-008).
 */
export function SessionGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { data, error, refetch, isRefetching } = useSession();
  const signedOut = error instanceof ApiError && error.status === 401;

  useEffect(() => {
    if (!signedOut) return;
    const next = window.location.pathname + window.location.search;
    router.replace(`/login?next=${encodeURIComponent(next)}`);
  }, [signedOut, router]);

  if (data && !signedOut) return children;

  if (error && !signedOut) {
    return (
      <main className="flex min-h-svh items-center justify-center bg-background p-4">
        <EmptyState
          icon={TriangleAlert}
          title="Can't load your account"
          hint={errorMessage(error)}
          action={
            <Button onClick={() => refetch()} disabled={isRefetching}>
              Try again
            </Button>
          }
        />
      </main>
    );
  }

  return <ShellSkeleton />;
}

function ShellSkeleton() {
  return (
    <div className="flex min-h-svh bg-background" aria-busy="true">
      <span className="sr-only" role="status">Loading</span>
      <div className="hidden w-64 shrink-0 bg-sidebar md:block" />
      <div className="flex flex-1 flex-col">
        <div className="h-14 border-b bg-card" />
        <div className="mx-auto w-full max-w-7xl space-y-4 p-4 md:p-6">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-72 max-w-full" />
          <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
