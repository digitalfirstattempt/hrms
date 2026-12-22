"use client";

import { INDIAN_STATE_NAMES, registrationDocumentsFor, VENDOR_MAX_WORKING_LOCATIONS, VENDOR_TYPES, VENDOR_TYPE_LABEL, type VendorRegistrationDocumentField, type VendorType } from "@fa/shared";
import { CheckCircle2, Copy, FileText, Plus, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { IdentityNumberFields, identityValuesFrom } from "@/components/patterns/identity-number-fields";
import { PublicPage } from "@/components/patterns/public-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { DOCUMENT_ACCEPT, documentProblem } from "@/lib/document-file";
import { formatFileSize } from "@/lib/file-size";
import { saveBlob } from "@/lib/save-blob";
import { useDownloadRegistrationAgreementPdf, useRegisterVendor, useRegistrationLink, useResumeRegistrationDraft, useSaveRegistrationDraft, type RegisterVendorBody, type RegistrationAgreement, type RegistrationForm, type RegistrationKind, type SavedRegistration } from "./queries";
import { registrationDraftFrom, resumeLink, resumeTokenFromHash } from "./registration-draft";
import { registrationProblems, type RegistrationContactValues } from "./registration-problems";

type Row = { key: number; city: string; state: string };

/** A saved form the vendor came back to (T-2150, D-2430): its text, when the resume link stops and its token. */
type Resumed = SavedRegistration & { token: string };

type CardProps = { kind: RegistrationKind; token: string; agencyName: string; agreement: RegistrationAgreement; onAgreementChanged: () => void };

/** The whole page: the agency's name around the form, both read from the link once. */
export function VendorRegisterPage({ kind = "link", token }: { kind?: RegistrationKind; token: string }) {
  const link = useRegistrationLink(kind, token);
  return (
    <PublicPage agencyName={link.data?.agencyName} purpose="Vendor registration">
      <VendorRegisterForm kind={kind} token={token} />
    </PublicPage>
  );
}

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
            {!invalid ? errorMessage(link.error) : kind === "link" ? "It may have expired or been closed. Ask the person who sent it for a new one." : "This agency is not taking vendor registrations here right now. Ask your contact there for a registration link."}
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
  const card: CardProps = { kind, token, agencyName: link.data.agencyName, agreement: link.data.agreement, onAgreementChanged: () => link.refetch() };
  // Both a shared link (T-2150, D-2430) and the agency's public page (T-2150a, D-22150a) keep saved forms.
  return <ResumeLoader {...card} />;
}

/**
 * Opens a saved form when the page was opened from its resume link, `#resume=<token>` (T-2150, D-2430). The fragment is
 * never sent to a server; it is read once and removed from the address bar at once. Rendered only in the browser (after
 * the link has loaded), so it may read `window`. A saved form that cannot be opened leaves a blank form with one sentence.
 */
function ResumeLoader(props: CardProps) {
  const [resumeToken] = useState(() => resumeTokenFromHash(window.location.hash));
  const resume = useResumeRegistrationDraft(props.kind, props.token);
  const redeem = resume.mutate;
  useEffect(() => {
    if (resumeToken === null) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    redeem(resumeToken);
  }, [resumeToken, redeem]);

  if (resumeToken === null) return <RegisterCard {...props} resumed={null} resumeProblem={null} />;
  if (resume.isIdle || resume.isPending) return <Skeleton className="h-64 w-full max-w-xl" />;
  if (resume.isError) {
    const gone = resume.error instanceof ApiError && resume.error.status === 404;
    return <RegisterCard {...props} resumed={null} resumeProblem={gone ? "Your saved form could not be opened. It may have expired or already been sent. Please fill the form in again." : errorMessage(resume.error)} />;
  }
  return <RegisterCard {...props} resumed={{ ...resume.data, token: resumeToken }} resumeProblem={null} />;
}

function RegisterCard({ kind, token, agencyName, agreement, onAgreementChanged, resumed, resumeProblem }: CardProps & { resumed: Resumed | null; resumeProblem: string | null }) {
  const register = useRegisterVendor(kind, token);
  const saveDraft = useSaveRegistrationDraft(kind, token);
  const typed = resumed?.data ?? {};
  // The saved form this page writes to: its token names it on the next save and ends it on Register.
  const [saved, setSaved] = useState<{ token: string; expiresAt: string } | null>(resumed ? { token: resumed.token, expiresAt: resumed.expiresAt } : null);
  const [savedLink, setSavedLink] = useState<string | null>(null);
  // On the public page the link to finish is emailed (T-2150a, D-22150a): the address it went to, once it has.
  const [emailedTo, setEmailedTo] = useState<string | null>(null);
  const downloadPdf = useDownloadRegistrationAgreementPdf(kind, token);
  // Unchecked by default and never remembered (Excel Vendor Agreement step 4): the vendor ticks it for this version.
  const [agreed, setAgreed] = useState(false);
  const [agreementProblem, setAgreementProblem] = useState<string | null>(null);
  const [type, setType] = useState<VendorType>(typed.vendorType ?? "AGENCY");
  const [baseState, setBaseState] = useState(typed.baseState ?? "");
  const [rows, setRows] = useState<Row[]>(() => {
    const start = (typed.workingLocations ?? []).map((l, key) => ({ key, city: l.city ?? "", state: l.state ?? "" }));
    return start.length > 0 ? start : [{ key: 0, city: "", state: "" }];
  });
  const [nextKey, setNextKey] = useState(() => Math.max(1, typed.workingLocations?.length ?? 0));
  const [reference, setReference] = useState<string | null>(null);
  // A document the browser can already tell is wrong (type, size), by field; the API checks every file again.
  const [fileProblems, setFileProblems] = useState<Partial<Record<VendorRegistrationDocumentField, string>>>({});
  // The shared email, mobile, GSTIN and PIN rules the API checks (T-2441a, D-22441), by input name.
  const [fieldProblems, setFieldProblems] = useState<Partial<Record<keyof RegistrationContactValues, string>>>({});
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
    // A KYC file input and an identity number share some names (`aadhaar`, `pan`, `companyPan`): read the typed text,
    // never the file.
    const text = (name: string) => (form.getAll(name).find((value): value is string => typeof value === "string") ?? "").trim();
    const optional = (name: string) => text(name) || null;
    const gstin = text("gstin").toUpperCase();
    const wrong = registrationProblems({ contactEmail: text("contactEmail"), contactPhone: text("contactPhone"), alternatePhone: text("alternatePhone"), gstin, basePin: text("basePin") });
    setFieldProblems(wrong);
    const firstWrong = Object.keys(wrong)[0];
    if (firstWrong) {
      event.currentTarget.querySelector<HTMLElement>(`#${firstWrong}`)?.focus();
      return;
    }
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
        gstin: gstin || null,
        // T-2340 (D-22340): the numbers of the type, if typed; never in a saved form.
        ...identityValuesFrom(text, type),
        workingLocations: rows.filter((r) => r.city.trim() || r.state).map((r) => ({ city: r.city.trim(), state: r.state as RegisterVendorBody["baseState"] })),
        ...(saved ? { resumeToken: saved.token } : {}),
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

  // Keeps the text typed so far on the server and shows the link to come back (T-2150, D-2430). Files and the agreement
  // tick are not kept: they are chosen again before Register.
  const onSaveDraft = (event: React.MouseEvent<HTMLButtonElement>) => {
    const form = event.currentTarget.form;
    if (!form) return;
    const values = new FormData(form);
    const data = registrationDraftFrom(
      (name) => {
        const value = values.get(name);
        return typeof value === "string" ? value : "";
      },
      { vendorType: type, baseState, locations: rows },
    );
    saveDraft.mutate(
      { data, resumeToken: saved?.token ?? null },
      {
        onSuccess: async (result) => {
          const created = result.token !== saved?.token;
          setSaved({ token: result.token, expiresAt: result.expiresAt });
          // The draft behind the old link was no longer open, so this save made a new one: the old link stops working.
          const lead = result.renewed ? "Your earlier saved form had expired, so this is saved as a new one with a new link." : "Form saved.";
          // On the public page a later save keeps the link already emailed or shown.
          if (kind === "agency" && !created) {
            toast.success("Form saved.");
            return;
          }
          if (result.emailed) {
            const address = data.contactEmail?.trim() ?? "";
            setEmailedTo(address);
            setSavedLink(null);
            toast.success(`${lead} We emailed the link to finish it to ${address}.`);
            return;
          }
          setEmailedTo(null);
          const url = resumeLink(window.location.origin, window.location.pathname, result.token);
          setSavedLink(url);
          try {
            await navigator.clipboard.writeText(url);
            toast.success(`${lead} The link to finish it is copied.`);
          } catch {
            toast.success(`${lead} Copy the link to finish it from the box.`);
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
        <CardDescription>Tell us who you are and where you work, and upload your KYC documents. Fields marked * are needed. Your identity and bank numbers can be added now or later in the vendor portal, before you submit for approval.</CardDescription>
      </CardHeader>
      <CardContent>
        {resumeProblem && (
          <ErrorNote tone="warning" className="mb-4">
            {resumeProblem}
          </ErrorNote>
        )}
        {resumed && <p className="mb-4 rounded-md border bg-muted/40 p-3 text-sm">Welcome back. Your saved details are filled in. Choose your documents and tick the agreement before you register.</p>}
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
            <Input id="name" name="name" defaultValue={typed.name} required maxLength={160} autoComplete="organization" />
          </Field>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field id="contactName" label="Contact person" required>
              <Input id="contactName" name="contactName" defaultValue={typed.contactName} required maxLength={120} autoComplete="name" />
            </Field>
            <Field id="contactEmail" label="Email" required error={fieldProblems.contactEmail ?? null}>
              <Input id="contactEmail" name="contactEmail" defaultValue={typed.contactEmail} type="email" required maxLength={254} autoComplete="email" />
            </Field>
          </div>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field id="contactPhone" label="Mobile" required hint="10-digit Indian mobile number." error={fieldProblems.contactPhone ?? null}>
              <Input id="contactPhone" name="contactPhone" defaultValue={typed.contactPhone} type="tel" required maxLength={20} autoComplete="tel" />
            </Field>
            <Field id="alternatePhone" label="Alternate mobile" error={fieldProblems.alternatePhone ?? null}>
              <Input id="alternatePhone" name="alternatePhone" defaultValue={typed.alternatePhone} type="tel" maxLength={20} />
            </Field>
          </div>
          {type === "AGENCY" && (
            <Field id="gstin" label="GSTIN" hint="15 characters, if you have one." error={fieldProblems.gstin ?? null}>
              <Input id="gstin" name="gstin" defaultValue={typed.gstin} maxLength={15} className="font-mono uppercase" autoComplete="off" />
            </Field>
          )}
          <Field id="registeredAddress" label="Registered address" required>
            <Textarea id="registeredAddress" name="registeredAddress" defaultValue={typed.registeredAddress} rows={2} required maxLength={400} autoComplete="street-address" />
          </Field>
          <div className="grid items-start gap-4 sm:grid-cols-3">
            <Field id="city" label="Base city" required>
              <Input id="city" name="city" defaultValue={typed.city} required maxLength={80} autoComplete="address-level2" />
            </Field>
            <Field id="baseState" label="Base state" required>
              <StateSelect id="baseState" value={baseState} onChange={setBaseState} />
            </Field>
            <Field id="basePin" label="PIN code" required error={fieldProblems.basePin ?? null}>
              <Input id="basePin" name="basePin" defaultValue={typed.basePin} required inputMode="numeric" maxLength={6} pattern="[1-9][0-9]{5}" autoComplete="postal-code" />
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
            <legend className="text-overline text-muted-foreground uppercase">Identity and bank details</legend>
            <p className="text-xs text-muted-foreground">
              Optional now; needed before you submit for approval. They are stored encrypted and shown to you only as the last 4 characters. They are not kept when you save the form to finish later.
            </p>
            <IdentityNumberFields key={type} vendorType={type} idPrefix="identity" />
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
          <div className="grid gap-2 rounded-md border bg-muted/40 p-3 text-sm" role="group" aria-label="Save and finish later">
            <p className="text-muted-foreground">{saveNote(kind, saved, emailedTo, savedLink !== null)}</p>
            <Button type="button" variant="outline" className="w-fit" disabled={saveDraft.isPending} onClick={onSaveDraft}>
              <Save aria-hidden /> {saveDraft.isPending ? "Saving…" : saved ? "Save again" : "Save and finish later"}
            </Button>
            {saveDraft.error && (
              <ErrorNote variant="plain" size="xs">
                {errorMessage(saveDraft.error)}
              </ErrorNote>
            )}
            {savedLink && (
              <>
                <div className="flex gap-2">
                  <Input readOnly aria-label="Link to finish your registration" value={savedLink} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Copy the link"
                    onClick={() =>
                      navigator.clipboard.writeText(savedLink).then(
                        () => toast.success("Link copied."),
                        () => toast.message("Copy the link from the box."),
                      )
                    }
                  >
                    <Copy />
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">Keep this link private: anyone who has it can see what you typed.</p>
              </>
            )}
          </div>
          <Button type="submit" disabled={register.isPending}>
            {register.isPending ? "Sending…" : "Register"}
          </Button>
        </Form>
      </CardContent>
    </Card>
  );
}

const AGREE_FIRST = "Read the vendor agreement and tick that you agree.";

const NOT_KEPT = "Documents, identity and bank numbers and the agreement tick are not saved.";

/**
 * The sentence above the save button. A shared link shows the link to finish (T-2150, D-2430); the public page emails it
 * to the address typed (T-2150a, D-22150a) and shows it only when the mail did not go out.
 */
function saveNote(kind: RegistrationKind, saved: { expiresAt: string } | null, emailedTo: string | null, linkShown: boolean): string {
  if (!saved) {
    return kind === "link"
      ? `Not ready yet? Save what you have typed and get a link to finish later. ${NOT_KEPT}`
      : `Not ready yet? Type your email, save what you have typed, and we will email you a link to finish later. ${NOT_KEPT}`;
  }
  const until = formatDateTimeWithYear(saved.expiresAt);
  if (emailedTo) return `Saved. We emailed a link to finish to ${emailedTo}; it works until ${until}, and saving again extends it. ${NOT_KEPT}`;
  if (kind === "agency" && linkShown) return `Saved. We could not email the link, so keep the one below. It works until ${until}; saving again extends it. ${NOT_KEPT}`;
  return `Saved. Your link to finish works until ${until}; saving again extends it. ${NOT_KEPT}`;
}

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
