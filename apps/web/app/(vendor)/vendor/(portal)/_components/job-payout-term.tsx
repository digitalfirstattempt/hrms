"use client";

import { Wallet } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { dayCount, describeJobPayoutTerm, describeReplacementDays } from "@/lib/vendor-payouts";
import { useCurrentVendor } from "@/lib/vendor-session";
import { useJobPayoutTerm } from "./queries";

/**
 * "Your payout" on a job card (T-2412c): what this vendor is paid per joining on this job, from its own term
 * (`GET /vendor-portal/requirements/:id/payout-term`). Only the vendor's amount, percent or slab tiers are shown; the
 * client fee and margin never reach the portal. No term set: the vendor's default terms apply, said plainly. The job's
 * replacement days come with the term and show under it (T-2491). The
 * vendor's own payment days show with or without a term, worded as on its Lineups (T-2561). Main
 * login only (a recruiter seat is 403), so the card renders it only for the main login.
 */
export function JobPayoutTerm({ requirementId, title }: { requirementId: string; title: string }) {
  const { agencyName } = useCurrentVendor();
  const { data, isPending, error } = useJobPayoutTerm(requirementId);
  const lines = data?.term ? describeJobPayoutTerm(data.term) : [];
  // The job's replacement days (T-2491): sent with the vendor's own term, so they show only when one is set.
  const replacement = describeReplacementDays(data?.term?.replacementDays);
  return (
    <section className="mt-3 grid gap-1 rounded-lg border bg-muted/40 px-3 py-2 text-sm" aria-label={`Your payout for ${title}`}>
      <h4 className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <Wallet className="size-3.5" aria-hidden /> Your payout on this job
      </h4>
      {error ? (
        <p className="text-xs text-destructive">{errorMessage(error)}</p>
      ) : isPending ? (
        <Skeleton className="h-5 w-40" />
      ) : lines.length > 0 ? (
        <ul className="grid gap-0.5">
          {lines.map((line) => (
            <li key={line} className="tabular font-medium">
              {line}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">No payout set for this job. Your agreed payout terms with {agencyName} apply.</p>
      )}
      {!error && data && data.paymentDays !== null && <p className="tabular text-xs text-muted-foreground">Payment {dayCount(data.paymentDays)}</p>}
      {!error && replacement && <p className="tabular text-xs text-muted-foreground">{replacement}</p>}
    </section>
  );
}
