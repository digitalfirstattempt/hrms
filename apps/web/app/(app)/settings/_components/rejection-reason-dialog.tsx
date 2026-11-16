"use client";

import { REJECTION_REASON_FEEDBACK_MAX, REJECTION_REASON_LABEL_MAX, REJECTION_VENDOR_STATUSES, VENDOR_CANDIDATE_STATUS_LABEL, type RejectionVendorStatus } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCreateRejectionReason, useUpdateRejectionReason, type RejectionReason } from "./rejection-reason-queries";

/** Add or edit a rejection reason (T-882, F-149). `reason` null with `open` = add. */
export function RejectionReasonDialog({ open, reason, onOpenChange }: { open: boolean; reason: RejectionReason | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <ReasonForm key={reason?.id ?? "new"} reason={reason} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function ReasonForm({ reason, onDone }: { reason: RejectionReason | null; onDone: () => void }) {
  const create = useCreateRejectionReason();
  const update = useUpdateRejectionReason();
  const mutation = reason ? update : create;
  const [label, setLabel] = useState(reason?.label ?? "");
  const [feedback, setFeedback] = useState(reason?.vendorFeedback ?? "");
  const [vendorStatus, setVendorStatus] = useState<RejectionVendorStatus>(reason?.vendorStatus ?? "REJECTED");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!label.trim()) found.label = "Enter a name for the reason.";
    if (!feedback.trim()) found.vendorFeedback = "Enter what the vendor is told.";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const body = { label: label.trim(), vendorFeedback: feedback.trim(), vendorStatus };
    const done = () => {
      toast.success(reason ? "Reason saved." : "Reason added.");
      onDone();
    };
    if (reason) update.mutate({ id: reason.id, body }, { onSuccess: done });
    else create.mutate(body, { onSuccess: done });
  };

  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{reason ? "Edit rejection reason" : "Add rejection reason"}</DialogTitle>
        <DialogDescription>Staff pick the name when they drop a candidate. The vendor who supplied the candidate reads the vendor feedback, nothing else.</DialogDescription>
      </DialogHeader>
      <Field id="reason-label" label="Name" required error={errors.label}>
        <Input id="reason-label" value={label} maxLength={REJECTION_REASON_LABEL_MAX} onChange={(event) => setLabel(event.target.value)} placeholder="Salary expectation too high" />
      </Field>
      <Field id="reason-feedback" label="Vendor feedback" required error={errors.vendorFeedback} hint="Shown to the vendor in its portal.">
        <Textarea
          id="reason-feedback"
          rows={3}
          value={feedback}
          maxLength={REJECTION_REASON_FEEDBACK_MAX}
          onChange={(event) => setFeedback(event.target.value)}
          placeholder="The client's budget is below the candidate's expectation."
        />
      </Field>
      <Field id="reason-vendor-status" label="Vendor status" hint="What the vendor portal shows for a candidate dropped for this reason.">
        <Select value={vendorStatus} onValueChange={(value) => setVendorStatus(value as RejectionVendorStatus)}>
          <SelectTrigger id="reason-vendor-status" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {REJECTION_VENDOR_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {VENDOR_CANDIDATE_STATUS_LABEL[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
