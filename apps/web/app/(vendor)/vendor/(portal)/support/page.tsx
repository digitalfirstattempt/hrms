import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { AgencyPageHeader } from "../_components/agency-page-header";
import { MainLoginOnly } from "../_components/main-login-only";
import { MyTickets } from "../_components/my-tickets";

export const metadata: Metadata = { title: "Support · Vendor portal" };

/** Support (T-2372, D-22372): the vendor's tickets; main login only (T-886, D-369). */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <AgencyPageHeader title="Support" description="Raise a ticket with {agency} and follow its replies." />
      <MainLoginOnly>
        <Suspense fallback={<Skeleton className="h-40" />}>
          <MyTickets />
        </Suspense>
      </MainLoginOnly>
    </div>
  );
}
