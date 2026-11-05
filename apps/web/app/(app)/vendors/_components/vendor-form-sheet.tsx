"use client";

import { MAX_PAYOUT_DAYS, MAX_VENDOR_CAP, MAX_VENDOR_PREFERRED_CITIES, MAX_VENDOR_SOURCING_CAPACITY, ROLE_LABEL, VENDOR_SPECIALTIES, VENDOR_SPECIALTY_LABEL, VENDOR_PAYOUT_KIND_LABEL, VENDOR_PAYOUT_KINDS, VENDOR_EDIT_STATUSES, VENDOR_STATUS_LABEL, VENDOR_TYPES, VENDOR_TYPE_LABEL, isOwner, type VendorEditStatus, type VendorPayoutKind, type VendorSpecialty, type VendorType } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ChoiceGroup } from "@/components/patterns/choice-group";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { basisPointsToPercentText, percentTextToBasisPoints } from "@/lib/deductions";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { wholeOrNull } from "@/lib/number-input";
import { useCurrentUser } from "@/lib/session";
import { parseCities } from "./format";
import { useCreateVendor, useManagerOptions, useUpdateVendor, type Vendor } from "./queries";

/** The select's value for "no terms" (`null` cannot be a Select value). */
const NO_TERMS = "none";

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

  // A suspended vendor's status changes only by "Reinstate" in the detail sheet (T-854, D-168): no field, nothing sent.
  const suspended = vendor?.status === "SUSPENDED";
  const [status, setStatus] = useState<VendorEditStatus>(vendor && vendor.status !== "SUSPENDED" ? vendor.status : "ACTIVE");
  // Freelancer or agency (T-846, D-294): chosen when the vendor is added, fixed after.
  const [vendorType, setVendorType] = useState<VendorType>(vendor?.vendorType ?? "AGENCY");
  // How the vendor is paid per placement; `null` = no terms, so no payout is raised (T-702, D-100).
  const [payoutKind, setPayoutKind] = useState<VendorPayoutKind | null>(vendor?.payoutKind ?? null);
  // What the vendor sources best (T-876, D-213); none ticked = not stated.
  const [specialties, setSpecialties] = useState<VendorSpecialty[]>(vendor?.specialties ?? []);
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
    const fields = {
      name: text("name"),
      city: text("city"),
      contactName: text("contactName"),
      contactPhone: text("contactPhone"),
      contactEmail: text("contactEmail") || null,
      gstin: text("gstin") || null,
      payoutTerms: text("payoutTerms") || null,
      // Only the chosen kind's amount is sent; the others are cleared. The API checks the pair and says what is missing.
      payoutKind,
      payoutBasisPoints: payoutKind === "PERCENT_OF_CTC" ? percentTextToBasisPoints(text("payoutPercent")) : null,
      payoutFlatPaise: payoutKind === "FLAT" ? (rupeeInputToPaise(text("payoutFlat")) ?? null) : null,
      payoutDays: payoutKind === null ? null : wholeOrNull(text("payoutDays")),
      // Empty clears it; a number the API refuses (negative, fractional) shows next to the field.
      replacementDays: text("replacementDays") === "" ? null : Number(text("replacementDays")),
      specialties,
      preferredCities: parseCities(text("preferredCities")),
      // Empty clears it; a number the API refuses (zero, fractional) shows next to the field.
      sourcingCapacity: text("sourcingCapacity") === "" ? null : Number(text("sourcingCapacity")),
      // Empty = no limit; a number the API refuses shows next to the field.
      maxActiveJobs: text("maxActiveJobs") === "" ? null : Number(text("maxActiveJobs")),
      maxOpenPerJob: text("maxOpenPerJob") === "" ? null : Number(text("maxOpenPerJob")),
      // Only the Owner picks the manager; a Manager's vendors are always their own.
      ...(meIsOwner ? { ownerId } : {}),
    };
    const body = suspended ? fields : { ...fields, status };
    const onSuccess = (saved: Vendor) => {
      toast.success(vendor ? `${saved.name} updated.` : `${saved.name} added.`);
      onSaved(saved);
    };
    if (vendor) update.mutate({ id: vendor.id, body }, { onSuccess });
    else create.mutate({ ...body, vendorType }, { onSuccess });
  };

  return (
    <Form error={save.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <p className="text-overline text-muted-foreground uppercase">Agency details</p>
        <Field id="vendorType" label="Vendor type" hint={vendor ? "Fixed once the vendor is added." : "Decides which identity and tax details are collected."}>
          <Select value={vendorType} onValueChange={(v) => setVendorType(VENDOR_TYPES.find((t) => t === v) ?? "AGENCY")} disabled={vendor !== null}>
            <SelectTrigger id="vendorType" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VENDOR_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {VENDOR_TYPE_LABEL[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="name" label={vendorType === "FREELANCER" ? "Name" : "Agency name"} required>
          <Input id="name" name="name" required maxLength={160} defaultValue={vendor?.name} placeholder="Deepa Staffing Services" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="city" label="City" required>
            <Input id="city" name="city" required maxLength={80} defaultValue={vendor?.city} placeholder="Pune" />
          </Field>
          {!suspended && <Field id="status" label="Status">
            <Select value={status} onValueChange={(v) => setStatus(VENDOR_EDIT_STATUSES.find((s) => s === v) ?? "ACTIVE")}>
              <SelectTrigger id="status" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VENDOR_EDIT_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {VENDOR_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>}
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
        <p className="text-overline text-muted-foreground uppercase">Specialization and geography</p>
        <ChoiceGroup
          legend="Specialties"
          hint="Tick what the vendor sources best. None ticked means not stated."
          options={VENDOR_SPECIALTIES}
          labels={VENDOR_SPECIALTY_LABEL}
          chosen={specialties}
          onChange={setSpecialties}
        />
        <Field id="preferredCities" name="preferredCities" label="Preferred hiring cities" hint={`Separate cities with commas, at most ${MAX_VENDOR_PREFERRED_CITIES}.`}>
          <Input id="preferredCities" name="preferredCities" defaultValue={vendor?.preferredCities.join(", ") ?? ""} placeholder="Pune, Mumbai, Bengaluru" autoComplete="off" />
        </Field>
        <Field id="sourcingCapacity" name="sourcingCapacity" label="Sourcing capacity (candidates a month)" hint="How many candidates the vendor says it can supply a month. Leave empty if not stated.">
          <Input
            id="sourcingCapacity"
            name="sourcingCapacity"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_VENDOR_SOURCING_CAPACITY}
            step={1}
            defaultValue={vendor?.sourcingCapacity ?? ""}
            placeholder="40"
            className="tabular sm:max-w-40"
          />
        </Field>
        <p className="text-overline text-muted-foreground uppercase">Submission limits</p>
        <Field id="maxActiveJobs" name="maxActiveJobs" label="Most active jobs" hint="Jobs the vendor may have open candidates on at once. Leave empty for no limit.">
          <Input id="maxActiveJobs" name="maxActiveJobs" type="number" inputMode="numeric" min={1} max={MAX_VENDOR_CAP} step={1} defaultValue={vendor?.maxActiveJobs ?? ""} placeholder="No limit" className="tabular sm:max-w-40" />
        </Field>
        <Field id="maxOpenPerJob" name="maxOpenPerJob" label="Most open candidates per job" hint="Candidates the vendor may have in the pipeline of one job at once. Leave empty for no limit.">
          <Input id="maxOpenPerJob" name="maxOpenPerJob" type="number" inputMode="numeric" min={1} max={MAX_VENDOR_CAP} step={1} defaultValue={vendor?.maxOpenPerJob ?? ""} placeholder="No limit" className="tabular sm:max-w-40" />
        </Field>
        <p className="text-overline text-muted-foreground uppercase">Payout per placement</p>
        <Field id="payoutKind" label="How the vendor is paid" hint="A payout is raised when a candidate this vendor sent is marked Joined. With no terms, none is raised.">
          <Select value={payoutKind ?? NO_TERMS} onValueChange={(v) => setPayoutKind(VENDOR_PAYOUT_KINDS.find((k) => k === v) ?? null)}>
            <SelectTrigger id="payoutKind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_TERMS}>No payout terms</SelectItem>
              {VENDOR_PAYOUT_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {VENDOR_PAYOUT_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {payoutKind !== null && (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
            {/* The keys make the two inputs separate elements, so switching kind never carries the old text over. */}
            {payoutKind === "PERCENT_OF_CTC" ? (
              <Field key="percent" id="payoutPercent" name="payoutBasisPoints" label="Percentage of CTC (%)" required hint="Of the annual CTC entered on the joining, such as 8.33.">
                <Input
                  id="payoutPercent"
                  name="payoutPercent"
                  inputMode="decimal"
                  defaultValue={vendor?.payoutBasisPoints != null ? basisPointsToPercentText(vendor.payoutBasisPoints) : ""}
                  placeholder="8.33"
                  autoComplete="off"
                  className="tabular"
                />
              </Field>
            ) : (
              <Field key="flat" id="payoutFlat" name="payoutFlatPaise" label="Flat amount (₹)" required>
                <Input
                  id="payoutFlat"
                  name="payoutFlat"
                  inputMode="decimal"
                  defaultValue={vendor?.payoutFlatPaise != null ? paiseToRupeeInput(vendor.payoutFlatPaise) : ""}
                  placeholder="50000"
                  autoComplete="off"
                  className="tabular"
                />
              </Field>
            )}
            <Field id="payoutDays" label="Due after joining (days)" required hint="0 = due on the joining day.">
              <Input
                id="payoutDays"
                name="payoutDays"
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_PAYOUT_DAYS}
                step={1}
                defaultValue={vendor?.payoutDays ?? ""}
                placeholder="30"
                className="tabular"
              />
            </Field>
          </div>
        )}
        <Field id="payoutTerms" label="Payout note">
          <Input id="payoutTerms" name="payoutTerms" maxLength={200} defaultValue={vendor?.payoutTerms ?? ""} placeholder="Anything else agreed about payouts" />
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
