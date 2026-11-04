"use client";

import {
  DEFAULT_PAGE_SIZE,
  PAYMENT_METHOD_LABEL,
  VENDOR_COMMISSION_ELIGIBILITIES,
  VENDOR_COMMISSION_ELIGIBILITY_LABEL,
  VENDOR_PAYOUT_STATUSES,
  VENDOR_PAYOUT_STATUS_LABEL,
} from "@fa/shared";
import { Ban, Check, Handshake, ListChecks, X } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { PayoutTiles } from "@/components/patterns/payout-tiles";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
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
import { useVendorPayoutList, type VendorPayout } from "./queries";

const ALL = "all";

/** The action column stays in view while the table scrolls sideways (T-052); copy of the leads table's. */
const STICKY_ACTION =
  "sticky right-0 bg-card group-hover:bg-[color-mix(in_oklch,var(--muted)_50%,var(--card))] group-data-[state=selected]:bg-muted";

/**
 * "Vendor payments" on the Payments page (T-514, D-100): one row per placement a vendor is paid for, latest due day
 * first, with what is owed and paid over every match (the API's `totals`). The client invoice that billed the
 * placement shows beside it with its standing; the payout never waits for it. The Owner and Accounts mark a due
 * payout paid (all or part, T-852), open its ledger of payments and adjustments, cancel an unpaid one (T-765) and
 * reverse a payment; a Manager reads their own vendors'.
 */
export function VendorPaymentsTab({
  canWrite,
  setParams,
  onPay,
  onReverse,
  onCancel,
  onLedger,
}: {
  canWrite: boolean;
  setParams: SetParams;
  onPay: (payout: VendorPayout) => void;
  onReverse: (payout: VendorPayout) => void;
  onCancel: (payout: VendorPayout) => void;
  onLedger: (payout: VendorPayout) => void;
}) {
  const { searchParams, page } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = VENDOR_PAYOUT_STATUSES.find((s) => s === searchParams.get("status"));
  const eligibility = VENDOR_COMMISSION_ELIGIBILITIES.find((e) => e === searchParams.get("eligibility"));
  const { data, isPending, error, isFetching } = useVendorPayoutList({ q: q || undefined, status, eligibility, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || status || eligibility);
  const today = todayInIndia();

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <PayoutTiles totals={data?.totals} error={Boolean(error)} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <StatCard label={data ? `Eligible to pay now (${data.commission.eligibleCount})` : "Eligible to pay now"} value={data && formatPaise(data.commission.eligiblePaise)} error={Boolean(error)} />
        <StatCard label={data ? `Coming up (${data.commission.upcomingCount})` : "Coming up"} value={data && formatPaise(data.commission.upcomingPaise)} error={Boolean(error)} />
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
                <TableHead className="text-overline uppercase">Due on</TableHead>
                <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className="text-overline uppercase">Client invoice</TableHead>
                {canWrite && (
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
                  <TableCell className={cn("whitespace-nowrap", payout.status === "DUE" && payout.dueOn < today && "font-medium text-danger")}>{formatBusinessDate(payout.dueOn)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <span className="block font-medium tabular">{formatPaise(payout.amountPaise + payout.adjustmentPaise)}</span>
                    {payout.adjustmentPaise !== 0 && (
                      <span className="block text-xs text-muted-foreground tabular">
                        {formatPaise(payout.amountPaise)} {payout.adjustmentPaise < 0 ? "−" : "+"} {formatPaise(Math.abs(payout.adjustmentPaise))}
                      </span>
                    )}
                    {payout.status === "DUE" && payout.paidPaise > 0 && <span className="block text-xs text-muted-foreground tabular">{formatPaise(payout.outstandingPaise)} owed</span>}
                    {payout.tdsPaise !== null && payout.tdsPaise > 0 && <span className="block text-xs text-muted-foreground tabular">TDS {formatPaise(payout.tdsPaise)}</span>}
                  </TableCell>
                  <TableCell className="min-w-32">
                    <VendorPayoutStatusBadge status={payout.status} />
                    {payout.status === "PAID" && payout.paidOn && payout.method && (
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {formatBusinessDate(payout.paidOn)} · {PAYMENT_METHOD_LABEL[payout.method]}
                        {payout.reference && ` · ${payout.reference}`}
                      </span>
                    )}
                    {payout.status === "DUE" && (
                      <span className={cn("mt-1 block text-xs", payout.eligibility === "ELIGIBLE" ? "font-medium text-success" : "text-muted-foreground")}>{VENDOR_COMMISSION_ELIGIBILITY_LABEL[payout.eligibility]}</span>
                    )}
                    {payout.status === "DUE" && payout.replacementEndsOn && payout.replacementEndsOn >= today && (
                      <span className="mt-1 block text-xs text-muted-foreground">Replacement period to {formatBusinessDate(payout.replacementEndsOn)}</span>
                    )}
                    {payout.status === "DUE" && payout.paidPaise > 0 && <span className="mt-1 block text-xs text-muted-foreground">Part paid {formatPaise(payout.paidPaise)}</span>}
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
                  {canWrite && (
                    <TableCell className={cn("text-right", STICKY_ACTION)}>
                      <div className="flex justify-end gap-1">
                        {payout.status === "DUE" && (
                          <Button variant="outline" size="sm" onClick={() => onPay(payout)} aria-label={`Record a payment of ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <Check /> Pay
                          </Button>
                        )}
                        {payout.status !== "CANCELLED" && (
                          <Button variant="ghost" size="sm" onClick={() => onLedger(payout)} aria-label={`Payments and adjustments of ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <ListChecks /> Ledger
                          </Button>
                        )}
                        {payout.status === "DUE" && payout.paidPaise === 0 && (
                          <Button variant="ghost" size="sm" onClick={() => onCancel(payout)} aria-label={`Cancel ${vendorPayoutCode(payout.code)} to ${payout.vendor.name}`}>
                            <X /> Cancel
                          </Button>
                        )}
                        {payout.paidPaise > 0 && (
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
