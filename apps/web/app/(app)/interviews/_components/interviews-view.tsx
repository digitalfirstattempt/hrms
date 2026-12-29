"use client";

import { DEFAULT_PAGE_SIZE, INTERVIEW_OUTCOME_FILTERS, INTERVIEW_OUTCOME_FILTER_LABEL, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { CalendarDays, Lock, Plus, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LineupCounts } from "@/components/patterns/lineup-counts";
import { LoadError } from "@/components/patterns/load-error";
import { pageCrumbs } from "@/components/patterns/page-crumbs";
import { PageHeader } from "@/components/patterns/page-header";
import { ShowingChip } from "@/components/patterns/showing-chip";
import { StatusTabs } from "@/components/patterns/status-tabs";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBusinessDate, isDay, mondayOf, todayInIndia } from "@/lib/datetime";
import { useInterviewCounts, useInterviewTotals, useInterviews, useLineupCounts, type When } from "@/lib/interviews";
import { readListRange, useListParams, type ParamChanges } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useOpenCreateFromUrl } from "@/lib/quick-action";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { InterviewSheet } from "./interview-sheet";
import { InterviewTable } from "./interview-table";
import { InterviewWeek } from "./interview-week";
import { LineupKpis } from "./lineup-kpis";
import { LineupView } from "./lineup-view";
import { type Interview } from "./queries";
import {
  MAX_VISIBLE_TABS,
  interviewKpiHref,
  isOffTabStatus,
  legacyResultChanges,
  lineupAllCount,
  lineupCounts,
  lineupStatusLabel,
  lineupStatusQuery,
  lineupStatusTabs,
  lineupTotalFilters,
  readLineupStatus,
  type LineupStatus,
} from "./status-tabs";

/** The list tabs are the API's `when`; Week is the calendar (T-766), read by day range; Line-up is the line-up sheet (T-1714). */
type View = When | "WEEK" | "LINEUP";
const VIEWS: readonly View[] = ["TODAY", "UPCOMING", "PAST", "WEEK", "LINEUP"];
const LIST_VIEWS = ["TODAY", "UPCOMING", "PAST"] as const satisfies readonly When[];
const OTHER_VIEWS = ["WEEK", "LINEUP"] as const satisfies readonly View[];
const VIEW_LABEL: Record<View, string> = { TODAY: "Today", UPCOMING: "Upcoming", PAST: "Past", WEEK: "Week view", LINEUP: "Day sheet" };
/** "No scheduled interviews."; the Past list's No result tab reads as a sentence of its own. */
function emptyStatusTitle(status: LineupStatus, when: When): string {
  return status === "SCHEDULED" && when === "PAST" ? "No past interviews without a result." : `No ${lineupStatusLabel(status, when).toLowerCase()} interviews.`;
}
const WHEN_EMPTY: Record<When, string> = {
  TODAY: "No interviews today.",
  UPCOMING: "No interviews coming up.",
  PAST: "No past interviews.",
};

/**
 * Interviews (T-305, D-037): rounds by when (India time), scheduled from the pipeline and re-done from here.
 * `?when=WEEK&week=<Monday>` is the week calendar (T-766); no `week` is this week.
 * `?when=LINEUP` is the line-up sheet (T-1714) with its own `from`, `to` and `lineup` keys.
 * The time choice (Today, Upcoming, Past, and the Week view and Day sheet) is one select in the header's `period`
 * slot, still `?when=` (T-2395), so only the status tabs sit above the table.
 * The Today, Upcoming and Past lists follow the list kit (T-2377, D-22377): a KPI strip of six cards from
 * `GET /interviews/counts` (T-2462, D-22462), each the total of the view it opens (`interviewKpiHref`) with a change line,
 * then the status tabs (`?status=`, an interview status or a tracker result, T-2332) with counts and the search (`?q=`).
 * The tab counts take the table's filters (T-2395): a status tab lists that status inside the time choice, "All" is the
 * list's own total and so is the "Total" chip. `?from=&to=` (a card's week) narrows a list to India days, shown as a
 * chip with Clear. Changing the time choice keeps the status and the search. An older `?result=` link is rewritten to
 * `?status=`.
 * `?outcome=` narrows a list to what a dashboard number counts (T-776, T-2507): one donut segment, or ALL for every round
 * not cancelled, attended ones included; changing the time choice clears it.
 * The Upcoming and Past lists hold only rounds before attendance (T-2470, D-22469): the tabs are Scheduled, Rescheduled
 * and Not attended, and "All" and every count send `phase=PRE_ATTENDANCE`. The last tab, Cancelled (T-2560, D-22560), is
 * apart from "All": candidates with only cancelled rounds, who can be booked again. Today's "All" is every round not cancelled,
 * attended ones included, as the Today card and the dashboard count it (T-2508, D-22508d). A KPI card's Selected (or an older link's Completed) opens that
 * status without a tab, shown as a "Showing" chip with Clear. Attended rounds are on the Day sheet and the Lineups page (T-2471).
 */
export function InterviewsView() {
  const me = useCurrentUser();
  const item = findNavItem("interviews", me.role);
  const pathname = usePathname();
  const { searchParams, page, get, setParams } = useListParams();
  const view = VIEWS.find((v) => v === searchParams.get("when")) ?? "UPCOMING";
  const when = view === "WEEK" || view === "LINEUP" ? "UPCOMING" : view;
  const list = view !== "WEEK" && view !== "LINEUP";
  const outcome = INTERVIEW_OUTCOME_FILTERS.find((o) => o === searchParams.get("outcome"));
  const status = list ? readLineupStatus(searchParams) : undefined;
  const q = get("q").trim() || undefined;
  const range = list ? readListRange(searchParams) : undefined;
  const rawWeek = searchParams.get("week") ?? "";
  const thisWeek = mondayOf(todayInIndia());
  const week = isDay(rawWeek) ? mondayOf(rawWeek) : thisWeek;
  const [sheet, setSheet] = useState<{ interview?: Interview } | null>(null);
  const allowed = item !== undefined && canAccess(me.role, item);

  const canCreate = useCan("interviews", "create");
  const canEdit = useCan("interviews", "edit");
  const onEdit = canEdit ? (interview: Interview) => setSheet({ interview }) : undefined;
  useOpenCreateFromUrl(allowed && canCreate, () => setSheet({}));
  const { data, isPending, error, isFetching, isPlaceholderData } = useInterviews(when, page, DEFAULT_PAGE_SIZE, allowed && list, {
    outcome,
    q,
    ...range,
    ...lineupStatusQuery(status, when, outcome),
  });
  const totals = useInterviewTotals(lineupTotalFilters(when, { q, outcome, ...range }), allowed && list);
  const counts = lineupCounts(totals.map((t) => t.total));
  const kpis = useInterviewCounts(allowed && list);

  const listTotal = isPlaceholderData ? undefined : data?.total;
  const allCount = lineupAllCount(status, listTotal, counts.all);

  const go = (nextView: View, extra: ParamChanges = {}) =>
    setParams({ when: nextView === "UPCOMING" ? null : nextView, page: null, week: null, from: null, to: null, lineup: null, by: null, postInterview: null, ...extra });
  /** The lists keep their status tab and search across the time choice; the calendar and the sheet have neither. */
  const goView = (next: View) => go(next, next === "WEEK" || next === "LINEUP" ? { outcome: null, status: null, result: null, q: null } : { outcome: null });
  const goPage = (nextPage: number) => setParams({ page: nextPage > 1 ? String(nextPage) : null });
  const goWeek = (monday: string) => setParams({ week: monday === thisWeek ? null : monday });

  // An older `?result=` link (T-2332) becomes `?status=`, so the tabs own one key.
  const legacy = legacyResultChanges(searchParams);
  const rewrite = useEffectEvent(() => legacy && setParams(legacy));
  const hasLegacy = legacy !== null;
  useEffect(() => {
    if (hasLegacy) rewrite();
  }, [hasLegacy]);

  const lineup = useLineupCounts({ when, ...range }, allowed && list && !status);

  useClampPage(list ? data : undefined, goPage);

  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  // The sidebar's own entry, not its module "Lineups", which is also the name of the page after the interview (T-2507).
  const entry = item.children?.find((c) => c.slug === (view === "LINEUP" ? "interviews?when=LINEUP" : "interviews")) ?? item;

  return (
    <>
      <PageHeader
        breadcrumb={pageCrumbs(pathname, { search: searchParams, role: me.role })}
        title={entry.title}
        description={entry.purpose}
        period={
          <Select value={view} onValueChange={(v) => goView(VIEWS.find((w) => w === v) ?? "UPCOMING")}>
            <SelectTrigger aria-label="When" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {LIST_VIEWS.map((v) => (
                  <SelectItem key={v} value={v}>
                    {VIEW_LABEL[v]}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectSeparator />
              <SelectGroup>
                {OTHER_VIEWS.map((v) => (
                  <SelectItem key={v} value={v}>
                    {VIEW_LABEL[v]}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        }
        primaryAction={
          canCreate && (
            <Button onClick={() => setSheet({})}>
              <Plus /> Schedule interview
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {list && <LineupKpis counts={kpis.data} failed={kpis.isError} hrefFor={(kpi) => interviewKpiHref(kpi, todayInIndia(), pathname)} />}
        {list && (
          <StatusTabs
            label="Interview status"
            maxVisible={MAX_VISIBLE_TABS}
            all={{ count: allCount }}
            tabs={lineupStatusTabs(counts.byStatus, when, { status, total: listTotal })}
            search={{
              value: q ?? "",
              onSearch: (value) => setParams({ q: value || null, page: null }),
              placeholder: "Search candidate",
              label: "Search interviews",
            }}
          />
        )}
        {range && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Days</span>
            <span className="font-medium">
              {formatBusinessDate(range.from)} to {formatBusinessDate(range.to)}
            </span>
            <Button variant="outline" size="sm" onClick={() => setParams({ from: null, to: null, page: null })}>
              <X /> Clear<span className="sr-only"> days filter</span>
            </Button>
          </div>
        )}
        {isOffTabStatus(status) && <ShowingChip label={lineupStatusLabel(status, when)} onClear={() => setParams({ status: null, page: null })} />}
        {outcome && list && <ShowingChip label={INTERVIEW_OUTCOME_FILTER_LABEL[outcome]} onClear={() => setParams({ outcome: null, page: null })} />}
        {list && !status && lineup.data && allCount !== undefined && <LineupCounts counts={lineup.data} listed={allCount} />}
        {view === "WEEK" ? (
          <InterviewWeek monday={week} onWeek={goWeek} onOpen={onEdit} enabled={allowed} />
        ) : view === "LINEUP" ? (
          <LineupView enabled={allowed} onEdit={onEdit} />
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
            icon={CalendarDays}
            title={
              q
                ? "No interviews match this search."
                : status
                  ? emptyStatusTitle(status, when)
                  : outcome && outcome !== "ALL"
                    ? `No ${INTERVIEW_OUTCOME_FILTER_LABEL[outcome].toLowerCase()} interviews here.`
                    : WHEN_EMPTY[when]
            }
            hint={
              status === "CANCELLED" && !q
                ? "A candidate whose only interview was cancelled shows here until a new date is set."
                : "Schedule a round for any candidate in the pipeline."
            }
          />
        ) : (
          <InterviewTable data={data} isFetching={isFetching} onPage={goPage} onEdit={onEdit} />
        )}
      </div>
      <InterviewSheet key={sheet?.interview?.id ?? "new"} open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)} interview={sheet?.interview} />
    </>
  );
}
