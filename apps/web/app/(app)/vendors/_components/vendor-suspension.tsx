"use client";

import { MAX_VENDOR_STATUS_REASON } from "@fa/shared";
import { Ban, RotateCcw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ChangeLog } from "@/components/patterns/change-log";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime } from "@/lib/datetime";
import { VENDOR_STATUS_LABEL } from "@fa/shared";
import { useReinstateVendor, useSuspendVendor, useVendorStatusChanges, type Vendor } from "./queries";

/**
 * Suspend and reinstate (T-854, D-168), in the vendor's detail sheet. A suspended vendor cannot sign in to the
 * portal and its open sessions end at once; its submissions stay. Both actions ask for a reason that the log keeps
 * with who and when. Owner and Managers only (`canWrite`); everyone who reads the vendor sees the log.
 */
export function VendorSuspension({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  // The action chosen when the dialog opened: the refetch after a save flips `suspended`, which must not swap the form under the open dialog.
  const [action, setAction] = useState<"suspend" | "reinstate" | null>(null);
  const suspended = vendor.status === "SUSPENDED";
  const log = useVendorStatusChanges(vendor.id);
  return (
    <section aria-labelledby="vendor-access-heading" className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="vendor-access-heading" className="text-sm font-semibold">
          Portal access
        </h3>
        {canWrite && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAction(suspended ? "reinstate" : "suspend")}>
            {suspended ? <RotateCcw /> : <Ban />} {suspended ? "Reinstate" : "Suspend"}
          </Button>
        )}
      </div>
      {suspended && vendor.suspension ? (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          <span className="font-medium">Suspended.</span> {vendor.suspension.reason}
          <span className="block text-xs text-muted-foreground">
            {vendor.suspension.by.name} · {formatDateTime(vendor.suspension.at)}. The vendor cannot sign in.
          </span>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Not suspended. Suspending stops the vendor&apos;s sign-in and open sessions; its submissions stay.</p>
      )}
      {log.data && log.data.total > 0 && (
        <ChangeLog data={{ items: log.data.items.map((c) => ({ ...c, note: c.reason })) }} isPending={log.isPending} error={log.error}>
          {(c) => (
            <span className="font-medium">
              {VENDOR_STATUS_LABEL[c.fromStatus]} to {VENDOR_STATUS_LABEL[c.toStatus]}
            </span>
          )}
        </ChangeLog>
      )}
      <Dialog open={action !== null} onOpenChange={(open) => !open && setAction(null)}>
        <DialogContent>{action && <ReasonForm key={action} vendor={vendor} suspended={action === "reinstate"} onDone={() => setAction(null)} />}</DialogContent>
      </Dialog>
    </section>
  );
}

function ReasonForm({ vendor, suspended, onDone }: { vendor: Vendor; suspended: boolean; onDone: () => void }) {
  const suspend = useSuspendVendor(vendor.id);
  const reinstate = useReinstateVendor(vendor.id);
  const action = suspended ? reinstate : suspend;
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason.");
      return;
    }
    setReasonError(null);
    action.mutate(reason.trim(), {
      onSuccess: () => {
        toast.success(suspended ? `${vendor.name} reinstated.` : `${vendor.name} suspended.`);
        onDone();
      },
    });
  };

  return (
    <Form error={action.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{suspended ? `Reinstate ${vendor.name}?` : `Suspend ${vendor.name}?`}</DialogTitle>
        <DialogDescription>
          {suspended
            ? `The vendor goes back to ${VENDOR_STATUS_LABEL[vendor.suspension?.previousStatus ?? "ACTIVE"]}${vendor.suspension?.previousStatus && vendor.suspension.previousStatus !== "ACTIVE" ? ", so it still cannot sign in until it is Active" : " and can sign in again with its current password"}. Sessions it had before stay ended.`
            : "The vendor cannot sign in and its open sessions end now. Its submissions and records stay."}
        </DialogDescription>
      </DialogHeader>
      <Field id="vendor-status-reason" name="reason" label="Reason" required error={reasonError}>
        <Textarea
          id="vendor-status-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={MAX_VENDOR_STATUS_REASON}
          placeholder={suspended ? "Why access is restored" : "Why access is stopped, for example duplicate submissions"}
          {...invalidProps("vendor-status-reason", reasonError)}
        />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant={suspended ? "default" : "destructive"} disabled={action.isPending}>
          {action.isPending ? "Saving…" : suspended ? "Reinstate vendor" : "Suspend vendor"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
