"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { useSettledSearch } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { rupeeInputToPaise } from "@/lib/money";
import { RESUME_ACCEPT, resumeProblem } from "@/lib/resume-file";
import { experienceToMonths, noticeLabel, NOTICE_CHOICES } from "./format";
import { PICKER_SIZE, type AssignedRequirement, ResumeNotUploaded, useRequirementChoices, useSubmitCandidate } from "./queries";

type Errors = Partial<Record<"name" | "phone" | "location" | "experience" | "currentCtc" | "expectedCtc" | "notice" | "resume" | "consent", string>>;

/** A requirement in the picker: its title and location, never a client. */
function requirementLabel(requirement: AssignedRequirement) {
  return requirement.location ? `${requirement.title} · ${requirement.location}` : requirement.title;
}

/** The picker's value for "none": a Select item cannot have an empty value. */
const NO_REQUIREMENT = "none";

/**
 * "Submit a candidate" (T-701, D-041): the portal form. The vendor, the owner and the stage are
 * never sent; the API sets them from the vendor session. A phone or email we already have is a
 * 409 with one sentence that names no one. The resume goes in a second request.
 */
export function SubmitCandidateForm() {
  const submit = useSubmitCandidate();
  // The requirement is optional (T-708, D-090). The picker shows only when the vendor has assigned ones, and gets a
  // search box once there are more than a page of them, so none is out of reach (T-719).
  const search = useSettledSearch();
  const requirements = useRequirementChoices(search.q);
  const [requirement, setRequirement] = useState<{ id: string; label: string } | null>(null);
  const choices = (requirements.data?.items ?? []).map((item) => ({ id: item.id, label: requirementLabel(item) }));
  if (requirement && !choices.some((choice) => choice.id === requirement.id)) choices.unshift(requirement);
  const showPicker = requirements.data !== undefined && (requirements.data.total > 0 || search.typed !== "");
  const showSearch = search.typed !== "" || (requirements.data?.total ?? 0) > PICKER_SIZE;
  // A new key remounts the form, which clears every uncontrolled field after a submission.
  const [formKey, setFormKey] = useState(0);
  const [notice, setNotice] = useState("");
  const [resume, setResume] = useState<File | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<unknown>(null);

  const reset = () => {
    setFormKey((k) => k + 1);
    setNotice("");
    setRequirement(null);
    search.setTyped("");
    setResume(null);
    setErrors({});
    setServerError(null);
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const next: Errors = {};
    if (text("name") === "") next.name = "Enter the full name.";
    if (text("phone") === "") next.phone = "Enter the mobile number.";
    if (text("location") === "") next.location = "Enter the current location.";
    const experienceMonths = experienceToMonths(text("years"), text("months"));
    if (experienceMonths === null) next.experience = "Enter the total experience (0 for a fresher).";
    else if (experienceMonths === undefined) next.experience = "Enter whole years and months, up to 50 years.";
    const currentCtcPaise = rupeeInputToPaise(text("currentCtc"));
    if (currentCtcPaise === null) next.currentCtc = "Enter the current CTC in rupees a year.";
    else if (currentCtcPaise === undefined) next.currentCtc = "Enter the amount in rupees, like 240000.";
    const expectedCtcPaise = rupeeInputToPaise(text("expectedCtc"));
    if (expectedCtcPaise === undefined) next.expectedCtc = "Enter the amount in rupees, like 300000.";
    if (notice === "") next.notice = "Choose the notice period.";
    if (!resume) next.resume = "Choose the resume.";
    else next.resume = resumeProblem(resume) ?? undefined;
    if (form.get("consent") !== "on") next.consent = "Confirm that the candidate agreed to be represented by your agency.";
    setErrors(next);
    setServerError(null);
    if (Object.values(next).some(Boolean) || !resume) return;
    if (experienceMonths == null || currentCtcPaise == null || expectedCtcPaise === undefined) return;

    submit.mutate(
      {
        resume,
        body: {
          name: text("name"),
          phone: text("phone"),
          email: text("email") || null,
          currentLocation: text("location"),
          experienceMonths,
          currentCtcPaise,
          expectedCtcPaise,
          noticePeriodDays: Number(notice),
          requirementId: requirement?.id,
          consent: true,
        },
      },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.name} submitted.`);
          reset();
        },
        onError: (error) => {
          if (error instanceof ResumeNotUploaded) {
            toast.warning(`${error.submission.name} was submitted, but the resume did not upload: ${error.message} Add it from My submissions.`);
            reset();
            return;
          }
          setServerError(error);
        },
      },
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Submit a candidate</CardTitle>
        <CardDescription>Fields marked * are required. Send only candidates who agreed to be represented by your agency.</CardDescription>
      </CardHeader>
      <CardContent>
        <Form
          error={serverError}
          key={formKey}
          aria-label="Submit a candidate"
          onSubmit={onSubmit}
          noValidate
          className="grid grid-cols-[minmax(0,1fr)] gap-4"
          aria-describedby={serverError ? "submit-error" : undefined}
        >
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
            <Field id="name" label="Full name" required error={errors.name}>
              <Input id="name" name="name" maxLength={120} autoComplete="off" placeholder="Candidate name" {...invalidProps("name", errors.name ?? null)} />
            </Field>
            <Field id="phone" label="Mobile" required error={errors.phone}>
              <Input
                id="phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                placeholder="+91 98765 43210"
                className="tabular"
                {...invalidProps("phone", errors.phone ?? null)}
              />
            </Field>
            <Field id="email" label="Email">
              <Input id="email" name="email" type="email" maxLength={254} autoComplete="off" placeholder="name@email.com" />
            </Field>
            <Field id="location" name="currentLocation" label="Current location" required error={errors.location}>
              <Input id="location" name="location" maxLength={80} autoComplete="off" placeholder="Pune" {...invalidProps("location", errors.location ?? null)} />
            </Field>
            <Field id="years" name="experienceMonths" label="Total experience" required error={errors.experience}>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  id="years"
                  name="years"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="Years"
                  aria-label="Experience in years"
                  className="tabular"
                  {...invalidProps("years", errors.experience ?? null)}
                />
                <Input name="months" inputMode="numeric" autoComplete="off" placeholder="Months" aria-label="Experience in months" className="tabular" />
              </div>
            </Field>
            <Field id="notice" name="noticePeriodDays" label="Notice period" required error={errors.notice}>
              <Select value={notice} onValueChange={setNotice}>
                <SelectTrigger id="notice" className="w-full" {...invalidProps("notice", errors.notice ?? null)}>
                  <SelectValue placeholder="Choose" />
                </SelectTrigger>
                <SelectContent>
                  {NOTICE_CHOICES.map((days) => (
                    <SelectItem key={days} value={String(days)}>
                      {noticeLabel(days)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="currentCtc" name="currentCtcPaise" label="Current CTC (₹ a year)" required error={errors.currentCtc}>
              <Input
                id="currentCtc"
                name="currentCtc"
                inputMode="decimal"
                autoComplete="off"
                placeholder="240000"
                className="tabular"
                {...invalidProps("currentCtc", errors.currentCtc ?? null)}
              />
            </Field>
            <Field id="expectedCtc" name="expectedCtcPaise" label="Expected CTC (₹ a year)" error={errors.expectedCtc}>
              <Input
                id="expectedCtc"
                name="expectedCtc"
                inputMode="decimal"
                autoComplete="off"
                placeholder="300000"
                className="tabular"
                {...invalidProps("expectedCtc", errors.expectedCtc ?? null)}
              />
            </Field>
          </div>
          {showPicker && (
            <Field id="requirement" name="requirementId" label="Requirement" hint="Pick the job this candidate is for, or leave it open for First Attempt to place them.">
              {showSearch && (
                <Input
                  type="search"
                  aria-label="Search your requirements"
                  placeholder="Search job title or location"
                  value={search.typed}
                  onChange={(event) => search.setTyped(event.target.value)}
                  // Enter in the search box must not submit the candidate.
                  onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
                />
              )}
              <Select
                value={requirement?.id ?? NO_REQUIREMENT}
                onValueChange={(value) => setRequirement(choices.find((choice) => choice.id === value) ?? null)}
              >
                <SelectTrigger id="requirement" className="w-full">
                  <SelectValue placeholder="Choose" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_REQUIREMENT}>No specific requirement</SelectItem>
                  {choices.map((choice) => (
                    <SelectItem key={choice.id} value={choice.id}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field id="resume" label="Resume" required error={errors.resume}>
            <Input
              id="resume"
              name="resume"
              type="file"
              accept={RESUME_ACCEPT}
              onChange={(event) => setResume(event.target.files?.[0] ?? null)}
              {...invalidProps("resume", errors.resume ?? null)}
            />
            <p className="text-xs text-muted-foreground">PDF, DOC or DOCX, up to 2 MB.</p>
          </Field>
          <div className="grid gap-1">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="consent"
                className="mt-0.5 size-4 accent-primary"
                aria-invalid={errors.consent ? true : undefined}
                aria-describedby={errors.consent ? "consent-error" : undefined}
              />
              <span>The candidate has agreed to be represented by our agency.</span>
            </label>
            {errors.consent && (
              <p id="consent-error" className="text-xs text-danger">
                {errors.consent}
              </p>
            )}
          </div>
          <FormErrorNote id="submit-error" />
          <div className="flex justify-end">
            <Button type="submit" disabled={submit.isPending}>
              {submit.isPending ? "Submitting…" : "Submit candidate"}
            </Button>
          </div>
        </Form>
      </CardContent>
    </Card>
  );
}
