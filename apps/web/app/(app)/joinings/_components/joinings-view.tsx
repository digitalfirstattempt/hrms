"use client";

import {
  DEFAULT_PAGE_SIZE,
  JOINING_STATUS_LABEL,
  JOINING_STATUSES,
  ROLE_LABEL,
  canAccess,
  canReadReplacementCases,
  canScheduleJoining,
  findNavItem,
  isMonth,
} from "@fa/shared";
import { Lock, Plus, UserCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ClientFilter } from "@/app/(app)/requirements/_components/client-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { LineupRemarkDialog } from "@/components/patterns/lineup-remark-dialog";
import { LoadError } from "@/components/patterns/load-error";
import { DateFilter } from "@/components/patterns/date-filter";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { currentMonthInIndia, formatBusinessDay } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { JoiningDocumentsSheet } from "./joining-documents-sheet";
import { JoiningSheet } from "./joining-sheet";
import { JoiningSheetTable } from "./joining-sheet-table";
import { ReplacementCasesTable } from "./replacement-cases-table";
import { JoiningKpis } from "./joining-kpis";
import { joiningTotalsText } from "./joinings-totals";
import { useJoiningCounts, useJoinings, type Joining } from "./queries";
import {
  BILLED_FILTERS,
  JOINING_VIEWS,
  billedFilter,
  billedQuery,
  clientFilter,
  joiningView,
  joiningsFilter,
  joiningsKpiHref,
  joiningsQuery,
  type BilledFilter,
  type JoiningView,
} from "./views";

const VIEW_LABEL: Record<JoiningView, string> = {
  pending: "Due for joining",
  month: "Month",
  today: "Today",
  tomorrow: "Tomorrow",
  week: "This week",
  joined: "Joined",
  dropped: "Dropped",
  replacements: "Replacement cases",
};
/** The status select's value for "every status". */
const ALL_STATUSES = "all";
/** The billed select's value for "billed or not" (T-2464). */
const ALL_BILLED = "all";
const BILLED_LABEL: Record<BilledFilter, string> = { billed: "Billed", unbilled: "Not billed" };

const VIEW_EMPTY: Record<JoiningView, string> = {
  pending: "No joinings waiting for confirmation.",
  month: "No joinings this month.",
  today: "No joinings today.",
  tomorrow: "No joinings tomorrow.",
  week: "No joinings this week.",
  joined: "No confirmed joinings yet.",
  dropped: "No dropped candidates.",
  replacements: "No replacement cases.",
};

/**
 * Joinings (T-305, D-037): joining dates of selected candidates by month, or today and tomorrow in India (T-767).
 * Joined stays a manual move in the pipeline.
 */
export function JoiningsView() {
  const me = useCurrentUser();
  const item = findNavItem("joinings", me.role);
  const { searchParams, page, setParams } = useListParams();
  const canSeeReplacements = canReadReplacementCases(me.role);
  const requested = joiningView(searchParams.get("view"));
  // Replacement cases are for the roles that read them; anyone else asking for the tab gets the month view.
  const view = requested === "replacements" && !canSeeReplacements ? "month" : requested;
  const queryMonth = searchParams.get("month") ?? "";
  const filter = joiningsFilter(view, queryMonth);
  // The dropped, pending and joined views are one status already (T-2157, T-2361).
  const oneStatus = view === "dropped" || view === "pending" || view === "joined";
  const status = oneStatus ? null : (JOINING_STATUSES.find((s) => s === searchParams.get("status")) ?? null);
  const billed = billedFilter(searchParams.get("billed"));
  // A role that can't read clients (`GET /clients` is 403) gets no client filter, like Lineups.
  const canFilterClient = useCan("clients", "view");
  const clientId = canFilterClient ? clientFilter(searchParams.get("clientId")) : undefined;
  const [sheet, setSheet] = useState<{ joining?: Joining } | null>(null);
  const [documents, setDocuments] = useState<Joining | null>(null);
  const [remark, setRemark] = useState<Joining | null>(null);
  const allowed = item !== undefined && canAccess(me.role, item);
  const { data, isPending, error, isFetching } = useJoinings(
    joiningsQuery({ filter, status, billed: billedQuery(billed), clientId, page, pageSize: DEFAULT_PAGE_SIZE }),
    allowed && view !== "replacements",
  );
  // The KPI strip counts the page's month: the URL's when valid, else this India month (T-2463).
  const kpiMonth = isMonth(queryMonth) ? queryMonth : currentMonthInIndia();
  const counts = useJoiningCounts(kpiMonth, clientId, allowed);
  // Only the people who schedule joinings (the API's write roles) get the button.
  const canSchedule = canScheduleJoining(me.role);
  // The filter-wide money totals come only for the roles the API sends them to (T-2484).
  const totals = data ? joiningTotalsText(data) : null;

  const setPage = (p: number) => setParams({ page: p > 1 ? String(p) : null });
  // A cleared month input keeps the month in the URL; only the page resets.
  const goMonth = (nextMonth: string) => setParams({ month: isMonth(nextMonth) ? nextMonth : queryMonth, page: null });
  // The month stays in the URL, so going back to the month view shows the one picked before.
  // The Joined and Dropped tabs are all-time unless a link names a month (T-2434, T-2463), so opening one by the tab
  // drops the month.
  const goView = (next: JoiningView) =>
    setParams({ view: next === "month" ? null : next, page: null, ...(next === "joined" || next === "dropped" ? { month: null } : {}) });

  useClampPage(data, setPage);

  if (!item) return null;
  if (!allowed) {
    // A Recruiter reads their own replacement cases on Follow-ups (T-1803); a replacement notice can land here.
    const action = canSeeReplacements ? (
      <Button asChild variant="outline">
        <Link href="/follow-ups?view=replacements">Your replacement cases</Link>
      </Button>
    ) : undefined;
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} action={action} />;
  }

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          canSchedule && (
            <Button onClick={() => setSheet({})}>
              <Plus /> Schedule joining
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {view !== "replacements" && <JoiningKpis counts={counts.data} failed={counts.isError} hrefFor={(kpi) => joiningsKpiHref(kpi, searchParams, kpiMonth)} />}
        <div className="flex flex-wrap items-center gap-3">
          <Tabs value={view} onValueChange={(v) => goView(joiningView(v))} className="max-w-full overflow-x-auto">
            <TabsList>
              {JOINING_VIEWS.filter((v) => v !== "replacements" || canSeeReplacements).map((v) => (
                <TabsTrigger key={v} value={v}>
                  {VIEW_LABEL[v]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {view === "replacements" ? null : "month" in filter ? (
            <DateFilter label="Month" ariaLabel="Month" type="month" value={filter.month ?? queryMonth} onChange={goMonth} />
          ) : null}
          {(view === "joined" || view === "dropped") && "month" in filter && (
            <Button variant="outline" onClick={() => setParams({ month: null, page: null })}>
              All months
            </Button>
          )}
          {view === "replacements" ? null : "from" in filter ? (
            <p className="text-sm text-muted-foreground tabular">
              {filter.from === filter.to ? formatBusinessDay(filter.from) : `${formatBusinessDay(filter.from)} – ${formatBusinessDay(filter.to)}`}
            </p>
          ) : null}
          {view !== "replacements" && !oneStatus && (
            <Select value={status ?? ALL_STATUSES} onValueChange={(v) => setParams({ status: v === ALL_STATUSES ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_STATUSES}>All statuses</SelectItem>
                {JOINING_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {JOINING_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {view !== "replacements" && (
            <Select value={billed ?? ALL_BILLED} onValueChange={(v) => setParams({ billed: v === ALL_BILLED ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-40" aria-label="Filter by billing">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_BILLED}>Billed or not</SelectItem>
                {BILLED_FILTERS.map((f) => (
                  <SelectItem key={f} value={f}>
                    {BILLED_LABEL[f]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {/* Replacement cases read their own list, which has no filters; the client stays in the URL for the other tabs. */}
          {view !== "replacements" && canFilterClient && (
            <div className="w-full sm:w-56">
              <ClientFilter value={clientId} onChange={(v) => setParams({ clientId: v ?? null, page: null })} />
            </div>
          )}
        </div>
        {view !== "replacements" && totals && (
          <div className="rounded-xl border bg-card px-4 py-3 text-sm" aria-label="Totals for this filter">
            {"capped" in totals ? (
              <p className="text-muted-foreground">{totals.capped}</p>
            ) : (
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                <p className="text-muted-foreground">Billable joinings in this filter</p>
                <dl className="flex flex-wrap gap-x-6 gap-y-1">
                  {totals.items.map((item) => (
                    <div key={item.label} className="flex gap-1.5">
                      <dt className="text-muted-foreground">{item.label}</dt>
                      <dd className="font-medium tabular">{item.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>
        )}
        {view === "replacements" ? (
          <ReplacementCasesTable page={page} setPage={setPage} />
        ) : error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={UserCheck}
            title={VIEW_EMPTY[view]}
            hint={
              clientId
                ? "Nothing matches for this client. Choose another client or all clients."
                : view === "joined"
                  ? "A candidate appears here once their joining is confirmed as Joined."
                  : view === "dropped"
                    ? "A candidate with a joining date appears here once moved to Dropped, before or after joining."
                    : "Give a selected candidate a joining date to see them here."
            }
          />
        ) : (
          <JoiningSheetTable
            variant={view === "joined" || view === "dropped" ? view : "dates"}
            data={data}
            isFetching={isFetching}
            canEdit={canSchedule}
            onPage={setPage}
            onEdit={(joining) => setSheet({ joining })}
            onDocuments={setDocuments}
            onManagerRemark={setRemark}
          />
        )}
      </div>
      <LineupRemarkDialog
        target={remark && { kind: "manager", submissionId: remark.submission.id, candidateName: remark.submission.candidate.name, remark: remark.managerRemark }}
        onClose={() => setRemark(null)}
      />
      <JoiningDocumentsSheet joining={documents} onOpenChange={(open) => !open && setDocuments(null)} />
      <JoiningSheet key={sheet?.joining?.id ?? "new"} open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)} joining={sheet?.joining} />
    </>
  );
}
