"use client";

import { ELIGIBILITY_CHECKS, ELIGIBILITY_OVERRIDE_REASON_MAX } from "@fa/shared";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { useInvoiceEligibility, type EligibilityBody } from "./queries";

/**
 * The eligibility panel of the raise form (T-855, F-122, D-240, D-241): what the API's checks say about the
 * chosen candidates before the invoice is raised. A hard failure blocks. A soft one blocks until the Owner
 * gives a reason. The API runs the same checks again when the invoice is raised.
 */
export function EligibilityPanel({
  body,
  reason,
  onReason,
}: {
  body: EligibilityBody | null;
  reason: string;
  onReason: (reason: string) => void;
}) {
  const { data, isPending, error } = useInvoiceEligibility(body);
  if (!body) return null;

  return (
    <section aria-labelledby="eligibility-heading" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 rounded-md border px-3 py-3">
      <h3 id="eligibility-heading" className="text-overline uppercase text-muted-foreground">
        Eligibility
      </h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <p className="text-xs text-muted-foreground">Checking…</p>
      ) : (
        <>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Eligibility by candidate">
            {data.items.map((item) => (
              <li key={item.submissionId} className="min-w-0 text-sm">
                {item.failures.length === 0 ? (
                  <p className="flex items-center gap-2 text-success">
                    <ShieldCheck className="size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 break-words">{item.candidateName} passes every check.</span>
                  </p>
                ) : (
                  <div className="grid gap-1">
                    <p className="flex items-center gap-2 font-medium">
                      <ShieldAlert className="size-4 shrink-0 text-warning" aria-hidden />
                      <span className="min-w-0 truncate">{item.candidateName}</span>
                    </p>
                    <ul className="grid gap-1 pl-6">
                      {item.failures.map((failure) => (
                        <li key={failure.code} className="break-words text-xs">
                          <span className={failure.severity === "HARD" ? "font-medium text-danger" : "font-medium text-warning"}>
                            {ELIGIBILITY_CHECKS[failure.code].label}
                            {failure.severity === "HARD" ? " (cannot be overridden)" : " (Owner can override)"}:
                          </span>{" "}
                          {failure.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {data.blocked && <ErrorNote size="xs">Fix what is marked above before this invoice can be raised.</ErrorNote>}
          {data.needsOverride && data.canOverride && (
            <Field id="overrideReason" label="Reason to bill anyway">
              <Textarea
                id="overrideReason"
                value={reason}
                onChange={(event) => onReason(event.target.value)}
                maxLength={ELIGIBILITY_OVERRIDE_REASON_MAX}
                placeholder="Why this invoice can go out now. It is kept on the invoice."
              />
            </Field>
          )}
          {data.needsOverride && !data.canOverride && <ErrorNote tone="warning" size="xs">Only the Owner can bill past these checks. Ask the Owner, or wait until they pass.</ErrorNote>}
        </>
      )}
    </section>
  );
}
