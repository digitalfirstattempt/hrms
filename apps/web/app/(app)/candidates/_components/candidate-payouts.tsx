"use client";

import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { IncentiveStatusBadge } from "@/components/patterns/incentive-status-badge";
import { Pager } from "@/components/patterns/pager";
import { PayoutTiles } from "@/components/patterns/payout-tiles";
import { VendorPayoutRow } from "@/components/patterns/vendor-payout-row";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatMonth } from "@/lib/datetime";
import { describeIncentive, incentiveDueText } from "@/lib/incentive-text";
import { formatPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { useCandidateIncentives, useCandidatePayouts, type CandidateIncentive } from "./queries";

/**
 * Payout & incentive tracking for one candidate (T-1655, NEW-022: a candidate-linked view only). The vendor payouts of
 * their placements (`vendorPayoutScope`: Owner and Accounts all, a Manager their own vendors', D-100) and the recruiter
 * incentives their joinings earned, monthly slabs that counted them included (`incentiveScope`: a Recruiter only their own). Every amount is the API's; payments,
 * approvals and holds stay on the Payments, Vendors and Incentives pages.
 */
export function CandidatePayouts({ candidateId }: { candidateId: string }) {
  const payouts = useCan("vendor_payouts", "view");
  const incentives = useCan("incentives", "view");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {payouts && <PayoutsSection candidateId={candidateId} />}
      {incentives && <IncentivesSection candidateId={candidateId} />}
    </div>
  );
}

function PayoutsSection({ candidateId }: { candidateId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCandidatePayouts(candidateId, page, true);
  return (
    <section aria-labelledby="candidate-payouts-heading" className="grid gap-3">
      <h3 id="candidate-payouts-heading" className="text-sm font-medium">
        Vendor payouts
      </h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.total === 0 ? (
        <p className="text-muted-foreground">No vendor payouts. One is raised when a candidate a vendor sent is marked Joined.</p>
      ) : (
        <>
          <PayoutTiles totals={data.totals} />
          <ul className="grid gap-2">
            {data.items.map((payout) => (
              <VendorPayoutRow key={payout.id} payout={payout} title={payout.vendor.name} />
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}

function IncentivesSection({ candidateId }: { candidateId: string }) {
  const me = useCurrentUser();
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCandidateIncentives(candidateId, page, true);
  return (
    <section aria-labelledby="candidate-incentives-heading" className="grid gap-3">
      <h3 id="candidate-incentives-heading" className="text-sm font-medium">
        {me.role === "RECRUITER" ? "Your incentives" : "Recruiter incentives"}
      </h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="text-muted-foreground">No incentives from this candidate&apos;s joinings.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((incentive) => (
              <IncentiveRow key={incentive.id} incentive={incentive} you={incentive.recipient.id === me.id} />
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}

/** One incentive with how it was worked out (T-2138). A monthly slab is one amount for the whole month, never split per candidate (D-22505). */
function IncentiveRow({ incentive, you }: { incentive: CandidateIncentive; you: boolean }) {
  const { due, terms } = incentiveDueText(incentive);
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{you ? `${incentive.recipient.name} (you)` : incentive.recipient.name}</span>
        <IncentiveStatusBadge status={incentive.status} onHold={incentive.onHold} />
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="tabular text-base font-semibold">{formatPaise(incentive.amountPaise)}</span>
        <span className="text-xs text-muted-foreground">
          Due: {due}
          {terms && ` · ${terms}`}
        </span>
      </div>
      <p className="tabular text-xs break-words">Worked out as {describeIncentive(incentive)}</p>
      {incentive.amountBeforeDropPaise !== null && (
        <p className="tabular text-xs text-muted-foreground">Cut from {formatPaise(incentive.amountBeforeDropPaise)} after the drop, by the client&apos;s drop payout rule.</p>
      )}
      {incentive.kind === "SLAB" && (
        <p className="text-xs text-muted-foreground">Monthly slab for {formatMonth(incentive.month)}: one amount for all the joinings counted that month, this one included.</p>
      )}
      <p className="break-words text-xs text-muted-foreground">{incentive.ruleName}</p>
      {incentive.holdReason && <p className="break-words text-xs text-muted-foreground">{incentive.holdReason}</p>}
    </li>
  );
}
