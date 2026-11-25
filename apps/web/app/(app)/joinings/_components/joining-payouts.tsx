"use client";

import { LoadError } from "@/components/patterns/load-error";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { clientFeeView, incentiveStateLabel, incentiveStatusLabel, payoutLines, vendorPayoutView } from "./joining-payouts-view";
import { useJoiningPayouts } from "./queries";

/**
 * The payouts of a joining side by side (T-2366, D-22366): the client fee, the incentives and the vendor payout. The API
 * shapes them per role, so a line whose key it left out is not shown at all (a Recruiter sees only their own incentive).
 */
export function JoiningPayouts({ id, hasVendor }: { id: string; hasVendor: boolean }) {
  const { data, isPending, error, refetch } = useJoiningPayouts(id);
  return (
    <section aria-labelledby="joining-payouts-title" className="grid gap-3 border-b px-4 pb-4">
      <h3 id="joining-payouts-title" className="text-sm font-medium">
        Payouts
      </h3>
      {error ? (
        <LoadError error={error} compact onRetry={() => void refetch()} />
      ) : isPending || !data ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : (
        <PayoutLines data={data} hasVendor={hasVendor} />
      )}
    </section>
  );
}

function PayoutLines({ data, hasVendor }: { data: NonNullable<ReturnType<typeof useJoiningPayouts>["data"]>; hasVendor: boolean }) {
  const lines = payoutLines(data);
  const fee = data.clientFee ? clientFeeView(data.clientFee) : null;
  const vendor = lines.vendorPayout ? vendorPayoutView(data.vendorPayout ?? null, hasVendor) : null;
  const notRaised = incentiveStateLabel(data);
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
      {fee && (
        <>
          <dt className="text-muted-foreground">Client fee</dt>
          <dd>
            <span className="tabular font-medium">{fee.amount}</span>
            <span className="block text-xs text-muted-foreground">{fee.detail}</span>
          </dd>
        </>
      )}
      <dt className="text-muted-foreground">Incentive</dt>
      <dd>
        {notRaised ? (
          <span className="text-muted-foreground">{notRaised}</span>
        ) : (
          <ul className="grid gap-1">
            {data.incentives.map((incentive) => (
              <li key={incentive.id}>
                <span className="tabular font-medium">{formatPaise(incentive.amountPaise)}</span>
                <span className="block text-xs text-muted-foreground">
                  {incentive.recipient.name} · {incentiveStatusLabel(incentive)} · due {formatBusinessDate(incentive.dueOn)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </dd>
      {vendor && (
        <>
          <dt className="text-muted-foreground">Vendor payout</dt>
          <dd>
            <span className="tabular font-medium">{vendor.amount}</span>
            <span className="block text-xs text-muted-foreground">{vendor.detail}</span>
          </dd>
        </>
      )}
    </dl>
  );
}
