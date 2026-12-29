"use client";

import {
  DEFAULT_PAGE_SIZE,
  isOwner,
  PAYMENT_METHOD_LABEL,
  VENDOR_COMMISSION_BLOCKER_LABEL,
  VENDOR_COMMISSION_ELIGIBILITIES,
  VENDOR_COMMISSION_ELIGIBILITY_LABEL,
  VENDOR_PAYOUT_APPROVAL_LABEL,
  VENDOR_PAYOUT_APPROVAL_STATES,
  VENDOR_PAYOUT_BUCKETS,
  VENDOR_PAYOUT_BUCKET_LABEL,
  VENDOR_PAYOUT_STATUSES,
  VENDOR_PAYOUT_STATUS_LABEL,
} from "@fa/shared";
import { Ban, Check, CircleCheck, ShieldAlert, Handshake, ListChecks, Scale, Pause, Play, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { useCurrentUser } from "@/lib/session";
import { EmptyState } from "@/components/patterns/empty-state";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { PayoutTiles } from "@/components/patterns/payout-tiles";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { VendorLiabilityBadge } from "@/components/patterns/vendor-liability-badge";
import { VendorPayoutStatusBadge } from "@/components/patterns/vendor-payout-status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { vendorPayoutCode } from "@/lib/codes";
import { formatBusinessDate, todayInIndia } from "@/lib/datetime";
import { useListParams, type SetParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { payoutDueDay, payoutSplitText, payoutTermsDay, replacementEligibleNote } from "@/lib/vendor-payouts";
import { mutateThen } from "@/lib/mutate-then";
import { useCan } from "@/lib/permissions";
import type { ReasonStep } from "./payout-approval-dialog";
import { useApprovePayoutStep, useNetClawback, useVendorPayoutList, type PayoutApprovalStep, type VendorPayout } from "./queries";

const ALL = "all";

const APPROVAL_TONE: Record<VendorPayout["approval"], Tone> = {
  PENDING: "neutral",
  ELIGIBLE: "warning",
  APPROVED: "success",
  HELD: "danger",
  PAID: "success",
  CANCELLED: "neutral",
};

const STEP_DONE: Record<PayoutApprovalStep, string> = {
  approve: "approved for payment.",
  release: "released from hold. Approve it to pay.",
  hold: "put on hold.",
  "revoke-approval": "approval taken back.",
  "override-approve": "approved as an exception.",
};

/** The action column stays in view while the table scrolls sideways (T-052), from md up: on a phone it would cover the row (T-2507). */
const STICKY_ACTION =
  "md:sticky md:right-0 bg-card group-hover:bg-[color-mix(in_oklch,var(--muted)_50%,var(--card))] group-data-[state=selected]:bg-muted";

/**
 * "Vendor payments" on the Payments page (T-514, D-100): one row per placement a vendor is paid for, latest terms day
 * first, with the status and due day the vendor sees (`payoutStanding`, T-2507), with what is owed and paid over every match (the API's `totals`). The client invoice that billed the
 * placement shows beside it with its standing; the payout never waits for it. The Owner and Accounts mark a due
 * payout paid (all or part, T-852), open its ledger of payments and adjustments, cancel an unpaid one (T-765) and
 * reverse a payment; a Manager reads their own vendors'.
 */
export function VendorPaymentsTab({
  canWrite,
  canApprove,
  canHold,
  setParams,
  onReasonStep,
  onPay,
  onReverse,
  onCancel,
  onLedger,
  onLiability,
  canRecordLiability,
  canDecideLiability,
}: {
  canWrite: boolean;
  canApprove: boolean;
  canHold: boolean;
  setParams: SetParams;
  onReasonStep: (target: ReasonStep) => void;
  onPay: (payout: VendorPayout) => void;
  onReverse: (payout: VendorPayout) => void;
  onCancel: (payout: VendorPayout) => void;
  onLedger: (payout: VendorPayout) => void;
  onLiability: (payout: VendorPayout) => void;
  canRecordLiability: boolean;
  canDecideLiability: boolean;
}) {
  const { searchParams, page } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = VENDOR_PAYOUT_STATUSES.find((s) => s === searchParams.get("status"));
  const eligibility = VENDOR_COMMISSION_ELIGIBILITIES.find((e) => e === searchParams.get("eligibility"));
  const approval = VENDOR_PAYOUT_APPROVAL_STATES.find((a) => a === searchParams.get("approval"));
  const bucket = VENDOR_PAYOUT_BUCKETS.find((b) => b === searchParams.get("bucket"));
  const liabilityToRecord = searchParams.get("liabilityToRecord") === "true";
  const step = useApprovePayoutStep();
  const canPay = useCan("vendor_payouts", "create") && canWrite;
  const canUndo = useCan("vendor_payouts", "delete") && canWrite;
  const canNet = useCan("vendor_recoveries", "edit");
  const isBoss = isOwner(useCurrentUser().role);
  const runStep = (payout: VendorPayout, which: "approve" | "release") =>
    step.mutate(
      { id: payout.id, step: which },
      { onSuccess: () => toast.success(`${vendorPayoutCode(payout.code)} ${STEP_DONE[which]}`), onError: (e) => toast.error(e.message) },
    );
  const showActions = canWrite || canApprove || canHold || canRecordLiability || canDecideLiability;
  const { data, isPending, error, isFetching } = useVendorPayoutList({ q: q || undefined, status, eligibility, approval, bucket, liabilityToRecord: liabilityToRecord || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || status || eligibility || approval || bucket || liabilityToRecord);
  const today = todayInIndia();

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <PayoutTiles totals={data?.totals} error={Boolean(error)} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label={data ? `Eligible (${data.commission.eligibleCount})` : "Eligible"} value={data && formatPaise(data.commission.eligiblePaise)} error={Boolean(error)} />
        <StatCard label={data ? `Blocked (${data.commission.blockedCount})` : "Blocked"} value={data && formatPaise(data.commission.blockedPaise)} error={Boolean(error)} />
        <StatCard label={data ? `Coming up (${data.commission.upcomingCount})` : "Coming up"} value={data && formatPaise(data.commission.upcomingPaise)} error={Boolean(error)} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={data ? `Eligible, to approve (${data.approvals.eligibleCount})` : "Eligible, to approve"} value={data && formatPaise(data.approvals.eligiblePaise)} error={Boolean(error)} />
        <StatCard label={data ? `Approved (${data.approvals.approvedCount})` : "Approved"} value={data && formatPaise(data.approvals.approvedPaise)} error={Boolean(error)} />
        <StatCard label={data ? `Held (${data.approvals.heldCount})` : "Held"} value={data && formatPaise(data.approvals.heldPaise)} error={Boolean(error)} />
        <StatCard label={data ? `Not eligible yet (${data.approvals.pendingCount})` : "Not eligible yet"} value={data && formatPaise(data.approvals.pendingPaise)} error={Boolean(error)} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search vendor or candidate" label="Search vendor payments" />
        <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by payout status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {VENDOR_PAYOUT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {VENDOR_PAYOUT_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={approval ?? ALL} onValueChange={(v) => setParams({ approval: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by approval">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All approval states</SelectItem>
            {VENDOR_PAYOUT_APPROVAL_STATES.map((a) => (
              <SelectItem key={a} value={a}>
                {VENDOR_PAYOUT_APPROVAL_LABEL[a]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={bucket ?? ALL} onValueChange={(v) => setParams({ bucket: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by payout group">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All groups</SelectItem>
            {VENDOR_PAYOUT_BUCKETS.map((b) => (
              <SelectItem key={b} value={b}>
                {VENDOR_PAYOUT_BUCKET_LABEL[b]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={eligibility ?? ALL} onValueChange={(v) => setParams({ eligibility: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by eligibility">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All eligibility</SelectItem>
            {VENDOR_COMMISSION_ELIGIBILITIES.map((e) => (
              <SelectItem key={e} value={e}>
                {VENDOR_COMMISSION_ELIGIBILITY_LABEL[e]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={liabilityToRecord ? "true" : ALL} onValueChange={(v) => setParams({ liabilityToRecord: v === "true" ? "true" : null, page: null })}>
          <SelectTrigger className="w-full sm:w-52" aria-label="Filter by liability">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All payouts</SelectItem>
            <SelectItem value="true">Liability to record</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Handshake}
          title={filtered ? "No vendor payouts match these filters" : "No vendor payouts yet"}
          hint={filtered ? "Try another status, eligibility or search." : "A payout is raised when a candidate a vendor sent is marked Joined."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Vendor</TableHead>
                <TableHead className="text-overline uppercase">Joined</TableHead>
                <TableHead className="text-overline uppercase">Due</TableHead>
                <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className="text-overline uppercase">Client invoice</TableHead>
                {showActions && (
                  <TableHead className={cn("w-0", STICKY_ACTION)}>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((payout) => (
                <TableRow key={payout.id} className="group">
                  <TableCell className="min-w-48 max-w-72">
                    <span className="block font-medium whitespace-normal">{payout.vendor.name}</span>
                    <span className="block text-xs whitespace-normal text-muted-foreground">
                      <span className="font-mono">{vendorPayoutCode(payout.code)}</span> · {payout.candidate.name}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatBusinessDate(payout.joiningDate)}</TableCell>
                  <TableCell className="min-w-40 max-w-56">
                    {payout.status === "DUE" ? (
                      <>
                        <span className={cn("block", payout.bucket === "OVERDUE" && "font-medium text-danger")}>{payoutDueDay(payout)}</span>
                        <span className="block text-xs text-muted-foreground">{payoutTermsDay(payout.dueOn)}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <span className="block font-medium tabular">{formatPaise(payout.amountPaise + payout.adjustmentPaise)}</span>
                    {payout.adjustmentPaise !== 0 && (
                      <span className="block text-xs text-muted-foreground tabular">
                        {formatPaise(payout.amountPaise)} {payout.adjustmentPaise < 0 ? "−" : "+"} {formatPaise(Math.abs(payout.adjustmentPaise))}
                      </span>
                    )}
                    {payout.status === "DUE" && payout.paidPaise > 0 && <span className="block text-xs text-muted-foreground tabular">{formatPaise(payout.outstandingPaise)} owed</span>}
                    {payoutSplitText(payout) && <span className="ml-auto block max-w-48 text-xs whitespace-normal text-muted-foreground tabular">{payoutSplitText(payout)}</span>}
                    {payout.tdsPaise !== null && payout.tdsPaise > 0 && <span className="block text-xs text-muted-foreground tabular">TDS {formatPaise(payout.tdsPaise)}</span>}
                  </TableCell>
                  <TableCell className="min-w-32">
                    <VendorPayoutStatusBadge status={payout.status} bucket={payout.bucket} />
                    {payout.status === "PAID" && payout.paidOn && payout.method && (
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {formatBusinessDate(payout.paidOn)} · {PAYMENT_METHOD_LABEL[payout.method]}
                        {payout.reference && ` · ${payout.reference}`}
                      </span>
                    )}
                    {payout.status === "DUE" && payout.approval !== "HELD" && (
                      <span className="mt-1 block">
                        <StatusBadge tone={APPROVAL_TONE[payout.approval]}>{VENDOR_PAYOUT_APPROVAL_LABEL[payout.approval]}</StatusBadge>
                      </span>
                    )}
                    {payout.approval === "HELD" && payout.holdReason && <span className="mt-1 block max-w-56 text-xs whitespace-normal text-muted-foreground">{payout.holdReason}</span>}
                    {payout.status === "DUE" && payout.approval === "APPROVED" && payout.approvedBy && <span className="mt-1 block text-xs text-muted-foreground">By {payout.approvedBy.name}</span>}
                    {payout.status === "DUE" && payout.waitsFor !== "REPLACEMENT_PERIOD" && replacementEligibleNote(payout.replacementOverFrom, today) && (
                      <span className="mt-1 block max-w-48 text-xs whitespace-normal text-muted-foreground">{replacementEligibleNote(payout.replacementOverFrom, today)}</span>
                    )}
                    {payout.eligibility === "BLOCKED" && (
                      <span className="mt-1 block max-w-56 text-xs whitespace-normal text-muted-foreground">Blocked: {payout.blockedBy.map((b) => VENDOR_COMMISSION_BLOCKER_LABEL[b]).join("; ")}</span>
                    )}
                    {payout.status === "DUE" && payout.paidPaise > 0 && <span className="mt-1 block text-xs text-muted-foreground">Part paid {formatPaise(payout.paidPaise)}</span>}
                    {payout.liabilityToRecord && payout.droppedInPeriodOn && (
                      <span className="mt-1 block">
                        <StatusBadge tone="warning">Liability to record</StatusBadge>
                        <span className="block max-w-56 text-xs whitespace-normal text-muted-foreground">Dropped {formatBusinessDate(payout.droppedInPeriodOn)}, inside the replacement period</span>
                      </span>
                    )}
                    {payout.status === "DUE" && payout.vendorOpenClawbackPaise !== null && payout.openClawbackLiabilityId !== null && (
                      <OpenClawbackOffer payoutId={payout.id} liabilityId={payout.openClawbackLiabilityId} openPaise={payout.vendorOpenClawbackPaise} canNet={canNet} />
                    )}
                    {payout.liability && payout.liability.status !== "REJECTED" && (
                      <span className="mt-1 block">
                        <VendorLiabilityBadge liability={payout.liability} />
                      </span>
                    )}
                    {payout.cancelledReason && <span className="mt-1 block max-w-56 text-xs whitespace-normal text-muted-foreground">{payout.cancelledReason}</span>}
                  </TableCell>
                  <TableCell className="min-w-32">
                    {payout.invoice ? (
                      <>
                        <span className="block font-mono text-xs">{payout.invoice.number}</span>
                        <InvoiceStandingBadge standing={payout.invoice.standing} />
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground">Not billed</span>
                    )}
                  </TableCell>
                  {showActions && (
                    <TableCell className={cn("text-right", STICKY_ACTION)}>
                      <div className="ml-auto flex w-52 flex-wrap justify-end gap-1">
                        {canApprove && payout.status === "DUE" && payout.approval === "ELIGIBLE" && (
                          <Button variant="outline" size="sm" disabled={step.isPending} onClick={() => runStep(payout, "approve")} aria-label={`Approve ${vendorPayoutCode(payout.code)} to ${payout.vendor.name} for payment`}>
                            <CircleCheck /> Approve
                          </Button>
                        )}
                        {isBoss && payout.status === "DUE" && payout.approval === "PENDING" && payout.eligibility !== "ELIGIBLE" && (
                          <Button variant="outline" size="sm" onClick={() => onReasonStep({ payout, step: "override-approve" })} aria-label={`Approve ${vendorPayoutCode(payout.code)} to ${payout.vendor.name} anyway`}>
                            <ShieldAlert /> Approve anyway
                          </Button>
                        )}
                        {canApprove && payout.approval === "HELD" && (
                          <Button variant="outline" size="sm" disabled={step.isPending} onClick={() => runStep(payout, "release")} aria-label={`Release the hold on ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <Play /> Release
                          </Button>
                        )}
                        {canHold && payout.approval === "APPROVED" && (
                          <Button variant="ghost" size="icon-sm" title="Take approval back" onClick={() => onReasonStep({ payout, step: "revoke-approval" })} aria-label={`Take back the approval of ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <Undo2 />
                          </Button>
                        )}
                        {canHold && payout.status === "DUE" && payout.approval !== "HELD" && (
                          <Button variant="ghost" size="icon-sm" title="Hold payout" onClick={() => onReasonStep({ payout, step: "hold" })} aria-label={`Hold ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <Pause />
                          </Button>
                        )}
                        {canPay && payout.status === "DUE" && (
                          <Button variant="outline" size="sm" disabled={payout.approval !== "APPROVED"} title={payout.approval === "APPROVED" ? undefined : "Approve the payout before paying it"} onClick={() => onPay(payout)} aria-label={`Record a payment of ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <Check /> Pay
                          </Button>
                        )}
                        {canWrite && payout.status !== "CANCELLED" && (
                          <Button variant="ghost" size="sm" onClick={() => onLedger(payout)} aria-label={`Payments and adjustments of ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <ListChecks /> Ledger
                          </Button>
                        )}
                        {payout.status !== "CANCELLED" && (canRecordLiability || canDecideLiability || payout.liability !== null) && (
                          <Button variant="ghost" size="sm" onClick={() => onLiability(payout)} aria-label={`Replacement liability of ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <Scale /> Liability
                          </Button>
                        )}
                        {canUndo && payout.status === "DUE" && payout.paidPaise === 0 && (
                          <Button variant="ghost" size="sm" onClick={() => onCancel(payout)} aria-label={`Cancel ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <X /> Cancel
                          </Button>
                        )}
                        {canUndo && payout.paidPaise > 0 && (
                          <Button variant="ghost" size="sm" onClick={() => onReverse(payout)} aria-label={`Reverse the latest payment of ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <Ban /> Reverse
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}
    </div>
  );
}

/** The vendor's open claw-back offered on a due payout (T-2320, D-22320): shown to read roles, netted only on a click. */
function OpenClawbackOffer({ payoutId, liabilityId, openPaise, canNet }: { payoutId: string; liabilityId: string; openPaise: number; canNet: boolean }) {
  const net = useNetClawback();
  return (
    <span className="mt-1 block max-w-48 text-xs whitespace-normal">
      <span className="block text-muted-foreground">Open claw-back {formatPaise(openPaise)} for this vendor</span>
      {canNet && (
        <Button
          variant="outline"
          size="sm"
          disabled={net.isPending}
          onClick={() =>
            void mutateThen(
              net,
              { id: liabilityId, payoutId },
              { onSuccess: (r) => toast.success(r.remainingPaise > 0 ? `Netted. ${formatPaise(r.remainingPaise)} carries forward.` : "Claw-back netted and cleared."), onError: (e) => toast.error(e.message) },
            )
          }
        >
          Net now
        </Button>
      )}
    </span>
  );
}
