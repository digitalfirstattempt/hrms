import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { MainLoginOnly } from "../_components/main-login-only";
import { MyPayouts } from "../_components/my-payouts";

export const metadata: Metadata = { title: "Payouts · Vendor portal" };

/** Payouts (T-2372, D-22372): main login only (T-886, D-369). */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title="Payouts" description="What First Attempt owes you for joined candidates and what it has paid." />
      <MainLoginOnly>
        <Suspense fallback={<Skeleton className="h-40" />}>
          <MyPayouts />
        </Suspense>
      </MainLoginOnly>
    </div>
  );
}
