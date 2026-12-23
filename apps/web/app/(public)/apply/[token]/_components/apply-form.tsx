"use client";

import {
  clientDisplayName,
  JOB_APPLICATION_COMPANY_MAX,
  JOB_APPLICATION_EXPERIENCE_MAX_YEARS,
  JOB_APPLICATION_INDUSTRY_MAX,
  JOB_APPLICATION_LOCATION_MAX,
  JOB_APPLICATION_NAME_MAX,
  JOB_APPLICATION_NOTE_MAX,
  JOB_APPLICATION_QUALIFICATION_MAX,
  JOB_APPLICATION_SKILLS_MAX,
} from "@fa/shared";
import { CheckCircle2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { CustomFieldInputs } from "@/components/patterns/custom-field-inputs";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { PublicPage } from "@/components/patterns/public-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { contactFieldProblems } from "@/lib/contact-fields";
import { askedFieldDef, customAnswersBody, type CustomTexts } from "@/lib/custom-fields";
import { rupeeInputToPaise } from "@/lib/money";
import { RESUME_ACCEPT, resumeProblem } from "@/lib/resume-file";
import { salaryRangeText } from "@/lib/salary";
import { useApply, usePublicJob, type PublicJob } from "./queries";

/** The whole page: the agency's name around the job and form, both read from the link once. */
export function ApplyPage({ token }: { token: string }) {
  const job = usePublicJob(token);
  return (
    <PublicPage agencyName={job.data?.agencyName} purpose="Jobs">
      {/* The form reads `?source` and `utm_*` from the URL, so it renders below a Suspense boundary. */}
      <Suspense fallback={<Skeleton className="h-64 w-full max-w-xl" />}>
        <ApplyForm token={token} />
      </Suspense>
    </PublicPage>
  );
}

/**
 * The job and the form a person sees from a public apply link (T-1645, D-1190). The link's `source` (or `utm_source`),
 * `utm_medium` and `utm_campaign` travel with the form so staff see where people came from. A job that is closed, off or
 * unknown shows one sentence and nothing else.
 */
export function ApplyForm({ token }: { token: string }) {
  const job = usePublicJob(token);

  if (job.isPending) return <Skeleton className="h-64 w-full max-w-xl" />;
  if (job.error) {
    const closed = job.error instanceof ApiError && job.error.status === 404;
    return (
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="text-lg">{closed ? "This job is not open" : "Something went wrong"}</CardTitle>
          <CardDescription>{closed ? "It may have been filled or taken down. Check with the person who sent you the link." : errorMessage(job.error)}</CardDescription>
        </CardHeader>
        {!closed && (
          <CardContent>
            <Button type="button" variant="outline" onClick={() => job.refetch()}>
              Try again
            </Button>
          </CardContent>
        )}
      </Card>
    );
  }
  return <Page token={token} job={job.data} />;
}

const CTC_PROBLEM = "Enter the amount in rupees, like 300000 or 300000.50.";

function experienceText(job: PublicJob): string | null {
  const { experienceMinYears: min, experienceMaxYears: max } = job;
  if (min !== null && max !== null) return `${min} to ${max} years`;
  if (min !== null) return `${min}+ years`;
  if (max !== null) return `Up to ${max} years`;
  return null;
}

function Page({ token, job }: { token: string; job: PublicJob }) {
  const params = useSearchParams();
  const apply = useApply(token);
  const [receipt, setReceipt] = useState<{ reference: string; resumeKept: boolean } | null>(null);
  const [resume, setResume] = useState<File | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [problems, setProblems] = useState<{ phone?: string; email?: string; currentCtc?: string }>({});
  // The agency's own questions (T-2511, D-22511): every one may be left blank.
  const asked = job.customFields.map(askedFieldDef);
  const [customTexts, setCustomTexts] = useState<CustomTexts>({});
  const [customErrors, setCustomErrors] = useState<Record<string, string>>({});

  if (receipt) {
    return (
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <CheckCircle2 className="size-5 text-success" aria-hidden /> Application sent
          </CardTitle>
          <CardDescription>
            Thank you for applying for {job.title}. Your reference is <span className="font-mono font-medium text-foreground">{receipt.reference}</span>. Someone will get in touch if your profile fits.
            {!receipt.resumeKept && " We could not keep your resume this time, so please keep it ready when we call."}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  // The client's name is sent only when staff chose to show it (T-2054, D-2151), else "Confidential Client" (spec R4); the salary always carries its basis (T-2079).
  const facts = [clientDisplayName(job.clientName), job.location, experienceText(job), salaryRangeText(job), job.qualification, job.industry].filter(Boolean);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (resumeError) return;
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const optional = (name: string) => text(name) || null;
    const fromLink = (name: string) => params.get(name)?.trim() || undefined;
    // The shared Indian mobile and email rules the API checks (T-2441a, D-22441): say so by the field, send nothing.
    const found = contactFieldProblems({ phone: text("phone"), email: text("email") });
    // Current CTC is typed in rupees and sent in paise (T-2481); text that is not an amount is said by the field.
    const currentCtcPaise = rupeeInputToPaise(text("currentCtc"));
    const currentCtc = currentCtcPaise === undefined ? CTC_PROBLEM : undefined;
    setProblems({ ...found, currentCtc });
    const custom = customAnswersBody(asked, customTexts);
    setCustomErrors(custom.errors ?? {});
    if (found.phone || found.email || currentCtc || !custom.body) return;
    apply.mutate(
      {
        name: text("name"),
        phone: text("phone"),
        email: optional("email"),
        skills: optional("skills"),
        experienceYears: text("experience") === "" ? null : Number(text("experience")),
        location: optional("location"),
        qualification: optional("qualification"),
        industry: optional("industry"),
        currentCompany: optional("currentCompany"),
        currentCtcPaise: currentCtcPaise ?? null,
        note: optional("note"),
        ...(Object.keys(custom.body).length > 0 && { customFields: custom.body }),
        source: fromLink("source") ?? fromLink("utm_source"),
        utmMedium: fromLink("utm_medium") ?? null,
        utmCampaign: fromLink("utm_campaign") ?? null,
        resume,
      },
      { onSuccess: (sent) => setReceipt(sent) },
    );
  };

  return (
    <div className="grid w-full max-w-xl gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">{job.title}</CardTitle>
          {facts.length > 0 && <CardDescription>{facts.join(" · ")}</CardDescription>}
        </CardHeader>
        {job.description && (
          <CardContent>
            <p className="text-sm break-words whitespace-pre-line">{job.description}</p>
          </CardContent>
        )}
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Apply</CardTitle>
          <CardDescription>Fields marked * are needed.</CardDescription>
        </CardHeader>
        <CardContent>
          <Form error={apply.error} onSubmit={onSubmit} aria-label="Apply for this job" className="grid gap-4">
            <Field id="name" label="Your name" required>
              <Input id="name" name="name" required maxLength={JOB_APPLICATION_NAME_MAX} autoComplete="name" />
            </Field>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <Field id="phone" label="Mobile number" required hint="10 digits." error={problems.phone ?? null}>
                <Input id="phone" name="phone" type="tel" required maxLength={20} autoComplete="tel" />
              </Field>
              <Field id="email" label="Email" error={problems.email ?? null}>
                <Input id="email" name="email" type="email" maxLength={254} autoComplete="email" />
              </Field>
            </div>
            <Field id="experience" label="Years of experience" hint="Whole years. Enter 0 if you are a fresher.">
              <Input id="experience" name="experience" type="number" inputMode="numeric" min={0} max={JOB_APPLICATION_EXPERIENCE_MAX_YEARS} step={1} className="tabular" />
            </Field>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <Field id="location" label="Current location">
                <Input id="location" name="location" maxLength={JOB_APPLICATION_LOCATION_MAX} autoComplete="address-level2" />
              </Field>
              <Field id="qualification" label="Qualification" hint="Your highest, for example B.Com.">
                <Input id="qualification" name="qualification" maxLength={JOB_APPLICATION_QUALIFICATION_MAX} />
              </Field>
              <Field id="industry" label="Industry" hint="For example: BPO, retail, banking.">
                <Input id="industry" name="industry" maxLength={JOB_APPLICATION_INDUSTRY_MAX} />
              </Field>
              <Field id="currentCompany" label="Current company">
                <Input id="currentCompany" name="currentCompany" maxLength={JOB_APPLICATION_COMPANY_MAX} autoComplete="organization" />
              </Field>
              <Field id="currentCtc" name="currentCtcPaise" label="Current CTC (₹ a year)" error={problems.currentCtc ?? null}>
                <Input id="currentCtc" name="currentCtc" inputMode="decimal" placeholder="300000" autoComplete="off" className="tabular" />
              </Field>
            </div>
            <Field id="skills" label="Skills" hint="For example: Excel, Tally, voice calls.">
              <Textarea id="skills" name="skills" rows={2} maxLength={JOB_APPLICATION_SKILLS_MAX} />
            </Field>
            <CustomFieldInputs
              fields={asked}
              texts={customTexts}
              errors={customErrors}
              onChange={(id, text) => {
                setCustomTexts((now) => ({ ...now, [id]: text }));
                setCustomErrors((now) => ({ ...now, [id]: "" }));
              }}
            />
            {asked.length > 0 && <p className="text-xs text-muted-foreground">You can leave an additional detail blank and still send your application.</p>}
            <Field id="resume" label="Resume" hint="PDF, DOC or DOCX, up to 2 MB." error={resumeError ?? undefined}>
              <Input
                id="resume"
                name="resume"
                type="file"
                accept={RESUME_ACCEPT}
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setResume(file);
                  setResumeError(file ? resumeProblem(file) : null);
                }}
              />
            </Field>
            <Field id="note" label="Anything else">
              <Textarea id="note" name="note" rows={3} maxLength={JOB_APPLICATION_NOTE_MAX} />
            </Field>
            <FormErrorNote />
            <Button type="submit" disabled={apply.isPending}>
              {apply.isPending ? "Sending…" : "Send application"}
            </Button>
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}
