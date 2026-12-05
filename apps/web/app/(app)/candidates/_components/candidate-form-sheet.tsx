"use client";

import { useState } from "react";
import { CANDIDATE_GENDERS, CANDIDATE_GENDER_LABEL, CANDIDATE_CV_SHARED_WITH_MAX, CANDIDATE_SECTOR_MAX, CANDIDATE_SKILLS_MAX, CANDIDATE_SOURCES, CANDIDATE_SOURCE_LABEL, type CandidateGender, type CandidateSource } from "@fa/shared";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { todayInIndia } from "@/lib/datetime";
import { useCandidateFields } from "@/lib/candidate-fields";
import { contactChanges, contactFieldProblems } from "@/lib/contact-fields";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { CustomFieldInputs } from "@/components/patterns/custom-field-inputs";
import { candidateBody, CTC_PROBLEM, duplicateLookup, EXPERIENCE_PROBLEM, twoWheelerOf, type TwoWheeler } from "./candidate-wizard";
import { customFieldsBody, customTexts, type CustomTexts } from "@/lib/custom-fields";
import { duplicateWarning } from "./duplicate-warning";
import { experienceFromResume, experienceToMonths, monthsToYearsAndMonths, RESUME_ACCEPT, resumeProblem } from "./format";
import { useCheckDuplicates, useCreateCandidate, useParseResume, useUpdateCandidate, useUploadResume, type Candidate } from "./queries";

/** Add an interested candidate (`candidate` null) or edit one, in a right-hand sheet. */
export function CandidateFormSheet({
  candidate,
  open,
  onOpenChange,
  onSaved,
}: {
  candidate: Candidate | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (candidate: Candidate) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{candidate ? "Edit candidate" : "Add candidate"}</SheetTitle>
          <SheetDescription>{candidate ? candidate.name : "Only the name and mobile number are required. You can fill in the rest later."}</SheetDescription>
        </SheetHeader>
        {open && <CandidateForm key={candidate?.id ?? "new"} candidate={candidate} onCancel={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

function CandidateForm({ candidate, onCancel, onSaved }: { candidate: Candidate | null; onCancel: () => void; onSaved: (candidate: Candidate) => void }) {
  const create = useCreateCandidate();
  const update = useUpdateCandidate();
  const upload = useUploadResume();
  const parse = useParseResume();
  const [gender, setGender] = useState<CandidateGender | "unknown">(candidate?.gender ?? "unknown");
  const [source, setSource] = useState<CandidateSource | "unknown">(candidate?.source ?? "unknown");
  const [parsedNote, setParsedNote] = useState<string | null>(null);
  const checkDuplicates = useCheckDuplicates();
  const save = candidate ? update : create;
  const experience = monthsToYearsAndMonths(candidate?.experienceMonths ?? null);

  const [twoWheeler, setTwoWheeler] = useState<TwoWheeler>(twoWheelerOf(candidate?.ownsTwoWheeler));
  const [resume, setResume] = useState<File | null>(null);
  const [errors, setErrors] = useState<{ experience?: string; currentCtc?: string; expectedCtc?: string; resume?: string }>({});
  const [warnings, setWarnings] = useState<{ phone?: string; email?: string }>({});
  // The shared mobile and email rules the API checks (T-2441a, D-22441), found on save.
  const [problems, setProblems] = useState<{ phone?: string; email?: string }>({});
  const fields = useCandidateFields().data?.items;
  // What the person typed in the custom inputs; a field they have not touched shows its stored value.
  const [typed, setTyped] = useState<CustomTexts>({});
  const [customErrors, setCustomErrors] = useState<Record<string, string>>({});
  const live = fields ?? [];
  const texts = { ...customTexts(live, candidate?.customFields), ...typed };

  /** Asks the API whether the phone or email is taken when the field loses focus; a failed check just shows no warning. */
  const onCheck = (field: "phone" | "email", value: string) => {
    const typed = value.trim();
    // Skip an empty or half-typed value; the API would answer 400 and the save reports the real problem (T-2395).
    const query = duplicateLookup(field, typed);
    if (query === null) return;
    checkDuplicates.mutate(query, {
      onSuccess: (check) => setWarnings((w) => ({ ...w, [field]: duplicateWarning(check, field, typed, candidate?.id) ?? undefined })),
      onError: () => setWarnings((w) => ({ ...w, [field]: undefined })),
    });
  };

  /** Fills the empty name, phone, email, date of birth, education, skills and gender fields from the resume; what is typed is never overwritten. The recruiter checks it before saving. */
  const fillFromResume = (file: File) => {
    setParsedNote(null);
    parse.mutate(file, {
      onSuccess: (parsed) => {
        if (!parsed.textFound) {
          setParsedNote("No text could be read from this file. Fill the form by hand.");
          return;
        }
        const filled: string[] = [];
        const fill = (id: string, value: string | null, label: string) => {
          const input = document.getElementById(id);
          if (value && input instanceof HTMLInputElement && input.value.trim() === "") {
            input.value = value;
            filled.push(label);
          }
        };
        fill("name", parsed.name, "name");
        fill("phone", parsed.phone, "mobile number");
        fill("email", parsed.email, "email");
        fill("dateOfBirth", parsed.dateOfBirth, "date of birth");
        fill("education", parsed.education, "education");
        fill("skills", parsed.skills, "skills");
        const years = document.getElementById("expYears");
        const months = document.getElementById("expMonths");
        if (years instanceof HTMLInputElement && months instanceof HTMLInputElement) {
          const experience = experienceFromResume(parsed.experienceMonths, years.value, months.value);
          if (experience) {
            years.value = experience.years;
            months.value = experience.months;
            filled.push("experience");
          }
        }
        if (parsed.gender && gender === "unknown") {
          setGender(parsed.gender);
          filled.push("gender");
        }
        setParsedNote(filled.length > 0 ? `Filled from the resume: ${filled.join(", ")}. Check them before saving.` : "Nothing new to fill from this resume.");
      },
      onError: () => setParsedNote("The resume could not be read. Fill the form by hand."),
    });
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    // The same body as the add wizard sends (`candidateBody`, T-2378); `null` = a figure below is not valid.
    const custom = customFieldsBody(live, texts);
    const body = candidateBody(text, { gender, source, twoWheeler }, live.length > 0 ? (custom.body ?? {}) : null, { vendor: Boolean(candidate?.vendor) });
    const next = {
      experience: experienceToMonths(text("expYears"), text("expMonths")) === undefined ? EXPERIENCE_PROBLEM : undefined,
      currentCtc: rupeeInputToPaise(text("currentCtc")) === undefined ? CTC_PROBLEM : undefined,
      expectedCtc: rupeeInputToPaise(text("expectedCtc")) === undefined ? CTC_PROBLEM : undefined,
      resume: resume ? (resumeProblem(resume) ?? undefined) : undefined,
    };
    setErrors(next);
    setCustomErrors(custom.errors ?? {});
    // On edit an unchanged phone or email is neither checked nor sent, so a value saved before the rule never blocks the save.
    const values = { phone: text("phone"), email: text("email") };
    const saved = candidate ? { phone: candidate.phone, email: candidate.email } : undefined;
    const found = contactFieldProblems(values, saved);
    setProblems(found);
    if (body === null || next.resume || custom.errors || found.phone || found.email) return;

    const onSuccess = async (saved: Candidate) => {
      const done = candidate ? `${saved.name} updated.` : `${saved.name} added.`;
      if (!resume) {
        toast.success(done);
        onSaved(saved);
        return;
      }
      // The record is saved before the file goes up, so a failed upload never loses the candidate.
      try {
        const uploaded = await upload.mutateAsync({ id: saved.id, file: resume });
        toast.success(done);
        onSaved({ ...saved, resume: uploaded });
      } catch (e) {
        toast.error(`${done.slice(0, -1)}, but the resume was not uploaded: ${errorMessage(e)} Open the candidate to add it again.`);
        onSaved(saved);
      }
    };
    if (candidate) {
      const changed = contactChanges(values, saved);
      const { phone, email, ...rest } = body;
      update.mutate({ id: candidate.id, body: { ...rest, ...(changed.phone !== undefined && { phone }), ...(changed.email !== undefined && { email }) } }, { onSuccess });
    }
    else create.mutate(body, { onSuccess });
  };

  const busy = save.isPending || upload.isPending;

  return (
    <Form error={save.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="name" label="Full name" required>
          <Input id="name" name="name" required maxLength={120} defaultValue={candidate?.name} placeholder="Deepa" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="phone" label="Mobile number" required error={problems.phone ?? warnings.phone}>
            <Input
              id="phone"
              name="phone"
              type="tel"
              required
              maxLength={20}
              defaultValue={candidate?.phone}
              placeholder="98765 43210"
              autoComplete="off"
              className="font-mono"
              onChange={() => {
                setWarnings((w) => ({ ...w, phone: undefined }));
                setProblems((p) => ({ ...p, phone: undefined }));
              }}
              onBlur={(e) => onCheck("phone", e.target.value)}
              {...invalidProps("phone", problems.phone ?? warnings.phone ?? null)}
            />
          </Field>
          <Field id="email" label="Email" error={problems.email ?? warnings.email}>
            <Input
              id="email"
              name="email"
              type="email"
              maxLength={254}
              defaultValue={candidate?.email ?? ""}
              placeholder="deepa@example.com"
              autoComplete="off"
              onChange={() => {
                setWarnings((w) => ({ ...w, email: undefined }));
                setProblems((p) => ({ ...p, email: undefined }));
              }}
              onBlur={(e) => onCheck("email", e.target.value)}
              {...invalidProps("email", problems.email ?? warnings.email ?? null)}
            />
          </Field>
        </div>
        <Field id="currentCompany" label="Current company">
          <Input id="currentCompany" name="currentCompany" maxLength={120} defaultValue={candidate?.currentCompany ?? ""} placeholder="Deepa Textiles Pvt Ltd" autoComplete="off" />
        </Field>
        <fieldset className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
          <legend className="mb-2 text-sm leading-none font-medium">Experience</legend>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
            <Field id="expYears" name="experienceMonths" label="Years" error={errors.experience}>
              <Input
                id="expYears"
                name="expYears"
                type="number"
                min={0}
                max={50}
                step={1}
                defaultValue={experience.years}
                placeholder="2"
                className="tabular"
                {...invalidProps("expYears", errors.experience ?? null)}
              />
            </Field>
            <Field id="expMonths" label="Months">
              <Input id="expMonths" name="expMonths" type="number" min={0} max={11} step={1} defaultValue={experience.months} placeholder="6" className="tabular" />
            </Field>
          </div>
        </fieldset>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="currentCtc" name="currentCtcPaise" label="Current CTC (₹ a year)" error={errors.currentCtc}>
            <Input
              id="currentCtc"
              name="currentCtc"
              inputMode="decimal"
              defaultValue={candidate?.currentCtcPaise == null ? "" : paiseToRupeeInput(candidate.currentCtcPaise)}
              placeholder="450000"
              autoComplete="off"
              className="tabular"
              {...invalidProps("currentCtc", errors.currentCtc ?? null)}
            />
          </Field>
          <Field id="expectedCtc" name="expectedCtcPaise" label="Expected CTC (₹ a year)" error={errors.expectedCtc}>
            <Input
              id="expectedCtc"
              name="expectedCtc"
              inputMode="decimal"
              defaultValue={candidate?.expectedCtcPaise == null ? "" : paiseToRupeeInput(candidate.expectedCtcPaise)}
              placeholder="550000"
              autoComplete="off"
              className="tabular"
              {...invalidProps("expectedCtc", errors.expectedCtc ?? null)}
            />
          </Field>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="noticePeriodDays" label="Notice period (days)">
            <Input
              id="noticePeriodDays"
              name="noticePeriodDays"
              type="number"
              min={0}
              max={365}
              step={1}
              defaultValue={candidate?.noticePeriodDays ?? ""}
              placeholder="30"
              className="tabular"
            />
          </Field>
          <Field id="currentLocation" label="Current location">
            <Input id="currentLocation" name="currentLocation" maxLength={80} defaultValue={candidate?.currentLocation ?? ""} placeholder="Pune" />
          </Field>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="education" label="Education">
            <Input id="education" name="education" maxLength={120} defaultValue={candidate?.education ?? ""} placeholder="B.Com" autoComplete="off" />
          </Field>
          <Field id="twoWheeler" name="ownsTwoWheeler" label="Owns a two-wheeler">
            <Select value={twoWheeler} onValueChange={(v) => setTwoWheeler(v === "yes" || v === "no" ? v : "unknown")}>
              <SelectTrigger id="twoWheeler" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unknown">Not known</SelectItem>
                <SelectItem value="yes">Yes</SelectItem>
                <SelectItem value="no">No</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>
        <Field id="skills" label="Skills">
          <Input id="skills" name="skills" maxLength={CANDIDATE_SKILLS_MAX} defaultValue={candidate?.skills ?? ""} placeholder="Tally, GST filing, Excel" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="dateOfBirth" label="Date of birth">
            <Input id="dateOfBirth" name="dateOfBirth" type="date" max={todayInIndia()} defaultValue={candidate?.dateOfBirth ?? ""} className="tabular" />
          </Field>
          <Field id="gender" label="Gender">
            <Select value={gender} onValueChange={(v) => setGender(CANDIDATE_GENDERS.find((g) => g === v) ?? "unknown")}>
              <SelectTrigger id="gender" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unknown">Not known</SelectItem>
                {CANDIDATE_GENDERS.map((g) => (
                  <SelectItem key={g} value={g}>
                    {CANDIDATE_GENDER_LABEL[g]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="source" label="Source" hint={candidate?.vendor ? "A candidate a vendor sent stays Vendor." : undefined}>
            <Select value={source} onValueChange={(v) => setSource(CANDIDATE_SOURCES.find((s) => s === v) ?? "unknown")} disabled={Boolean(candidate?.vendor)}>
              <SelectTrigger id="source" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unknown">Not recorded</SelectItem>
                {CANDIDATE_SOURCES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {CANDIDATE_SOURCE_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="sector" label="Sector">
            <Input id="sector" name="sector" maxLength={CANDIDATE_SECTOR_MAX} defaultValue={candidate?.sector ?? ""} placeholder="Retail" autoComplete="off" />
          </Field>
          <Field id="cvSharedWith" label="CV shared with">
            <Input id="cvSharedWith" name="cvSharedWith" maxLength={CANDIDATE_CV_SHARED_WITH_MAX} defaultValue={candidate?.cvSharedWith ?? ""} placeholder="Leave empty if not shared" autoComplete="off" />
          </Field>
        </div>
        {candidate?.vendor && (
          <Field id="vendorRemark" label={`Remark for ${candidate.vendor.name}`}>
            <Textarea
              id="vendorRemark"
              name="vendorRemark"
              maxLength={500}
              rows={2}
              defaultValue={candidate.vendorRemark ?? ""}
              placeholder="Round 1 on Monday at 11 am"
              aria-describedby="vendorRemark-hint"
            />
            <p id="vendorRemark-hint" className="text-xs text-muted-foreground">
              The vendor sees this in their portal next to the candidate. Keep internal notes below.
            </p>
          </Field>
        )}
        <Field id="notes" label="Notes">
          <Textarea id="notes" name="notes" maxLength={5000} rows={4} defaultValue={candidate?.notes ?? ""} placeholder="What they are looking for, when to call" />
        </Field>
        <CustomFieldInputs
          fields={live}
          texts={texts}
          errors={customErrors}
          onChange={(id, text) => {
            setTyped((t) => ({ ...t, [id]: text }));
            setCustomErrors((e) => ({ ...e, [id]: "" }));
          }}
        />
        <Field id="resume" label={candidate?.resume ? "Replace resume" : "Resume"} error={errors.resume}>
          <Input
            id="resume"
            name="resume"
            type="file"
            accept={RESUME_ACCEPT}
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              setResume(file);
              if (file && !resumeProblem(file)) fillFromResume(file);
              else setParsedNote(null);
              setErrors((prev) => ({ ...prev, resume: file ? (resumeProblem(file) ?? undefined) : undefined }));
            }}
            {...invalidProps("resume", errors.resume ?? null)}
          />
          <p className="text-xs text-muted-foreground">PDF, DOC or DOCX, up to 2 MB. A PDF or DOCX also fills the empty fields above.</p>
          {parse.isPending && <p className="text-xs text-muted-foreground">Reading the resume…</p>}
          {parsedNote && (
            <p role="status" className="text-xs text-muted-foreground">
              {parsedNote}
            </p>
          )}
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : candidate ? "Save changes" : "Add candidate"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
