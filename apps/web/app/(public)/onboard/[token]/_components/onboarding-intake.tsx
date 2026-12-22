"use client";

import {
  CLIENT_ONBOARDING_DOCUMENT_KINDS,
  CLIENT_ONBOARDING_DOCUMENT_KIND_LABEL,
  CLIENT_ONBOARDING_MAX_CONTACTS,
  EMPLOYEE_DOCUMENT_EXTENSIONS,
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  gstinProblem,
  type ClientOnboardingDocumentKind,
} from "@fa/shared";
import { CheckCircle2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { PublicPage } from "@/components/patterns/public-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { contactFieldProblems } from "@/lib/contact-fields";
import { formatFileSize } from "@/lib/file-size";
import { useOnboardingLink, useSubmitOnboarding, useUploadOnboardingDocument, type OnboardingLink } from "./queries";

const ACCEPT = EMPLOYEE_DOCUMENT_EXTENSIONS.join(",");

/** A sentence when the chosen file can't be uploaded, else `null`. The API checks again. */
function fileProblem(file: File): string | null {
  const name = file.name.toLowerCase();
  if (!EMPLOYEE_DOCUMENT_EXTENSIONS.some((ext) => name.endsWith(ext))) return "The document must be a PDF, JPG or PNG file.";
  if (file.size === 0) return "The document is empty.";
  if (file.size > EMPLOYEE_DOCUMENT_MAX_BYTES) return `The document must be ${formatFileSize(EMPLOYEE_DOCUMENT_MAX_BYTES)} or smaller.`;
  return null;
}

/** The whole page: the agency's name around the form, both read from the link once. */
export function OnboardingPage({ token }: { token: string }) {
  const link = useOnboardingLink(token);
  return (
    <PublicPage agencyName={link.data?.agencyName} purpose="Client onboarding">
      <OnboardingIntake token={token} />
    </PublicPage>
  );
}

/**
 * The public page a client opens from an onboarding link (T-830, F-097, D-324): company details,
 * contacts, then documents. No sign-in and no other part of the app. A link that is not valid
 * (unknown, expired, revoked or already decided) shows one sentence and nothing else.
 */
export function OnboardingIntake({ token }: { token: string }) {
  const link = useOnboardingLink(token);

  if (link.isPending) return <Skeleton className="h-64 w-full max-w-xl" />;
  if (link.error) {
    const invalid = link.error instanceof ApiError && link.error.status === 404;
    return (
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="text-lg">{invalid ? "This link is not valid" : "Something went wrong"}</CardTitle>
          <CardDescription>{invalid ? "It may have expired or been replaced. Ask the person who sent it for a new one." : errorMessage(link.error)}</CardDescription>
        </CardHeader>
        {!invalid && (
          <CardContent>
            <Button type="button" variant="outline" onClick={() => link.refetch()}>
              Try again
            </Button>
          </CardContent>
        )}
      </Card>
    );
  }
  return <Steps token={token} link={link.data} />;
}

function Steps({ token, link }: { token: string; link: OnboardingLink }) {
  const [reference, setReference] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);

  if (finished) {
    return (
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <CheckCircle2 className="size-5 text-success" aria-hidden /> Thank you
          </CardTitle>
          <CardDescription>
            We have your details{link.documentCount > 0 ? " and documents" : ""}. Someone from {link.agencyName} will review them and get in touch.
            {reference && (
              <>
                {" "}
                Your reference is <span className="font-mono font-medium text-foreground">{reference}</span>.
              </>
            )}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="grid w-full max-w-xl gap-4">
      {link.submitted || reference ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <CheckCircle2 className="size-5 text-success" aria-hidden /> Details received
            </CardTitle>
            <CardDescription>
              {reference ? (
                <>
                  Your reference is <span className="font-mono font-medium text-foreground">{reference}</span>.{" "}
                </>
              ) : null}
              Add your documents below, then finish. You can leave and come back to this link until we have reviewed it.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <DetailsForm token={token} link={link} onSent={setReference} />
      )}
      {(link.submitted || reference) && <Documents token={token} link={link} onFinish={() => setFinished(true)} />}
    </div>
  );
}

type ContactRow = { key: number };

function DetailsForm({ token, link, onSent }: { token: string; link: OnboardingLink; onSent: (reference: string) => void }) {
  const submit = useSubmitOnboarding(token);
  const [contacts, setContacts] = useState<ContactRow[]>([{ key: 0 }]);
  const [nextKey, setNextKey] = useState(1);
  /** Sentences by input id: the shared GSTIN, mobile and email rules the API checks (T-2441a, D-22441). */
  const [problems, setProblems] = useState<Record<string, string>>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const optional = (name: string) => text(name) || null;
    const found: Record<string, string> = {};
    const gstin = text("gstin").toUpperCase();
    const gstinWrong = gstin ? gstinProblem(gstin) : null;
    if (gstinWrong) found.gstin = gstinWrong;
    for (const c of contacts) {
      const wrong = contactFieldProblems({ phone: text(`contact-phone-${c.key}`), email: text(`contact-email-${c.key}`) });
      if (wrong.phone) found[`contact-phone-${c.key}`] = wrong.phone;
      if (wrong.email) found[`contact-email-${c.key}`] = wrong.email;
    }
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    submit.mutate(
      {
        companyName: text("companyName"),
        industry: optional("industry"),
        gstin: gstin || null,
        address: optional("address"),
        city: optional("city"),
        state: optional("state"),
        contacts: contacts.map((c) => ({
          name: text(`contact-name-${c.key}`),
          designation: optional(`contact-designation-${c.key}`),
          email: optional(`contact-email-${c.key}`),
          phone: optional(`contact-phone-${c.key}`),
        })),
      },
      { onSuccess: (receipt) => onSent(receipt.reference) },
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{link.companyHint ? `Welcome, ${link.companyHint}` : "Tell us about your company"}</CardTitle>
        <CardDescription>Your company details and the people we should talk to. Fields marked * are needed.</CardDescription>
      </CardHeader>
      <CardContent>
        <Form error={submit.error} onSubmit={onSubmit} aria-label="Company details" className="grid gap-4">
          <Field id="companyName" label="Company name" required>
            <Input id="companyName" name="companyName" required maxLength={160} autoComplete="organization" />
          </Field>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field id="industry" label="Industry">
              <Input id="industry" name="industry" maxLength={80} placeholder="BFSI, retail, BPO…" />
            </Field>
            <Field id="gstin" label="GSTIN" hint="15 characters, if you have one." error={problems.gstin ?? null}>
              <Input id="gstin" name="gstin" maxLength={15} className="font-mono uppercase" autoComplete="off" />
            </Field>
          </div>
          <Field id="address" label="Address">
            <Textarea id="address" name="address" rows={2} maxLength={500} autoComplete="street-address" />
          </Field>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field id="city" label="City">
              <Input id="city" name="city" maxLength={80} autoComplete="address-level2" />
            </Field>
            <Field id="state" label="State">
              <Input id="state" name="state" maxLength={80} autoComplete="address-level1" />
            </Field>
          </div>

          <fieldset className="grid gap-3">
            <legend className="text-overline text-muted-foreground uppercase">Contacts</legend>
            <p className="text-xs text-muted-foreground">The first person is your main contact.</p>
            {contacts.map((c, index) => (
              <div key={c.key} className="grid gap-3 rounded-xl border p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{index === 0 ? "Main contact" : `Contact ${index + 1}`}</span>
                  {index > 0 && (
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove contact ${index + 1}`} onClick={() => setContacts((rows) => rows.filter((r) => r.key !== c.key))}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
                <Field id={`contact-name-${c.key}`} name={`contacts.${index}.name`} label="Name" required>
                  <Input id={`contact-name-${c.key}`} name={`contact-name-${c.key}`} required maxLength={120} autoComplete="name" />
                </Field>
                <div className="grid items-start gap-3 sm:grid-cols-2">
                  <Field id={`contact-designation-${c.key}`} name={`contacts.${index}.designation`} label="Role">
                    <Input id={`contact-designation-${c.key}`} name={`contact-designation-${c.key}`} maxLength={80} />
                  </Field>
                  <Field id={`contact-phone-${c.key}`} name={`contacts.${index}.phone`} label="Phone" error={problems[`contact-phone-${c.key}`] ?? null}>
                    <Input id={`contact-phone-${c.key}`} name={`contact-phone-${c.key}`} type="tel" maxLength={20} autoComplete="tel" />
                  </Field>
                </div>
                <Field id={`contact-email-${c.key}`} name={`contacts.${index}.email`} label="Email" error={problems[`contact-email-${c.key}`] ?? null}>
                  <Input id={`contact-email-${c.key}`} name={`contact-email-${c.key}`} type="email" maxLength={254} autoComplete="email" />
                </Field>
              </div>
            ))}
            {contacts.length < CLIENT_ONBOARDING_MAX_CONTACTS && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => {
                  setContacts((rows) => [...rows, { key: nextKey }]);
                  setNextKey((k) => k + 1);
                }}
              >
                <Plus /> Add another contact
              </Button>
            )}
          </fieldset>
          <FormErrorNote />
          <Button type="submit" disabled={submit.isPending}>
            {submit.isPending ? "Sending…" : "Send details"}
          </Button>
        </Form>
      </CardContent>
    </Card>
  );
}

type Uploaded = { name: string; kind: ClientOnboardingDocumentKind; size: number };

function Documents({ token, link, onFinish }: { token: string; link: OnboardingLink; onFinish: () => void }) {
  const upload = useUploadOnboardingDocument(token);
  const [kind, setKind] = useState<ClientOnboardingDocumentKind>("GST_CERTIFICATE");
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [sent, setSent] = useState<Uploaded[]>([]);
  const full = link.documentCount >= link.maxDocuments;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!file) {
      setProblem("Choose a document to upload.");
      return;
    }
    const issue = fileProblem(file);
    setProblem(issue);
    if (issue) return;
    upload.mutate(
      { kind, file },
      {
        onSuccess: (done) => {
          setSent((rows) => [...rows, { name: done.fileName, kind: done.kind, size: done.sizeBytes }]);
          setFile(null);
          setFileKey((k) => k + 1);
        },
      },
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Documents</CardTitle>
        <CardDescription>
          PDF, JPG or PNG, up to {formatFileSize(EMPLOYEE_DOCUMENT_MAX_BYTES)} each. Choose what each one is, such as your GST certificate or PAN card.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {sent.length > 0 && (
          <ul className="grid gap-2" aria-label="Documents sent">
            {sent.map((d, i) => (
              <li key={`${d.name}-${i}`} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                <span className="min-w-0 truncate">{d.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {CLIENT_ONBOARDING_DOCUMENT_KIND_LABEL[d.kind]} · {formatFileSize(d.size)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          {link.documentCount} of {link.maxDocuments} documents sent.
        </p>
        {!full && (
          <Form error={upload.error} onSubmit={onSubmit} aria-label="Upload a document" className="grid gap-3">
            <Field id="doc-kind" name="kind" label="What is it" required>
              <Select value={kind} onValueChange={(v) => setKind(v as ClientOnboardingDocumentKind)}>
                <SelectTrigger id="doc-kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CLIENT_ONBOARDING_DOCUMENT_KINDS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {CLIENT_ONBOARDING_DOCUMENT_KIND_LABEL[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="doc-file" name="file" label="File" required error={problem}>
              <Input
                key={fileKey}
                id="doc-file"
                type="file"
                accept={ACCEPT}
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setProblem(null);
                }}
              />
            </Field>
            <FormErrorNote />
            <Button type="submit" variant="outline" disabled={upload.isPending}>
              {upload.isPending ? "Uploading…" : "Upload document"}
            </Button>
          </Form>
        )}
        {full && <ErrorNote tone="warning">You have sent the most documents we can take.</ErrorNote>}
        <Button type="button" onClick={onFinish}>
          I am done
        </Button>
      </CardContent>
    </Card>
  );
}
