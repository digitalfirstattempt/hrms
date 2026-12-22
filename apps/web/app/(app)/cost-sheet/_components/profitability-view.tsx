"use client";

import { COST_SHEET_EXPORT_FORMATS, COST_SHEET_EXPORT_LABEL, DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem, isMonth } from "@fa/shared";
import { Download, Lock, Scale } from "lucide-react";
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
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { PeopleNotes } from "./cost-notes";
import { useDownloadPayrollProfitability, usePayrollProfitability, type ProfitabilityFigures } from "./queries";

/**
 * Client-wise payroll profitability (T-905, F-172, D-345 to D-347): for one month (`?month`, `?q`, `?page`), what each
 * client was invoiced against what payroll cost for the people deployed there. The API adds everything up; this page
 * only prints its numbers. It reads the cost sheet's roles. Export CSV and Export Excel download the month for the
 * search and grouping on screen, every client and the same totals (T-1034, D-490).
 */
export function ProfitabilityView() {
  const me = useCurrentUser();
  const item = findNavItem("cost-sheet", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open payroll profitability.`} />;
  }
  return <Profitability />;
}

/** `64.29%` from integer basis points, by integer maths; a dash when there is no revenue. */
function percent(basisPoints: number | null): string {
  if (basisPoints === null) return "—";
  const abs = Math.abs(basisPoints);
  return `${basisPoints < 0 ? "-" : ""}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}%`;
}

const lossClass = (paise: number) => (paise < 0 ? "text-destructive" : undefined);

function Figures({ figures }: { figures: ProfitabilityFigures }) {
  return (
    <>
      <TableCell className="tabular text-right">
        {formatPaise(figures.revenuePaise)}
        {figures.noteAdjustmentPaise !== 0 && (
          <p className="text-xs font-normal text-muted-foreground">Notes {formatPaise(figures.noteAdjustmentPaise)}</p>
        )}
      </TableCell>
      <TableCell className="tabular hidden text-right md:table-cell">{formatPaise(figures.expectedFeePaise)}</TableCell>
      <TableCell className="tabular hidden text-right md:table-cell">{formatPaise(figures.payrollCostPaise)}</TableCell>
      <TableCell className="tabular hidden text-right md:table-cell">{formatPaise(figures.employerCostPaise)}</TableCell>
      <TableCell className="tabular hidden text-right md:table-cell">{formatPaise(figures.settlementPaise)}</TableCell>
      <TableCell className="tabular hidden text-right md:table-cell">
        {formatPaise(figures.extrasCostPaise)}
        {figures.extrasMarkupPaise !== 0 && <p className="text-xs font-normal text-muted-foreground">Markup {formatPaise(figures.extrasMarkupPaise)}</p>}
      </TableCell>
      <TableCell className={cn("tabular text-right font-medium", lossClass(figures.feeMarginPaise))}>
        {formatPaise(figures.feeMarginPaise)}
        <p className="text-xs font-normal text-muted-foreground">{percent(figures.marginBasisPoints)}</p>
      </TableCell>
      <TableCell className="tabular hidden text-right sm:table-cell">{formatPaise(figures.outstandingPaise)}</TableCell>
    </>
  );
}

function Profitability() {
  const { searchParams, page, setParams } = useListParams();
  const monthParam = searchParams.get("month") ?? "";
  const month = isMonth(monthParam) ? monthParam : currentMonthInIndia();
  const q = searchParams.get("q") ?? "";
  const bySite = searchParams.get("bySite") === "1";
  const { data, isPending, error, isFetching } = usePayrollProfitability({ month, q: q || undefined, bySite: bySite || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const download = useDownloadPayrollProfitability();

  return (
    <>
      <PageHeader
        title="Payroll profitability"
        description="What each client was billed for the month on staffing invoices against what payroll cost for the work of that month. Payroll is often invoiced the month after, so compare two months."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MonthSwitch month={month} onChange={(next) => setParams({ month: next === currentMonthInIndia() ? null : next, page: null })} />
          <div className="flex flex-wrap gap-2">
            <div className="flex rounded-lg border" role="group" aria-label="Group rows by">
              <Button variant={bySite ? "ghost" : "secondary"} aria-pressed={!bySite} onClick={() => setParams({ bySite: null, page: null })}>
                By client
              </Button>
              <Button variant={bySite ? "secondary" : "ghost"} aria-pressed={bySite} onClick={() => setParams({ bySite: "1", page: null })}>
                By site
              </Button>
            </div>
            {COST_SHEET_EXPORT_FORMATS.map((format) => (
              <Button
                key={format}
                variant="outline"
                disabled={!data || Boolean(error) || download.isPending}
                onClick={() => download.mutate({ month, q: q || undefined, bySite: bySite || undefined, format }, { onError: (err) => toast.error(errorMessage(err)) })}
              >
                <Download /> {download.isPending && download.variables?.format === format ? "Preparing…" : `Export ${COST_SHEET_EXPORT_LABEL[format]}`}
              </Button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Revenue by billing month" value={data && formatPaise(data.totals.revenuePaise)} error={Boolean(error)} />
          <StatCard
            label="Total cost"
            value={data && formatPaise(data.totals.totalCostPaise)}
            error={Boolean(error)}
          />
          <StatCard
            label="Fee margin"
            value={data && `${formatPaise(data.totals.feeMarginPaise)} · ${percent(data.totals.marginBasisPoints)}`}
            error={Boolean(error)}
          />
          <StatCard label="Outstanding by billing month" value={data && formatPaise(data.totals.outstandingPaise)} error={Boolean(error)} />
        </div>
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client" label="Search payroll profitability" />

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
            icon={Scale}
            title={q ? "No client matches this search" : "No client was billed or deployed this month"}
            hint={q ? "Try another name." : "Invoice a client or deploy employees to one to see its profitability here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">{bySite ? "Client and site" : "Client"}</TableHead>
                  <TableHead className="text-right text-overline uppercase" title="Staffing invoices for this billing month, before GST, less approved write-offs, plus debit notes and less credit notes">Revenue by billing month</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell" title="The fee the terms in force on the month promised, as priced on the staffing invoice (service fee, committed head count and minimum top-up)">Expected fee</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell">Payroll</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell">Employer</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell" title="Approved final settlements of people who left this client">Settlements</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell" title="What the overtime, incentives and reimbursements billed this month cost; their billed amount is in revenue, their markup is margin">Extras</TableHead>
                  <TableHead className="text-right text-overline uppercase">Fee margin</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase sm:table-cell" title="Still owed today on the staffing invoices for this billing month">Outstanding by billing month</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={`${row.clientId}|${row.site ?? ""}`}>
                    <TableCell className="whitespace-normal">
                      <p className="font-medium">
                        {row.clientName} <span className="font-mono text-xs text-muted-foreground">{clientCode(row.clientCode)}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {bySite
                          ? `${row.site === "" ? "Not site-specific (minimum, adjustments, retainer)" : row.site} · ${row.headcount === 0 ? "nobody deployed" : `${row.headcount} deployed`}`
                          : row.headcount === 0
                            ? "Nobody deployed"
                            : `${row.headcount} deployed · ${row.sites}`}
                        <PeopleNotes {...row} />
                      </p>
                    </TableCell>
                    <Figures figures={row} />
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-medium">{bySite ? `All ${data.total} client sites` : `All ${data.total} clients`}</TableCell>
                  <Figures figures={data.totals} />
                </TableRow>
              </TableFooter>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
            <p className="border-t px-4 py-3 text-xs text-muted-foreground">
              Revenue is the issued staffing invoices for the billing month (placement invoices are not counted) before GST, plus debit notes less credit notes, less approved write-offs; expected fee is what the fee terms in force on the month promised on the invoice; outstanding is what is still owed today on those invoices. Payroll is salary, benefits and adjustments; employer is the
              statutory share; settlements are the approved final settlements of people who left; weekly pay is not a cost here, and the cost sheet says how much it is; extras are the cost of overtime, incentives and reimbursements billed on those invoices (their billed amount is in revenue, so only the markup adds margin). By site, revenue follows the site on the invoice, or the sites on the lines of an invoice for every site; a minimum top-up or adjustment with no site is its own row, and invoice-level amounts (outstanding, write-offs, notes, expected fee) are shared by each site&apos;s part of the subtotal, so the sites add up to the client.
            </p>
          </div>
        )}
      </div>
    </>
  );
}
