"use client";

import { FileClock } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { VENDOR_WIZARD_STEPS } from "./vendor-wizard";
import { useDiscardVendorDraft, useVendorDrafts, type VendorDraft } from "./queries";

/** The caller's open add-vendor drafts (T-875, D-384): pick one to carry on, or throw one away. The Owner sees every manager's. */
export function VendorDraftsSheet({ open, onOpenChange, onResume }: { open: boolean; onOpenChange: (open: boolean) => void; onResume: (draft: VendorDraft) => void }) {
  const drafts = useVendorDrafts(open);
  const discard = useDiscardVendorDraft();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Saved drafts</SheetTitle>
          <SheetDescription>Vendors you started adding and saved. A draft is not a vendor until you add it.</SheetDescription>
        </SheetHeader>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 px-4 pb-4">
          {drafts.isPending ? (
            <Skeleton className="h-16 w-full" />
          ) : drafts.error ? (
            <LoadError error={drafts.error} onRetry={() => drafts.refetch()} />
          ) : drafts.data.items.length === 0 ? (
            <EmptyState icon={FileClock} title="No saved drafts" hint="Use Save draft in the add-vendor form to keep what you typed and come back to it." />
          ) : (
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">
              {drafts.data.items.map((draft) => (
                <li key={draft.id} className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-md border p-3 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{draft.data.name?.trim() || "Unnamed vendor"}</p>
                    <p className="text-muted-foreground">
                      Step {draft.step + 1} of {VENDOR_WIZARD_STEPS.length} · saved {formatDateTimeWithYear(draft.updatedAt)} · {draft.owner.name}
                    </p>
                    <p className="text-muted-foreground">Open until {formatDateTimeWithYear(draft.expiresAt)}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => onResume(draft)}>
                      Resume
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={discard.isPending}
                      onClick={() => discard.mutate(draft.id, { onSuccess: () => toast.success("Draft discarded.") })}
                    >
                      Discard
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
