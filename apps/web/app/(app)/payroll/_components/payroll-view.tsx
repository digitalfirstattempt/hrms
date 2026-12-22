"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem, isMonth } from "@fa/shared";
import { Ban, Banknote, Download, Eye, Lock, Play } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { SearchBox } from "@/components/patterns/search-box";
import { DateFilter } from "@/components/patterns/date-filter";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { currentMonthInIndia, formatMonth } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { payslipCode, payslipPartMonth, payslipPeriod, payslipPeriodPhrase } from "./format";
import { useDownloadPayslip, usePayslips, type Payslip } from "./queries";
import { DisbursementTab } from "./disbursement-tab";
import { PayrollCostCard } from "./payroll-cost-card";
import { PayslipDetailDialog } from "./payslip-detail-dialog";
import { RunPayrollDialog } from "./run-payroll-dialog";
import { VoidPayslipDialog } from "./void-payslip-dialog";


/**
 * Payroll (T-504): run a month's payroll, list payslips with the month's gross total, download a
 * payslip PDF, void a wrong one (T-507). Owner and Accounts only (D-027); the API checks it again.
 * Search, month and page live in the URL.
 */
export function PayrollView() {
  const me = useCurrentUser();
  const item = findNavItem("payroll", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <PayrollTabs title={item.title} purpose={item.purpose} />;
}

/** Payslips and, beside them, the salary disbursement reconciliation (T-902, D-341): `?tab=disbursement`. Each tab keeps its own filters in the URL. */
function PayrollTabs({ title, purpose }: { title: string; purpose: string }) {
  const { searchParams, setParams } = useListParams();
  const tab = searchParams.get("tab") === "disbursement" ? "disbursement" : "payslips";
  const switcher = (
    <Tabs value={tab} onValueChange={(v) => setParams({ tab: v === "disbursement" ? v : null, page: null, q: null, month: null, state: null, exceptions: null })} className="mb-4">
      <TabsList>
        <TabsTrigger value="payslips">Payslips</TabsTrigger>
        <TabsTrigger value="disbursement">Disbursement</TabsTrigger>
      </TabsList>
    </Tabs>
  );
  if (tab === "disbursement") {
    return (
      <>
        <PageHeader title={title} description={purpose} />
        {switcher}
        <DisbursementTab />
      </>
    );
  }
  return <PayslipList title={title} purpose={purpose} switcher={switcher} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function PayslipList({ title, purpose, switcher }: { title: string; purpose: string; switcher: React.ReactNode }) {
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const rawMonth = searchParams.get("month") ?? "";
  const month = isMonth(rawMonth) ? rawMonth : "";

  const [running, setRunning] = useState(false);
  const [voiding, setVoiding] = useState<Payslip | null>(null);
  const [viewing, setViewing] = useState<Payslip | null>(null);
  const download = useDownloadPayslip();

  const { data, isPending, error, isFetching } = usePayslips({ q: q || undefined, month: month || undefined, page, pageSize: DEFAULT_PAGE_SIZE });

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onDownload = (payslip: Payslip) =>
    download.mutate(payslip, {
      onError: (err) => toast.error(errorMessage(err)),
    });

  const filtered = Boolean(q || month);

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          <Button onClick={() => setRunning(true)}>
            <Play /> Run payroll
          </Button>
        }
      />
      {switcher}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name or email" label="Search payslips" />
          <DateFilter label="Month" ariaLabel="Filter by month" type="month" value={month} onChange={(value) => setParams({ month: value, page: null })} />
        </div>

        <PayrollCostCard month={month || currentMonthInIndia()} />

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
            icon={Banknote}
            title={filtered ? "No payslips match these filters" : "No payslips yet"}
            hint={filtered ? "Try another month or search." : "Run payroll for a month to write everyone's payslips."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-3">
              <p className="text-sm text-muted-foreground">{month ? `Gross pay on payslips for ${formatMonth(month)}` : "Gross pay on payslips, all months"}{q && `, matching "${q}"`}</p>
              <p className="tabular text-lg font-semibold">{formatPaise(data.totalGrossPaise)}</p>
            </div>
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Employee</TableHead>
                  <TableHead className="text-overline uppercase">Period</TableHead>
                  <TableHead className="text-overline text-right uppercase">Gross pay</TableHead>
                  <TableHead className="text-overline text-right uppercase">Earnings</TableHead>
                  <TableHead className="text-overline text-right uppercase">Deductions</TableHead>
                  <TableHead className="text-overline text-right uppercase">Net pay</TableHead>
                  <TableHead className="text-overline text-right uppercase">Payslip</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((payslip) => (
                  <TableRow key={payslip.id}>
                    <TableCell>
                      <span className="block font-medium">{payslip.employee.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        <span className="font-mono">{payslipCode(payslip.code)}</span> · {payslip.employee.designation ?? ROLE_LABEL[payslip.employee.role]}
                      </span>
                      {payslip.replaces && (
                        <span className="block text-xs text-muted-foreground" title={`Voided: ${payslip.replaces.reason}`}>
                          Re-issues <span className="font-mono">{payslipCode(payslip.replaces.code)}</span>, voided by {payslip.replaces.voidedBy.name}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {payslipPeriod(payslip)}
                      {payslipPartMonth(payslip) && <span className="block text-xs whitespace-normal text-muted-foreground">{payslipPartMonth(payslip)}</span>}
                    </TableCell>
                    <TableCell className="tabular text-right whitespace-nowrap">{formatPaise(payslip.grossPaise)}</TableCell>
                    <TableCell className="tabular text-right whitespace-nowrap">{payslip.earningsPaise > 0 ? `+ ${formatPaise(payslip.earningsPaise)}` : "–"}</TableCell>
                    <TableCell className="tabular text-right whitespace-nowrap">
                      {payslip.deductionsPaise > 0 ? `− ${formatPaise(payslip.deductionsPaise)}` : payslip.unpaidLeavePaise > 0 ? null : "–"}
                      {payslip.unpaidLeavePaise > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          Unpaid leave − {formatPaise(payslip.unpaidLeavePaise)}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="tabular text-right font-medium whitespace-nowrap">{formatPaise(payslip.netPaise)}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setViewing(payslip)}
                          aria-label={`View payslip ${payslipCode(payslip.code)} for ${payslip.employee.name}, ${payslipPeriodPhrase(payslip)}`}
                        >
                          <Eye /> View
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onDownload(payslip)}
                          disabled={download.isPending && download.variables?.id === payslip.id}
                          aria-label={`Download payslip ${payslipCode(payslip.code)} for ${payslip.employee.name}, ${payslipPeriodPhrase(payslip)}`}
                        >
                          <Download /> PDF
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setVoiding(payslip)}
                          aria-label={`Void payslip ${payslipCode(payslip.code)} for ${payslip.employee.name}, ${payslipPeriodPhrase(payslip)}`}
                        >
                          <Ban /> Void
                        </Button>
                      </div>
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
      <PayslipDetailDialog payslip={viewing} onOpenChange={(open) => !open && setViewing(null)} />
      <VoidPayslipDialog payslip={voiding} onOpenChange={(open) => !open && setVoiding(null)} />
      <RunPayrollDialog open={running} onOpenChange={setRunning} onDone={(m) => setParams({ month: m, q: null, page: null })} />
    </>
  );
}
