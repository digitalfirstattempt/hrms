"use client";

import { COST_SHEET_EXPORT_FORMATS, COST_SHEET_EXPORT_LABEL, DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem, isMonth } from "@fa/shared";
import { Banknote, Download, Lock } from "lucide-react";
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
import { currentMonthInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { errorMessage } from "@/lib/api/errors";
import { PeopleNotes, leftOutNotes } from "./cost-notes";
import { useCostSheet, useDownloadCostSheet, type CostSheetFigures } from "./queries";

/**
 * Monthly payroll cost sheet (T-899, F-166, D-315 to D-317): what payroll cost for the people deployed at each client
 * site in one month (`?month`, `?q`, `?page`). The API adds everything up; this page only prints its numbers. Staff
 * placed at two clients in a month are split between them by working days (T-1003, D-1111). Final settlements have their own column, and the
 * note under the table says what the total leaves out (D-22508b). Export CSV and Export Excel
 * download the month for the search on screen, every row and the same totals (T-983, D-450).
 */
export function CostSheetView() {
  const me = useCurrentUser();
  const item = findNavItem("cost-sheet", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}.`} />;
  }
  return <CostSheet description={item.purpose} />;
}

function Figures({ figures }: { figures: CostSheetFigures }) {
  return (
    <>
      <TableCell className="tabular text-right">{formatPaise(figures.grossPaise)}</TableCell>
      <TableCell className="tabular hidden text-right md:table-cell">{formatPaise(figures.benefitsPaise)}</TableCell>
      <TableCell className="tabular hidden text-right md:table-cell">{formatPaise(figures.adjustmentsPaise)}</TableCell>
      <TableCell className="tabular hidden text-right sm:table-cell">{formatPaise(figures.employerContributionsPaise)}</TableCell>
      <TableCell className="tabular hidden text-right sm:table-cell">{formatPaise(figures.settlementPaise)}</TableCell>
      <TableCell className="tabular text-right font-medium">{formatPaise(figures.totalCostPaise)}</TableCell>
    </>
  );
}

function CostSheet({ description }: { description: string }) {
  const { searchParams, page, setParams } = useListParams();
  const monthParam = searchParams.get("month") ?? "";
  const month = isMonth(monthParam) ? monthParam : currentMonthInIndia();
  const q = searchParams.get("q") ?? "";
  const { data, isPending, error, isFetching } = useCostSheet({ month, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const download = useDownloadCostSheet();

  return (
    <>
      <PageHeader title="Payroll cost sheet" description={description} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MonthSwitch month={month} onChange={(next) => setParams({ month: next === currentMonthInIndia() ? null : next, page: null })} />
          <div className="flex flex-wrap gap-2">
            {COST_SHEET_EXPORT_FORMATS.map((format) => (
              <Button
                key={format}
                variant="outline"
                disabled={!data || Boolean(error) || download.isPending}
                onClick={() => download.mutate({ month, q: q || undefined, format }, { onError: (err) => toast.error(errorMessage(err)) })}
              >
                <Download /> {download.isPending && download.variables?.format === format ? "Preparing…" : `Export ${COST_SHEET_EXPORT_LABEL[format]}`}
              </Button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <StatCard label="Total cost" value={data && formatPaise(data.totals.totalCostPaise)} error={Boolean(error)} />
          <StatCard label="Salary" value={data && formatPaise(data.totals.grossPaise)} error={Boolean(error)} />
          <StatCard label="Employer contributions" value={data && formatPaise(data.totals.employerContributionsPaise)} error={Boolean(error)} />
          <StatCard label="Final settlements" value={data && formatPaise(data.totals.settlementPaise)} error={Boolean(error)} />
          <StatCard label="People paid" value={data && `${data.totals.headcount - data.totals.unpaidCount} of ${data.totals.headcount}`} error={Boolean(error)} />
        </div>
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client or site" label="Search the cost sheet" />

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
            title={q ? "No client or site matches this search" : "Nobody is deployed this month"}
            hint={q ? "Try another name." : "Deploy employees to a client from their profile to see their cost here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Client and site</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase lg:table-cell">People</TableHead>
                  <TableHead className="text-right text-overline uppercase">Salary</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell">Benefits</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell">Adjustments</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase sm:table-cell">Employer</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase sm:table-cell" title="Approved final settlements of people who left this site, less unpaid leave and notice not served">Settlements</TableHead>
                  <TableHead className="text-right text-overline uppercase">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={`${row.clientId}-${row.site}`}>
                    <TableCell className="whitespace-normal">
                      <p className="font-medium">
                        {row.clientName} <span className="font-mono text-xs text-muted-foreground">{clientCode(row.clientCode)}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {row.site}
                        <PeopleNotes {...row} />
                      </p>
                    </TableCell>
                    <TableCell className="tabular hidden text-right text-xs text-muted-foreground lg:table-cell">
                      {row.headcount}
                      <p>{row.approvedTimesheets} approved sheets</p>
                    </TableCell>
                    <Figures figures={row} />
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-medium">All {data.total} client sites</TableCell>
                  <TableCell className="tabular hidden text-right lg:table-cell">{data.totals.headcount}</TableCell>
                  <Figures figures={data.totals} />
                </TableRow>
              </TableFooter>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
            <p className="border-t px-4 py-3 text-xs text-muted-foreground">
              A payslip is split by the working days on each deployment. A final settlement is charged to the site the person left. Someone who moved between sites counts at each of them and once in the total.{" "}
              {leftOutNotes(data).join(" ")}
            </p>
          </div>
        )}
      </div>
    </>
  );
}
