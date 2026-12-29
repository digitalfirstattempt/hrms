"use client";

import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/api/errors";
import { useCan } from "@/lib/permissions";
import { useSetVendorRecruiter, useVendorRecruiterOptions, type Vendor } from "./queries";

/** The select's value for "no recruiter" (`null` cannot be a Select value). */
const NONE = "none";

/**
 * The internal recruiter this vendor is mapped to (T-1902, D-1735), in the vendor's detail sheet. Owner and Managers
 * map; a Manager is offered only the recruiters in their own team. Only an approved vendor can be mapped.
 */
export function VendorRecruiter({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const canMap = useCan("vendor_recruiters", "assign") && canWrite;
  const set = useSetVendorRecruiter(vendor.id);
  const options = useVendorRecruiterOptions();
  const editable = canMap && vendor.verificationStatus === "APPROVED";
  const onChange = (value: string) => {
    set.mutate(value === NONE ? null : value, {
      onSuccess: (saved) => toast.success(saved.recruiter ? `Mapped to ${saved.recruiter.name}.` : "Recruiter taken off."),
      onError: (error) => toast.error(errorMessage(error)),
    });
  };
  const current = vendor.recruiter;
  return (
    <section aria-labelledby="vendor-recruiter-heading" className="grid gap-2">
      <h3 id="vendor-recruiter-heading" className="text-sm font-semibold">
        Recruiter
      </h3>
      {editable ? (
        <Select value={current?.id ?? NONE} onValueChange={onChange} disabled={set.isPending || options.isPending}>
          <SelectTrigger aria-label="Recruiter this vendor is mapped to" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>No recruiter</SelectItem>
            {current && !options.data?.items.some((o) => o.recruiter.id === current.id) && <SelectItem value={current.id}>{current.name}</SelectItem>}
            {options.data?.items.map((o) => (
              <SelectItem key={o.recruiter.id} value={o.recruiter.id}>
                {o.recruiter.name} ({o.vendorCount} {o.vendorCount === 1 ? "vendor" : "vendors"})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <p className="text-sm">{current ? current.name : <span className="text-muted-foreground">Not mapped to a recruiter.</span>}</p>
      )}
      {canMap && vendor.verificationStatus !== "APPROVED" && <p className="text-xs text-muted-foreground">Approve the vendor&apos;s onboarding before you map it to a recruiter.</p>}
    </section>
  );
}
