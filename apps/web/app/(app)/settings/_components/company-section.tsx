"use client";

import { canEditCompanySettings } from "@fa/shared";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { DetailList } from "@/components/patterns/detail-list";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCompanySettings, useSaveCompanySettings, type CompanySettings } from "@/app/(app)/invoices/_components/queries";
import { gstinField } from "@/lib/contact-fields";
import { useCurrentUser } from "@/lib/session";
import { CompanyChangesCard } from "./company-changes-card";

/**
 * "Company details" (T-518, D-098): the agency's GSTIN, state and the statutory values every
 * invoice prints. A raise copies them onto the invoice, so a later change never rewrites an invoice that is
 * out; the PAN, place of supply and amount in words are worked out by the API and are not typed here.
 * The Owner edits; Accounts reads the same values and the change list (T-2210a; the API enforces the write).
 */
export function CompanySection() {
  const { data, error, isPending, refetch } = useCompanySettings(true);
  const canEdit = canEditCompanySettings(useCurrentUser().role);
  return (
    <section aria-labelledby="company-heading" className="grid gap-4">
      <div>
        <h2 id="company-heading" className="text-xl font-semibold tracking-tight">
          Company details
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Printed on every invoice. An invoice keeps the values it was raised with, so a change here applies to invoices raised after it. No invoice can be raised until the GSTIN, state, legal name, address, bank details and HSN/SAC code are filled in.
        </p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        // The API's `updatedAt` changes on every save, so the form starts again from what was saved.
        <>
          <GstSetup settings={data} canEdit={canEdit} />
          {canEdit ? <CompanyForm key={data.updatedAt ?? "new"} settings={data} /> : <CompanyDetails settings={data} />}
        </>
      )}
      <CompanyChangesCard />
    </section>
  );
}

/**
 * What the API works out from the GSTIN and the Owner's invoice settings (T-857, D-201 to D-203): the state
 * code and PAN every invoice prints, the GST rate, the number prefix and the number the next invoice gets, and
 * what still blocks a raise. Printed as sent; the rate and prefix are changed in Configuration.
 */
function GstSetup({ settings, canEdit }: { settings: CompanySettings; canEdit: boolean }) {
  const rows: [string, string][] = [
    ["State code", settings.stateCode ?? "Not set"],
    ["PAN (from the GSTIN)", settings.pan ?? "Not set"],
    ["GST rate", `${settings.gstRatePercent}%`],
    ["Number prefix", settings.numberPrefix],
    ["Next invoice number", settings.nextInvoiceNumber],
    ["Staffing number prefix", settings.staffingNumberPrefix],
    ["Next staffing invoice number", settings.nextStaffingInvoiceNumber],
  ];
  return (
    <div className="grid gap-3 rounded-xl border bg-card p-4" aria-labelledby="gst-setup-heading" role="group">
      <h3 id="gst-setup-heading" className="text-base font-semibold">
        GST invoice setup
      </h3>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-mono tabular">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {canEdit ? (
          <>
            The GST rate and number prefix are changed in the <Link href="/settings?section=configuration" className="underline underline-offset-2">Configuration</Link> section.
          </>
        ) : (
          "Only the Owner can change the GST rate, the number prefix and the details below."
        )}{" "}
        A change applies to invoices raised after it. The next number is for an invoice dated today.
      </p>
      {settings.missing.length > 0 ? (
        <ErrorNote tone="warning">Invoices cannot be raised yet. Still missing: {settings.missing.join(", ")}.</ErrorNote>
      ) : (
        <p className="text-sm text-success">Ready: invoices can be raised.</p>
      )}
    </div>
  );
}

/** What Accounts sees in place of the form: the saved values, nothing to edit. */
function CompanyDetails({ settings }: { settings: CompanySettings }) {
  const item = (label: string, value: string | null, mono = false) => ({ label, value: value ?? "Not set", mono: mono && value !== null });
  return (
    <div className="rounded-xl border bg-card p-4">
      <DetailList
        items={[
          item("GSTIN", settings.gstin, true),
          item("State", settings.state),
          item("Legal name", settings.legalName),
          item("HSN/SAC code", settings.sacCode, true),
          item("Registered address", settings.address),
          item("Account holder", settings.bankHolder),
          item("Bank", settings.bankName),
          item("Branch", settings.bankBranch),
          item("Account number", settings.bankAccountNumber, true),
          item("IFSC", settings.bankIfsc, true),
          item("Declaration and terms", settings.terms),
          item("Authorised signatory", settings.signatoryName),
          item("Designation", settings.signatoryTitle),
        ]}
      />
    </div>
  );
}

function CompanyForm({ settings }: { settings: CompanySettings }) {
  const save = useSaveCompanySettings();
  const [gstinWrong, setGstinWrong] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const { gstin, problem } = gstinField(text("gstin"), settings.gstin);
    setGstinWrong(problem);
    if (problem) return;
    // Empty text clears a value (the API stores it as not set).
    save.mutate(
      {
        gstin,
        state: text("state"),
        legalName: text("legalName"),
        address: text("address"),
        bankHolder: text("bankHolder"),
        bankName: text("bankName"),
        bankBranch: text("bankBranch"),
        bankAccountNumber: text("bankAccountNumber"),
        bankIfsc: text("bankIfsc").toUpperCase(),
        sacCode: text("sacCode"),
        terms: text("terms"),
        signatoryName: text("signatoryName"),
        signatoryTitle: text("signatoryTitle"),
      },
      { onSuccess: () => toast.success("Company details saved.") },
    );
  };

  return (
    <Form error={save.error} onSubmit={onSubmit} className="grid gap-6 rounded-xl border bg-card p-4">
      <fieldset className="grid gap-4">
        <legend className="mb-3 text-base font-semibold">GST registration</legend>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field id="gstin" label="GSTIN" required error={gstinWrong} hint="The PAN and state code are taken from it, and its last character is checked.">
            <Input id="gstin" name="gstin" required maxLength={15} defaultValue={settings.gstin ?? ""} placeholder="27AAPFU0939F1ZV" autoComplete="off" className="font-mono uppercase" />
          </Field>
          <Field id="state" label="State" required hint="Must be the state the GSTIN starts with.">
            <Input id="state" name="state" required maxLength={80} defaultValue={settings.state ?? ""} placeholder="Maharashtra" autoComplete="off" />
          </Field>
          <Field id="legalName" label="Legal name" hint="As on the GST certificate.">
            <Input id="legalName" name="legalName" maxLength={200} defaultValue={settings.legalName ?? ""} autoComplete="off" />
          </Field>
          <Field id="sacCode" label="HSN/SAC code" hint="4 to 8 digits. Ask your accountant to confirm it.">
            <Input id="sacCode" name="sacCode" inputMode="numeric" maxLength={8} defaultValue={settings.sacCode ?? ""} placeholder="998512" autoComplete="off" className="font-mono" />
          </Field>
        </div>
        <Field id="address" label="Registered address" hint="As on the GST certificate.">
          <Textarea id="address" name="address" maxLength={500} rows={3} defaultValue={settings.address ?? ""} autoComplete="off" />
        </Field>
      </fieldset>

      <fieldset className="grid gap-4">
        <legend className="mb-3 text-base font-semibold">Bank account to pay</legend>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field id="bankHolder" label="Account holder">
            <Input id="bankHolder" name="bankHolder" maxLength={120} defaultValue={settings.bankHolder ?? ""} autoComplete="off" />
          </Field>
          <Field id="bankName" label="Bank">
            <Input id="bankName" name="bankName" maxLength={100} defaultValue={settings.bankName ?? ""} autoComplete="off" />
          </Field>
          <Field id="bankBranch" label="Branch">
            <Input id="bankBranch" name="bankBranch" maxLength={100} defaultValue={settings.bankBranch ?? ""} autoComplete="off" />
          </Field>
          <Field id="bankAccountNumber" label="Account number" hint="Digits only.">
            <Input id="bankAccountNumber" name="bankAccountNumber" inputMode="numeric" maxLength={20} defaultValue={settings.bankAccountNumber ?? ""} autoComplete="off" className="font-mono" />
          </Field>
          <Field id="bankIfsc" label="IFSC">
            <Input id="bankIfsc" name="bankIfsc" maxLength={11} defaultValue={settings.bankIfsc ?? ""} placeholder="HDFC0001234" autoComplete="off" className="font-mono uppercase" />
          </Field>
        </div>
      </fieldset>

      <fieldset className="grid gap-4">
        <legend className="mb-3 text-base font-semibold">Invoice footer</legend>
        <Field id="terms" label="Declaration and terms" hint="Payment terms, interest on late payment, jurisdiction. Optional.">
          <Textarea id="terms" name="terms" maxLength={1000} rows={4} defaultValue={settings.terms ?? ""} autoComplete="off" />
        </Field>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field id="signatoryName" label="Authorised signatory" hint="Leave empty to print “computer-generated, needs no signature”.">
            <Input id="signatoryName" name="signatoryName" maxLength={100} defaultValue={settings.signatoryName ?? ""} autoComplete="off" />
          </Field>
          <Field id="signatoryTitle" label="Designation">
            <Input id="signatoryTitle" name="signatoryTitle" maxLength={100} defaultValue={settings.signatoryTitle ?? ""} placeholder="Director" autoComplete="off" />
          </Field>
        </div>
      </fieldset>

      <FormErrorNote />
      <div className="flex justify-end">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save company details"}
        </Button>
      </div>
    </Form>
  );
}
