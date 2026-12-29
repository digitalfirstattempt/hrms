"use client";

import { PayoutLiabilitySheet } from "@/app/(app)/payments/_components/payout-liability-sheet";
import { useVendorPayoutList } from "@/app/(app)/payments/_components/queries";
import { LoadError } from "@/components/patterns/load-error";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCan } from "@/lib/permissions";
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
  const canRecord = useCan("vendor_recoveries", "create");
  const canDecide = useCan("vendor_recoveries", "approve");
  const { data, error } = useVendorPayoutList({ joiningId: row.originalJoining.id, page: 1, pageSize: 1 });
  const payout = data?.items[0];
  if (payout) {
    return <PayoutLiabilitySheet payout={payout} canRecord={canRecord} canDecide={canDecide} onOpenChange={onOpenChange} />;
  }
  if (!data && !error) return null;
  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Replacement liability</SheetTitle>
          <SheetDescription>{row.originalJoining.candidate.name} · {row.client.name}</SheetDescription>
        </SheetHeader>
        <SheetBody className="text-sm text-muted-foreground">
          {error ? <LoadError error={error} /> : <p>This placement has no vendor payout, so there is no vendor liability to record.</p>}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
