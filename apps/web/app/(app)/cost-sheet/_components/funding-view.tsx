"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem, isMonth } from "@fa/shared";
import { Download, Landmark, Lock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { clientCode } from "@/lib/codes";
import { currentMonthInIndia, formatBusinessDate } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { PeopleNotes } from "./cost-notes";
import { FundingPromisesDialog } from "./funding-promises-dialog";
import { useDownloadPayrollFunding, usePayrollFunding, type FundingFigures } from "./queries";

/**
 * Payroll funding and advance tracker (T-903, F-170, D-375 to D-377): for one month (`?month`, `?q`, `?short`, `?page`),
 * what payroll needs per client (net pay, employer contributions and final settlements) against the advance balance and what the month's
 * invoices already received. The API adds everything up; this page only prints its numbers. It reads the cost sheet's roles. Export CSV (T-1160, D-540) downloads the month, search and shortage filter on screen, every client and not the page.
 */
export function FundingView() {
  const me = useCurrentUser();
  const item = findNavItem("cost-sheet", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open payroll funding.`} />;
  }
  return <Funding />;
}

function Figures({ figures, nextPromiseOn }: { figures: FundingFigures; nextPromiseOn?: string | null }) {
  return (
    <>
      <TableCell className="tabular text-right">
        {formatPaise(figures.requiredPaise)}
        {figures.settlementNetPaise > 0 && <p className="text-xs font-normal text-muted-foreground">Settlements {formatPaise(figures.settlementNetPaise)}</p>}
      </TableCell>
      <TableCell className="tabular hidden text-right md:table-cell">{formatPaise(figures.advanceBalancePaise)}</TableCell>
      <TableCell className="tabular hidden text-right md:table-cell">{formatPaise(figures.prefundedPaise)}</TableCell>
      <TableCell className={cn("tabular text-right font-medium", figures.shortagePaise > 0 && "text-destructive")}>
        {figures.shortagePaise > 0 ? formatPaise(figures.shortagePaise) : figures.surplusPaise > 0 ? `+${formatPaise(figures.surplusPaise)}` : formatPaise(0)}
        <p className="text-xs font-normal text-muted-foreground">{figures.shortagePaise > 0 ? "short" : figures.surplusPaise > 0 ? "surplus" : "covered"}</p>
      </TableCell>
      <TableCell className="tabular hidden text-right md:table-cell">
        {figures.expectedPaise > 0 ? formatPaise(figures.expectedPaise) : "—"}
        {nextPromiseOn && <p className="text-xs font-normal text-muted-foreground">next {formatBusinessDate(nextPromiseOn)}</p>}
      </TableCell>
      <TableCell className={cn("tabular text-right font-medium", figures.uncoveredPaise > 0 && "text-destructive")}>{formatPaise(figures.uncoveredPaise)}</TableCell>
      <TableCell className={cn("tabular hidden text-right sm:table-cell", figures.exposurePaise > 0 && "text-destructive")}>{formatPaise(figures.exposurePaise)}</TableCell>
    </>
  );
}

function Funding() {
  const { searchParams, page, setParams } = useListParams();
  const monthParam = searchParams.get("month") ?? "";
  const month = isMonth(monthParam) ? monthParam : currentMonthInIndia();
  const q = searchParams.get("q") ?? "";
  const shortOnly = searchParams.get("short") === "1";
  const { data, isPending, error, isFetching } = usePayrollFunding({ month, q: q || undefined, shortageOnly: shortOnly || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || shortOnly);
  const download = useDownloadPayrollFunding();
  const [promising, setPromising] = useState<{ id: string; name: string } | null>(null);

  return (
    <>
      <PageHeader
        title="Payroll funding"
        description="What the month's payroll needs per client against the advance each client holds with us and what its staffing invoices for this billing month have already paid. Shortage is what we must find; exposure is salary already paid out beyond that."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MonthSwitch month={month} onChange={(next) => setParams({ month: next === currentMonthInIndia() ? null : next, page: null })} />
          <Button
            variant="outline"
            disabled={!data || Boolean(error) || download.isPending}
            onClick={() => download.mutate({ month, q: q || undefined, shortageOnly: shortOnly || undefined }, { onError: (err) => toast.error(errorMessage(err)) })}
          >
            <Download /> {download.isPending ? "Preparing…" : "Export CSV"}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <StatCard label="Needed (net pay + employer + settlements)" value={data && formatPaise(data.totals.requiredPaise)} error={Boolean(error)} />
          <StatCard label="Funds (advance at month end + paid)" value={data && formatPaise(data.totals.fundsPaise)} error={Boolean(error)} />
          <StatCard label={data ? `Shortage · ${data.totals.shortClients} clients` : "Shortage"} value={data && formatPaise(data.totals.shortagePaise)} error={Boolean(error)} />
          <StatCard label="Still short after promises" value={data && formatPaise(data.totals.uncoveredPaise)} error={Boolean(error)} />
          <StatCard label="Exposure (paid out unfunded)" value={data && formatPaise(data.totals.exposurePaise)} error={Boolean(error)} />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="min-w-0 flex-1">
            <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client" label="Search payroll funding" />
          </div>
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={shortOnly} onChange={(event) => setParams({ short: event.target.checked ? "1" : null, page: null })} /> Only clients with a shortage
          </label>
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
            icon={Landmark}
            title={filtered ? "No client matches" : "No client has payroll or funds this month"}
            hint={filtered ? "Try another name or clear the shortage filter." : "Deploy employees to a client or record an advance to see its funding here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Client</TableHead>
                  <TableHead className="text-right text-overline uppercase" title="Net pay plus employer contributions of the month's payslips, plus the net of approved final settlements">Needed</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell" title="Balance on the client's advances as of the last day of the month">Advance at month end</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell" title="Cash paid plus advance applied to this work month's staffing invoice">Paid for month</TableHead>
                  <TableHead className="text-right text-overline uppercase" title="Needed above advance and received, per client">Shortage</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell" title="Promised funding due by the payout day and not yet past, up to the shortage">Expected</TableHead>
                  <TableHead className="text-right text-overline uppercase" title="Shortage no promise covers">Still short</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase sm:table-cell" title="Net pay already paid out above the funds">Exposure</TableHead>
                  <TableHead className="text-right text-overline uppercase">
                    <span className="sr-only">Promises</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.clientId}>
                    <TableCell className="whitespace-normal">
                      <p className="font-medium">
                        {row.clientName} <span className="font-mono text-xs text-muted-foreground">{clientCode(row.clientCode)}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {row.headcount === 0 ? "Nobody deployed" : `${row.headcount} deployed`}
                        <PeopleNotes {...row} />
                        {row.disbursedPaise > 0 && ` · ${formatPaise(row.disbursedPaise)} paid out`}
                      </p>
                    </TableCell>
                    <Figures figures={row} nextPromiseOn={row.nextPromiseOn} />
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" aria-label={`Funding promises for ${row.clientName}`} onClick={() => setPromising({ id: row.clientId, name: row.clientName })}>
                        Promises
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-medium">{shortOnly ? "All clients (not only those shown)" : `All ${data.total} clients`}</TableCell>
                  <Figures figures={data.totals} />
                  <TableCell />
                </TableRow>
              </TableFooter>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
            <p className="border-t px-4 py-3 text-xs text-muted-foreground">
              Salaries for this month are paid out on {formatBusinessDate(data.payoutOn)}; the Owner and Accounts get an alert {data.alertDays} days before it for each client still short. A client&apos;s promise due by the payout day, and not yet past, moves its shortage to Expected, up to the shortage; Still short is what no promise covers. Cancel a promise once the money has arrived, so it is not counted twice.
            </p>
            <p className="border-t px-4 py-3 text-xs text-muted-foreground">
              Shortage and surplus are worked out per client, so one client&apos;s surplus never covers another&apos;s shortage; the footer adds the rows. Advance at month end is the balance on the client&apos;s advances up to the last day of the month, so a later advance never changes an earlier month. Paid for month is the cash paid (GST included, TDS not) plus advance applied to the staffing invoice for this work month. Need is net pay plus employer contributions, plus the net of approved final settlements. It leaves out weekly pay, and TDS and
              employee PF withheld from staff, which the agency remits separately. The footer always covers every client, even with the shortage filter on.
            </p>
          </div>
        )}
      </div>
      {data && <FundingPromisesDialog client={promising} month={month} payoutOn={data.payoutOn} onClose={() => setPromising(null)} />}
    </>
  );
}
