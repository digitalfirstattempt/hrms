import { SearchX } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Page not found" };

/** 404 for unknown URLs and `notFound()` calls. Renders in the root layout, outside the app shell. */
export default function NotFound() {
  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-4">
      <EmptyState
        icon={SearchX}
        title="Page not found"
        hint="This page doesn't exist or has moved. Check the address, or go back to the dashboard."
        action={
          <Button asChild>
            <Link href="/dashboard">Go to dashboard</Link>
          </Button>
        }
      />
    </main>
  );
}
