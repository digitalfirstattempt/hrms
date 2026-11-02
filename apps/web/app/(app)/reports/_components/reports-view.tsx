"use client";

import {
  DEFAULT_PAGE_SIZE,
  REPORT_EXPORT_MAX_ROWS,
  REPORT_LABEL,
  REPORT_NOTE,
  REPORT_PURPOSE,
  REPORT_SEARCH_HINT,
  RECRUITER_COMPARE_LABEL,
  WORKLOAD_TAB_LABEL,
  BUILDER_TAB_LABEL,
  REPORT_STATUS_FILTER,
  ROLE_LABEL,
  canAccess,
  canOpenReport,
  SCHEDULES_TAB_LABEL,
  canManageSchedules,
  canUseReportBuilder,
  findNavItem,
  reportsForRole,
} from "@fa/shared";
import { BarChart3, Download, Lock } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api/errors";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { exportFileName, formatCell, isNumeric } from "./format";
import { useExportReport, useReport } from "./queries";
import { RecruiterComparisonTab } from "./recruiter-comparison";
import { RecruiterWorkloadTab } from "./recruiter-workload";
import { ReportBuilder } from "./report-builder";
import { SchedulesTab } from "./schedules-tab";
import { TeamReportButton } from "./team-report-dialog";

const ALL = "all";
/** The `?report=` value of the Compare tab, which is not a report kind: it puts recruiters side by side (T-772). */
const COMPARE = "compare";
/** The `?report=` value of the Workload tab (T-844): open jobs and live candidates per recruiter, not a report kind. */
const WORKLOAD = "workload";
/** The `?report=` value of the Custom report tab (T-797), which builds a report from a dataset, not one of the kinds. */
const CUSTOM = "custom";
/** The `?report=` value of the Schedules tab (T-811): saved emails of a report, not a report kind. */
const SCHEDULES = "schedules";

/**
 * Reports (T-602, D-046): the standard performance reports over a date range, with search, a status
 * filter where the report has one, and a CSV export of exactly what is filtered. The report, window
 * and filters live in the URL. The API counts every number and applies each role's data scope. The Compare tab (T-772)
 * sits after the report tabs for the roles that open the Recruiter report.
 */
export function ReportsView() {
  const me = useCurrentUser();
  const item = findNavItem("reports", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return (
      <EmptyState
        icon={Lock}
        title="No access"
        hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`}
      />
    );
  }
  return <ReportsBody title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function ReportsBody({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const { searchParams, page, setParams } = useListParams();

  const kinds = reportsForRole(me.role);
  const kind =
    kinds.find((k) => k === searchParams.get("report")) ?? kinds[0] ?? null;
  const mayCompare = canOpenReport(me.role, "RECRUITER");
  const comparing = mayCompare && searchParams.get("report") === COMPARE;
  const workloading = mayCompare && searchParams.get("report") === WORKLOAD;
  const mayBuild = canUseReportBuilder(me.role);
  const building = mayBuild && searchParams.get("report") === CUSTOM;
  const maySchedule = canManageSchedules(me.role);
  const scheduling = maySchedule && searchParams.get("report") === SCHEDULES;
  const notAReport = comparing || workloading || building || scheduling;
  const q = searchParams.get("q") ?? "";
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const statusFilter = kind ? REPORT_STATUS_FILTER[kind] : null;
  const status = statusFilter?.values.find(
    (s) => s === searchParams.get("status"),
  );

  const { data, isPending, isPlaceholderData, error, isFetching } = useReport(
    notAReport ? null : kind,
    {
      q: q || undefined,
      from: from || undefined,
      to: to || undefined,
      status,
      page,
      pageSize: DEFAULT_PAGE_SIZE,
    },
  );
  const exportReport = useExportReport();

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  /** Exports the report as it is on screen: same window, search and status, every row. */
  const onExport = () => {
    if (!kind || !data || isPlaceholderData || exportReport.isPending) return;
    exportReport.mutate(
      {
        kind,
        params: { q: q || undefined, from: data.from, to: data.to, status },
      },
      {
        onSuccess: (blob) => {
          saveBlob(blob, exportFileName(data.title, data.from, data.to));
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  if (kind === null) {
    return (
      <>
        <PageHeader title={title} description={purpose} />
        <EmptyState
          icon={BarChart3}
          title="No reports for your role yet"
          hint="Recruitment reports are for Owners, Managers and Team Leads. Finance reports are for Owners, Managers and Accounts."
        />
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
          <>
            {scheduling ? null : <TeamReportButton />}
            {notAReport ? null : (
              <Button
                variant="outline"
                onClick={onExport}
                disabled={
                  !data ||
                  isPlaceholderData ||
                  data.total === 0 ||
                  tooMany ||
                  exportReport.isPending
                }
              >
                <Download />{" "}
                {exportReport.isPending ? "Exporting…" : "Export CSV"}
              </Button>
            )}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Tabs
            value={
              scheduling
                ? SCHEDULES
                : building
                  ? CUSTOM
                  : comparing
                    ? COMPARE
                    : workloading
                      ? WORKLOAD
                      : kind
            }
            onValueChange={(v) =>
              setParams({
                report: v,
                q: null,
                status: null,
                page: null,
                dataset: null,
                cols: null,
                filter: null,
              })
            }
          >
            <TabsList>
              {kinds.map((k) => (
                <TabsTrigger key={k} value={k}>
                  {REPORT_LABEL[k]}
                </TabsTrigger>
              ))}
              {mayCompare && (
                <TabsTrigger value={COMPARE}>
                  {RECRUITER_COMPARE_LABEL}
                </TabsTrigger>
              )}
              {mayCompare && (
                <TabsTrigger value={WORKLOAD}>{WORKLOAD_TAB_LABEL}</TabsTrigger>
              )}
              {mayBuild && (
                <TabsTrigger value={CUSTOM}>{BUILDER_TAB_LABEL}</TabsTrigger>
              )}
              {maySchedule && (
                <TabsTrigger value={SCHEDULES}>
                  {SCHEDULES_TAB_LABEL}
                </TabsTrigger>
              )}
            </TabsList>
          </Tabs>
        </div>
        {scheduling ? (
          <SchedulesTab />
        ) : building ? (
          <ReportBuilder />
        ) : workloading ? (
          <>
            <p className="text-sm text-muted-foreground">
              See who has room for another job: each recruiter&rsquo;s open jobs
              against their capacity and the candidates they are working now.
            </p>
            <RecruiterWorkloadTab />
          </>
        ) : comparing ? (
          <>
            <p className="text-sm text-muted-foreground">
              Put two to five recruiters side by side for a month: submissions,
              interviews, selections, joinings and how far each is toward the
              targets set for that month.
            </p>
            <RecruiterComparisonTab />
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {REPORT_PURPOSE[kind]}
            </p>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <SearchBox
                key={kind}
                value={q}
                onSearch={(value) => setParams({ q: value, page: null })}
                placeholder={REPORT_SEARCH_HINT[kind]}
                label="Search report"
              />
              {statusFilter && (
                <Select
                  value={status ?? ALL}
                  onValueChange={(v) =>
                    setParams({ status: v === ALL ? null : v, page: null })
                  }
                >
                  <SelectTrigger
                    className="w-full sm:w-40"
                    aria-label={`Filter by ${statusFilter.noun}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>
                      {statusFilter.noun === "category"
                        ? "All categories"
                        : "All statuses"}
                    </SelectItem>
                    {statusFilter.values.map((s) => (
                      <SelectItem key={s} value={s}>
                        {statusFilter.label[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <DateRangeFilter
                label="Period"
                fromLabel="From date"
                toLabel="To date"
                from={from || data?.from || ""}
                to={to || data?.to || ""}
                onFrom={(value) => setParams({ from: value, page: null })}
                onTo={(value) => setParams({ to: value, page: null })}
              />
            </div>

            {error ? (
              <ErrorNote>{errorMessage(error)}</ErrorNote>
            ) : isPending ? (
              <div className="grid gap-2 rounded-xl border bg-card p-4">
                {[0, 1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-10" />
                ))}
              </div>
            ) : data.items.length === 0 ? (
              <EmptyState
                icon={BarChart3}
                title={
                  filtered
                    ? "Nothing matches these filters"
                    : "Nothing to report yet"
                }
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
                        <TableHead
                          key={column.key}
                          className={cn(
                            "text-overline uppercase",
                            isNumeric(column.format) && "text-right",
                          )}
                        >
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
                              i === 0
                                ? "min-w-40 font-medium whitespace-normal"
                                : "whitespace-nowrap",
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
                        <TableCell
                          key={column.key}
                          className={cn(
                            "font-semibold whitespace-nowrap",
                            isNumeric(column.format) && "text-right tabular",
                          )}
                        >
                          {i === 0
                            ? String(data.totals[0])
                            : data.totals[i] === null
                              ? ""
                              : formatCell(column.format, data.totals[i])}
                        </TableCell>
                      ))}
                    </TableRow>
                  </TableFooter>
                </Table>
                <div className="border-t px-4 py-3">
                  <Pager
                    page={data.page}
                    pageSize={data.pageSize}
                    total={data.total}
                    onPage={(p) =>
                      setParams({ page: p > 1 ? String(p) : null })
                    }
                  />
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
          </>
        )}
      </div>
    </>
  );
}
