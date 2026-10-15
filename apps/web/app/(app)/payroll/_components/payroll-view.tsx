"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem, isMonth } from "@fa/shared";
import { Ban, Banknote, Download, Lock, Play, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatMonth } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { payslipCode } from "./format";
import { useDownloadPayslip, usePayslips, type Payslip } from "./queries";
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
  return <PayslipList title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function PayslipList({ title, purpose }: { title: string; purpose: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const rawMonth = searchParams.get("month") ?? "";
  const month = isMonth(rawMonth) ? rawMonth : "";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  const [running, setRunning] = useState(false);
  const [voiding, setVoiding] = useState<Payslip | null>(null);
  const download = useDownloadPayslip();

  const { data, isPending, error, isFetching } = usePayslips({ q: q || undefined, month: month || undefined, page, pageSize: DEFAULT_PAGE_SIZE });

  /** Updates the URL query; an empty value removes the key. Any filter change returns to page 1. */
  const setParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setParams({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), page: null });
  };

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
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input key={q} name="q" defaultValue={q} placeholder="Search name or email" aria-label="Search payslips" className="pl-8" />
          </form>
          <Input
            type="month"
            value={month}
            onChange={(event) => setParams({ month: event.target.value, page: null })}
            aria-label="Filter by month"
            className="w-full sm:w-44"
          />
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
            icon={Banknote}
            title={filtered ? "No payslips match these filters" : "No payslips yet"}
            hint={filtered ? "Try another month or search." : "Run payroll for a month to write everyone's payslips."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-3">
              <p className="text-sm text-muted-foreground">{month ? `Gross pay for ${formatMonth(month)}` : "Gross pay, all months"}</p>
              <p className="tabular text-lg font-semibold">{formatPaise(data.totalGrossPaise)}</p>
            </div>
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Employee</TableHead>
                  <TableHead className="text-overline uppercase">Month</TableHead>
                  <TableHead className="text-overline text-right uppercase">Gross pay</TableHead>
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
                    <TableCell className="whitespace-nowrap">{formatMonth(payslip.month)}</TableCell>
                    <TableCell className="tabular text-right font-medium whitespace-nowrap">{formatPaise(payslip.grossPaise)}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onDownload(payslip)}
                          disabled={download.isPending && download.variables?.id === payslip.id}
                          aria-label={`Download payslip ${payslipCode(payslip.code)} for ${payslip.employee.name}, ${formatMonth(payslip.month)}`}
                        >
                          <Download /> PDF
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setVoiding(payslip)}
                          aria-label={`Void payslip ${payslipCode(payslip.code)} for ${payslip.employee.name}, ${formatMonth(payslip.month)}`}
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
      <VoidPayslipDialog payslip={voiding} onOpenChange={(open) => !open && setVoiding(null)} />
      <RunPayrollDialog open={running} onOpenChange={setRunning} onDone={(m) => setParams({ month: m, q: null, page: null })} />
    </>
  );
}
