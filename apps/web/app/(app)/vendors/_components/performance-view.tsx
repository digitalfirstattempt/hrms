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
  PERFORMANCE_SORT_LABEL,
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
/**
 * Phone layout (T-2120, the classes of the team attendance board, T-2078, and the renewals worklist, T-1123): under `md`
 * each vendor and the totals row are a bordered card with the cells stacked and labelled, so the page never scrolls
 * sideways. One DOM.
 */
const CARD_TABLE = "max-md:block";
const CARD_HEAD = "max-md:hidden";
const CARD_BODY = "max-md:flex max-md:flex-col max-md:gap-3 max-md:p-3 max-md:[&_tr:last-child]:border";
const CARD_FOOT = "max-md:block max-md:border-t-0 max-md:bg-transparent max-md:px-3 max-md:pb-3";
const CARD_ROW = "max-md:flex max-md:flex-col max-md:gap-1.5 max-md:rounded-lg max-md:border max-md:p-3";
const CARD_CELL = "max-md:block max-md:min-w-0 max-md:max-w-none max-md:p-0";
const CARD_DETAIL = `${CARD_CELL} max-md:text-sm`;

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
          {/* The sortable headers are hidden on a phone card layout, so the order is a choice there (T-2120). */}
          <Select value={sort} onValueChange={(v) => setParams({ sort: v === DEFAULT_PERFORMANCE_SORT ? null : v, page: null })}>
            <SelectTrigger className="w-full md:hidden" aria-label="Sort vendors">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(PERFORMANCE_SORT_LABEL).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
            <Table aria-busy={isFetching} className={CARD_TABLE}>
              <TableHeader className={CARD_HEAD}>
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
              <TableBody className={CARD_BODY}>
                {data.items.map((row) => (
                  <TableRow key={row.id} className={CARD_ROW}>
                    <TableCell className={CARD_CELL}>
                      <span className="block font-medium">{row.name}</span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span className="font-mono text-xs text-muted-foreground">{vendorCode(row.code)}</span>
                        <VendorStatusBadge status={row.status} />
                      </span>
                    </TableCell>
                    <TableCell className={CARD_DETAIL}>
                      <CardLabel>Manager </CardLabel>
                      {row.owner.id === me.id ? `${row.owner.name} (you)` : row.owner.name}
                    </TableCell>
                    <TableCell className={cn(CARD_DETAIL, !row.recruiter && "text-muted-foreground")}>
                      <CardLabel>Recruiter </CardLabel>
                      {row.recruiter?.name ?? "Not mapped"}
                    </TableCell>
                    {canWrite && <NumberCell label="Jobs shared">{row.jobsShared}</NumberCell>}
                    {canWrite && <NumberCell label="Accepted">{row.jobsAccepted}</NumberCell>}
                    <NumberCell label="Supplied">{row.supplied}</NumberCell>
                    <NumberCell label="Submitted">{row.submitted}</NumberCell>
                    <NumberCell label="Shortlisted">{row.shortlisted}</NumberCell>
                    <NumberCell label="Selected">{row.selected}</NumberCell>
                    <NumberCell label="Placed">{row.placed}</NumberCell>
                    <NumberCell label="Success rate">{formatPercent(row.successPercent)}</NumberCell>
                    <NumberCell label="Time to submit">{formatDays(row.averageDaysToSubmit)}</NumberCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter className={CARD_FOOT}>
                <TableRow className={CARD_ROW}>
                  <TableCell className={CARD_CELL}>
                    <span className="block font-semibold">Total</span>
                    <span className="text-xs text-muted-foreground">
                      {data.total} {data.total === 1 ? "vendor" : "vendors"}, every page
                    </span>
                  </TableCell>
                  <TableCell className="max-md:hidden" />
                  <TableCell className="max-md:hidden" />
                  {canWrite && <NumberCell label="Jobs shared" total>{data.totals.jobsShared}</NumberCell>}
                  {canWrite && <NumberCell label="Accepted" total>{data.totals.jobsAccepted}</NumberCell>}
                  <NumberCell label="Supplied" total>{data.totals.supplied}</NumberCell>
                  <NumberCell label="Submitted" total>{data.totals.submitted}</NumberCell>
                  <NumberCell label="Shortlisted" total>{data.totals.shortlisted}</NumberCell>
                  <NumberCell label="Selected" total>{data.totals.selected}</NumberCell>
                  <NumberCell label="Placed" total>{data.totals.placed}</NumberCell>
                  <NumberCell label="Success rate" total>{formatPercent(data.totals.successPercent)}</NumberCell>
                  <NumberCell label="Time to submit" total>{formatDays(data.totals.averageDaysToSubmit)}</NumberCell>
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

/** The column name in front of a value on a phone card, where the table header is hidden. */
function CardLabel({ children }: { children: string }) {
  return <span className="text-muted-foreground md:hidden">{children}</span>;
}

/** A number cell: right-aligned in the table, a labelled line on a phone card. */
function NumberCell({ label, total = false, children }: { label: string; total?: boolean; children: React.ReactNode }) {
  return (
    <TableCell className={cn("tabular text-right max-md:text-left", CARD_DETAIL, total && "font-semibold")}>
      <CardLabel>{`${label} `}</CardLabel>
      {children}
    </TableCell>
  );
}
