"use client";

import { INDIAN_STATE_NAMES, registrationDocumentsFor, VENDOR_MAX_WORKING_LOCATIONS, VENDOR_TYPES, VENDOR_TYPE_LABEL, type VendorRegistrationDocumentField, type VendorType } from "@fa/shared";
import { CheckCircle2, FileText, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { DOCUMENT_ACCEPT, documentProblem } from "@/lib/document-file";
import { formatFileSize } from "@/lib/file-size";
import { saveBlob } from "@/lib/save-blob";
import { useDownloadRegistrationAgreementPdf, useRegisterVendor, useRegistrationLink, type RegisterVendorBody, type RegistrationAgreement, type RegistrationForm, type RegistrationKind } from "./queries";

type Row = { key: number; city: string; state: string };

/**
 * What a vendor opens from a registration link (T-1905, D-1930): who it is, where it is based and which cities and
 * states it works in. It lands in staff's onboarding review; it sees nothing else of the agency. A link that is not
 * valid (unknown, expired or revoked) shows one sentence and nothing else. The agency's public page (T-2049, D-2141) is
 * the same form on its own route; a page the Owner turned off reads as closed.
 */
export function VendorRegisterForm({ kind = "link", token }: { kind?: RegistrationKind; token: string }) {
  const link = useRegistrationLink(kind, token);
  if (link.isPending) return <Skeleton className="h-64 w-full max-w-xl" />;
  if (link.error) {
    const invalid = link.error instanceof ApiError && link.error.status === 404;
    return (
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="text-lg">{!invalid ? "Something went wrong" : kind === "link" ? "This link is not valid" : "Registration is closed"}</CardTitle>
          <CardDescription>
            {!invalid ? errorMessage(link.error) : kind === "link" ? "It may have expired or been closed. Ask your First Attempt contact for a new one." : "This agency is not taking vendor registrations here right now. Ask your contact there for a registration link."}
          </CardDescription>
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
  return <RegisterCard kind={kind} token={token} agencyName={link.data.agencyName} agreement={link.data.agreement} onAgreementChanged={() => link.refetch()} />;
}

function RegisterCard({
  kind,
  token,
  agencyName,
  agreement,
  onAgreementChanged,
}: {
  kind: RegistrationKind;
  token: string;
  agencyName: string;
  agreement: RegistrationAgreement;
  onAgreementChanged: () => void;
}) {
  const register = useRegisterVendor(kind, token);
  const downloadPdf = useDownloadRegistrationAgreementPdf(kind, token);
  // Unchecked by default and never remembered (Excel Vendor Agreement step 4): the vendor ticks it for this version.
  const [agreed, setAgreed] = useState(false);
  const [agreementProblem, setAgreementProblem] = useState<string | null>(null);
  const [type, setType] = useState<VendorType>("AGENCY");
  const [baseState, setBaseState] = useState("");
  const [rows, setRows] = useState<Row[]>([{ key: 0, city: "", state: "" }]);
  const [nextKey, setNextKey] = useState(1);
  const [reference, setReference] = useState<string | null>(null);
  // A document the browser can already tell is wrong (type, size), by field; the API checks every file again.
  const [fileProblems, setFileProblems] = useState<Partial<Record<VendorRegistrationDocumentField, string>>>({});
  const documents = registrationDocumentsFor(type);

  if (reference) {
    return (
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <CheckCircle2 className="size-5 text-success" aria-hidden /> Thank you
          </CardTitle>
          <CardDescription>
            We have your registration. {agencyName} will review it and get in touch. Your reference is <span className="font-mono font-medium text-foreground">{reference}</span>.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const optional = (name: string) => text(name) || null;
    const files: RegistrationForm["files"] = {};
    const problems: typeof fileProblems = {};
    for (const doc of documents) {
      const file = form.get(doc.field);
      if (file instanceof File && file.size > 0) {
        const problem = documentProblem(file);
        if (problem) problems[doc.field] = problem;
        else files[doc.field] = file;
      } else problems[doc.field] = `${doc.label} is needed.`;
    }
    setFileProblems(problems);
    if (Object.keys(problems).length > 0) {
      event.currentTarget.querySelector<HTMLElement>(`#doc-${Object.keys(problems)[0]}`)?.focus();
      return;
    }
    if (!agreed) {
      setAgreementProblem(AGREE_FIRST);
      event.currentTarget.querySelector<HTMLElement>("#agreement-accept")?.focus();
      return;
    }
    register.mutate(
      {
        files,
        body: {
        acceptedAgreementVersion: agreement.version,
        vendorType: type,
        name: text("name"),
        contactName: text("contactName"),
        contactPhone: text("contactPhone"),
        alternatePhone: optional("alternatePhone"),
        contactEmail: text("contactEmail"),
        registeredAddress: text("registeredAddress"),
        city: text("city"),
        baseState: baseState as RegisterVendorBody["baseState"],
        basePin: text("basePin"),
        gstin: optional("gstin"),
        workingLocations: rows.filter((r) => r.city.trim() || r.state).map((r) => ({ city: r.city.trim(), state: r.state as RegisterVendorBody["baseState"] })),
        },
      },
      {
        onSuccess: (receipt) => setReference(receipt.reference),
        onError: (error) => {
          // A new version was published while the form was open: show it and ask for the tick again.
          if (error instanceof ApiError && error.status === 409) {
            setAgreed(false);
            onAgreementChanged();
          }
        },
      },
    );
  };

  const update = (key: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const nameLabel = type === "FREELANCER" ? "Your full name" : "Company name";

  return (
    <Card className="w-full max-w-xl">
      <CardHeader>
        <CardTitle className="text-lg">Register with {agencyName}</CardTitle>
        <CardDescription>Tell us who you are and where you work, and upload your KYC documents. Fields marked * are needed. Bank account details come later, after we have reviewed this.</CardDescription>
      </CardHeader>
      <CardContent>
        <Form error={register.error} onSubmit={onSubmit} aria-label="Vendor registration" className="grid gap-4">
          <Field id="vendorType" label="I am a" required>
            <Select value={type} onValueChange={(v) => setType(v as VendorType)}>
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
          <Field id="name" label={nameLabel} required>
            <Input id="name" name="name" required maxLength={160} autoComplete="organization" />
          </Field>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field id="contactName" label="Contact person" required>
              <Input id="contactName" name="contactName" required maxLength={120} autoComplete="name" />
            </Field>
            <Field id="contactEmail" label="Email" required>
              <Input id="contactEmail" name="contactEmail" type="email" required maxLength={254} autoComplete="email" />
            </Field>
          </div>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field id="contactPhone" label="Mobile" required hint="10-digit Indian mobile number.">
              <Input id="contactPhone" name="contactPhone" type="tel" required maxLength={20} autoComplete="tel" />
            </Field>
            <Field id="alternatePhone" label="Alternate mobile">
              <Input id="alternatePhone" name="alternatePhone" type="tel" maxLength={20} />
            </Field>
          </div>
          {type === "AGENCY" && (
            <Field id="gstin" label="GSTIN" hint="15 characters, if you have one.">
              <Input id="gstin" name="gstin" maxLength={15} className="font-mono uppercase" autoComplete="off" />
            </Field>
          )}
          <Field id="registeredAddress" label="Registered address" required>
            <Textarea id="registeredAddress" name="registeredAddress" rows={2} required maxLength={400} autoComplete="street-address" />
          </Field>
          <div className="grid items-start gap-4 sm:grid-cols-3">
            <Field id="city" label="Base city" required>
              <Input id="city" name="city" required maxLength={80} autoComplete="address-level2" />
            </Field>
            <Field id="baseState" label="Base state" required>
              <StateSelect id="baseState" value={baseState} onChange={setBaseState} />
            </Field>
            <Field id="basePin" label="PIN code" required>
              <Input id="basePin" name="basePin" required inputMode="numeric" maxLength={6} pattern="[1-9][0-9]{5}" autoComplete="postal-code" />
            </Field>
          </div>

          <fieldset className="grid gap-3">
            <legend className="text-overline text-muted-foreground uppercase">Where you work</legend>
            <p className="text-xs text-muted-foreground">Add each city and state you can hire in.</p>
            {rows.map((r, index) => (
              <div key={r.key} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <Field id={`loc-city-${r.key}`} name={`workingLocations.${index}.city`} label={index === 0 ? "City" : `City ${index + 1}`}>
                  <Input id={`loc-city-${r.key}`} value={r.city} maxLength={80} onChange={(e) => update(r.key, { city: e.target.value })} />
                </Field>
                <Field id={`loc-state-${r.key}`} name={`workingLocations.${index}.state`} label="State">
                  <StateSelect id={`loc-state-${r.key}`} value={r.state} onChange={(state) => update(r.key, { state })} />
                </Field>
                {rows.length > 1 && (
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove location ${index + 1}`} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>
                    <Trash2 />
                  </Button>
                )}
              </div>
            ))}
            {rows.length < VENDOR_MAX_WORKING_LOCATIONS && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => {
                  setRows((all) => [...all, { key: nextKey, city: "", state: "" }]);
                  setNextKey((k) => k + 1);
                }}
              >
                <Plus /> Add another city
              </Button>
            )}
          </fieldset>
          <fieldset className="grid gap-3">
            <legend className="text-overline text-muted-foreground uppercase">Documents</legend>
            <p className="text-xs text-muted-foreground">PDF, JPG or PNG, up to 2 MB each. Only the agency&apos;s reviewers can open them.</p>
            {documents.map((doc) => (
              <Field key={doc.field} id={`doc-${doc.field}`} name={doc.field} label={doc.label} required error={fileProblems[doc.field] ?? null}>
                <Input
                  id={`doc-${doc.field}`}
                  name={doc.field}
                  type="file"
                  accept={DOCUMENT_ACCEPT}
                  required
                  onChange={() => setFileProblems((all) => ({ ...all, [doc.field]: undefined }))}
                  className="text-sm"
                />
              </Field>
            ))}
          </fieldset>
          <fieldset className="grid gap-3">
            <legend className="text-overline text-muted-foreground uppercase">Vendor agreement</legend>
            <p className="text-xs text-muted-foreground">
              Version {agreement.version}
              {agreement.publishedAt ? `, in force since ${effectiveDay(agreement.publishedAt)}` : ", the first version"}. Your acceptance is kept with your name, email, the time and this exact text.
            </p>
            <div tabIndex={0} role="region" aria-label="Vendor agreement text" className="max-h-60 overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm whitespace-pre-wrap">
              {agreement.body}
            </div>
            {agreement.pdf && (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={downloadPdf.isPending}
                  onClick={() => {
                    const pdf = agreement.pdf;
                    if (pdf) downloadPdf.mutate(undefined, { onSuccess: (blob) => saveBlob(blob, pdf.fileName) });
                  }}
                >
                  <FileText aria-hidden /> Download the agreement PDF ({formatFileSize(agreement.pdf.sizeBytes)})
                </Button>
                {downloadPdf.error && <p className="mt-1 text-sm text-danger">{errorMessage(downloadPdf.error)}</p>}
              </div>
            )}
            <div className="grid gap-1">
              <label htmlFor="agreement-accept" className="flex items-start gap-2 text-sm">
                <input
                  id="agreement-accept"
                  type="checkbox"
                  checked={agreed}
                  aria-invalid={agreementProblem ? true : undefined}
                  aria-describedby={agreementProblem ? "agreement-accept-error" : undefined}
                  onChange={(e) => {
                    setAgreed(e.target.checked);
                    setAgreementProblem(null);
                  }}
                  className="mt-0.5 size-4 accent-primary"
                />
                <span>I have read and agree to the Vendor Agreement and Terms &amp; Conditions.</span>
              </label>
              {agreementProblem && (
                <p id="agreement-accept-error" className="text-sm text-danger">
                  {agreementProblem}
                </p>
              )}
            </div>
          </fieldset>
          <FormErrorNote />
          <Button type="submit" disabled={register.isPending}>
            {register.isPending ? "Sending…" : "Register"}
          </Button>
        </Form>
      </CardContent>
    </Card>
  );
}

const AGREE_FIRST = "Read the vendor agreement and tick that you agree.";

/** The day a version was published, as India reads it. */
function effectiveDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

function StateSelect({ id, value, onChange }: { id: string; value: string; onChange: (state: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Choose a state" />
      </SelectTrigger>
      <SelectContent>
        {INDIAN_STATE_NAMES.map((s) => (
          <SelectItem key={s} value={s}>
            {s}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
