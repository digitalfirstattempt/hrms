"use client";

import { MAX_PAYOUT_DAYS, MAX_VENDOR_AGREEMENT_NOTE, VENDOR_PAYOUT_KIND_LABEL, VENDOR_PAYOUT_KINDS, type VendorPayoutKind } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { percentTextToBasisPoints } from "@/lib/deductions";
import { rupeeInputToPaise } from "@/lib/money";
import { wholeOrNull } from "@/lib/number-input";
import { useAddVendorAgreement, type Vendor } from "./queries";

/**
 * Add a version of the vendor's commercial agreement (T-847, D-330), in a dialog over the detail sheet. Only the chosen
 * kind's amount is sent; the API checks the terms hold together and that the start day is after the latest version's,
 * and its sentences show by the field.
 */
export function AgreementVersionDialog({ vendor, open, onOpenChange }: { vendor: Vendor; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">{open && <VersionForm vendor={vendor} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function VersionForm({ vendor, onDone }: { vendor: Vendor; onDone: () => void }) {
  const add = useAddVendorAgreement(vendor.id);
  const [clientPaid, setClientPaid] = useState(true);
  const [kind, setKind] = useState<VendorPayoutKind>(vendor.payoutKind ?? "PERCENT_OF_CTC");
  // A blank day or days field would fail every rule of its DTO at once; say the one thing missing instead.
  const [missing, setMissing] = useState<{ effectiveFrom?: string; payoutDays?: string }>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const days = wholeOrNull(text("payoutDays"));
    const blank = { effectiveFrom: text("effectiveFrom") === "" ? "Enter the day the version starts." : undefined, payoutDays: days === null ? "Enter the days after joining the payout falls due." : undefined };
    setMissing(blank);
    if (blank.effectiveFrom || days === null) return;
    add.mutate(
      {
        effectiveFrom: text("effectiveFrom"),
        payoutKind: kind,
        payoutBasisPoints: kind === "PERCENT_OF_CTC" ? percentTextToBasisPoints(text("payoutPercent")) : null,
        payoutFlatPaise: kind === "FLAT" ? (rupeeInputToPaise(text("payoutFlat")) ?? null) : null,
        payoutDays: days,
        replacementDays: text("replacementDays") === "" ? null : Number(text("replacementDays")),
        requireClientPaid: clientPaid,
        minSeatDays: text("minSeatDays") === "" ? null : Number(text("minSeatDays")),
        note: text("note") || null,
      },
      {
        onSuccess: (saved) => {
          toast.success(`Version ${saved.version} added for ${vendor.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={add.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Add agreement version</DialogTitle>
        <DialogDescription>
          Placements joining on or after the start day are paid on these terms, in place of the earlier version. Payouts already raised do not change.
        </DialogDescription>
      </DialogHeader>
      <Field id="agreementFrom" name="effectiveFrom" label="Starts on" required error={missing.effectiveFrom} hint="Must be after the start day of the latest version.">
        <Input id="agreementFrom" name="effectiveFrom" type="date" className="tabular sm:max-w-48" />
      </Field>
      <Field id="agreementKind" label="How the vendor is paid" required>
        <Select value={kind} onValueChange={(v) => setKind(VENDOR_PAYOUT_KINDS.find((k) => k === v) ?? kind)}>
          <SelectTrigger id="agreementKind" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VENDOR_PAYOUT_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {VENDOR_PAYOUT_KIND_LABEL[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
        {/* The keys make the two inputs separate elements, so switching kind never carries the old text over. */}
        {kind === "PERCENT_OF_CTC" ? (
          <Field key="percent" id="agreementPercent" name="payoutBasisPoints" label="Percentage of CTC (%)" required hint="Such as 8.33.">
            <Input id="agreementPercent" name="payoutPercent" inputMode="decimal" placeholder="8.33" autoComplete="off" className="tabular" />
          </Field>
        ) : (
          <Field key="flat" id="agreementFlat" name="payoutFlatPaise" label="Flat amount (₹)" required>
            <Input id="agreementFlat" name="payoutFlat" inputMode="decimal" placeholder="50000" autoComplete="off" className="tabular" />
          </Field>
        )}
        <Field id="agreementDays" name="payoutDays" label="Due after joining (days)" required error={missing.payoutDays} hint="0 = due on the joining day.">
          <Input id="agreementDays" name="payoutDays" type="number" inputMode="numeric" min={0} max={MAX_PAYOUT_DAYS} step={1} placeholder="30" className="tabular" />
        </Field>
      </div>
      <Field id="agreementReplacement" name="replacementDays" label="Replacement period (days)" hint="Leave empty if none is agreed under this version.">
        <Input id="agreementReplacement" name="replacementDays" type="number" inputMode="numeric" min={0} max={MAX_PAYOUT_DAYS} step={1} placeholder="90" className="tabular sm:max-w-40" />
      </Field>
      <Field id="agreementSeat" name="minSeatDays" label="Minimum days in seat (days)" hint="The payout is not payable before the person has been in the seat this long. Leave empty for no minimum.">
        <Input id="agreementSeat" name="minSeatDays" type="number" inputMode="numeric" min={0} max={MAX_PAYOUT_DAYS} step={1} placeholder="30" className="tabular sm:max-w-40" />
      </Field>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={clientPaid} onChange={(e) => setClientPaid(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
        <span>
          Payable only after the client invoice is paid
          <span className="block text-xs text-muted-foreground">Untick to let the payout be paid before the client pays.</span>
        </span>
      </label>
      <Field id="agreementNote" name="note" label="Note">
        <Textarea id="agreementNote" name="note" maxLength={MAX_VENDOR_AGREEMENT_NOTE} placeholder="Anything else agreed, for example the signing date" />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={add.isPending}>
          {add.isPending ? "Saving…" : "Add version"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
