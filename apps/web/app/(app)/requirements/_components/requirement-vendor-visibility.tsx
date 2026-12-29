"use client";

import { Globe, GlobeLock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import { useSetVendorPublication, type Requirement } from "./queries";

/**
 * Which vendors see this job in the vendor portal (D-210): the ones it is shared with, or every
 * active vendor once published. Owner and Managers change it; the API enforces that.
 */
export function RequirementVendorVisibility({ requirement, canEdit }: { requirement: Requirement; canEdit: boolean }) {
  const setPublication = useSetVendorPublication(requirement.id);
  const published = requirement.publishedToVendors;
  // Only an approved job goes out to every vendor; withdrawing is always possible (D-234).
  const blocked = !published && requirement.approvalStatus !== "APPROVED";

  const onToggle = () => {
    setPublication.mutate(!published, {
      onSuccess: (saved) =>
        toast.success(saved.publishedToVendors ? "Published to all vendors." : "Withdrawn. Only assigned vendors see it."),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <section aria-labelledby="vendor-visibility-heading" className="grid gap-2">
      <h3 id="vendor-visibility-heading" className="text-sm font-semibold">
        Vendor visibility
      </h3>
      <p className="text-sm text-muted-foreground">
        {published
          ? "Published: every active, approved vendor sees this job while it is open. A vendor still waiting for approval sees no jobs."
          : "Only vendors this job is shared with see it. Closed and on hold jobs are hidden from vendors."}
      </p>
      {canEdit && blocked && <p className="text-sm text-muted-foreground">Get it approved before you publish it to all vendors.</p>}
      {canEdit && (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={onToggle} disabled={setPublication.isPending || blocked}>
            {published ? <GlobeLock /> : <Globe />}
            {published ? "Withdraw from all vendors" : "Publish to all vendors"}
          </Button>
        </div>
      )}
    </section>
  );
}
