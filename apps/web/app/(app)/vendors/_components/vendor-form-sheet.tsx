"use client";

import { ROLE_LABEL, VENDOR_STATUS_LABEL, VENDOR_STATUSES, isOwner, type VendorStatus } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCurrentUser } from "@/lib/session";
import { useCreateVendor, useManagerOptions, useUpdateVendor, type Vendor } from "./queries";

/** Add vendor (`vendor` null) or edit vendor, in a right-hand sheet. Owner and Managers only. */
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
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{vendor ? "Edit vendor" : "Add vendor"}</SheetTitle>
          <SheetDescription>{vendor ? vendor.name : "A partner agency that shares candidates with you."}</SheetDescription>
        </SheetHeader>
        {open && <VendorForm key={vendor?.id ?? "new"} vendor={vendor} onCancel={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

function VendorForm({ vendor, onCancel, onSaved }: { vendor: Vendor | null; onCancel: () => void; onSaved: (vendor: Vendor) => void }) {
  const me = useCurrentUser();
  const meIsOwner = isOwner(me.role);
  const create = useCreateVendor();
  const update = useUpdateVendor();
  const save = vendor ? update : create;
  const managers = useManagerOptions(meIsOwner);

  const [status, setStatus] = useState<VendorStatus>(vendor?.status ?? "ACTIVE");
  // The Owner manages a vendor they leave unassigned, so "Me" is the default.
  const [ownerId, setOwnerId] = useState(vendor?.owner.id ?? me.id);

  // The current manager stays choosable even when they are no longer an active Manager.
  const managerOptions = managers.data?.items.map((m) => ({ id: m.id, name: m.name })) ?? [];
  if (vendor && vendor.owner.id !== me.id && !managerOptions.some((m) => m.id === vendor.owner.id)) {
    managerOptions.unshift({ id: vendor.owner.id, name: vendor.owner.name });
  }

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const body = {
      name: text("name"),
      city: text("city"),
      contactName: text("contactName"),
      contactPhone: text("contactPhone"),
      contactEmail: text("contactEmail") || null,
      gstin: text("gstin") || null,
      payoutTerms: text("payoutTerms") || null,
      // Empty clears it; a number the API refuses (negative, fractional) shows next to the field.
      replacementDays: text("replacementDays") === "" ? null : Number(text("replacementDays")),
      status,
      // Only the Owner picks the manager; a Manager's vendors are always their own.
      ...(meIsOwner ? { ownerId } : {}),
    };
    const onSuccess = (saved: Vendor) => {
      toast.success(vendor ? `${saved.name} updated.` : `${saved.name} added.`);
      onSaved(saved);
    };
    if (vendor) update.mutate({ id: vendor.id, body }, { onSuccess });
    else create.mutate(body, { onSuccess });
  };

  return (
    <Form error={save.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <p className="text-overline text-muted-foreground uppercase">Agency details</p>
        <Field id="name" label="Agency name" required>
          <Input id="name" name="name" required maxLength={160} defaultValue={vendor?.name} placeholder="Deepa Staffing Services" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="city" label="City" required>
            <Input id="city" name="city" required maxLength={80} defaultValue={vendor?.city} placeholder="Pune" />
          </Field>
          <Field id="status" label="Status">
            <Select value={status} onValueChange={(v) => setStatus(VENDOR_STATUSES.find((s) => s === v) ?? "ACTIVE")}>
              <SelectTrigger id="status" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VENDOR_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {VENDOR_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="contactName" label="Contact person" required>
            <Input id="contactName" name="contactName" required maxLength={120} defaultValue={vendor?.contactName} placeholder="Deepa" autoComplete="off" />
          </Field>
          <Field id="contactPhone" label="Phone" required>
            <Input
              id="contactPhone"
              name="contactPhone"
              type="tel"
              required
              inputMode="tel"
              defaultValue={vendor?.contactPhone}
              placeholder="+91 98765 43210"
              autoComplete="off"
              className="tabular"
            />
          </Field>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="contactEmail" label="Email">
            <Input id="contactEmail" name="contactEmail" type="email" maxLength={254} defaultValue={vendor?.contactEmail ?? ""} placeholder="contact@agency.in" />
          </Field>
          <Field id="gstin" label="GSTIN">
            <Input
              id="gstin"
              name="gstin"
              maxLength={15}
              defaultValue={vendor?.gstin ?? ""}
              placeholder="27AAPFU0939F1ZV"
              autoComplete="off"
              autoCapitalize="characters"
              className="font-mono uppercase"
            />
          </Field>
        </div>
        <Field id="payoutTerms" label="Payout terms">
          <Input id="payoutTerms" name="payoutTerms" maxLength={200} defaultValue={vendor?.payoutTerms ?? ""} placeholder="8.33% of CTC, 30 days after joining" />
        </Field>
        <Field id="replacementDays" label="Replacement period (days)" hint="Days after joining within which the vendor replaces a candidate who leaves. Leave empty if not agreed.">
          <Input
            id="replacementDays"
            name="replacementDays"
            type="number"
            inputMode="numeric"
            min={0}
            max={3650}
            step={1}
            defaultValue={vendor?.replacementDays ?? ""}
            placeholder="90"
            className="tabular sm:max-w-40"
          />
        </Field>
        {meIsOwner && (
          <Field id="ownerId" label="Manager" required>
            <Select value={ownerId} onValueChange={setOwnerId}>
              <SelectTrigger id="ownerId" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={me.id}>Me ({ROLE_LABEL[me.role]})</SelectItem>
                {managerOptions.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : vendor ? "Save changes" : "Add vendor"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
