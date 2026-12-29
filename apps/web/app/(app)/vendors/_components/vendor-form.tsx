"use client";

import { MAX_PAYOUT_DAYS, MAX_VENDOR_CAP, MAX_VENDOR_PREFERRED_CITIES, MAX_VENDOR_SOURCING_CAPACITY, ROLE_LABEL, VENDOR_SPECIALTIES, VENDOR_SPECIALTY_LABEL, VENDOR_PAYOUT_KIND_LABEL, VENDOR_PAYOUT_KINDS, VENDOR_EDIT_STATUSES, VENDOR_STATUS_LABEL, VENDOR_TYPES, VENDOR_TYPE_LABEL, isOwner, type VendorEditStatus, type VendorPayoutKind, type VendorSpecialty, type VendorType } from "@fa/shared";
import { useEffect, useRef, useState } from "react";
import { Building2, ClipboardCheck, Copy, Handshake, Link2Off, MapPinned, Save, Scale, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ChoiceGroup } from "@/components/patterns/choice-group";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { CustomFieldInputs } from "@/components/patterns/custom-field-inputs";
import { Field } from "@/components/patterns/field";
import { HelperPanel } from "@/components/patterns/helper-panel";
import { ReviewCards, type ReviewSection } from "@/components/patterns/review-cards";
import { stillWrong, WizardLayout, type WizardStep } from "@/components/patterns/wizard-layout";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SheetBody, SheetFooter } from "@/components/ui/sheet";
import { ApiError } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { useCustomFields } from "@/lib/custom-field-list";
import { customAnswersBody, customFieldsBody, customTexts, missingRequired, type CustomTexts } from "@/lib/custom-fields";
import { basisPointsToPercentText, percentTextToBasisPoints } from "@/lib/deductions";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { describePayoutTerms } from "@/lib/vendor-payouts";
import { wholeOrNull } from "@/lib/number-input";
import { useCurrentUser } from "@/lib/session";
import { parseCities } from "./format";
import { useCreateVendor, useDiscardVendorDraft, useIssueVendorDraftLink, useManagerOptions, useRevokeVendorDraftLink, useSaveVendorDraft, useSubmitVendorDraft, useUpdateVendor, type Vendor, type VendorDraft } from "./queries";
import { VendorBaseFields, VendorWorkingLocations, initialLocationRows, type LocationRow } from "./vendor-location-fields";
import { CUSTOM_PREFIX, draftDataFrom, firstFailingStep, firstStepWithFieldError, LAST_VENDOR_WIZARD_STEP, stepProblems, VENDOR_STEP_SUBTITLE, VENDOR_WIZARD_STEPS, vendorCustomRows, vendorReviewMissing, vendorReviewSections, vendorStepValue } from "./vendor-wizard";
import { formatDateTimeWithYear } from "@/lib/datetime";

/** The select's value for "no terms" (`null` cannot be a Select value). */
const NO_TERMS = "none";

const STEP_ICON = { agency: Building2, sourcing: MapPinned, terms: Scale, review: ClipboardCheck } as const;

type VendorBody = components["schemas"]["CreateVendorDto"];

/** The vendor the form holds, as the API takes it, and a reader for the text of an input by name. */
function readVendorFields(form: HTMLFormElement, state: { payoutKind: VendorPayoutKind | null; specialties: VendorSpecialty[]; ownerId: string | null; baseState: string; locations: LocationRow[] }) {
  const { payoutKind, specialties, ownerId, baseState, locations } = state;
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
    // Empty clears each of these; the API checks the formats and says what is wrong by the field (T-1918, D-2011).
    alternatePhone: text("alternatePhone") || null,
    registeredAddress: text("registeredAddress") || null,
    baseState: (baseState || null) as VendorBody["baseState"],
    basePin: text("basePin") || null,
    // Empty rows are left out; a half-filled row goes as typed so the API's sentence shows by the row.
    workingLocations: locations.filter((r) => r.city.trim() || r.state).map((r) => ({ city: r.city.trim(), state: r.state as VendorBody["baseState"] & string })),
    // Only the Owner picks the manager; a Manager's vendors are always their own.
    ...(ownerId === null ? {} : { ownerId }),
  };
  return { fields, text };
}

/**
 * Add vendor (`vendor` null) as the full-page wizard (T-874, D-366; on `WizardLayout` since T-2386, D-22386) or edit vendor
 * (every section at once, inside `VendorFormSheet`). Owner and Managers only. Adding can start from a saved `draft`
 * (T-875, D-384): the wizard opens on the step it was saved on with its text back in place. `onDirty` tells the page
 * that typed text would be lost; `onClose` runs when the draft is discarded.
 */
export function VendorForm({
  vendor,
  draft,
  onCancel,
  onClose,
  onDirty,
  onSaved,
  backLink,
  onBack,
}: {
  vendor: Vendor | null;
  draft: VendorDraft | null;
  onCancel: () => void;
  onClose: () => void;
  onDirty?: (dirty: boolean) => void;
  onSaved: (vendor: Vendor) => void;
  /** The wizard's "Back to <list>" link; default the vendor list. */
  backLink?: { label: string; href: string };
  /** The wizard's back link and breadcrumb link, with their href: the page asks before it throws typed text away. */
  onBack?: (href: string) => void;
}) {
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
  // Set once the vendor is saved: the buttons stay disabled until the page has left, so a second click cannot post twice.
  const [leaving, setLeaving] = useState(false);
  // Set before the save's first request and cleared only when it fails (T-2386c): a second click that lands before the
  // re-render that disables the button finds it set and does nothing, so the draft is never submitted twice.
  const submitting = useRef(false);
  const release = () => {
    submitting.current = false;
  };
  // Every request the final button can fire: a new vendor goes through Save draft then Submit, an edit through Update.
  const pending = create.isPending || update.isPending || submitDraft.isPending || saveDraft.isPending || leaving;
  // Adding is a wizard (T-874, D-366): every step's inputs stay mounted (`hidden` when not current), so one form and one
  // FormData hold the whole vendor. Editing shows every section at once, as before.
  const wizard = vendor === null;
  const [step, setStep] = useState(draft?.step ?? 0);
  const draftText = (name: keyof VendorDraft["data"] & string) => (typeof draft?.data[name] === "string" ? draft.data[name] : undefined);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [review, setReview] = useState<{ sections: ReviewSection[]; missing: string[] } | null>(null);
  // The furthest step opened: the tabs open any step up to it, and the steps before it show as done.
  const [reached, setReached] = useState(draft?.step ?? 0);
  // The tabs' chosen-value lines, refreshed whenever a step is left.
  const [values, setValues] = useState<(string | null)[]>(() =>
    VENDOR_WIZARD_STEPS.map((_, index) =>
      vendorStepValue(index, {
        name: typeof draft?.data.name === "string" ? draft.data.name : "",
        specialties: draft?.data.specialties ?? [],
        payout: null,
      }),
    ),
  );
  const headingRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // Only the wizard guards its close; an edit is one screen and cheap to redo.
  const touch = () => {
    if (wizard) onDirty?.(true);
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
  // Only a refusal moves the focus: an error that clears while the person types must not pull it to another field (T-2395).
  useEffect(() => {
    if (refusals === refusalHandled.current) return;
    refusalHandled.current = refusals;
    const invalid = [...(formRef.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"]') ?? [])];
    invalid.find((el) => !el.closest("[hidden]"))?.focus();
  }, [refusals]);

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
  // Base state and the working city and state pairs (T-1918, D-2011); a draft keeps them too (T-1960, D-2140).
  const [baseState, setBaseState] = useState<string>(vendor?.baseState ?? draft?.data.baseState ?? "");
  const [locations, setLocations] = useState<LocationRow[]>(() => initialLocationRows(vendor, draft?.data.workingLocations));
  const [ownerId, setOwnerId] = useState(vendor?.owner.id ?? me.id);
  // The agency's custom fields (T-2427, D-22407). `typed` holds only the ones changed here; the rest show what is stored.
  const customFields = useCustomFields("VENDOR").data?.items ?? [];
  const [typed, setTyped] = useState<CustomTexts>({});
  const [customErrors, setCustomErrors] = useState<Record<string, string>>({});
  /**
   * The custom values to send. An edit sends only the changed fields (`null` clears), so a value that no longer fits
   * its field (an option since removed) or that someone else changed meanwhile is never sent back; an add sends the
   * filled ones. `errors` also names the required fields left empty, typed or stored (T-2425a).
   */
  const texts: CustomTexts = { ...customTexts(customFields, vendor?.customFields), ...typed };
  const readCustom = () => {
    const changed = customFields.filter((f) => f.id in typed);
    const read = vendor ? customFieldsBody(changed, typed) : customAnswersBody(changed, typed);
    return { body: read.body, errors: { ...read.errors, ...missingRequired(customFields, texts) } };
  };
  const onCustom = (id: string, text: string | string[]) => {
    touch();
    setTyped((t) => ({ ...t, [id]: text }));
    setCustomErrors((found) => without(found, id));
    setProblems((found) => without(found, `${CUSTOM_PREFIX}${id}`));
  };

  // The current manager stays choosable even when they are no longer an active Manager.
  const managerOptions = managers.data?.items.map((m) => ({ id: m.id, name: m.name })) ?? [];
  if (vendor && vendor.owner.id !== me.id && !managerOptions.some((m) => m.id === vendor.owner.id)) {
    managerOptions.unshift({ id: vendor.owner.id, name: vendor.owner.name });
  }

  const read = (form: HTMLFormElement) => readVendorFields(form, { payoutKind, specialties, ownerId: meIsOwner ? ownerId : null, baseState, locations });

  /** Any edit: the wizard is dirty, and an error on screen goes once its field is valid (T-2395). */
  const onEdit = (event: React.FormEvent<HTMLFormElement>) => {
    touch();
    if (!wizard || Object.keys(problems).length === 0) return;
    const now = stepProblems(step, { text: read(event.currentTarget).text, payoutKind, customErrors: readCustom().errors });
    setProblems((shown) => stillWrong(shown, now));
  };

  const goTo = (next: number) => {
    setProblems({});
    if (formRef.current) {
      const { fields, text } = read(formRef.current);
      const payout = describePayoutTerms({ kind: fields.payoutKind, basisPoints: fields.payoutBasisPoints, flatPaise: fields.payoutFlatPaise, days: fields.payoutDays });
      const custom = readCustom();
      const reviewFields = { ...fields, vendorType, status, payout, custom: vendorCustomRows(customFields, custom.body) };
      setValues(VENDOR_WIZARD_STEPS.map((_, index) => vendorStepValue(index, reviewFields)));
      // The review reads the form as it is now; Edit on a card goes back to that step.
      if (next === LAST_VENDOR_WIZARD_STEP) setReview({ sections: vendorReviewSections(reviewFields), missing: vendorReviewMissing({ text, payoutKind, customErrors: custom.errors }) });
    }
    setStep(next);
    setReached((r) => Math.max(r, next));
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || submitting.current) return;
    const { fields, text } = read(event.currentTarget);
    const custom = readCustom();
    // Enter or "Next" on a step before the last: check the step, then move on; nothing is sent yet.
    if (wizard && step < LAST_VENDOR_WIZARD_STEP) {
      const found = stepProblems(step, { text, payoutKind, customErrors: custom.errors });
      if (Object.keys(found).length > 0) {
        setProblems(found);
        setRefusals((n) => n + 1);
      } else goTo(step + 1);
      return;
    }
    // Add vendor checks every step first: the tabs open Review without Continue's checks (T-2386b).
    const failing = wizard ? firstFailingStep({ text, payoutKind, customErrors: custom.errors }) : null;
    if (failing) {
      setProblems(failing.problems);
      setStep(failing.step);
      setRefusals((n) => n + 1);
      return;
    }
    if (!custom.body || Object.keys(custom.errors).length > 0) {
      setCustomErrors(custom.errors);
      setRefusals((n) => n + 1);
      return;
    }
    // Sent even when empty, so the API checks the required ones.
    const withCustom = customFields.length > 0 ? { ...fields, customFields: custom.body } : fields;
    const body = suspended ? withCustom : { ...withCustom, status };
    const onSuccess = (saved: Vendor) => {
      toast.success(vendor ? `${saved.name} updated.` : `${saved.name} added.`);
      setLeaving(true);
      onSaved(saved);
    };
    // The API checks everything again; a refused field sends the wizard back to the step that shows it.
    const onError = (error: Error) => {
      release();
      const refused = wizard && error instanceof ApiError ? firstStepWithFieldError(error.fields) : null;
      if (refused !== null) {
        setStep(refused);
        setRefusals((n) => n + 1);
      }
    };
    submitting.current = true;
    if (vendor) {
      // An unchanged GSTIN is not sent (T-2441, D-22441): one saved before the check-character rule never blocks an edit.
      const { gstin, ...rest } = body;
      const editBody = gstin === (vendor.gstin ?? null) ? rest : body;
      update.mutate({ id: vendor.id, body: editBody }, { onSuccess, onError: release });
      return;
    }
    const submitWith = (id: string) =>
      submitDraft.mutate(
        { id, body: { ...body, vendorType } },
        {
          onSuccess,
          onError,
        },
      );
    if (saved) submitWith(saved.id);
    else {
      // Every add goes through a draft (D-1701).
      saveDraft.mutate(
        { id: null, body: { data: draftDataFrom(text, { vendorType, status, payoutKind, specialties }, { baseState, locations }), step } },
        { onSuccess: (next) => { setSaved(next); submitWith(next.id); }, onError: release },
      );
    }
  };

  // "Save draft" keeps the text as typed (a half-filled phone is fine): nothing is checked, no vendor is made.
  const onSaveDraft = () => {
    const form = formRef.current;
    if (!form) return;
    const { text } = read(form);
    const body = { data: draftDataFrom(text, { vendorType, status, payoutKind, specialties }, { baseState, locations }), step };
    saveDraft.mutate(
      { id: saved?.id ?? null, body },
      {
        onSuccess: (next) => {
          setSaved(next);
          onDirty?.(false);
          toast.success("Draft saved.");
        },
      },
    );
  };

  const fieldError = (name: string) => problems[name] ?? null;
  // The wizard's step title is the `WizardLayout` card heading; editing keeps the plain section labels.
  const heading = (editTitle: string) => (wizard ? null : <p className="text-overline text-muted-foreground uppercase">{editTitle}</p>);
  const section = "grid grid-cols-[minmax(0,1fr)] gap-4";
  const steps: WizardStep[] = VENDOR_WIZARD_STEPS.map((s, index) => ({
    key: s.key,
    label: s.title,
    subtitle: VENDOR_STEP_SUBTITLE[s.key],
    icon: STEP_ICON[s.key],
    value: values[index] ?? null,
  }));
  const isDone = (index: number) => index < reached && index !== step && index < LAST_VENDOR_WIZARD_STEP;

  const fieldSections = (
    <>
        <section hidden={!shown(0)} className={section}>
        {heading("Agency details")}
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
        <VendorBaseFields vendor={vendor} draftText={draftText} baseState={baseState} onBaseState={(next) => { touch(); setBaseState(next); }} />
        <CustomFieldInputs
          fields={customFields}
          texts={texts}
          markRequired
          errors={wizard ? customProblems(problems) : customErrors}
          onChange={onCustom}
        />
        {wizard && customFields.length > 0 && <p className="text-xs text-muted-foreground">Save draft does not keep the additional details. Fill them in when you are ready to add the vendor.</p>}
        </section>
        <section hidden={!shown(1)} className={section}>
        {heading("Specialization and geography")}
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
        <VendorWorkingLocations rows={locations} onChange={(next) => { touch(); setLocations(next); }} />
        </section>
        <section hidden={!shown(2)} className={section}>
        {heading("Submission limits")}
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
        {wizard && review && <ReviewCards sections={review.sections} missing={review.missing} onEdit={goTo} next={{ text: "The vendor is added and opens in the list. It gets its portal login and accepts the vendor agreement when it first signs in; until then it cannot add candidates.", time: "Ready as soon as it is added." }} />}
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
        <FormErrorNote />
        </section>
    </>
  );

  if (wizard) {
    return (
      <Form ref={formRef} error={saveDraft.error ?? save.error} noValidate onInput={onEdit} onSubmit={onSubmit}>
        <WizardLayout
          breadcrumb={[{ label: "Vendors", href: "/vendors" }, { label: "Add vendor" }]}
          title="Add vendor"
          subtitle="A partner agency or freelancer that shares candidates with you."
          back={backLink ?? { label: "Back to vendors", href: "/vendors" }}
          onBack={onBack}
          steps={steps}
          current={step}
          done={isDone}
          onSelect={goTo}
          reachable={(index) => index <= reached}
          headingRef={headingRef}
          progressId="vendor-wizard-progress"
          onCancel={onCancel}
          onPrevious={() => goTo(step - 1)}
          continueLabel={step === LAST_VENDOR_WIZARD_STEP - 1 ? "Continue to review" : "Continue"}
          finalLabel="Add vendor"
          pending={pending}
          extra={
            <Button type="button" variant="outline" disabled={pending} onClick={onSaveDraft}>
              <Save aria-hidden /> {saveDraft.isPending ? "Saving…" : "Save draft"}
            </Button>
          }
          panel={
            <HelperPanel
              icon={Handshake}
              title="A new vendor"
              line="A partner that sends candidates through the vendor portal."
              steps={steps}
              current={step}
              done={isDone}
              tips={[
                "Save draft keeps what you typed for later; the Drafts list and the onboarding tracker resume it.",
                "Only the agency name, city, contact person and phone are required to add the vendor.",
                "The vendor accepts the agreement itself when it first signs in to the vendor portal.",
              ]}
            />
          }
        >
          {saved && <DraftBar draft={saved} onChange={setSaved} onDiscarded={() => { setSaved(null); onClose(); }} />}
          {fieldSections}
        </WizardLayout>
      </Form>
    );
  }

  return (
    <Form ref={formRef} error={save.error} className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
      <SheetBody className="gap-4">{fieldSections}</SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </Button>
      </SheetFooter>
    </Form>
  );
}

/** `problems` without the one of `name`. */
function without(problems: Record<string, string>, name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(problems).filter(([key]) => key !== name));
}

/** The wizard's problems of the custom fields, by field id. */
function customProblems(problems: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(problems).flatMap(([name, problem]) => (name.startsWith(CUSTOM_PREFIX) ? [[name.slice(CUSTOM_PREFIX.length), problem]] : [])));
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
