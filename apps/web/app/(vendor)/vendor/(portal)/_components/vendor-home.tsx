"use client";

import { Suspense } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentVendor } from "@/lib/vendor-session";
import { AgreementGate } from "./agreement-gate";
import { AssignedRequirements } from "./assigned-requirements";
import { MyBroadcasts } from "./my-broadcasts";
import { MyJobOpenNotices } from "./my-job-open-notices";
import { MyNotifications } from "./my-notifications";
import { MyIdentity } from "./my-identity";
import { MyProfile } from "./my-profile";
import { MyVerification } from "./my-verification";
import { MyDocumentRequests } from "./my-document-requests";
import { MyPayouts } from "./my-payouts";
import { MyTickets } from "./my-tickets";
import { MyTurnaround } from "./my-turnaround";
import { MySeats } from "./my-seats";
import { MySubmissions } from "./my-submissions";
import { SubmitCandidateForm } from "./submit-candidate-form";

/** The vendor portal's one page (T-701): submit a candidate, then follow your submissions. */
export function VendorHome() {
  const vendor = useCurrentVendor();
  return (
    <AgreementGate>
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title={`Welcome, ${vendor.name}`} description="See the jobs First Attempt shared with you, submit candidates and follow where they are. You only see your own jobs and the candidates you submitted." />
      {/* A recruiter seat (T-886, D-369) sees only jobs and its own submissions; the rest is the main login's and the API answers 403 to a seat. */}
      {vendor.isMain && (
        <>
          <MyNotifications />
          <MyVerification />
          <MyIdentity />
          <MyProfile />
          <MyDocumentRequests />
          <MyJobOpenNotices />
          {/* Reads its page from the URL like the lists below, so it renders below a Suspense boundary too. */}
          <Suspense fallback={<Skeleton className="h-40" />}>
            <MyBroadcasts />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-40" />}>
            <MyPayouts />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-40" />}>
            <MyTickets />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-40" />}>
            <MySeats />
          </Suspense>
        </>
      )}
      <Suspense fallback={<Skeleton className="h-40" />}>
        <AssignedRequirements />
      </Suspense>
      <MyTurnaround />
      <SubmitCandidateForm />
      {/* The list reads its search and page from the URL (`useSearchParams`), so it renders below a Suspense boundary. */}
      <Suspense fallback={<Skeleton className="h-64" />}>
        <MySubmissions />
      </Suspense>
    </div>
    </AgreementGate>
  );
}
