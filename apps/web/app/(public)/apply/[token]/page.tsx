import type { Metadata } from "next";
import { Suspense } from "react";
import { Logo } from "@/components/shell/logo";
import { Skeleton } from "@/components/ui/skeleton";
import { ApplyForm } from "./_components/apply-form";

export const metadata: Metadata = {
  title: "Apply for this job",
  // The page is for people who were given the link, not for search results.
  robots: { index: false, follow: false },
};

/** The public job page (T-1645, FLOW-018 to FLOW-020, D-1190): no sign-in, no shell, the job and one form. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="flex min-h-svh flex-col items-center gap-6 bg-muted px-4 py-10">
      <Logo />
      {/* The form reads `?source` and `utm_*` from the URL, so it renders below a Suspense boundary. */}
      <Suspense fallback={<Skeleton className="h-64 w-full max-w-xl" />}>
        <ApplyForm token={token} />
      </Suspense>
      <p className="text-xs text-muted-foreground">First Attempt · Jobs</p>
    </main>
  );
}
