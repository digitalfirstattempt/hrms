"use client";

import { PageHeader } from "@/components/patterns/page-header";
import { useCurrentVendor } from "@/lib/vendor-session";
import { MyNotifications } from "./my-notifications";
import { MyTurnaround } from "./my-turnaround";
import { VerificationSummary } from "./verification-summary";

/**
 * The vendor portal's dashboard (T-701, T-2372, D-22372): the welcome, the verification status and the latest notices
 * (main login only: a recruiter seat gets 403 on both, T-886, D-369), then the turnaround of the vendor's candidates.
 */
export function VendorHome() {
  const vendor = useCurrentVendor();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title={`Welcome, ${vendor.name}`} description="See the jobs First Attempt shared with you, submit candidates and follow where they are. You only see your own jobs and the candidates you submitted." />
      {vendor.isMain && (
        <>
          <VerificationSummary />
          <MyNotifications />
        </>
      )}
      <MyTurnaround />
    </div>
  );
}
