"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem, isMonth } from "@fa/shared";
import { Banknote, Download, Lock } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { DateFilter } from "@/components/patterns/date-filter";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useMyPayslipsOpen } from "@/lib/my-payslips";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { payslipCode, payslipFileName, payslipPartMonth, payslipPeriod, payslipPeriodPhrase } from "../../payroll/_components/format";
import { useDownloadMyPayslip, useMyPayslips, type MyPayslip } from "./queries";

/**
 * My payslips (T-508, D-072): the signed-in person's own payslips, with a PDF each. Shown only while
 * the `payslip.selfService` setting is on; the API checks that and the owner again (403, 404).
 */
export function MyPayslipsView() {
  const me = useCurrentUser();
  const item = findNavItem("my-payslips", me.role);
  const status = useMyPayslipsOpen(Boolean(item && canAccess(me.role, item)));
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} reads payslips in Payroll.`} />;
  }
  if (status.error) return <LoadError error={status.error} onRetry={() => status.refetch()} />;
  if (!status.data) return <Skeleton className="h-64" />;
  if (!status.data.enabled) {
    return (
      <>
        <PageHeader title={item.title} description={item.purpose} />
        <EmptyState icon={Lock} title="Payslips are not open yet" hint="Your payslips are not available here. Ask the Owner or Accounts for a copy." />
      </>
    );
  }
  return <OwnPayslips title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only while self-service is open, so a closed one never calls the list. */
function OwnPayslips({ title, purpose }: { title: string; purpose: string }) {
  const { searchParams, page, setParams } = useListParams();
  const rawMonth = searchParams.get("month") ?? "";
  const month = isMonth(rawMonth) ? rawMonth : "";
  const download = useDownloadMyPayslip();
  const { data, isPending, error, isFetching, refetch } = useMyPayslips({ month: month || undefined, page, pageSize: DEFAULT_PAGE_SIZE });

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onDownload = (payslip: MyPayslip) =>
    download.mutate(
      { id: payslip.id, fileName: payslipFileName(payslip.code, payslip.weekStart ?? payslip.month) },
      { onError: (err) => toast.error(errorMessage(err)) },
    );

  return (
    <>
      <PageHeader title={title} description={purpose} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <DateFilter label="Month" ariaLabel="Filter by month" type="month" value={month} onChange={(value) => setParams({ month: value, page: null })} />
        {error ? (
          <LoadError error={error} onRetry={() => refetch()} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={Banknote}
            title={month ? "No payslip for this month" : "No payslips yet"}
            hint={month ? "Try another month." : "Your payslips appear here after Accounts runs payroll."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Period</TableHead>
                  <TableHead className="text-overline text-right uppercase">Gross pay</TableHead>
                  <TableHead className="text-overline text-right uppercase">Net pay</TableHead>
                  <TableHead className="text-overline text-right uppercase">Payslip</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((payslip) => (
                  <TableRow key={payslip.id}>
                    <TableCell>
                      <span className="block font-medium whitespace-nowrap">{payslipPeriod(payslip)}</span>
                      {payslipPartMonth(payslip) && <span className="block text-xs whitespace-normal text-muted-foreground">{payslipPartMonth(payslip)}</span>}
                      <span className="block font-mono text-xs text-muted-foreground">{payslipCode(payslip.code)}</span>
                    </TableCell>
                    <TableCell className="tabular text-right whitespace-nowrap">{formatPaise(payslip.grossPaise)}</TableCell>
                    <TableCell className="tabular text-right font-medium whitespace-nowrap">{formatPaise(payslip.netPaise)}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onDownload(payslip)}
                        disabled={download.isPending && download.variables?.id === payslip.id}
                        aria-label={`Download payslip ${payslipCode(payslip.code)}, ${payslipPeriodPhrase(payslip)}`}
                      >
                        <Download /> PDF
                      </Button>
                    </TableCell>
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
    </>
  );
}
