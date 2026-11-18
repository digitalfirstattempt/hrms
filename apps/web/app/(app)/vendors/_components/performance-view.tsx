"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, VENDOR_STATUS_LABEL, VENDOR_STATUSES, canAccess, canOverrideVendorVisibility, canWriteVendors, findNavItem, isOwner } from "@fa/shared";
import { ArrowDown, ArrowUp, ArrowUpDown, Lock, TrendingUp } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { vendorCode } from "@/lib/codes";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import {
  DEFAULT_PERFORMANCE_SORT,
  formatDays,
  formatPercent,
  nextPerformanceSort,
  parsePerformanceSort,
  recruiterFilter,
  UNMAPPED_RECRUITER,
  type PerformanceSort,
  type PerformanceSortKey,
} from "./format";
import { useManagerOptions, useVendorPerformance, useVendorRecruiterOptions } from "./queries";
import { VendorStatusBadge } from "./vendor-status-badge";
import { VisibilityRankingSheet } from "./visibility-ranking-sheet";
import { VendorsViewSwitch } from "./view-switch";

const ALL = "all";

/** The metric definitions, the same sentences as D-049, so a number on the page is never a guess. */
/** Shown with the two job columns only (T-1694). */
const JOB_DEFINITIONS = [
  ["Jobs shared", "Requirements you can see that are shared with the vendor, the same list as the vendor's Assigned requirements."],
  ["Accepted", "Of the jobs shared, those the vendor marked Accepted in its portal."],
] as const;

const DEFINITIONS = [
  ["Supplied", "Candidates the vendor sent that are not archived."],
  ["Submitted", "Supplied candidates put forward for at least one requirement."],
  ["Shortlisted", "Submitted candidates that reached Interview scheduled or later, even if they dropped out afterwards."],
  ["Selected", "Submitted candidates that reached Selected or Joined, even if they dropped out afterwards."],
  ["Placed", "Submitted candidates who joined (stage Joined)."],
  ["Success rate", "Placed divided by supplied."],
  ["Time to submit", "Average days from a candidate being supplied to their first submission."],
  ["Recruiter", "The recruiter the vendor is mapped to today. Every number is the vendor's, whichever recruiter handled it."],
] as const;

/**
 * Vendor performance (T-703): one read-only row per vendor with the candidates it supplied,
 * shortlisted and placed, its success rate and the average time to submit. Same roles and scope as
 * the vendors list (the API enforces them). T-707 adds a sort by the name or a number, a supply
 * window and a totals row over every matching vendor, all counted and sorted by the API. Search,
 * status, manager (Owner only), sort, dates and page live in the URL.
 */
export function PerformanceView() {
  const me = useCurrentUser();
  const item = findNavItem("vendors", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <PerformanceTable />;
}

/** The body, rendered only for roles that may open Vendors, so a refused role never calls the API. */
function PerformanceTable() {
  const me = useCurrentUser();
  const meIsOwner = isOwner(me.role);
  // Owner and Managers share jobs (the sheet's Assigned requirements) and map recruiters; Accounts sees no requirements.
  const canWrite = canWriteVendors(me.role);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = VENDOR_STATUSES.find((s) => s === searchParams.get("status"));
  const ownerId = meIsOwner ? (searchParams.get("manager") ?? undefined) : undefined;
  // The recruiter filter (T-2047) is offered to the roles that map vendors, as on the vendor list (D-2010).
  // "Unmapped" (T-2081) sends `unmapped: true`; any other value is a recruiter's id.
  const recruiterParam = canWrite ? (searchParams.get("recruiter") ?? undefined) : undefined;
  const { recruiterId, unmapped } = recruiterFilter(recruiterParam ?? null);
  const sort = parsePerformanceSort(searchParams.get("sort"));
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";

  const managers = useManagerOptions(meIsOwner);
  const recruiters = useVendorRecruiterOptions(canWrite);
  const { data, isPending, error, isFetching } = useVendorPerformance({
    q: q || undefined,
    status,
    ownerId,
    recruiterId,
    unmapped,
    sort,
    from: from || undefined,
    to: to || undefined,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  /** A header click re-sorts on the server and returns to page 1; the default sort leaves the URL clean. */
  const onSort = (key: PerformanceSortKey) => {
    const next = nextPerformanceSort(sort, key);
    setParams({ sort: next === DEFAULT_PERFORMANCE_SORT ? null : next, page: null });
  };

  const filtered = Boolean(q || status || ownerId || recruiterParam);

  return (
    <>
      <PageHeader
        title="Vendor performance"
        description="How many candidates each partner agency supplied, how many were shortlisted, selected and placed, how fast they were put forward, and which recruiter it is mapped to."
        actions={
          <>
            {canOverrideVendorVisibility(me.role) && <VisibilityRankingSheet />}
            <VendorsViewSwitch current="performance" />
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search agency, contact, city or code" label="Search vendors" className="sm:min-w-56" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {VENDOR_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {VENDOR_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {meIsOwner && (
            <Select value={ownerId ?? ALL} onValueChange={(v) => setParams({ manager: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-48" aria-label="Filter by manager">
                <SelectValue placeholder="All managers" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All managers</SelectItem>
                <SelectItem value={me.id}>Me ({ROLE_LABEL[me.role]})</SelectItem>
                {managers.data?.items.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {canWrite && (
            <Select value={recruiterParam ?? ALL} onValueChange={(v) => setParams({ recruiter: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-48" aria-label="Filter by recruiter">
                <SelectValue placeholder="All recruiters" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All recruiters</SelectItem>
                <SelectItem value={UNMAPPED_RECRUITER}>Unmapped</SelectItem>
                {recruiterId && !recruiters.data?.items.some((o) => o.recruiter.id === recruiterId) && <SelectItem value={recruiterId}>Selected recruiter</SelectItem>}
                {recruiters.data?.items.map((o) => (
                  <SelectItem key={o.recruiter.id} value={o.recruiter.id}>
                    {o.recruiter.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <DateRangeFilter label="Supplied" fromLabel="Supplied from" toLabel="Supplied to" from={from} to={to} onFrom={(value) => setParams({ from: value, page: null })} onTo={(value) => setParams({ to: value, page: null })} />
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
            icon={TrendingUp}
            title={filtered ? "No vendors match these filters" : "No vendors yet"}
            hint={filtered ? "Try another status, manager, recruiter or search." : "Performance shows here once the Owner or a manager adds a vendor."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <SortHead label="Vendor" column="name" sort={sort} onSort={onSort} />
                  <TableHead className="text-overline uppercase">Manager</TableHead>
                  <TableHead className="text-overline uppercase">Recruiter</TableHead>
                  {canWrite && <TableHead className="text-overline text-right uppercase">Jobs shared</TableHead>}
                  {canWrite && <TableHead className="text-overline text-right uppercase">Accepted</TableHead>}
                  <SortHead label="Supplied" column="supplied" sort={sort} onSort={onSort} numeric />
                  <TableHead className="text-overline text-right uppercase">Submitted</TableHead>
                  <TableHead className="text-overline text-right uppercase">Shortlisted</TableHead>
                  <TableHead className="text-overline text-right uppercase">Selected</TableHead>
                  <SortHead label="Placed" column="placed" sort={sort} onSort={onSort} numeric />
                  <SortHead label="Success rate" column="successPercent" sort={sort} onSort={onSort} numeric />
                  <TableHead className="text-overline text-right uppercase">Time to submit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <span className="block font-medium">{row.name}</span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span className="font-mono text-xs text-muted-foreground">{vendorCode(row.code)}</span>
                        <VendorStatusBadge status={row.status} />
                      </span>
                    </TableCell>
                    <TableCell>{row.owner.id === me.id ? `${row.owner.name} (you)` : row.owner.name}</TableCell>
                    <TableCell className={cn(!row.recruiter && "text-muted-foreground")}>{row.recruiter?.name ?? "Not mapped"}</TableCell>
                    {canWrite && <TableCell className="tabular text-right">{row.jobsShared}</TableCell>}
                    {canWrite && <TableCell className="tabular text-right">{row.jobsAccepted}</TableCell>}
                    <TableCell className="tabular text-right">{row.supplied}</TableCell>
                    <TableCell className="tabular text-right">{row.submitted}</TableCell>
                    <TableCell className="tabular text-right">{row.shortlisted}</TableCell>
                    <TableCell className="tabular text-right">{row.selected}</TableCell>
                    <TableCell className="tabular text-right">{row.placed}</TableCell>
                    <TableCell className="tabular text-right">{formatPercent(row.successPercent)}</TableCell>
                    <TableCell className="tabular text-right">{formatDays(row.averageDaysToSubmit)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>
                    <span className="block font-semibold">Total</span>
                    <span className="text-xs text-muted-foreground">
                      {data.total} {data.total === 1 ? "vendor" : "vendors"}, every page
                    </span>
                  </TableCell>
                  <TableCell />
                  <TableCell />
                  {canWrite && <TableCell className="tabular text-right font-semibold">{data.totals.jobsShared}</TableCell>}
                  {canWrite && <TableCell className="tabular text-right font-semibold">{data.totals.jobsAccepted}</TableCell>}
                  <TableCell className="tabular text-right font-semibold">{data.totals.supplied}</TableCell>
                  <TableCell className="tabular text-right font-semibold">{data.totals.submitted}</TableCell>
                  <TableCell className="tabular text-right font-semibold">{data.totals.shortlisted}</TableCell>
                  <TableCell className="tabular text-right font-semibold">{data.totals.selected}</TableCell>
                  <TableCell className="tabular text-right font-semibold">{data.totals.placed}</TableCell>
                  <TableCell className="tabular text-right font-semibold">{formatPercent(data.totals.successPercent)}</TableCell>
                  <TableCell className="tabular text-right font-semibold">{formatDays(data.totals.averageDaysToSubmit)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}

        <details className="rounded-xl border bg-card px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">How these numbers are counted</summary>
          <dl className="mt-3 grid gap-2 sm:grid-cols-[auto_1fr] sm:gap-x-4">
            {[...(canWrite ? JOB_DEFINITIONS : []), ...DEFINITIONS].map(([term, meaning]) => (
              <div key={term} className="contents">
                <dt className="font-medium">{term}</dt>
                <dd className="text-muted-foreground">{meaning}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">Archived candidates, archived submissions and submissions to archived requirements are never counted.</p>
          <p className="mt-1 text-xs text-muted-foreground">
            With supply dates set, only candidates supplied on those days (India time, both days included) count. The Total row adds up every
            vendor that matches the filters, not only this page.
          </p>
        </details>
      </div>
    </>
  );
}

/**
 * A column header that sorts the table on the server (T-707). `aria-sort` tells a screen reader the
 * current order; the button names the column. Numbers sit on the right, so their icon does too.
 */
function SortHead({
  label,
  column,
  sort,
  onSort,
  numeric = false,
}: {
  label: string;
  column: PerformanceSortKey;
  sort: PerformanceSort;
  onSort: (column: PerformanceSortKey) => void;
  numeric?: boolean;
}) {
  const direction = sort === column ? "ascending" : sort === `-${column}` ? "descending" : "none";
  const Icon = direction === "ascending" ? ArrowUp : direction === "descending" ? ArrowDown : ArrowUpDown;
  return (
    <TableHead aria-sort={direction} className={cn("text-overline uppercase", numeric && "text-right")}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          "inline-flex items-center gap-1 rounded-sm uppercase outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
          direction !== "none" && "text-foreground",
        )}
      >
        {label}
        <Icon aria-hidden className={cn("size-3.5", direction === "none" && "opacity-50")} />
      </button>
    </TableHead>
  );
}
