import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { MainLoginOnly } from "../_components/main-login-only";
import { MyTickets } from "../_components/my-tickets";

export const metadata: Metadata = { title: "Support · Vendor portal" };

/** Support (T-2372, D-22372): the vendor's tickets; main login only (T-886, D-369). */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title="Support" description="Raise a ticket with First Attempt and follow its replies." />
      <MainLoginOnly>
        <Suspense fallback={<Skeleton className="h-40" />}>
          <MyTickets />
        </Suspense>
      </MainLoginOnly>
    </div>
  );
}
