"use client";

import { canRevealVendorIdentity, VENDOR_IDENTITY_FIELD_LABEL, type VendorIdentityField, type VendorIdentitySecretField, type VendorType } from "@fa/shared";
import { Eye, EyeOff, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DetailList } from "@/components/patterns/detail-list";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { taxNumberProblems } from "@/lib/contact-fields";
import { useCurrentUser } from "@/lib/session";
import { useRevealVendorIdentity, useUpdateVendorIdentity, useVendorIdentity, type UpdateVendorIdentityBody, type Vendor, type VendorIdentity as Identity } from "./queries";

/** How long a revealed value stays on screen before it is masked again. */
const REVEAL_MS = 30_000;

type SecretKey = "aadhaar" | "pan" | "companyPan" | "gstin" | "bankAccount";
type SecretRow = { field: VendorIdentitySecretField; key: SecretKey; label: string; placeholder: string; inputMode: "numeric" | "text" };

/** The labels say whose number it is: the freelancer's own, or the authorized person's. */
function secretRows(type: VendorType): SecretRow[] {
  const person = type === "AGENCY" ? "Authorized person's " : "";
  const rows: SecretRow[] = [
    { field: "AADHAAR", key: "aadhaar", label: `${person}Aadhaar number`, placeholder: "12 digits", inputMode: "numeric" },
    { field: "PAN", key: "pan", label: `${person}PAN`, placeholder: "ABCDE1234F", inputMode: "text" },
  ];
  if (type === "AGENCY") rows.push({ field: "COMPANY_PAN", key: "companyPan", label: VENDOR_IDENTITY_FIELD_LABEL.COMPANY_PAN, placeholder: "ABCDE1234F", inputMode: "text" });
  if (type === "AGENCY") rows.push({ field: "GSTIN", key: "gstin", label: `${VENDOR_IDENTITY_FIELD_LABEL.GSTIN} (optional)`, placeholder: "27AAPFU0939F1ZV", inputMode: "text" });
  rows.push({ field: "BANK_ACCOUNT", key: "bankAccount", label: VENDOR_IDENTITY_FIELD_LABEL.BANK_ACCOUNT, placeholder: "9 to 18 digits", inputMode: "numeric" });
  return rows;
}

const NOT_ADDED = <span className="font-normal text-muted-foreground">Not added</span>;

const PLAIN: { key: "bankName" | "ifsc" | "accountHolderName"; field: VendorIdentityField; max: number; mono?: boolean }[] = [
  { key: "bankName", field: "BANK_NAME", max: 80 },
  { key: "ifsc", field: "IFSC", max: 11, mono: true },
  { key: "accountHolderName", field: "ACCOUNT_HOLDER_NAME", max: 120 },
];

/**
 * A vendor's identity, tax and bank details (T-846, F-113, D-294): Aadhaar, PAN, company PAN, the optional GSTIN and the bank account
 * arrive masked and "Reveal" asks the API for one plain value (logged), hidden again after 30 seconds. The Owner and
 * Managers edit (`canWrite`) while the review is open; the API refuses a change once it is decided. Only the Owner,
 * Managers and Accounts reach this at all.
 */
export function VendorIdentity({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const { data, error, isPending, refetch } = useVendorIdentity(vendor.id);
  const [editing, setEditing] = useState(false);
  const open = vendor.verificationStatus === "PENDING_REVIEW" || vendor.verificationStatus === "IN_VERIFICATION";
  const rows = secretRows(vendor.vendorType);

  return (
    <section aria-labelledby="vendor-identity-heading" className="grid gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 id="vendor-identity-heading" className="text-sm font-semibold">
            Identity, tax and bank details
          </h3>
          <p className="text-xs text-muted-foreground">
            {vendor.vendorType === "AGENCY" ? "The company PAN, the authorized person and the bank account. " : "The freelancer's own Aadhaar, PAN and bank account. "}
            Stored encrypted and shown masked. Every reveal and change is logged.
          </p>
        </div>
        {canWrite && open && data && !editing && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)} aria-label="Edit identity details">
            <Pencil /> Edit
          </Button>
        )}
      </div>
      {canWrite && !open && <p className="text-xs text-muted-foreground">The review is decided. Reopen it to change these details.</p>}
      {error ? (
        <LoadError error={error} compact onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-2">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : editing ? (
        <IdentityForm vendor={vendor} identity={data} rows={rows} onDone={() => setEditing(false)} />
      ) : (
        <>
        {data.duplicates.length > 0 && (
          <ErrorNote tone="warning" size="xs">
            Another vendor of your agency has the same {duplicateLabels(data.duplicates)}. Check that this is not a duplicate vendor before you approve. This note never says whose.
          </ErrorNote>
        )}
        <DetailList
          items={[
            vendor.vendorType === "AGENCY" && { label: VENDOR_IDENTITY_FIELD_LABEL.AUTHORIZED_PERSON_NAME, value: data.authorizedPersonName ?? NOT_ADDED },
            ...rows.map((row) => ({
              label: row.label,
              // Keyed on the masked text, so a saved change hides a value that was revealed before.
              value: <SecretValue key={`${row.field}-${data[row.key] ?? ""}`} vendorId={vendor.id} row={row} masked={data[row.key]} />,
            })),
            ...PLAIN.map(({ key, field, mono }) => ({
              label: VENDOR_IDENTITY_FIELD_LABEL[field],
              value: data[key] ?? NOT_ADDED,
              mono: mono === true && data[key] !== null,
            })),
          ]}
        />
        </>
      )}
    </section>
  );
}

function duplicateLabels(fields: VendorIdentitySecretField[]): string {
  return fields.map((field) => VENDOR_IDENTITY_FIELD_LABEL[field]).join(", ");
}

function SecretValue({ vendorId, row, masked }: { vendorId: string; row: SecretRow; masked: string | null }) {
  const me = useCurrentUser();
  // Only a hide: the API refuses the Aadhaar reveal to Accounts.
  const mayReveal = canRevealVendorIdentity(me.role, row.field);
  const reveal = useRevealVendorIdentity(vendorId);
  const [value, setValue] = useState<string | null>(null);

  useEffect(() => {
    if (value === null) return;
    const timer = setTimeout(() => setValue(null), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [value]);

  const onReveal = () =>
    reveal.mutate(row.field, {
      onSuccess: (revealed) => {
        setValue(revealed.value);
        // The query cache never holds it; drop the mutation's own copy too.
        reveal.reset();
      },
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <span className="flex min-w-0 items-center justify-between gap-2">
      {masked === null ? (
        NOT_ADDED
      ) : (
        <>
          <span className="min-w-0 break-all font-mono" aria-live="polite">
            {value ?? masked}
          </span>
          {!mayReveal ? null : value === null ? (
            <Button type="button" variant="outline" size="sm" disabled={reveal.isPending} aria-label={`Reveal ${row.label}`} onClick={onReveal}>
              <Eye /> {reveal.isPending ? "Revealing…" : "Reveal"}
            </Button>
          ) : (
            <Button type="button" variant="outline" size="sm" aria-label={`Hide ${row.label}`} onClick={() => setValue(null)}>
              <EyeOff /> Hide
            </Button>
          )}
        </>
      )}
    </span>
  );
}

/**
 * Edit form, inline in the sheet. A secret input starts empty (the stored value never reaches the browser): empty
 * keeps it, typing replaces it, "Remove saved value" clears it. Plain fields start with their saved text.
 */
function IdentityForm({ vendor, identity, rows, onDone }: { vendor: Vendor; identity: Identity; rows: SecretRow[]; onDone: () => void }) {
  const update = useUpdateVendorIdentity(vendor.id);
  const [removed, setRemoved] = useState<ReadonlySet<VendorIdentitySecretField>>(new Set());

  const [problems, setProblems] = useState<ReturnType<typeof taxNumberProblems>>({});

  const toggleRemoved = (field: VendorIdentitySecretField) =>
    setRemoved((prev) => {
      const next = new Set(prev);
      if (!next.delete(field)) next.add(field);
      return next;
    });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const body: UpdateVendorIdentityBody = { bankName: text("bankName") || null, ifsc: text("ifsc") || null, accountHolderName: text("accountHolderName") || null };
    if (vendor.vendorType === "AGENCY") body.authorizedPersonName = text("authorizedPersonName") || null;
    for (const { field, key } of rows) {
      if (removed.has(field)) body[key] = null;
      else if (text(key)) body[key] = text(key);
    }
    const found = taxNumberProblems(body);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    update.mutate(body, {
      onSuccess: () => {
        toast.success(`Details saved for ${vendor.name}.`);
        onDone();
      },
    });
  };

  return (
    <Form error={update.error} className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-lg bg-muted/50 p-3" onSubmit={onSubmit}>
      {vendor.vendorType === "AGENCY" && (
        <Field id="vendor-identity-authorizedPersonName" name="authorizedPersonName" label={VENDOR_IDENTITY_FIELD_LABEL.AUTHORIZED_PERSON_NAME}>
          <Input id="vendor-identity-authorizedPersonName" name="authorizedPersonName" defaultValue={identity.authorizedPersonName ?? ""} maxLength={120} autoComplete="off" />
        </Field>
      )}
      {rows.map(({ field, key, label, placeholder, inputMode }) => {
        const current = identity[key];
        const isRemoved = removed.has(field);
        const problem = !isRemoved && (key === "pan" || key === "companyPan" || key === "gstin") ? problems[key] : undefined;
        return (
          <div key={field} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
            <Field
              id={`vendor-identity-${key}`}
              name={key}
              label={label}
              hint={isRemoved ? `${label} will be removed when you save.` : current ? `Saved as ${current}. Leave empty to keep it.` : undefined}
              error={problem}
            >
              <Input id={`vendor-identity-${key}`} name={key} inputMode={inputMode} autoComplete="off" spellCheck={false} placeholder={placeholder} disabled={isRemoved} className="font-mono" />
            </Field>
            {current && (
              <Button type="button" variant="ghost" size="sm" className="w-fit" aria-label={`${isRemoved ? "Keep" : "Remove"} ${label}`} onClick={() => toggleRemoved(field)}>
                {isRemoved ? "Keep it" : "Remove saved value"}
              </Button>
            )}
          </div>
        );
      })}
      {PLAIN.map(({ key, field, max, mono }) => (
        <Field key={key} id={`vendor-identity-${key}`} name={key} label={VENDOR_IDENTITY_FIELD_LABEL[field]} hint={key === "ifsc" ? "4 letters, a zero, then 6 letters or digits." : undefined}>
          <Input id={`vendor-identity-${key}`} name={key} defaultValue={identity[key] ?? ""} maxLength={max} autoComplete="off" spellCheck={false} className={mono ? "font-mono" : undefined} />
        </Field>
      ))}
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save details"}
        </Button>
      </div>
    </Form>
  );
}
