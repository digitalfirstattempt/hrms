"use client";

import {
  canManageJobApplications,
  canSeeRequirementFee,
  isOwner,
  MAX_JOB_DESCRIPTION,
  REQUIREMENT_PAYMENT_TERMS_MAX_DAYS,
  REQUIREMENT_GENDER_LABEL,
  REQUIREMENT_GENDERS,
  REQUIREMENT_FEE_FIELD,
  REQUIREMENT_FILLED_RULE_LABEL,
  CONFIDENTIAL_CLIENT_LABEL,
  REQUIREMENT_FILLED_RULES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_PRIORITY_LABEL,
  REQUIREMENT_SALARY_BASES,
  REQUIREMENT_SALARY_BASIS_LABEL,
  REQUIREMENT_STATUS_LABEL,
  REQUIREMENT_STATUSES,
  requirementFeeBasisOptionLabel,
  type RequirementFilledRule,
  type RequirementGender,
  type RequirementPriority,
  type RequirementSalaryBasis,
  type RequirementStatus,
} from "@fa/shared";
import { BriefcaseBusiness, ClipboardCheck, ClipboardPlus, IndianRupee, UserSearch } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { CustomFieldsSection } from "@/components/patterns/custom-fields-section";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { HelperPanel } from "@/components/patterns/helper-panel";
import type { PickerOption } from "@/components/patterns/option-picker";
import { ReviewCards, type ReviewSection } from "@/components/patterns/review-cards";
import { WizardLayout, type WizardStep } from "@/components/patterns/wizard-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCustomFields } from "@/lib/custom-field-list";
import { customTexts, type CustomTexts } from "@/lib/custom-fields";
import { basisPointsToPercentInput, paiseToRupeeInput } from "@/lib/money";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { ClientPicker } from "@/components/patterns/client-picker";
import { ClientQuestionsList } from "@/components/patterns/client-questions-inline";
import { JobDescriptionWriter, type JobDescriptionSource } from "./job-description-writer";
import { canAssignRequirements, statusChoices, statusNeedsRequest } from "./format";
import { JdFeeSlabs } from "./jd-fee-slabs";
import { slabRowsOf, type SlabRow } from "./jd-fields";
import { useAskStatus, useCreateRequirement, useUpdateRequirement, useUploadJdFile, type Requirement } from "./queries";
import { JD_FILE_ACCEPT, jdFileProblem } from "./requirement-jd-file";
import { RecipientChooser, toggled, type Chosen } from "./requirement-recipients";
import {
  autoReopenOf,
  confidentialOf,
  customProblemKey,
  customProblems,
  firstStepOf,
  LAST_REQUIREMENT_STEP,
  MAX_OPENINGS,
  changedRequirementFields,
  readRequirementForm,
  REQUIREMENT_REVIEW_STEP,
  REQUIREMENT_STEP_SUBTITLE,
  REQUIREMENT_WIZARD_STEPS,
  requirementHints,
  requirementReviewSections,
  requirementStepValue,
  reviewMissing,
  stepProblems,
  requirementListHref,
  withProblem,
  withoutEditedProblem,
  type RequirementFormInput,
} from "./requirement-wizard";

const STEP_ICON = { role: BriefcaseBusiness, profile: UserSearch, commercials: IndianRupee, review: ClipboardCheck } as const;

/** The review step's read-back, taken when the review opens. */
type Review = { sections: ReviewSection[]; missing: string[] };

/**
 * Add requirement (`requirement` null) or edit requirement as a full-page wizard (T-2386, D-22386, spec PT-7 and PT-8,
 * D-22384): Client & role, Candidate profile, Commercials & sharing and a Review step, with the helper panel on the
 * right. The steps, checks and request body are those of the T-2374 sheet (D-22374). Owner and Managers only.
 */
export function RequirementWizardForm({
  requirement: loaded,
  onCancel,
  onSaved,
  onBack,
  onDirty,
}: {
  requirement: Requirement | null;
  onCancel: () => void;
  onSaved: (requirement: Requirement) => void;
  /** The back link and the breadcrumb's list link, with their href: the page asks before it throws typed text away. */
  onBack?: (href: string) => void;
  /** Called with `true` once anything is typed or chosen, so the page can guard leaving (T-2386b). */
  onDirty?: (dirty: boolean) => void;
}) {
  // What the inputs were filled from: a reload of the record behind the open form never changes what counts as edited (T-2507).
  const [requirement] = useState(loaded);
  const create = useCreateRequirement();
  const update = useUpdateRequirement();
  const save = requirement ? update : create;
  const ask = useAskStatus();
  const upload = useUploadJdFile();
  // T-2151 (FLOW-012): the add form takes the JD file and uploads it once the create returns the id.
  const [jdFile, setJdFile] = useState<File | null>(null);
  const role = useCurrentUser().role;
  // Send it on while adding it (T-2454): people need requirements assign, vendors need vendors assign; an edit has no such part.
  const canSendPeople = useCan("requirements", "assign") && canAssignRequirements(role);
  const canSendVendors = useCan("vendors", "assign");
  const showSendTo = requirement === null && (canSendPeople || canSendVendors);
  const [sendPeople, setSendPeople] = useState<Chosen>(new Map());
  const [sendVendors, setSendVendors] = useState<Chosen>(new Map());
  // On hold and Closed need the Owner's approval, so for a Manager they become a request with a reason (T-1734).
  const [reason, setReason] = useState("");
  // A requirement never moves to another client, so only the add form picks one (D-015).
  const [client, setClient] = useState<PickerOption | null>(null);
  const [status, setStatus] = useState<RequirementStatus>(requirement?.status ?? "OPEN");
  const requesting = requirement !== null && statusNeedsRequest(role, requirement.status, status);
  const [priority, setPriority] = useState<RequirementPriority>(requirement?.priority ?? "MEDIUM");
  const [filledRule, setFilledRule] = useState<RequirementFilledRule>(requirement?.filledRule ?? "OFF");
  const [autoReopen, setAutoReopen] = useState(autoReopenOf(requirement?.autoReopen));
  // Publish on website (T-1739): only Owner and Manager see it; the API refuses everyone else.
  const canPublish = canManageJobApplications(role);
  const [publish, setPublish] = useState(requirement?.publishedOnWebsite ?? false);
  // JD fields (T-1697): every role that edits sees them; the commercials only the fee roles (D-022).
  const withCommercials = canSeeRequirementFee(role);
  const [gender, setGender] = useState<RequirementGender>(requirement?.gender ?? "ANY");
  // T-2054: what the salary range means. Spec R4 (T-2374): "Confidential client" on = the name is hidden (`showClientName` false).
  const [salaryBasis, setSalaryBasis] = useState<RequirementSalaryBasis>(requirement?.salaryBasis ?? "MONTHLY_CTC");
  const [confidential, setConfidential] = useState(confidentialOf(requirement?.showClientName ?? false));
  // T-2151 (FLOW-013): the JD's own fee basis (empty = the client's) and salary slabs, fee roles only.
  const [feeCtcBasis, setFeeCtcBasis] = useState<RequirementSalaryBasis | null>(requirement?.feeCtcBasis ?? null);
  const [slabRows, setSlabRows] = useState<SlabRow[]>(slabRowsOf(requirement?.feeSlabs));
  // The description is controlled so "Write with AI" can fill it; `before` is what it held, for Undo.
  const [description, setDescription] = useState(requirement?.description ?? "");
  const [before, setBefore] = useState<string | null>(null);
  // What filled it: the AI service or the template used when AI is off (T-2386c), for the note under the box.
  const [filledBy, setFilledBy] = useState<JobDescriptionSource>("AI");
  // The agency's own job fields (T-2426, D-22407). `typed` holds only what was edited, so fields that load after the form
  // opens still start from their saved values.
  const customFields = useCustomFields("REQUIREMENT").data?.items ?? [];
  const [typedCustom, setTypedCustom] = useState<CustomTexts>({});
  const customValues: CustomTexts = { ...customTexts(customFields, requirement?.customFields), ...typedCustom };
  // Set once the save succeeded: the buttons stay disabled until the page has left, so a second click cannot post twice.
  const [leaving, setLeaving] = useState(false);
  // Set before the save's request and cleared only when it fails (T-2386c): a second click that lands before the
  // re-render that disables the button finds it set and does nothing.
  const submitting = useRef(false);
  const finish = (saved: Requirement) => {
    setLeaving(true);
    onSaved(saved);
  };
  const touch = () => onDirty?.(true);
  // A changed field drops its own client-side message (and its range pair's), so a corrected value stops looking wrong.
  const onFormChange = (event: React.FormEvent<HTMLFormElement>) => {
    touch();
    const name = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ? event.target.name : "";
    if (name !== "") setProblems((prev) => withoutEditedProblem(prev, name));
  };
  const pending = save.isPending || upload.isPending || ask.isPending || leaving;
  const titleRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The wizard (T-2374, T-2386): every step's inputs stay mounted (`hidden` when not current), so one form and one
  // FormData hold the whole requirement. Adding moves forward with Continue to the Review step, which saves; editing
  // opens on step 1 with every step, Review included, open from the tabs.
  const editing = requirement !== null;
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(editing ? REQUIREMENT_REVIEW_STEP : 0);
  const [done, setDone] = useState<boolean[]>(REQUIREMENT_WIZARD_STEPS.map(() => editing));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [review, setReview] = useState<Review | null>(null);
  // The tabs' chosen-value lines, refreshed whenever a step is left.
  const [values, setValues] = useState<(string | null)[]>(() =>
    REQUIREMENT_WIZARD_STEPS.map((_, index) =>
      requirement ? requirementStepValue(index, { text: (name) => (name === "title" ? requirement.title : ""), confidential: confidentialOf(requirement.showClientName) }) : null,
    ),
  );
  // Bumped when a check or the API refuses, so focus goes to the first bad input of the step shown.
  const [refusals, setRefusals] = useState(0);
  const moved = useRef(false);
  const refusalHandled = useRef(0);

  useEffect(() => {
    if (moved.current && refusalHandled.current === refusals) headingRef.current?.focus();
    moved.current = true;
  }, [step, refusals]);
  useEffect(() => {
    if (refusals === refusalHandled.current) return;
    refusalHandled.current = refusals;
    const invalid = [...(formRef.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"]') ?? [])];
    (invalid.find((el) => !el.closest("[hidden]")) ?? headingRef.current)?.focus();
  }, [refusals]);

  const formInput = (): RequirementFormInput => {
    const data = formRef.current ? new FormData(formRef.current) : null;
    return {
      editing: requirement,
      clientId: client?.id ?? null,
      text: (name) => String(data?.get(name) ?? "").trim(),
      status,
      priority,
      filledRule,
      autoReopen,
      gender,
      salaryBasis,
      confidential,
      feeCtcBasis,
      slabRows,
      publish,
      description,
      requesting,
      reason,
      jdFileProblem: jdFile ? jdFileProblem(jdFile) : null,
      withCommercials,
      canPublish,
      customFields,
      customTexts: customValues,
    };
  };
  const check = () => readRequirementForm(formInput());
  const markDone = (index: number, value: boolean) => setDone((prev) => prev.map((d, i) => (i === index ? value : d)));
  const goTo = (next: number) => {
    // Leaving a step ticks it in the helper panel when nothing on it is wrong; no message shows until Continue or Save.
    const input = formInput();
    const result = readRequirementForm(input);
    if (step < REQUIREMENT_REVIEW_STEP) markDone(step, "fields" in result || Object.keys(stepProblems(step, result.problems)).length === 0);
    setValues(REQUIREMENT_WIZARD_STEPS.map((_, index) => requirementStepValue(index, input)));
    // The review reads the form as it is now; Edit on a card comes back here through the tabs or Continue.
    if (next === REQUIREMENT_REVIEW_STEP) {
      setReview({
        sections: requirementReviewSections({
          ...input,
          clientName: requirement?.client.name ?? client?.title ?? null,
          jdFileName: jdFile?.name ?? null,
          sentPeople: [...sendPeople.values()],
          sentVendors: [...sendVendors.values()],
        }),
        missing: "problems" in result ? reviewMissing(result.problems) : [],
      });
    }
    setProblems({});
    setStep(next);
    setReached((r) => Math.max(r, next));
  };
  // Continue checks only the step shown (same rules as the old single form) and moves on.
  const onContinue = () => {
    const result = check();
    const found = "problems" in result ? stepProblems(step, result.problems) : {};
    if (Object.keys(found).length > 0) {
      setProblems(found);
      markDone(step, false);
      setRefusals((n) => n + 1);
      return;
    }
    goTo(step + 1);
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || submitting.current) return;
    // Adding: Enter or Continue on a field step moves on; only the Review step saves. Editing: every step has Save
    // changes (the submit button) and Enter saves; Continue only moves on.
    if (!editing && step < REQUIREMENT_REVIEW_STEP) return onContinue();
    const result = check();
    if ("problems" in result) {
      // Save checks every step and opens the first one with something wrong.
      setProblems(result.problems);
      setDone(REQUIREMENT_WIZARD_STEPS.map((_, i) => Object.keys(stepProblems(i, result.problems)).length === 0));
      setStep(firstStepOf(Object.keys(result.problems)) ?? step);
      setRefusals((n) => n + 1);
      return;
    }
    setProblems({});
    const fields = result.fields;
    // The API checks everything again; a refused field opens the step that shows it.
    const onError = (error: Error) => {
      submitting.current = false;
      const refused = error instanceof ApiError ? firstStepOf(Object.keys(error.fields)) : null;
      if (refused !== null) {
        setStep(refused);
        setRefusals((n) => n + 1);
      }
    };
    const onSuccess = (saved: Requirement) => {
      toast.success(requirement ? `${saved.title} updated.` : `${saved.title} added.`);
      finish(saved);
    };
    const onUpdated = (saved: Requirement) => {
      if (!requesting || (status !== "ON_HOLD" && status !== "CLOSED")) return onSuccess(saved);
      // The edit is saved; the status waits for the Owner. A failed request keeps the form open with its message.
      ask.mutate(
        { id: saved.id, body: { status, reason: reason.trim() } },
        {
          onError: () => {
            submitting.current = false;
          },
          onSuccess: () => {
            toast.success(`${saved.title} updated. The ${REQUIREMENT_STATUS_LABEL[status].toLowerCase()} request is waiting for the Owner.`);
            finish(saved);
          },
        },
      );
    };
    const onCreated = async (saved: Requirement) => {
      if (!jdFile) return onSuccess(saved);
      // The requirement is saved before the file goes up, so a failed upload never loses it.
      try {
        const uploaded = await upload.mutateAsync({ id: saved.id, file: jdFile });
        onSuccess({ ...saved, jdFile: uploaded });
      } catch (e) {
        toast.error(`${saved.title} added, but the JD file was not uploaded: ${errorMessage(e)} Open the requirement to add it again.`);
        finish(saved);
      }
    };
    if (!requirement && !client) return;
    submitting.current = true;
    if (requirement) update.mutate({ id: requirement.id, body: changedRequirementFields(fields, requirement) }, { onSuccess: onUpdated, onError });
    else if (client) {
      const userIds = showSendTo && canSendPeople ? [...sendPeople.keys()] : [];
      const vendorIds = showSendTo && canSendVendors ? [...sendVendors.keys()] : [];
      create.mutate(
        { clientId: client.id, ...fields, ...(userIds.length > 0 ? { userIds } : {}), ...(vendorIds.length > 0 ? { vendorIds } : {}) },
        { onSuccess: onCreated, onError },
      );
    }
  };

  const problem = (name: string) => problems[name] ?? null;
  const section = "grid grid-cols-[minmax(0,1fr)] gap-4";
  const steps: WizardStep[] = [
    ...REQUIREMENT_WIZARD_STEPS.map((s, index) => ({ key: s.key, label: s.label, subtitle: REQUIREMENT_STEP_SUBTITLE[s.key], icon: STEP_ICON[s.key], value: values[index] ?? null })),
    { key: "review", label: "Review", subtitle: REQUIREMENT_STEP_SUBTITLE.review, icon: STEP_ICON.review },
  ];
  const isDone = (index: number) => done[index] ?? false;
  // Editing, every field step saves too (as the old sheet did); the Review step's own button saves there.
  const saveFromAnyStep = editing && step < REQUIREMENT_REVIEW_STEP;
  // Editing goes back to the list with this requirement open, like Cancel.
  const listHref = requirementListHref(requirement?.id);

  return (
    <Form ref={formRef} error={save.error ?? ask.error} noValidate onChange={onFormChange} onSubmit={onSubmit}>
      <WizardLayout
        breadcrumb={[{ label: "Requirements", href: listHref }, { label: editing ? "Edit requirement" : "Add requirement" }]}
        title={editing ? "Edit requirement" : "Add requirement"}
        subtitle={requirement ? `${requirement.title} · ${requirement.client.name}` : "A job opening for a client. Assign people after you save."}
        back={{ label: "Back to requirements", href: listHref }}
        onBack={onBack}
        steps={steps}
        current={step}
        done={isDone}
        onSelect={goTo}
        reachable={(index) => index <= reached}
        headingRef={headingRef}
        progressId="requirement-wizard-progress"
        onCancel={onCancel}
        onPrevious={() => goTo(step - 1)}
        onContinue={saveFromAnyStep ? onContinue : undefined}
        continueLabel={step === LAST_REQUIREMENT_STEP ? "Continue to review" : "Continue"}
        finalLabel={editing ? "Save changes" : "Add requirement"}
        pending={pending}
        extra={
          saveFromAnyStep ? (
            <Button type="submit" variant="outline" disabled={pending}>
              {pending ? "Saving…" : "Save changes"}
            </Button>
          ) : undefined
        }
        panel={
          <HelperPanel
            icon={ClipboardPlus}
            title={editing ? "This requirement" : "A new requirement"}
            line="A job opening for a client. Recruiters and vendors work on it once it is open and approved."
            steps={steps}
            current={step}
            done={isDone}
            tips={requirementHints(role)}
          />
        }
      >
          <section hidden={step !== 0} className={section}>
            {requirement ? (
              <Field id="client" label="Client">
                <Input id="client" value={requirement.client.name} readOnly disabled />
              </Field>
            ) : (
              <ClientPicker
                selected={client}
                onSelect={(chosen) => {
                  setClient(chosen);
                  touch();
                  setProblems((prev) => withProblem(prev, "clientId", null));
                }}
                error={problem("clientId") ?? undefined}
              />
            )}
            {/* T-2460: the chosen client's questions, display only (they belong to the client, not this requirement). */}
            {!requirement && <ClientQuestionsList clientId={client?.id ?? null} />}
            <Field id="title" label="Job title" required error={problem("title")}>
              <Input ref={titleRef} id="title" name="title" required maxLength={160} defaultValue={requirement?.title} placeholder="Customer support executive" autoComplete="off" />
            </Field>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
              <Field id="openings" label="Openings" required error={problem("openings")}>
                <Input
                  id="openings"
                  name="openings"
                  type="number"
                  required
                  min={1}
                  max={MAX_OPENINGS}
                  step={1}
                  defaultValue={requirement?.openings ?? 1}
                  className="tabular"
                />
              </Field>
              <Field id="location" label="Location">
                <Input id="location" name="location" maxLength={80} defaultValue={requirement?.location ?? ""} placeholder="Pune" />
              </Field>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
              <Field id="status" label="Status">
                <Select value={status} onValueChange={(v) => setStatus(REQUIREMENT_STATUSES.find((s) => s === v) ?? "OPEN")}>
                  <SelectTrigger id="status" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {statusChoices(role, REQUIREMENT_STATUSES, requirement === null).map((s) => (
                      <SelectItem key={s} value={s}>
                        {REQUIREMENT_STATUS_LABEL[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field id="priority" label="Priority">
                <Select value={priority} onValueChange={(v) => setPriority(REQUIREMENT_PRIORITIES.find((p) => p === v) ?? "MEDIUM")}>
                  <SelectTrigger id="priority" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REQUIREMENT_PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p}>
                        {REQUIREMENT_PRIORITY_LABEL[p]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            {requesting && (
              <Field
                id="status-reason"
                name="reason"
                label="Reason for the request"
                required
                error={problem("reason")}
                hint="The Owner approves it before the status changes. Until then the requirement keeps its current status."
              >
                <Textarea id="status-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} />
              </Field>
            )}
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
              <Field id="filledRule" label="When all openings are filled">
                <Select value={filledRule} onValueChange={(v) => setFilledRule(REQUIREMENT_FILLED_RULES.find((r) => r === v) ?? "OFF")}>
                  <SelectTrigger id="filledRule" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REQUIREMENT_FILLED_RULES.map((r) => (
                      <SelectItem key={r} value={r}>
                        {REQUIREMENT_FILLED_RULE_LABEL[r]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field id="autoReopen" label="Open it again if a joiner leaves">
                <Select value={autoReopen ? "yes" : "no"} onValueChange={(v) => setAutoReopen(v === "yes")} disabled={filledRule === "OFF"}>
                  <SelectTrigger id="autoReopen" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="yes">Yes</SelectItem>
                    <SelectItem value="no">No</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </section>

          <section hidden={step !== 1} className={section}>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
              <Field id="experienceMinYears" label="Experience from (years)" error={problem("experienceMinYears")}>
                <Input id="experienceMinYears" name="experienceMinYears" type="number" min={0} max={60} step={1} defaultValue={requirement?.experienceMinYears ?? ""} className="tabular" />
              </Field>
              <Field id="experienceMaxYears" label="Experience up to (years)" error={problem("experienceMaxYears")}>
                <Input id="experienceMaxYears" name="experienceMaxYears" type="number" min={0} max={60} step={1} defaultValue={requirement?.experienceMaxYears ?? ""} className="tabular" />
              </Field>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
              <Field id="salaryMin" name="salaryMinPaise" label="Salary from (₹)" error={problem("salaryMinPaise")}>
                <Input id="salaryMin" name="salaryMin" inputMode="decimal" autoComplete="off" defaultValue={requirement?.salaryMinPaise == null ? "" : paiseToRupeeInput(requirement.salaryMinPaise)} placeholder="15000" className="tabular" />
              </Field>
              <Field id="salaryMax" name="salaryMaxPaise" label="Salary up to (₹)" error={problem("salaryMaxPaise")}>
                <Input id="salaryMax" name="salaryMax" inputMode="decimal" autoComplete="off" defaultValue={requirement?.salaryMaxPaise == null ? "" : paiseToRupeeInput(requirement.salaryMaxPaise)} placeholder="25000" className="tabular" />
              </Field>
            </div>
            <Field id="salaryBasis" label="Salary basis" hint="What the salary range above means.">
              <Select value={salaryBasis} onValueChange={(v) => setSalaryBasis(REQUIREMENT_SALARY_BASES.find((b) => b === v) ?? "MONTHLY_CTC")}>
                <SelectTrigger id="salaryBasis" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REQUIREMENT_SALARY_BASES.map((b) => (
                    <SelectItem key={b} value={b}>
                      {REQUIREMENT_SALARY_BASIS_LABEL[b]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
              <Field id="qualification" label="Qualification">
                <Input id="qualification" name="qualification" maxLength={120} defaultValue={requirement?.qualification ?? ""} placeholder="Graduate" />
              </Field>
              <Field id="industry" label="Industry">
                <Input id="industry" name="industry" maxLength={120} defaultValue={requirement?.industry ?? ""} placeholder="Telecom" />
              </Field>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-3">
              <Field id="ageMin" label="Age from" error={problem("ageMin")}>
                <Input id="ageMin" name="ageMin" type="number" min={14} max={100} step={1} defaultValue={requirement?.ageMin ?? ""} className="tabular" />
              </Field>
              <Field id="ageMax" label="Age up to" error={problem("ageMax")}>
                <Input id="ageMax" name="ageMax" type="number" min={14} max={100} step={1} defaultValue={requirement?.ageMax ?? ""} className="tabular" />
              </Field>
              <Field id="gender" label="Gender">
                <Select value={gender} onValueChange={(v) => setGender(REQUIREMENT_GENDERS.find((g) => g === v) ?? "ANY")}>
                  <SelectTrigger id="gender" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REQUIREMENT_GENDERS.map((g) => (
                      <SelectItem key={g} value={g}>
                        {REQUIREMENT_GENDER_LABEL[g]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field id="description" label="Job description">
              <Textarea
                id="description"
                name="description"
                maxLength={MAX_JOB_DESCRIPTION}
                rows={6}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setBefore(null);
                }}
                placeholder="Skills, experience, shift, salary range"
              />
            </Field>
            <div className="grid min-w-0 gap-2">
              <JobDescriptionWriter
                getTitle={() => titleRef.current?.value.trim() ?? ""}
                onDraft={(text, source) => {
                  setFilledBy(source);
                  setBefore(description);
                  setDescription(text);
                  touch();
                  toast.success("Draft added. Check it and edit it before you save.");
                }}
              />
              {before !== null && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>
                    {filledBy === "AI" ? "The AI draft" : "The template"} replaced {before.trim() === "" ? "an empty description" : "your text"}.
                  </span>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    onClick={() => {
                      setDescription(before);
                      setBefore(null);
                    }}
                  >
                    Undo
                  </Button>
                </div>
              )}
            </div>
            {/* An existing requirement adds or replaces its file on the detail sheet (`RequirementJdFile`). */}
            {!requirement && (
              <Field id="jdFile" label="JD file" error={problem("jdFile")} hint="PDF, DOC or DOCX, up to 2 MB. Uploaded after the requirement is added.">
                <Input
                  id="jdFile"
                  type="file"
                  accept={JD_FILE_ACCEPT}
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    setJdFile(file);
                    const fileProblem = file ? jdFileProblem(file) : null;
                    setProblems((prev) => withProblem(prev, "jdFile", fileProblem));
                  }}
                />
              </Field>
            )}
            <CustomFieldsSection
              entity="REQUIREMENT"
              values={customValues}
              errors={customProblems(problems)}
              onChange={(id, text) => {
                setTypedCustom((prev) => ({ ...prev, [id]: text }));
                touch();
                setProblems((prev) => withProblem(prev, customProblemKey(id), null));
              }}
            />
          </section>

          <section hidden={step !== 2} className={section}>
            <Field
              id="fee"
              name="feePaise"
              label={REQUIREMENT_FEE_FIELD.label}
              error={problem("feePaise")}
              hint={
                <>
                  <span className="block">{REQUIREMENT_FEE_FIELD.hint}</span>
                  <span className="block">{REQUIREMENT_FEE_FIELD.note}</span>
                </>
              }
            >
              <Input
                id="fee"
                name="fee"
                inputMode="decimal"
                defaultValue={requirement?.feePaise == null ? "" : paiseToRupeeInput(requirement.feePaise)}
                autoComplete="off"
                className="tabular"
                {...invalidProps("fee", problem("feePaise"))}
              />
            </Field>
            {withCommercials && (
              <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-4">
                <legend className="mb-2 text-sm font-semibold">Commercials for this job</legend>
                <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
                  <Field id="feePercent" name="feePercentBp" label="Fee (% of CTC)" error={problem("feePercentBp")}>
                    <Input id="feePercent" name="feePercent" inputMode="decimal" autoComplete="off" defaultValue={requirement?.feePercentBp == null ? "" : basisPointsToPercentInput(requirement.feePercentBp)} placeholder="8.33" className="tabular" />
                  </Field>
                  <Field id="replacementDays" label="Replacement days" hint={requirement === null ? "Leave empty to use the client's replacement terms." : undefined} error={problem("replacementDays")}>
                    <Input id="replacementDays" name="replacementDays" type="number" min={0} max={3650} step={1} defaultValue={requirement?.replacementDays ?? ""} className="tabular" />
                  </Field>
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
                  <Field id="feeCtcBasis" label="Fee basis" hint="What the percent and slab percents are taken of.">
                    <Select value={feeCtcBasis ?? "CLIENT"} onValueChange={(v) => setFeeCtcBasis(REQUIREMENT_SALARY_BASES.find((b) => b === v) ?? null)}>
                      <SelectTrigger id="feeCtcBasis" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="CLIENT">{requirementFeeBasisOptionLabel(requirement ? requirement.client.feeCtcBasis : client?.feeCtcBasis)}</SelectItem>
                        {REQUIREMENT_SALARY_BASES.map((b) => (
                          <SelectItem key={b} value={b}>
                            {REQUIREMENT_SALARY_BASIS_LABEL[b]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field id="paymentTermsDays" label="Payment terms (days)" error={problem("paymentTermsDays")} hint="Empty uses the client's credit days.">
                    <Input id="paymentTermsDays" name="paymentTermsDays" type="number" min={0} max={REQUIREMENT_PAYMENT_TERMS_MAX_DAYS} step={1} defaultValue={requirement?.paymentTermsDays ?? ""} className="tabular" />
                  </Field>
                </div>
                <JdFeeSlabs
                  rows={slabRows}
                  onChange={(rows) => {
                    setSlabRows(rows);
                    setProblems((prev) => withProblem(prev, "feeSlabs", null));
                  }}
                  error={problem("feeSlabs")}
                />
                <p className="text-xs text-muted-foreground">
                  {isOwner(role)
                    ? "Your changes to the fee, percent, basis, slabs or payment terms apply at once."
                    : "A change to the fee, percent, basis, slabs or payment terms waits for approval; invoices use the client's terms until then."}
                </p>
              </fieldset>
            )}
            <Field id="confidential" name="showClientName" label="Confidential client" hint={`Vendors and the website see "${CONFIDENTIAL_CLIENT_LABEL}" instead of the name.`}>
              <Switch id="confidential" checked={confidential} onCheckedChange={setConfidential} />
            </Field>
            {canPublish && (
              <Field
                id="publish"
                name="publishOnWebsite"
                label="Publish on website"
                hint="Yes gives the job a public apply link with the title and description, and the client's name unless it is confidential. The page opens only while the job is open and approved."
              >
                <Select value={publish ? "yes" : "no"} onValueChange={(v) => setPublish(v === "yes")}>
                  <SelectTrigger id="publish" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="yes">Yes</SelectItem>
                    <SelectItem value="no">No</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            )}
            {showSendTo && (
              <div className="grid gap-2 border-t pt-4">
                <h3 className="text-sm font-semibold">Send to</h3>
                <p className="text-xs text-muted-foreground">
                  Optional. Whoever you choose gets the job as soon as it is added. You can send it to more people and vendors later.
                </p>
                <RecipientChooser
                  people={sendPeople}
                  vendors={sendVendors}
                  onPerson={(id, label) => setSendPeople((prev) => toggled(prev, id, label))}
                  onVendor={(id, label) => setSendVendors((prev) => toggled(prev, id, label))}
                  showPeople={canSendPeople}
                  canShareVendors={canSendVendors}
                />
              </div>
            )}
          </section>

          <section hidden={step !== REQUIREMENT_REVIEW_STEP} className={section}>
            {review && (
              <ReviewCards
                sections={review.sections}
                missing={review.missing}
                onEdit={goTo}
                next={
                  editing
                    ? { text: "Your changes are saved and the requirement opens in the list. A fee or terms change by a Manager waits for the Owner's approval." }
                    : {
                        text: "The requirement is added and opens in the list, where you assign recruiters and send it for approval.",
                        time: "Ready to assign as soon as it is saved.",
                      }
                }
              />
            )}
          </section>
          <FormErrorNote />
      </WizardLayout>
    </Form>
  );
}
