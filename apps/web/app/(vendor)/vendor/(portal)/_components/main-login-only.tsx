"use client";

import { Lock } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { Button } from "@/components/ui/button";
import { useCurrentVendor } from "@/lib/vendor-session";

/**
 * A portal page only the main login opens (T-2372, D-22372): a recruiter seat (T-886, D-369) that types its address gets a
 * note instead of the page, which would only show the API's 403s. Cosmetic: the API refuses a seat either way.
 */
export function MainLoginOnly({ children }: { children: React.ReactNode }) {
  const vendor = useCurrentVendor();
  if (vendor.isMain) return children;
  return (
    <EmptyState
      icon={Lock}
      title="Your agency's main login opens this page"
      hint="A recruiter seat sees the jobs, submits candidates and follows its own submissions."
      action={
        <Button asChild variant="outline">
          <Link href="/vendor/submissions">My submissions</Link>
        </Button>
      }
    />
  );
}
