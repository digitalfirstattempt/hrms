"use client";

import {
  canManageJobApplications,
  canSeeRequirementFee,
  isOwner,
  MAX_JOB_DESCRIPTION,
  REQUIREMENT_PAYMENT_TERMS_MAX_DAYS,
  REQUIREMENT_GENDER_LABEL,
  REQUIREMENT_GENDERS,
  REQUIREMENT_FILLED_RULE_LABEL,
  REQUIREMENT_FILLED_RULES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_PRIORITY_LABEL,
  REQUIREMENT_SALARY_BASES,
  REQUIREMENT_SALARY_BASIS_LABEL,
  REQUIREMENT_STATUS_LABEL,
  REQUIREMENT_STATUSES,
  type RequirementFilledRule,
  type RequirementGender,
  type RequirementPriority,
  type RequirementSalaryBasis,
  type RequirementStatus,
} from "@fa/shared";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/errors";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import type { PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { basisPointsToPercentInput, paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { ClientPicker } from "@/components/patterns/client-picker";
import { JobDescriptionWriter } from "./job-description-writer";
import { statusChoices, statusNeedsRequest } from "./format";
import { JdFeeSlabs } from "./jd-fee-slabs";
import { jdBodyOfText, slabRowsOf, slabsOfRows, type JdErrors, type JdText, type SlabRow } from "./jd-fields";
import { useAskStatus, useCreateRequirement, useUpdateRequirement, useUploadJdFile, type Requirement } from "./queries";
import { JD_FILE_ACCEPT, jdFileProblem } from "./requirement-jd-file";

/** Largest openings the API takes (`MAX_OPENINGS` in the requirement DTO). */
const MAX_OPENINGS = 1000;

/** Add requirement (`requirement` null) or edit requirement, in a right-hand sheet. Owner and Managers only. */
export function RequirementFormSheet({
  requirement,
  open,
  onOpenChange,
  onSaved,
}: {
  requirement: Requirement | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (requirement: Requirement) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{requirement ? "Edit requirement" : "Add requirement"}</SheetTitle>
          <SheetDescription>
            {requirement ? `${requirement.title} · ${requirement.client.name}` : "A job opening for a client. Assign people after you save."}
          </SheetDescription>
        </SheetHeader>
        {open && (
          <RequirementForm key={requirement?.id ?? "new"} requirement={requirement} onCancel={() => onOpenChange(false)} onSaved={onSaved} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function RequirementForm({
  requirement,
  onCancel,
  onSaved,
}: {
  requirement: Requirement | null;
  onCancel: () => void;
  onSaved: (requirement: Requirement) => void;
}) {
  const create = useCreateRequirement();
  const update = useUpdateRequirement();
  const save = requirement ? update : create;
  const ask = useAskStatus();
  const upload = useUploadJdFile();
  // T-2151 (FLOW-012): the add form takes the JD file and uploads it once the create returns the id.
  const [jdFile, setJdFile] = useState<File | null>(null);
  const [jdFileError, setJdFileError] = useState<string | null>(null);
  const role = useCurrentUser().role;
  // On hold and Closed need the Owner's approval, so for a Manager they become a request with a reason (T-1734).
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  // A requirement never moves to another client, so only the add form picks one (D-015).
  const [client, setClient] = useState<PickerOption | null>(null);
  const [status, setStatus] = useState<RequirementStatus>(requirement?.status ?? "OPEN");
  const requesting = requirement !== null && statusNeedsRequest(role, requirement.status, status);
  const [priority, setPriority] = useState<RequirementPriority>(requirement?.priority ?? "MEDIUM");
  const [filledRule, setFilledRule] = useState<RequirementFilledRule>(requirement?.filledRule ?? "OFF");
  const [autoReopen, setAutoReopen] = useState(requirement?.autoReopen ?? true);
  // Publish on website (T-1739): only Owner and Manager see it; the API refuses everyone else.
  const canPublish = canManageJobApplications(useCurrentUser().role);
  const [publish, setPublish] = useState(requirement?.publishedOnWebsite ?? false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [feeError, setFeeError] = useState<string | null>(null);
  // JD fields (T-1697): every role that edits sees them; the commercials only the fee roles (D-022).
  const withCommercials = canSeeRequirementFee(role);
  const [gender, setGender] = useState<RequirementGender>(requirement?.gender ?? "ANY");
  const [jdErrors, setJdErrors] = useState<JdErrors>({});
  // T-2054: what the salary range means, and whether vendors and the public page see the client's name.
  const [salaryBasis, setSalaryBasis] = useState<RequirementSalaryBasis>(requirement?.salaryBasis ?? "MONTHLY_CTC");
  const [showClientName, setShowClientName] = useState(requirement?.showClientName ?? false);
  // T-2151 (FLOW-013): the JD's own fee basis (empty = the client's) and salary slabs, fee roles only.
  const [feeCtcBasis, setFeeCtcBasis] = useState<RequirementSalaryBasis | null>(requirement?.feeCtcBasis ?? null);
  const [slabRows, setSlabRows] = useState<SlabRow[]>(slabRowsOf(requirement?.feeSlabs));
  const [slabsError, setSlabsError] = useState<string | null>(null);
  // The description is controlled so "Write with AI" can fill it; `before` is what it held, for Undo.
  const [description, setDescription] = useState(requirement?.description ?? "");
  const [before, setBefore] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const missingClient = requirement === null && client === null;
    setClientError(missingClient ? "Choose a client." : null);
    const feePaise = rupeeInputToPaise(text("fee"));
    setFeeError(feePaise === undefined ? "Enter the fee in rupees, like 25000 or 25000.50." : null);
    const missingReason = requesting && reason.trim() === "";
    setReasonError(missingReason ? "Give a reason for the request." : null);
    const jdText: JdText = {
      experienceMinYears: text("experienceMinYears"),
      experienceMaxYears: text("experienceMaxYears"),
      salaryMinPaise: text("salaryMin"),
      salaryMaxPaise: text("salaryMax"),
      qualification: text("qualification"),
      ageMin: text("ageMin"),
      ageMax: text("ageMax"),
      industry: text("industry"),
      feePercentBp: text("feePercent"),
      replacementDays: text("replacementDays"),
      paymentTermsDays: text("paymentTermsDays"),
    };
    const jd = jdBodyOfText(jdText, withCommercials, requirement === null);
    setJdErrors("errors" in jd ? jd.errors : {});
    const slabs = withCommercials ? slabsOfRows(slabRows) : null;
    setSlabsError(typeof slabs === "string" ? slabs : null);
    const fileProblem = jdFile ? jdFileProblem(jdFile) : null;
    setJdFileError(fileProblem);
    if (missingClient || feePaise === undefined || missingReason || "errors" in jd || typeof slabs === "string" || fileProblem) return;

    const fields = {
      title: text("title"),
      openings: Number(text("openings")),
      status: requesting && requirement ? requirement.status : status,
      priority,
      filledRule,
      autoReopen,
      location: text("location") || null,
      description: description.trim() || null,
      feePaise,
      ...jd.body,
      ...(withCommercials && { feeCtcBasis, feeSlabs: slabs }),
      gender,
      salaryBasis,
      showClientName,
      ...(canPublish && { publishOnWebsite: publish }),
    };
    const onSuccess = (saved: Requirement) => {
      toast.success(requirement ? `${saved.title} updated.` : `${saved.title} added.`);
      onSaved(saved);
    };
    const onUpdated = (saved: Requirement) => {
      if (!requesting || (status !== "ON_HOLD" && status !== "CLOSED")) return onSuccess(saved);
      // The edit is saved; the status waits for the Owner. A failed request keeps the form open with its message.
      ask.mutate(
        { id: saved.id, body: { status, reason: reason.trim() } },
        {
          onSuccess: () => {
            toast.success(`${saved.title} updated. The ${REQUIREMENT_STATUS_LABEL[status].toLowerCase()} request is waiting for the Owner.`);
            onSaved(saved);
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
        onSaved(saved);
      }
    };
    if (requirement) update.mutate({ id: requirement.id, body: fields }, { onSuccess: onUpdated });
    else if (client) create.mutate({ clientId: client.id, ...fields }, { onSuccess: onCreated });
  };

  return (
    <Form error={save.error ?? ask.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        {requirement ? (
          <Field id="client" label="Client">
            <Input id="client" value={requirement.client.name} readOnly disabled />
          </Field>
        ) : (
          <ClientPicker
            selected={client}
            onSelect={(chosen) => {
              setClient(chosen);
              setClientError(null);
            }}
            error={clientError ?? undefined}
          />
        )}
        <Field id="title" label="Job title" required>
          <Input ref={titleRef} id="title" name="title" required maxLength={160} defaultValue={requirement?.title} placeholder="Customer support executive" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="openings" label="Openings" required>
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
          <Field id="status-reason" label="Reason for the request" required error={reasonError ?? undefined} hint="The Owner approves it before the status changes. Until then the requirement keeps its current status.">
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
        <Field id="showClientName" label="Show client name to vendors and on the website" hint="No keeps the client hidden from vendors, the JD file and the public job page.">
          <Select value={showClientName ? "yes" : "no"} onValueChange={(v) => setShowClientName(v === "yes")}>
            <SelectTrigger id="showClientName" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="yes">Yes</SelectItem>
              <SelectItem value="no">No</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {canPublish && (
          <Field id="publish" label="Publish on website" hint="Yes gives the job a public apply link with the title and description, and the client only if shown above. The page opens only while the job is open and approved.">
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
        <Field id="fee" name="feePaise" label="Fee (₹)" error={feeError}>
          <Input
            id="fee"
            name="fee"
            inputMode="decimal"
            defaultValue={requirement?.feePaise == null ? "" : paiseToRupeeInput(requirement.feePaise)}
            placeholder="Leave empty to use the client's fee"
            autoComplete="off"
            className="tabular"
            {...invalidProps("fee", feeError)}
          />
        </Field>
        <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <legend className="mb-2 text-sm font-semibold">Job details</legend>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
            <Field id="experienceMinYears" label="Experience from (years)" error={jdErrors.experienceMinYears}>
              <Input id="experienceMinYears" name="experienceMinYears" type="number" min={0} max={60} step={1} defaultValue={requirement?.experienceMinYears ?? ""} className="tabular" />
            </Field>
            <Field id="experienceMaxYears" label="Experience up to (years)" error={jdErrors.experienceMaxYears}>
              <Input id="experienceMaxYears" name="experienceMaxYears" type="number" min={0} max={60} step={1} defaultValue={requirement?.experienceMaxYears ?? ""} className="tabular" />
            </Field>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
            <Field id="salaryMin" name="salaryMinPaise" label="Salary from (₹)" error={jdErrors.salaryMinPaise}>
              <Input id="salaryMin" name="salaryMin" inputMode="decimal" autoComplete="off" defaultValue={requirement?.salaryMinPaise == null ? "" : paiseToRupeeInput(requirement.salaryMinPaise)} placeholder="15000" className="tabular" />
            </Field>
            <Field id="salaryMax" name="salaryMaxPaise" label="Salary up to (₹)" error={jdErrors.salaryMaxPaise}>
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
            <Field id="ageMin" label="Age from" error={jdErrors.ageMin}>
              <Input id="ageMin" name="ageMin" type="number" min={14} max={100} step={1} defaultValue={requirement?.ageMin ?? ""} className="tabular" />
            </Field>
            <Field id="ageMax" label="Age up to" error={jdErrors.ageMax}>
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
        </fieldset>
        {withCommercials && (
          <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-4">
            <legend className="mb-2 text-sm font-semibold">Commercials for this job</legend>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
              <Field id="feePercent" name="feePercentBp" label="Fee (% of CTC)" error={jdErrors.feePercentBp}>
                <Input id="feePercent" name="feePercent" inputMode="decimal" autoComplete="off" defaultValue={requirement?.feePercentBp == null ? "" : basisPointsToPercentInput(requirement.feePercentBp)} placeholder="8.33" className="tabular" />
              </Field>
              <Field id="replacementDays" label="Replacement days" hint={requirement === null ? "Leave empty to use the client's replacement terms." : undefined} error={jdErrors.replacementDays}>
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
                    <SelectItem value="CLIENT">Client&apos;s basis</SelectItem>
                    {REQUIREMENT_SALARY_BASES.map((b) => (
                      <SelectItem key={b} value={b}>
                        {REQUIREMENT_SALARY_BASIS_LABEL[b]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field id="paymentTermsDays" label="Payment terms (days)" error={jdErrors.paymentTermsDays} hint="Empty uses the client's credit days.">
                <Input id="paymentTermsDays" name="paymentTermsDays" type="number" min={0} max={REQUIREMENT_PAYMENT_TERMS_MAX_DAYS} step={1} defaultValue={requirement?.paymentTermsDays ?? ""} className="tabular" />
              </Field>
            </div>
            <JdFeeSlabs
              rows={slabRows}
              onChange={(rows) => {
                setSlabRows(rows);
                setSlabsError(null);
              }}
              error={slabsError}
            />
            <p className="text-xs text-muted-foreground">
              {isOwner(role)
                ? "Your changes to the fee, percent, basis, slabs or payment terms apply at once."
                : "A change to the fee, percent, basis, slabs or payment terms waits for approval; invoices use the client's terms until then."}
            </p>
          </fieldset>
        )}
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
            onDraft={(text) => {
              setBefore(description);
              setDescription(text);
              toast.success("Draft added. Check it and edit it before you save.");
            }}
          />
          {before !== null && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>The AI draft replaced {before.trim() === "" ? "an empty description" : "your text"}.</span>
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
          <Field id="jdFile" label="JD file" error={jdFileError} hint="PDF, DOC or DOCX, up to 2 MB. Uploaded after the requirement is added.">
            <Input
              id="jdFile"
              type="file"
              accept={JD_FILE_ACCEPT}
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                setJdFile(file);
                setJdFileError(file ? jdFileProblem(file) : null);
              }}
            />
          </Field>
        )}
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending || upload.isPending}>
          {save.isPending || upload.isPending ? "Saving…" : requirement ? "Save changes" : "Add requirement"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
