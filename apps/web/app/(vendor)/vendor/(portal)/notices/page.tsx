import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { MainLoginOnly } from "../_components/main-login-only";
import { MyBroadcasts } from "../_components/my-broadcasts";
import { MyJobOpenNotices } from "../_components/my-job-open-notices";
import { MyNotifications } from "../_components/my-notifications";

export const metadata: Metadata = { title: "Notices · Vendor portal" };

/** Notices (T-2372, D-22372): unread updates, broadcasts and job-open notices; main login only (T-886, D-369). */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title="Notices" description="Updates about your registration and payouts, messages from First Attempt and newly opened jobs." />
      <MainLoginOnly>
        <MyNotifications />
        <Suspense fallback={<Skeleton className="h-40" />}>
          <MyBroadcasts />
        </Suspense>
        <MyJobOpenNotices />
      </MainLoginOnly>
    </div>
  );
}
