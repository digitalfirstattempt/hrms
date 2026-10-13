"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { useVendorSession } from "@/lib/vendor-session";

/**
 * Renders the vendor portal only once `GET /vendor-portal/auth/me` returns the vendor; with no
 * vendor session it sends the browser to `/vendor/login`. A staff session does not count: the
 * vendor and staff sessions are separate (D-041), so a signed-in staff member lands on the vendor
 * sign-in too. A UX redirect, not security: the API checks the vendor session on every request.
 */
export function VendorGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { data, error, refetch, isRefetching } = useVendorSession();
  const signedOut = error instanceof ApiError && error.status === 401;

  useEffect(() => {
    if (signedOut) router.replace("/vendor/login");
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

  return (
    <div className="min-h-svh bg-background" aria-busy="true">
      <span className="sr-only" role="status">
        Loading
      </span>
      <div className="h-16 bg-sidebar" />
      <div className="mx-auto w-full max-w-6xl space-y-4 p-4 md:p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-72 max-w-full" />
        <Skeleton className="h-96" />
      </div>
    </div>
  );
}
