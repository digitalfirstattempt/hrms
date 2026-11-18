"use client";

import { canDecideVendorLiability, canRecordVendorLiability } from "@fa/shared";
import { PayoutLiabilitySheet } from "@/app/(app)/payments/_components/payout-liability-sheet";
import { useVendorPayoutList } from "@/app/(app)/payments/_components/queries";
import { LoadError } from "@/components/patterns/load-error";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCurrentUser } from "@/lib/session";
import type { ReplacementCase } from "./queries";

/**
 * "Liability" on an overdue replacement case (T-1700, FLOW-044): opens the replacement liability of the dropped
 * placement's vendor payout (`GET /vendor-payouts?joiningId=`, the caller's payout scope), the same sheet as Payments.
 * Recording goes through the liability API and deducts nothing until the Owner or a Manager approves it.
 */
export function ReplacementLiability({ row, onOpenChange }: { row: ReplacementCase | null; onOpenChange: (open: boolean) => void }) {
  if (!row) return null;
  return <Loaded key={row.id} row={row} onOpenChange={onOpenChange} />;
}

function Loaded({ row, onOpenChange }: { row: ReplacementCase; onOpenChange: (open: boolean) => void }) {
  const role = useCurrentUser().role;
  const { data, error } = useVendorPayoutList({ joiningId: row.originalJoining.id, page: 1, pageSize: 1 });
  const payout = data?.items[0];
  if (payout) {
    return <PayoutLiabilitySheet payout={payout} canRecord={canRecordVendorLiability(role)} canDecide={canDecideVendorLiability(role)} onOpenChange={onOpenChange} />;
  }
  if (!data && !error) return null;
  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Replacement liability</SheetTitle>
          <SheetDescription>{row.originalJoining.candidate.name} · {row.client.name}</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6 text-sm text-muted-foreground">
          {error ? <LoadError error={error} /> : "This placement has no vendor payout, so there is no vendor liability to record."}
        </div>
      </SheetContent>
    </Sheet>
  );
}
