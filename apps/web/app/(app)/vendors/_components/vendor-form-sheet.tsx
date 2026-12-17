"use client";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { Vendor } from "./queries";
import { VendorForm } from "./vendor-form";

/**
 * Edit vendor in a centered dialog (every section at once). Owner and Managers only. Adding a vendor is the full-page
 * wizard at `/vendors/new` (T-2386, D-22386).
 */
export function VendorFormSheet({
  vendor,
  open,
  onOpenChange,
  onSaved,
}: {
  vendor: Vendor | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (vendor: Vendor) => void;
}) {
  return (
    <Sheet open={open && vendor !== null} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>Edit vendor</SheetTitle>
          <SheetDescription>{vendor?.name}</SheetDescription>
        </SheetHeader>
        {open && vendor && <VendorForm key={vendor.id} vendor={vendor} draft={null} onCancel={() => onOpenChange(false)} onClose={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}
