"use client";

import { MAX_PAYOUT_DAYS, MAX_VENDOR_CAP, MAX_VENDOR_PREFERRED_CITIES, MAX_VENDOR_SOURCING_CAPACITY, ROLE_LABEL, VENDOR_SPECIALTIES, VENDOR_SPECIALTY_LABEL, VENDOR_PAYOUT_KIND_LABEL, VENDOR_PAYOUT_KINDS, VENDOR_EDIT_STATUSES, VENDOR_STATUS_LABEL, VENDOR_TYPES, VENDOR_TYPE_LABEL, isOwner, type VendorEditStatus, type VendorPayoutKind, type VendorSpecialty, type VendorType } from "@fa/shared";
import { useEffect, useRef, useState } from "react";
import { Copy, Link2Off, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ChoiceGroup } from "@/components/patterns/choice-group";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { Field } from "@/components/patterns/field";
import { Stepper } from "@/components/patterns/stepper";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ApiError } from "@/lib/api/errors";
import { basisPointsToPercentText, percentTextToBasisPoints } from "@/lib/deductions";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { describePayoutTerms } from "@/lib/vendor-payouts";
import { wholeOrNull } from "@/lib/number-input";
import { useCurrentUser } from "@/lib/session";
import { parseCities } from "./format";
import { useCreateVendor, useDiscardVendorDraft, useIssueVendorDraftLink, useManagerOptions, useRevokeVendorDraftLink, useSaveVendorDraft, useSubmitVendorDraft, useUpdateVendor, useVendorAgreementTerms, type Vendor, type VendorDraft } from "./queries";
import { draftDataFrom, firstStepWithFieldError, LAST_VENDOR_WIZARD_STEP, stepProblems, VENDOR_WIZARD_STEPS } from "./vendor-wizard";
import { formatDateTimeWithYear } from "@/lib/datetime";

/** The select's value for "no terms" (`null` cannot be a Select value). */
const NO_TERMS = "none";

/**
 * Add vendor (`vendor` null) or edit vendor, in a right-hand sheet. Owner and Managers only. Adding can start from a saved
 * `draft` (T-875, D-384): the wizard opens on the step it was saved on with its text back in place.
 */
export function VendorFormSheet({
  vendor,
  draft,
  open,
  onOpenChange,
  onSaved,
}: {
  vendor: Vendor | null;
  draft: VendorDraft | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (vendor: Vendor) => void;
}) {
  // Adding takes four steps of typing: a stray close (Escape, the overlay, Cancel) asks before it throws that away.
  const [dirty, setDirty] = useState(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const requestClose = (next: boolean) => {
    if (!next && dirty) setConfirmingDiscard(true);
    else onOpenChange(next);
  };
  return (
    <Sheet open={open} onOpenChange={requestClose}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{vendor ? "Edit vendor" : "Add vendor"}</SheetTitle>
          <SheetDescription>{vendor ? vendor.name : "A partner agency that shares candidates with you."}</SheetDescription>
        </SheetHeader>
        {open && <VendorForm key={vendor?.id ?? draft?.id ?? "new"} vendor={vendor} draft={draft} onCancel={() => requestClose(false)} onClose={() => { setDirty(false); onOpenChange(false); }} onDirty={setDirty} onSaved={(saved) => { setDirty(false); onSaved(saved); }} />}
      </SheetContent>
      <ArchiveDialog
        open={confirmingDiscard}
        onOpenChange={setConfirmingDiscard}
        title="Discard this vendor?"
        description="What you entered since the last save is lost. Use Save draft first to keep it."
        confirmLabel="Discard"
        pending={false}
        onConfirm={() => {
          setConfirmingDiscard(false);
          setDirty(false);
          onOpenChange(false);
        }}
      />
    </Sheet>
  );
}

type VendorFields = ReturnType<typeof readVendorFields>["fields"];

/** The vendor the form holds, as the API takes it, and a reader for the text of an input by name. */
function readVendorFields(form: HTMLFormElement, state: { payoutKind: VendorPayoutKind | null; specialties: VendorSpecialty[]; ownerId: string | null }) {
  const { payoutKind, specialties, ownerId } = state;
  const data = new FormData(form);
  const text = (name: string) => String(data.get(name) ?? "").trim();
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
    ...(ownerId === null ? {} : { ownerId }),
  };
  return { fields, text };
}

function VendorForm({ vendor, draft, onCancel, onClose, onDirty, onSaved }: { vendor: Vendor | null; draft: VendorDraft | null; onCancel: () => void; onClose: () => void; onDirty: (dirty: boolean) => void; onSaved: (vendor: Vendor) => void }) {
  const me = useCurrentUser();
  const meIsOwner = isOwner(me.role);
  const create = useCreateVendor();
  const update = useUpdateVendor();
  const submitDraft = useSubmitVendorDraft();
  const saveDraft = useSaveVendorDraft();
  // The draft this form is saved as (T-875, D-384): set by the draft it opened from or by the first "Save draft".
  const [saved, setSaved] = useState<VendorDraft | null>(draft);
  const save = vendor ? update : saved ? submitDraft : create;
  const managers = useManagerOptions(meIsOwner);
  // The agreement shown on the Review step (T-1652, D-1701): accepting names the version read, and a newer version
  // asks again.
  const terms = useVendorAgreementTerms(vendor === null);
  const [acceptedVersion, setAcceptedVersion] = useState<number | null>(null);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const accepted = terms.data !== undefined && acceptedVersion === terms.data.version;

  // Adding is a wizard (T-874, D-366): every step's inputs stay mounted (`hidden` when not current), so one form and one
  // FormData hold the whole vendor. Editing shows every section at once, as before.
  const wizard = vendor === null;
  const [step, setStep] = useState(draft?.step ?? 0);
  const draftText = (name: keyof VendorDraft["data"] & string) => (typeof draft?.data[name] === "string" ? draft.data[name] : undefined);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<VendorFields | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // Only the wizard guards its close; an edit is one screen and cheap to redo.
  const touch = () => {
    if (wizard) onDirty(true);
  };
  const shown = (index: number) => !wizard || step === index;

  // A step change moves focus to its heading so a screen reader announces it; a refused step puts it on the first bad input.
  const moved = useRef(false);
  const [refusals, setRefusals] = useState(0);
  const refusalHandled = useRef(0);
  useEffect(() => {
    if (!wizard) return;
    // After the API refuses a field the focus goes to that field (below), not the heading.
    if (moved.current && refusalHandled.current === refusals) headingRef.current?.focus();
    moved.current = true;
  }, [wizard, step, refusals]);
  useEffect(() => {
    if (Object.keys(problems).length === 0 && refusals === refusalHandled.current) return;
    refusalHandled.current = refusals;
    const invalid = [...(formRef.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"]') ?? [])];
    invalid.find((el) => !el.closest("[hidden]"))?.focus();
  }, [problems, refusals]);

  // A suspended vendor's status changes only by "Reinstate" in the detail sheet (T-854, D-168): no field, nothing sent.
  const suspended = vendor?.status === "SUSPENDED";
  const [status, setStatus] = useState<VendorEditStatus>(vendor && vendor.status !== "SUSPENDED" ? vendor.status : (draft?.data.status ?? "ACTIVE"));
  // Freelancer or agency (T-846, D-294): chosen when the vendor is added, fixed after.
  const [vendorType, setVendorType] = useState<VendorType>(vendor?.vendorType ?? draft?.data.vendorType ?? "AGENCY");
  // How the vendor is paid per placement; `null` = no terms, so no payout is raised (T-702, D-100).
  const [payoutKind, setPayoutKind] = useState<VendorPayoutKind | null>(vendor ? vendor.payoutKind : (draft?.data.payoutKind ?? null));
  // What the vendor sources best (T-876, D-213); none ticked = not stated.
  const [specialties, setSpecialties] = useState<VendorSpecialty[]>(vendor?.specialties ?? draft?.data.specialties ?? []);
  // The Owner manages a vendor they leave unassigned, so "Me" is the default.
  const [ownerId, setOwnerId] = useState(vendor?.owner.id ?? me.id);

  // The current manager stays choosable even when they are no longer an active Manager.
  const managerOptions = managers.data?.items.map((m) => ({ id: m.id, name: m.name })) ?? [];
  if (vendor && vendor.owner.id !== me.id && !managerOptions.some((m) => m.id === vendor.owner.id)) {
    managerOptions.unshift({ id: vendor.owner.id, name: vendor.owner.name });
  }

  const read = (form: HTMLFormElement) => readVendorFields(form, { payoutKind, specialties, ownerId: meIsOwner ? ownerId : null });

  const goTo = (next: number) => {
    setProblems({});
    if (next === LAST_VENDOR_WIZARD_STEP && formRef.current) setSummary(read(formRef.current).fields);
    setStep(next);
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { fields, text } = read(event.currentTarget);
    // Enter or "Next" on a step before the last: check the step, then move on; nothing is sent yet.
    if (wizard && step < LAST_VENDOR_WIZARD_STEP) {
      const found = stepProblems(step, { text, payoutKind });
      if (Object.keys(found).length > 0) setProblems(found);
      else goTo(step + 1);
      return;
    }
    const body = suspended ? fields : { ...fields, status };
    const onSuccess = (saved: Vendor) => {
      toast.success(vendor ? `${saved.name} updated.` : `${saved.name} added.`);
      onSaved(saved);
    };
    // The API checks everything again; a refused field sends the wizard back to the step that shows it.
    const onError = (error: Error) => {
      const refused = wizard && error instanceof ApiError ? firstStepWithFieldError(error.fields) : null;
      if (refused !== null) {
        setStep(refused);
        setRefusals((n) => n + 1);
      }
    };
    if (vendor) {
      update.mutate({ id: vendor.id, body }, { onSuccess });
      return;
    }
    // Adding needs the agreement accepted (T-1652): the version read is sent with the final submit.
    if (!terms.data || !accepted) {
      setAcceptError("Accept the vendor agreement to add the vendor.");
      return;
    }
    setAcceptError(null);
    const submitWith = (id: string) =>
      submitDraft.mutate(
        { id, body: { ...body, vendorType, acceptedAgreementVersion: terms.data.version } },
        {
          onSuccess,
          onError: (error) => {
            onError(error);
            // A newer version was published since it was read: show it and ask again.
            if (error instanceof ApiError && error.status === 409) {
              setAcceptedVersion(null);
              void terms.refetch();
            }
          },
        },
      );
    if (saved) submitWith(saved.id);
    else {
      // Every add goes through a draft, so the agreement acceptance is checked in one place.
      saveDraft.mutate(
        { id: null, body: { data: draftDataFrom(text, { vendorType, status, payoutKind, specialties }), step } },
        { onSuccess: (next) => { setSaved(next); submitWith(next.id); } },
      );
    }
  };

  // "Save draft" keeps the text as typed (a half-filled phone is fine): nothing is checked, no vendor is made.
  const onSaveDraft = () => {
    const form = formRef.current;
    if (!form) return;
    const { text } = read(form);
    const body = { data: draftDataFrom(text, { vendorType, status, payoutKind, specialties }), step };
    saveDraft.mutate(
      { id: saved?.id ?? null, body },
      {
        onSuccess: (next) => {
          setSaved(next);
          onDirty(false);
          toast.success("Draft saved.");
        },
      },
    );
  };

  const fieldError = (name: string) => problems[name] ?? null;
  // The wizard's step title is a focusable heading; editing keeps the plain section labels.
  const heading = (index: number, editTitle: string) =>
    wizard ? (
      <h3 ref={step === index ? headingRef : undefined} tabIndex={-1} aria-describedby="vendor-wizard-progress" className="text-overline text-muted-foreground uppercase outline-none">
        {VENDOR_WIZARD_STEPS[index].title}
      </h3>
    ) : (
      <p className="text-overline text-muted-foreground uppercase">{editTitle}</p>
    );
  const section = "grid grid-cols-[minmax(0,1fr)] gap-4";

  return (
    <Form ref={formRef} error={saveDraft.error ?? save.error} className="flex flex-1 flex-col" noValidate={wizard} onInput={touch} onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        {wizard && saved && <DraftBar draft={saved} onChange={setSaved} onDiscarded={() => { setSaved(null); onClose(); }} />}
        {wizard && <Stepper id="vendor-wizard-progress" label="Add vendor progress" steps={VENDOR_WIZARD_STEPS} current={step} />}
        <section hidden={!shown(0)} className={section}>
        {heading(0, "Agency details")}
        <Field id="vendorType" label="Vendor type" hint={vendor ? "Fixed once the vendor is added." : "Decides which identity and tax details are collected."}>
          <Select value={vendorType} onValueChange={(v) => { touch(); setVendorType(VENDOR_TYPES.find((t) => t === v) ?? "AGENCY"); }} disabled={vendor !== null}>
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
        <Field id="name" error={fieldError("name")} label={vendorType === "FREELANCER" ? "Name" : "Agency name"} required>
          <Input id="name" name="name" required maxLength={160} defaultValue={vendor?.name ?? draftText("name")} placeholder="Deepa Staffing Services" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="city" error={fieldError("city")} label="City" required>
            <Input id="city" name="city" required maxLength={80} defaultValue={vendor?.city ?? draftText("city")} placeholder="Pune" />
          </Field>
          {!suspended && <Field id="status" label="Status">
            <Select value={status} onValueChange={(v) => { touch(); setStatus(VENDOR_EDIT_STATUSES.find((s) => s === v) ?? "ACTIVE"); }}>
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
          <Field id="contactName" error={fieldError("contactName")} label="Contact person" required>
            <Input id="contactName" name="contactName" required maxLength={120} defaultValue={vendor?.contactName ?? draftText("contactName")} placeholder="Deepa" autoComplete="off" />
          </Field>
          <Field id="contactPhone" error={fieldError("contactPhone")} label="Phone" required>
            <Input
              id="contactPhone"
              name="contactPhone"
              type="tel"
              required
              inputMode="tel"
              defaultValue={vendor?.contactPhone ?? draftText("contactPhone")}
              placeholder="+91 98765 43210"
              autoComplete="off"
              className="tabular"
            />
          </Field>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="contactEmail" error={fieldError("contactEmail")} label="Email">
            <Input id="contactEmail" name="contactEmail" type="email" maxLength={254} defaultValue={vendor?.contactEmail ?? draftText("contactEmail") ?? ""} placeholder="contact@agency.in" />
          </Field>
          <Field id="gstin" label="GSTIN">
            <Input
              id="gstin"
              name="gstin"
              maxLength={15}
              defaultValue={vendor?.gstin ?? draftText("gstin") ?? ""}
              placeholder="27AAPFU0939F1ZV"
              autoComplete="off"
              autoCapitalize="characters"
              className="font-mono uppercase"
            />
          </Field>
        </div>
        </section>
        <section hidden={!shown(1)} className={section}>
        {heading(1, "Specialization and geography")}
        <ChoiceGroup
          legend="Specialties"
          hint="Tick what the vendor sources best. None ticked means not stated."
          options={VENDOR_SPECIALTIES}
          labels={VENDOR_SPECIALTY_LABEL}
          chosen={specialties}
          onChange={(next) => { touch(); setSpecialties(next); }}
        />
        <Field id="preferredCities" name="preferredCities" label="Preferred hiring cities" hint={`Separate cities with commas, at most ${MAX_VENDOR_PREFERRED_CITIES}.`}>
          <Input id="preferredCities" name="preferredCities" defaultValue={vendor?.preferredCities.join(", ") ?? draftText("preferredCities") ?? ""} placeholder="Pune, Mumbai, Bengaluru" autoComplete="off" />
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
            defaultValue={vendor?.sourcingCapacity ?? draftText("sourcingCapacity") ?? ""}
            placeholder="40"
            className="tabular sm:max-w-40"
          />
        </Field>
        </section>
        <section hidden={!shown(2)} className={section}>
        {heading(2, "Submission limits")}
        <Field id="maxActiveJobs" name="maxActiveJobs" label="Most active jobs" hint="Jobs the vendor may have open candidates on at once. Leave empty for no limit.">
          <Input id="maxActiveJobs" name="maxActiveJobs" type="number" inputMode="numeric" min={1} max={MAX_VENDOR_CAP} step={1} defaultValue={vendor?.maxActiveJobs ?? draftText("maxActiveJobs") ?? ""} placeholder="No limit" className="tabular sm:max-w-40" />
        </Field>
        <Field id="maxOpenPerJob" name="maxOpenPerJob" label="Most open candidates per job" hint="Candidates the vendor may have in the pipeline of one job at once. Leave empty for no limit.">
          <Input id="maxOpenPerJob" name="maxOpenPerJob" type="number" inputMode="numeric" min={1} max={MAX_VENDOR_CAP} step={1} defaultValue={vendor?.maxOpenPerJob ?? draftText("maxOpenPerJob") ?? ""} placeholder="No limit" className="tabular sm:max-w-40" />
        </Field>
        <p className="text-overline text-muted-foreground uppercase">Payout per placement</p>
        <Field id="payoutKind" label="How the vendor is paid" hint="A payout is raised when a candidate this vendor sent is marked Joined. With no terms, none is raised.">
          <Select value={payoutKind ?? NO_TERMS} onValueChange={(v) => { touch(); setPayoutKind(VENDOR_PAYOUT_KINDS.find((k) => k === v) ?? null); }}>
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
              <Field key="percent" id="payoutPercent" name="payoutBasisPoints" error={fieldError("payoutPercent")} label="Percentage of CTC (%)" required hint="Of the annual CTC entered on the joining, such as 8.33.">
                <Input
                  id="payoutPercent"
                  name="payoutPercent"
                  inputMode="decimal"
                  defaultValue={vendor?.payoutBasisPoints != null ? basisPointsToPercentText(vendor.payoutBasisPoints) : (draftText("payoutPercent") ?? "")}
                  placeholder="8.33"
                  autoComplete="off"
                  className="tabular"
                />
              </Field>
            ) : (
              <Field key="flat" id="payoutFlat" name="payoutFlatPaise" error={fieldError("payoutFlat")} label="Flat amount (₹)" required>
                <Input
                  id="payoutFlat"
                  name="payoutFlat"
                  inputMode="decimal"
                  defaultValue={vendor?.payoutFlatPaise != null ? paiseToRupeeInput(vendor.payoutFlatPaise) : (draftText("payoutFlat") ?? "")}
                  placeholder="50000"
                  autoComplete="off"
                  className="tabular"
                />
              </Field>
            )}
            <Field id="payoutDays" error={fieldError("payoutDays")} label="Due after joining (days)" required hint="0 = due on the joining day.">
              <Input
                id="payoutDays"
                name="payoutDays"
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_PAYOUT_DAYS}
                step={1}
                defaultValue={vendor?.payoutDays ?? draftText("payoutDays") ?? ""}
                placeholder="30"
                className="tabular"
              />
            </Field>
          </div>
        )}
        <Field id="payoutTerms" label="Payout note">
          <Input id="payoutTerms" name="payoutTerms" maxLength={200} defaultValue={vendor?.payoutTerms ?? draftText("payoutTerms") ?? ""} placeholder="Anything else agreed about payouts" />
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
            defaultValue={vendor?.replacementDays ?? draftText("replacementDays") ?? ""}
            placeholder="90"
            className="tabular sm:max-w-40"
          />
        </Field>
        </section>
        <section hidden={!shown(3)} className={section}>
        {wizard && heading(3, "")}
        {wizard && summary && <VendorSummary fields={summary} status={status} />}
        {meIsOwner && (
          <Field id="ownerId" label="Manager" required>
            <Select value={ownerId} onValueChange={(v) => { touch(); setOwnerId(v); }}>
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
        {wizard && (
          <div className="grid gap-2 rounded-md border p-3">
            <p className="text-sm font-medium">Vendor agreement{terms.data ? ` (version ${terms.data.version})` : ""}</p>
            <p className="max-h-40 overflow-y-auto text-sm whitespace-pre-wrap text-muted-foreground" tabIndex={0}>
              {terms.data?.body ?? "Loading the agreement…"}
            </p>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={accepted}
                disabled={!terms.data}
                aria-invalid={acceptError !== null}
                aria-describedby={acceptError ? "agreement-error" : undefined}
                onChange={(e) => { touch(); setAcceptError(null); setAcceptedVersion(e.target.checked && terms.data ? terms.data.version : null); }}
              />
              <span>The vendor has agreed to the terms above.</span>
            </label>
            {acceptError && <p id="agreement-error" role="alert" className="text-sm text-destructive">{acceptError}</p>}
          </div>
        )}
        <FormErrorNote />
        </section>
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        {wizard && (
          <Button type="button" variant="outline" disabled={saveDraft.isPending} onClick={onSaveDraft}>
            <Save aria-hidden /> {saveDraft.isPending ? "Saving…" : "Save draft"}
          </Button>
        )}
        {wizard && step > 0 && (
          <Button type="button" variant="outline" onClick={() => goTo(step - 1)}>
            Back
          </Button>
        )}
        <Button type="submit" disabled={save.isPending}>
          {wizard && step < LAST_VENDOR_WIZARD_STEP ? "Next" : save.isPending ? "Saving…" : vendor ? "Save changes" : "Add vendor"}
        </Button>
      </SheetFooter>
    </Form>
  );
}

/** The last step's read-back of what will be sent; nothing here is editable, "Back" goes to the step that is. */
function VendorSummary({ fields, status }: { fields: VendorFields; status: VendorEditStatus }) {
  const payout = describePayoutTerms({ kind: fields.payoutKind, basisPoints: fields.payoutBasisPoints, flatPaise: fields.payoutFlatPaise, days: fields.payoutDays });
  const rows: [string, string | null][] = [
    ["Name", fields.name],
    ["City", fields.city],
    ["Contact", `${fields.contactName}, ${fields.contactPhone}`],
    ["Email", fields.contactEmail],
    ["GSTIN", fields.gstin],
    ["Status", VENDOR_STATUS_LABEL[status]],
    ["Specialties", fields.specialties.map((s) => VENDOR_SPECIALTY_LABEL[s]).join(", ") || null],
    ["Hiring cities", fields.preferredCities.join(", ") || null],
    ["Sourcing capacity", fields.sourcingCapacity === null ? null : `${fields.sourcingCapacity} a month`],
    ["Most active jobs", fields.maxActiveJobs === null ? null : String(fields.maxActiveJobs)],
    ["Most open per job", fields.maxOpenPerJob === null ? null : String(fields.maxOpenPerJob)],
    ["Payout", payout],
    ["Payout note", fields.payoutTerms],
    ["Replacement period", fields.replacementDays === null ? null : `${fields.replacementDays} days after joining`],
  ];
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-2 rounded-md border p-3 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words">{value ?? "Not stated"}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * What a saved draft offers (T-875, D-384 to D-386): when it expires, a resume link to copy (a new one replaces the old; it
 * carries a random token, nothing about the vendor), revoking that link, and throwing the draft away.
 */
function DraftBar({ draft, onChange, onDiscarded }: { draft: VendorDraft; onChange: (draft: VendorDraft) => void; onDiscarded: () => void }) {
  const issue = useIssueVendorDraftLink();
  const revoke = useRevokeVendorDraftLink();
  const discard = useDiscardVendorDraft();
  const [link, setLink] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const copyLink = () =>
    issue.mutate(draft.id, {
      onSuccess: async ({ draft: next, token }) => {
        onChange(next);
        const url = `${window.location.origin}/vendors#resume=${token}`;
        setLink(url);
        try {
          await navigator.clipboard.writeText(url);
          toast.success("Resume link copied.");
        } catch {
          toast.message("Copy the resume link from the box.");
        }
      },
    });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-md border bg-muted/40 p-3 text-sm" role="group" aria-label="Saved draft">
      <p>
        Draft saved. It stays open until {formatDateTimeWithYear(draft.expiresAt)}; saving again extends it.
        {draft.hasLink && draft.linkExpiresAt && <> Resume link works until {formatDateTimeWithYear(draft.linkExpiresAt)}.</>}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={issue.isPending} onClick={copyLink}>
          <Copy aria-hidden /> {draft.hasLink ? "New resume link" : "Copy resume link"}
        </Button>
        {draft.hasLink && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={revoke.isPending}
            onClick={() =>
              revoke.mutate(draft.id, {
                onSuccess: (next) => {
                  onChange(next);
                  setLink(null);
                  toast.success("Resume link turned off.");
                },
              })
            }
          >
            <Link2Off aria-hidden /> Turn off link
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(true)}>
          <Trash2 aria-hidden /> Discard draft
        </Button>
      </div>
      {link && <Input readOnly aria-label="Resume link" value={link} onFocus={(event) => event.currentTarget.select()} className="font-mono text-xs" />}
      <ArchiveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Discard this draft?"
        description="The saved draft and its resume link are deleted. No vendor is added."
        confirmLabel="Discard draft"
        pending={discard.isPending}
        onConfirm={() =>
          discard.mutate(draft.id, {
            onSuccess: () => {
              setConfirming(false);
              toast.success("Draft discarded.");
              onDiscarded();
            },
          })
        }
      />
    </div>
  );
}
