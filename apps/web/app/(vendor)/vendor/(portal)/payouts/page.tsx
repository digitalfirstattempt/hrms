import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { AgencyPageHeader } from "../_components/agency-page-header";
import { MainLoginOnly } from "../_components/main-login-only";
import { MyPayouts } from "../_components/my-payouts";

export const metadata: Metadata = { title: "Payouts · Vendor portal" };

/** Payouts (T-2372, D-22372): main login only (T-886, D-369). */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <AgencyPageHeader title="Payouts" description="What {agency} owes you for joined candidates and what it has paid." />
      <MainLoginOnly>
        <Suspense fallback={<Skeleton className="h-40" />}>
          <MyPayouts />
        </Suspense>
      </MainLoginOnly>
    </div>
  );
}
