import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { MyAgreement } from "../_components/my-agreement";
import { MainLoginOnly } from "../_components/main-login-only";
import { MyDocumentRequests } from "../_components/my-document-requests";
import { MyIdentity } from "../_components/my-identity";
import { MyProfile } from "../_components/my-profile";
import { MySeats } from "../_components/my-seats";
import { MyVerification } from "../_components/my-verification";

export const metadata: Metadata = { title: "Profile · Vendor portal" };

/** Profile (T-2372, D-22372): main login only (T-886, D-369). */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title="Profile" description="Your verification, identity and bank details, sourcing profile, documents, recruiter seats and the agreement." />
      <MainLoginOnly>
        <MyVerification />
        <MyIdentity />
        <MyProfile />
        <MyDocumentRequests />
        <Suspense fallback={<Skeleton className="h-40" />}>
          <MySeats />
        </Suspense>
        <MyAgreement />
      </MainLoginOnly>
    </div>
  );
}
