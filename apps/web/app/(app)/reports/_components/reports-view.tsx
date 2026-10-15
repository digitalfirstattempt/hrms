"use client";

import {
  DEFAULT_PAGE_SIZE,
  REPORT_EXPORT_MAX_ROWS,
  REPORT_LABEL,
  REPORT_NOTE,
  REPORT_PURPOSE,
  REPORT_SEARCH_HINT,
  REPORT_STATUS_FILTER,
  ROLE_LABEL,
  canAccess,
  findNavItem,
  reportsForRole,
} from "@fa/shared";
import { BarChart3, Download, Lock, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api/errors";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { exportFileName, formatCell, isNumeric } from "./format";
import { useExportReport, useReport } from "./queries";

const ALL = "all";

/**
 * Reports (T-602, D-046): the standard performance reports over a date range, with search, a status
 * filter where the report has one, and a CSV export of exactly what is filtered. The report, window
 * and filters live in the URL. The API counts every number and applies each role's data scope.
 */
export function ReportsView() {
  const me = useCurrentUser();
  const item = findNavItem("reports", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <ReportsBody title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function ReportsBody({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const kinds = reportsForRole(me.role);
  const kind = kinds.find((k) => k === searchParams.get("report")) ?? kinds[0] ?? null;
  const q = searchParams.get("q") ?? "";
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const statusFilter = kind ? REPORT_STATUS_FILTER[kind] : null;
  const status = statusFilter?.values.find((s) => s === searchParams.get("status"));
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  const { data, isPending, error, isFetching } = useReport(kind, {
    q: q || undefined,
    from: from || undefined,
    to: to || undefined,
    status,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const exportReport = useExportReport();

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

  /** Exports the report as it is on screen: same window, search and status, every row. */
  const onExport = () => {
    if (!kind || !data) return;
    exportReport.mutate(
      { kind, params: { q: q || undefined, from: data.from, to: data.to, status } },
      {
        onSuccess: (blob) => {
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = exportFileName(data.title, data.from, data.to);
          link.click();
          URL.revokeObjectURL(url);
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  if (kind === null) {
    return (
      <>
        <PageHeader title={title} description={purpose} />
        <EmptyState icon={BarChart3} title="No reports for your role yet" hint="Recruitment reports are for Owners, Managers and Team Leads. Finance reports are for Owners, Managers and Accounts." />
      </>
    );
  }

  const tooMany = data !== undefined && data.total > REPORT_EXPORT_MAX_ROWS;
  const filtered = Boolean(q || status);

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          <Button variant="outline" onClick={onExport} disabled={!data || data.total === 0 || tooMany || exportReport.isPending}>
            <Download /> {exportReport.isPending ? "Exporting…" : "Export CSV"}
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Tabs value={kind} onValueChange={(v) => setParams({ report: v, q: null, status: null, page: null })}>
            <TabsList>
              {kinds.map((k) => (
                <TabsTrigger key={k} value={k}>
                  {REPORT_LABEL[k]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
        <p className="text-sm text-muted-foreground">{REPORT_PURPOSE[kind]}</p>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input key={`${kind}-${q}`} name="q" defaultValue={q} placeholder={REPORT_SEARCH_HINT[kind]} aria-label="Search report" className="pl-8" />
          </form>
          {statusFilter && (
            <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-40" aria-label={`Filter by ${statusFilter.noun}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{statusFilter.noun === "category" ? "All categories" : "All statuses"}</SelectItem>
                {statusFilter.values.map((s) => (
                  <SelectItem key={s} value={s}>
                    {statusFilter.label[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <div className="flex items-center gap-2">
            <Input
              type="date"
              value={from || data?.from || ""}
              max={to || data?.to || undefined}
              onChange={(event) => setParams({ from: event.target.value, page: null })}
              aria-label="From date"
              className="w-full sm:w-40"
            />
            <span className="text-sm text-muted-foreground">to</span>
            <Input
              type="date"
              value={to || data?.to || ""}
              min={from || data?.from || undefined}
              onChange={(event) => setParams({ to: event.target.value, page: null })}
              aria-label="To date"
              className="w-full sm:w-40"
            />
          </div>
        </div>

        {error ? (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(error)}
          </p>
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={BarChart3}
            title={filtered ? "Nothing matches these filters" : "Nothing to report yet"}
            hint={
              filtered
                ? `Try another search${statusFilter ? ` or ${statusFilter.noun}` : ""}.`
                : "Rows appear here once there are people, clients, jobs, vendors, invoices or expenses in your data for these dates."
            }
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  {data.columns.map((column) => (
                    <TableHead key={column.key} className={cn("text-overline uppercase", isNumeric(column.format) && "text-right")}>
                      {column.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.id}>
                    {data.columns.map((column, i) => (
                      <TableCell
                        key={column.key}
                        className={cn(
                          i === 0 ? "min-w-40 font-medium whitespace-normal" : "whitespace-nowrap",
                          column.format === "CODE" && "font-mono text-xs",
                          isNumeric(column.format) && "text-right tabular",
                        )}
                      >
                        {formatCell(column.format, row.cells[i])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  {data.columns.map((column, i) => (
                    <TableCell key={column.key} className={cn("font-semibold whitespace-nowrap", isNumeric(column.format) && "text-right tabular")}>
                      {i === 0 ? String(data.totals[0]) : data.totals[i] === null ? "" : formatCell(column.format, data.totals[i])}
                    </TableCell>
                  ))}
                </TableRow>
              </TableFooter>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
        <div className="grid gap-1 text-xs text-muted-foreground">
          <p>{REPORT_NOTE[kind]}</p>
          <p className={cn(tooMany && "text-danger")}>
            {tooMany
              ? `This report has ${data.total} rows. An export holds at most ${REPORT_EXPORT_MAX_ROWS}: search or pick a ${statusFilter?.noun ?? "status"} to narrow it.`
              : `The CSV holds every matching row, up to ${REPORT_EXPORT_MAX_ROWS}, with the same numbers as the screen.`}
          </p>
        </div>
      </div>
    </>
  );
}
