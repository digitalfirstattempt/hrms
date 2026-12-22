"use client";

import { DEFAULT_PAGE_SIZE, PAYMENT_METHOD_LABEL, PAYOUT_JOINING_STATUS_LABEL, RECEIPT_PAYOUT_DAYS, type PayoutJoiningStatus } from "@fa/shared";
import { Download, Wallet } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { EarningsTiles } from "@/components/patterns/earnings-tiles";
import { PayoutTiles } from "@/components/patterns/payout-tiles";
import { StatusBadge } from "@/components/patterns/status-badge";
import { VendorPayoutStatusBadge } from "@/components/patterns/vendor-payout-status-badge";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import { saveBlob } from "@/lib/save-blob";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { vendorPayoutCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { pageParam, useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { describePayoutTerms, describeReplacementEnd, payoutDueText, payoutSplitText, portalLiabilityText } from "@/lib/vendor-payouts";
import { useDownloadPayoutAgreement, usePortalPayoutEarnings, usePortalPayouts, type PortalPayout } from "./queries";

/**
 * "Payouts" (T-702, D-100): what the agency owes this vendor and has paid, one row per candidate who
 * joined. Read only. The vendor sees its own rows with the rate and the due day, never the offered CTC,
 * the client or the job. The page lives in the URL (`ppage`, apart from the other lists).
 */
export function MyPayouts() {
  const { searchParams, setParams } = useListParams();
  const page = pageParam(searchParams.get("ppage"));
  const { data, isPending, error, isFetching } = usePortalPayouts({ page, pageSize: DEFAULT_PAGE_SIZE });
  const earnings = usePortalPayoutEarnings();

  useClampPage(data, (p) => setParams({ ppage: p > 1 ? String(p) : null }));

  return (
    <Card id="payouts" className="scroll-mt-4">
      <CardHeader>
        <CardTitle className="text-base">Payouts</CardTitle>
        <CardDescription>What you are owed for candidates who joined, and what has been paid. A payout falls due after the days in your terms and the replacement period and, where it waits for the client, {RECEIPT_PAYOUT_DAYS} days after the client pays.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <PayoutTiles totals={data?.totals} error={Boolean(error)} />
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">Against the client&apos;s payments</h3>
          <p className="text-xs text-muted-foreground">Expected: the client has not paid for it yet, or its replacement period is not over. Due: it can be paid, and falls due on the day shown. Overdue: that day has passed.</p>
          <EarningsTiles summary={earnings.data} error={Boolean(earnings.error)} />
        </div>
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : data.items.length === 0 ? (
          <EmptyState compact icon={Wallet} title="No payouts yet" hint="When a candidate you submitted joins, the payout shows up here with its due date." />
        ) : (
          <div className="grid gap-3" aria-busy={isFetching}>
            <ul className="grid gap-2">
              {data.items.map((payout) => (
                <li key={payout.id}>
                  <PayoutRow payout={payout} />
                </li>
              ))}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ ppage: p > 1 ? String(p) : null })} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const JOINING_TONE: Record<PayoutJoiningStatus, "success" | "danger" | "info"> = { ACTIVE: "success", DROPPED: "danger", REPLACED: "info" };

export function PayoutRow({ payout }: { payout: PortalPayout }) {
  const paid = payout.status === "PAID" && payout.paidOn !== null;
  const download = useDownloadPayoutAgreement();
  const liability = payout.liability ? portalLiabilityText(payout.liability) : null;
  return (
    <article className="grid gap-1 rounded-xl border bg-card px-4 py-3 text-sm" aria-label={`Payout for ${payout.candidateName}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{payout.candidateName}</span>
        <span className="flex items-center gap-2">
          <StatusBadge tone={JOINING_TONE[payout.joiningStatus]}>{PAYOUT_JOINING_STATUS_LABEL[payout.joiningStatus]}</StatusBadge>
          <VendorPayoutStatusBadge status={payout.status} bucket={payout.bucket} />
        </span>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="tabular text-base font-semibold">{formatPaise(payout.amountPaise + payout.adjustmentPaise)}</span>
        <span className="text-xs text-muted-foreground">{paid && payout.paidOn ? `Paid ${formatBusinessDate(payout.paidOn)}` : payoutDueText(payout)}</span>
      </div>
      {payoutSplitText(payout) && <p className="text-xs text-muted-foreground tabular">{payoutSplitText(payout)}</p>}
      {(payout.adjustmentPaise !== 0 || (payout.status === "DUE" && payout.paidPaise > 0)) && (
        <p className="text-xs text-muted-foreground tabular">
          {payout.adjustmentPaise !== 0 && `${formatPaise(payout.amountPaise)} ${payout.adjustmentPaise < 0 ? "−" : "+"} ${formatPaise(Math.abs(payout.adjustmentPaise))} adjusted`}
          {payout.adjustmentPaise !== 0 && payout.status === "DUE" && payout.paidPaise > 0 && " · "}
          {payout.status === "DUE" && payout.paidPaise > 0 && `${formatPaise(payout.paidPaise)} paid so far`}
        </p>
      )}
      {liability && (
        <div className="grid gap-0.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs" role="note" aria-label="Liability on this payout">
          <p className="font-medium text-destructive tabular">{liability.headline}</p>
          {liability.detail && <p className="text-muted-foreground tabular">{liability.detail}</p>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        <span className="font-mono">{vendorPayoutCode(payout.code)}</span> · Joined {formatBusinessDate(payout.joiningDate)} ·{" "}
        {describePayoutTerms({ kind: payout.kind, basisPoints: payout.basisPoints, flatPaise: payout.flatPaise, days: null })}
        {describeReplacementEnd(payout.replacementEndsOn) && <> · {describeReplacementEnd(payout.replacementEndsOn)}</>}
      </p>
      {payout.agreementVersion !== null && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>Agreement version {payout.agreementVersion}</span>
          {payout.hasAgreementPdf && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={download.isPending}
              aria-label={`Download signed agreement, version ${payout.agreementVersion}, for ${payout.candidateName}`}
              onClick={() =>
                download.mutate(payout.id, {
                  onSuccess: (blob) => saveBlob(blob, `agreement-v${payout.agreementVersion}.pdf`),
                  onError: (e) => toast.error(errorMessage(e)),
                })
              }
            >
              <Download /> Signed PDF
            </Button>
          )}
        </div>
      )}
      {paid && (
        <p className="text-xs text-muted-foreground">
          {[payout.method ? PAYMENT_METHOD_LABEL[payout.method] : null, payout.reference, payout.tdsPaise ? `TDS ${formatPaise(payout.tdsPaise)}` : null, payout.vendorInvoiceNo ? `Your invoice ${payout.vendorInvoiceNo}` : null]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
    </article>
  );
}
