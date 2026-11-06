"use client";

import { canWriteEmployeeIdentity, IDENTITY_FIELD_LABEL, type IdentitySecretField } from "@fa/shared";
import { Eye, EyeOff, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { EmployeeIdentityForm } from "./employee-identity-form";
import { useEmployeeIdentity, useRevealIdentity, type EmployeeIdentity as Identity } from "./queries";

/** How long a revealed value stays on screen before it is masked again. */
const REVEAL_MS = 30_000;

/** The secret rows, with the response key each reads. */
const SECRET_ROWS = [
  { field: "AADHAAR", key: "aadhaar" },
  { field: "PAN", key: "pan" },
  { field: "BANK_ACCOUNT", key: "bankAccount" },
  { field: "UAN", key: "uan" },
  { field: "ESIC_NUMBER", key: "esicNumber" },
] as const satisfies readonly { field: IdentitySecretField; key: keyof Identity }[];

/**
 * An employee's identity and bank details (F-052, T-407, D-096). The caller renders this only where
 * the role may read them (the Owner and Accounts anyone's, everyone their own). Values arrive masked;
 * "Reveal" asks the API for one plain value, which the API logs, and hides it again after 30 seconds.
 * The Owner and Accounts (never Accounts on themselves) also edit. This only hides controls: the API
 * answers 403 to everyone else.
 */
export function EmployeeIdentity({ employeeId, employeeName }: { employeeId: string; employeeName: string }) {
  const me = useCurrentUser();
  const mayChange = canWriteEmployeeIdentity(me, employeeId);
  const { data, error, isPending, refetch } = useEmployeeIdentity(employeeId);
  const [editing, setEditing] = useState(false);

  return (
    <section aria-labelledby="identity-heading" className="grid gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 id="identity-heading" className="text-sm font-medium">
            Identity and bank details
          </h3>
          <p className="text-xs text-muted-foreground">
            {mayChange
              ? "Stored encrypted and shown masked. Every reveal and change is logged. Aadhaar is optional."
              : me.id === employeeId
                ? "Your details. Only the Owner and Accounts can change them. Every reveal is logged."
                : "Stored encrypted and shown masked. Every reveal is logged."}
          </p>
        </div>
        {mayChange && data && !editing && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil /> Edit
          </Button>
        )}
      </div>
      {error ? (
        <LoadError error={error} compact onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-2">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : editing ? (
        <EmployeeIdentityForm employeeId={employeeId} employeeName={employeeName} identity={data} onDone={() => setEditing(false)} />
      ) : (
        <IdentityValues employeeId={employeeId} identity={data} />
      )}
    </section>
  );
}

function IdentityValues({ employeeId, identity }: { employeeId: string; identity: Identity }) {
  const plain: [string, string | null][] = [
    ["Bank name", identity.bankName],
    ["IFSC code", identity.ifsc],
    ["Account holder", identity.accountHolderName],
  ];
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-sm">
      {SECRET_ROWS.map(({ field, key }) => (
        // Keyed on the masked text, so a saved change hides a value that was revealed before.
        <SecretRow key={`${field}-${identity[key] ?? ""}`} employeeId={employeeId} field={field} masked={identity[key]} />
      ))}
      {plain.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-words">{value ?? <span className="text-muted-foreground">Not added</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

function SecretRow({ employeeId, field, masked }: { employeeId: string; field: IdentitySecretField; masked: string | null }) {
  const reveal = useRevealIdentity();
  const [value, setValue] = useState<string | null>(null);
  const label = IDENTITY_FIELD_LABEL[field];

  useEffect(() => {
    if (value === null) return;
    const timer = setTimeout(() => setValue(null), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [value]);

  const onReveal = () =>
    reveal.mutate(
      { employeeId, field },
      {
        onSuccess: (revealed) => {
          setValue(revealed.value);
          // The query cache never holds it; drop the mutation's own copy too.
          reveal.reset();
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center justify-between gap-2">
        {masked === null ? (
          <span className="text-muted-foreground">Not added</span>
        ) : (
          <>
            <span className="min-w-0 break-all font-mono" aria-live="polite">
              {value ?? masked}
            </span>
            {value === null ? (
              <Button type="button" variant="outline" size="sm" disabled={reveal.isPending} aria-label={`Reveal ${label}`} onClick={onReveal}>
                <Eye /> {reveal.isPending ? "Revealing…" : "Reveal"}
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" aria-label={`Hide ${label}`} onClick={() => setValue(null)}>
                <EyeOff /> Hide
              </Button>
            )}
          </>
        )}
      </dd>
    </div>
  );
}
