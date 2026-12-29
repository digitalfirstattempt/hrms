"use client";

import {
  canAccess,
  DEFAULT_PAGE_SIZE,
  findNavItem,
  MAX_PAGE_SIZE,
  ROLE_LABEL,
  VENDOR_STATEMENT_LINE_KIND_LABEL,
  type VendorStatementLineKind,
} from "@fa/shared";
import { Download, Lock, Printer, ScrollText } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StatCard } from "@/components/patterns/stat-card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { vendorCode, vendorPayoutCode, vendorTicketCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaiseFixed } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/permissions";
import { owedHint } from "./format";
import { useVendors, useVendorStatement, useVendorStatementExport } from "./queries";

/** Who a line is about, or the vendor-level reference: the payout code for money lines, the ticket code for a ticket. */
function reference(kind: VendorStatementLineKind, code: number | null) {
  if (code === null) return null;
  return kind === "TICKET" ? vendorTicketCode(code) : vendorPayoutCode(code);
}

/**
 * Vendor statement (T-853, F-120, D-237 to D-239): one vendor's submissions, joinings, earnings and
 * deductions over a date range, oldest first, with what is owed after each line. Read-only: Owner,
 * Manager (their vendors) and Accounts; the API enforces the scope. Vendor, dates and page live in the
 * URL, so a statement can be shared and Back works. Print uses the browser's print dialog (the app
 * chrome and the filters are hidden on paper); the CSV holds every line of the range.
 */
export function StatementView() {
  const me = useCurrentUser();
  const item = findNavItem("vendors", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <Statement />;
}

function Statement() {
  const { searchParams, page, setParams } = useListParams();
  const vendorId = searchParams.get("vendor") ?? "";
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const rangeOk = !from || !to || from <= to;

  const vendors = useVendors({ pageSize: MAX_PAGE_SIZE });
  const { data, isPending, error, isFetching } = useVendorStatement(vendorId || undefined, {
    from: rangeOk && from ? from : undefined,
    to: rangeOk && to ? to : undefined,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const exportFile = useVendorStatementExport(vendorId);
  const canExport = useCan("vendor_statement", "export");
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const vendor = vendors.data?.items.find((v) => v.id === vendorId);
  const onExport = () =>
    exportFile.mutate(
      { from: from || undefined, to: to || undefined },
      {
        onSuccess: (blob) => saveBlob(blob, `vendor-statement-${vendor ? vendorCode(vendor.code) : "vendor"}-${from || "start"}-to-${to || "today"}.csv`),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <>
      <PageHeader
        title="Vendor statement"
        description="Everything one partner agency sent, placed and earned over a date range, with what is owed to it after each line."
        actions={
          <div className="flex max-w-full flex-wrap items-center gap-2 print:hidden">
            <Button type="button" variant="outline" size="sm" disabled={!data} onClick={() => window.print()}>
              <Printer /> Print
            </Button>
            {canExport && (
              <Button type="button" variant="outline" size="sm" disabled={!data || exportFile.isPending || !rangeOk} onClick={onExport}>
                <Download /> {exportFile.isPending ? "Exporting…" : "Export CSV"}
              </Button>
            )}
          </div>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center print:hidden">
          <Select value={vendorId} onValueChange={(v) => setParams({ vendor: v, page: null })}>
            <SelectTrigger className="w-full sm:w-64" aria-label="Choose a vendor">
              <SelectValue placeholder="Choose a vendor" />
            </SelectTrigger>
            <SelectContent>
              {vendors.data?.items.map((v) => (
                <SelectItem key={v.id} value={v.id}>
                  {v.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DateRangeFilter label="Dates" fromLabel="From date" toLabel="To date" from={from} to={to} onFrom={(value) => setParams({ from: value, page: null })} onTo={(value) => setParams({ to: value, page: null })} />
        </div>

        {!vendorId ? (
          <EmptyState icon={ScrollText} title="Choose a vendor" hint="Pick a partner agency to see its statement. Leave the dates empty for everything since it started." />
        ) : !rangeOk ? (
          <EmptyState icon={ScrollText} title="The to date is before the from date" hint="Change one of the dates." />
        ) : error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : (
          <>
            <div>
              <h2 className="text-lg font-semibold">
                {data.vendor.name} <span className="font-mono text-sm font-normal text-muted-foreground">{vendorCode(data.vendor.code)}</span>
              </h2>
              <p className="text-sm text-muted-foreground">
                {data.from ? formatBusinessDate(data.from) : "Since the start"} to {data.to ? formatBusinessDate(data.to) : "today"} · {data.totals.submissionsCount} submitted ·{" "}
                {data.totals.joiningsCount} joined · {data.totals.ticketsCount} {data.totals.ticketsCount === 1 ? "ticket" : "tickets"}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
              <StatCard label="Owed at the start" value={formatPaiseFixed(data.totals.openingPaise)} />
              <StatCard label="Earned (with additions)" value={formatPaiseFixed(data.totals.earningsPaise)} />
              <StatCard label="Deductions" value={formatPaiseFixed(data.totals.deductionsPaise)} hint="Cancelled, adjustments down, claw-backs, TDS" />
              <StatCard label="Paid (after TDS)" value={formatPaiseFixed(data.totals.paidPaise)} />
              <StatCard label="Owed at the end" value={formatPaiseFixed(data.totals.closingPaise)} hint={owedHint(data.totals)} />
            </div>
            {data.forecast.count > 0 && (
              <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
                Not yet payable: {data.forecast.count} selected {data.forecast.count === 1 ? "placement" : "placements"} could earn about {formatPaiseFixed(data.forecast.expectedPaise)}
                {data.forecast.unpricedCount > 0 && ` (${data.forecast.unpricedCount} still need a CTC)`}. It is not in the balance above. Today&rsquo;s estimate, whatever the dates.
              </p>
            )}
            {data.items.length === 0 ? (
              <EmptyState icon={ScrollText} title="Nothing in these dates" hint="No submissions, joinings, payouts or tickets fall in this range. Try wider dates." />
            ) : (
              <div className="rounded-xl border bg-card">
                <Table aria-busy={isFetching}>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-overline uppercase">Date</TableHead>
                      <TableHead className="text-overline uppercase">Line</TableHead>
                      <TableHead className="text-overline uppercase">Candidate</TableHead>
                      <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                      <TableHead className="text-overline text-right uppercase">Owed after</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.items.map((line) => (
                      <TableRow key={line.key}>
                        <TableCell className="whitespace-nowrap">{formatBusinessDate(line.date)}</TableCell>
                        <TableCell>
                          <span className="block font-medium">{VENDOR_STATEMENT_LINE_KIND_LABEL[line.kind]}</span>
                          {(reference(line.kind, line.code) || line.detail) && (
                            <span className="block text-xs text-muted-foreground">
                              {reference(line.kind, line.code) && <span className="font-mono">{reference(line.kind, line.code)}</span>}
                              {reference(line.kind, line.code) && line.detail && " · "}
                              {line.detail}
                            </span>
                          )}
                        </TableCell>
                        <TableCell>{line.candidate?.name ?? <span className="text-muted-foreground">—</span>}</TableCell>
                        <TableCell className={cn("tabular text-right", line.amountPaise !== null && line.amountPaise < 0 && "text-destructive")}>
                          {line.amountPaise === null ? <span className="text-muted-foreground">—</span> : formatPaiseFixed(line.amountPaise)}
                        </TableCell>
                        <TableCell className="tabular text-right font-medium">{formatPaiseFixed(line.balancePaise)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="border-t px-4 py-3 print:hidden">
                  <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
                </div>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Earned is the commission raised when a candidate joined plus additions to a payout. Deductions are cancelled payouts, adjustments down, claw-backs not recovered and TDS; a payment is the payout after TDS. The totals cover every line in the range, not just this page, and Print covers the page shown.
            </p>
          </>
        )}
      </div>
    </>
  );
}
