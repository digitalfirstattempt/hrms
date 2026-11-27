"use client";

import { DEFAULT_PAGE_SIZE, INTERVIEW_OUTCOMES, INTERVIEW_OUTCOME_LABEL, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { CalendarDays, Lock, Plus, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LineupCounts } from "@/components/patterns/lineup-counts";
import { LoadError } from "@/components/patterns/load-error";
import { pageCrumbs } from "@/components/patterns/page-crumbs";
import { PageHeader } from "@/components/patterns/page-header";
import { StatusTabs } from "@/components/patterns/status-tabs";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { isDay, mondayOf, todayInIndia } from "@/lib/datetime";
import { useInterviewTotals, useInterviews, useLineupCounts, type When } from "@/lib/interviews";
import { useListParams, type ParamChanges } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useOpenCreateFromUrl } from "@/lib/quick-action";
import { useCurrentUser } from "@/lib/session";
import { InterviewSheet } from "./interview-sheet";
import { InterviewTable } from "./interview-table";
import { InterviewWeek } from "./interview-week";
import { LineupKpis } from "./lineup-kpis";
import { LineupView } from "./lineup-view";
import { type Interview } from "./queries";
import {
  COUNTED_STATUSES,
  MAX_VISIBLE_TABS,
  legacyResultChanges,
  lineupAllCount,
  lineupCounts,
  lineupStatusHref,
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
const VIEW_LABEL: Record<View, string> = { TODAY: "Today", UPCOMING: "Upcoming", PAST: "Past", WEEK: "Week view", LINEUP: "Line-up sheet" };
const WHEN_EMPTY: Record<When, string> = {
  TODAY: "No interviews today.",
  UPCOMING: "No interviews coming up.",
  PAST: "No past interviews.",
};

/**
 * Interviews (T-305, D-037): rounds by when (India time), scheduled from the pipeline and re-done from here.
 * `?when=WEEK&week=<Monday>` is the week calendar (T-766); no `week` is this week.
 * `?when=LINEUP` is the line-up sheet (T-1714) with its own `from`, `to` and `lineup` keys.
 * The time choice (Today, Upcoming, Past, and the Week view and Line-up sheet) is one select in the header's `period`
 * slot, still `?when=` (T-2395), so only the status tabs sit above the table.
 * The Today, Upcoming and Past lists follow the list kit (T-2377, D-22377): a KPI strip whose cards open a status tab,
 * then the status tabs (`?status=`, an interview status or a tracker result, T-2332) with counts and the search (`?q=`).
 * Every number on the page takes the table's filters (T-2395): a status tab lists that status inside the time choice,
 * its count and KPI card count the same rows, "All" is the list's own total and so is the "Total" chip. Changing the
 * time choice keeps the status and the search. An older `?result=` link is rewritten to `?status=`.
 * `?outcome=` narrows a list to one dashboard donut segment (T-776); changing the time choice clears it.
 */
export function InterviewsView() {
  const me = useCurrentUser();
  const item = findNavItem("interviews", me.role);
  const pathname = usePathname();
  const { searchParams, page, get, setParams } = useListParams();
  const view = VIEWS.find((v) => v === searchParams.get("when")) ?? "UPCOMING";
  const when = view === "WEEK" || view === "LINEUP" ? "UPCOMING" : view;
  const list = view !== "WEEK" && view !== "LINEUP";
  const outcome = INTERVIEW_OUTCOMES.find((o) => o === searchParams.get("outcome"));
  const status = list ? readLineupStatus(searchParams) : undefined;
  const q = get("q").trim() || undefined;
  const rawWeek = searchParams.get("week") ?? "";
  const thisWeek = mondayOf(todayInIndia());
  const week = isDay(rawWeek) ? mondayOf(rawWeek) : thisWeek;
  const [sheet, setSheet] = useState<{ interview?: Interview } | null>(null);
  const allowed = item !== undefined && canAccess(me.role, item);

  useOpenCreateFromUrl(allowed, () => setSheet({}));
  const { data, isPending, error, isFetching, isPlaceholderData } = useInterviews(when, page, DEFAULT_PAGE_SIZE, allowed && list, {
    outcome,
    q,
    ...lineupStatusQuery(status),
  });
  const totals = useInterviewTotals(lineupTotalFilters(when, { q, outcome }), allowed && list);
  const counts = lineupCounts(totals.map((t) => t.total));
  const failed = new Set<LineupStatus>(COUNTED_STATUSES.filter((_, i) => totals[i + 1]?.error));

  const listTotal = isPlaceholderData ? undefined : data?.total;
  const allCount = lineupAllCount(status, listTotal, counts.all);

  const go = (nextView: View, extra: ParamChanges = {}) =>
    setParams({ when: nextView === "UPCOMING" ? null : nextView, page: null, week: null, from: null, to: null, lineup: null, by: null, ...extra });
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

  const lineup = useLineupCounts({ when }, allowed && list && !status);

  useClampPage(list ? data : undefined, goPage);

  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  return (
    <>
      <PageHeader
        breadcrumb={pageCrumbs(pathname, { search: searchParams, role: me.role })}
        title={item.title}
        description={item.purpose}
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
          <Button onClick={() => setSheet({})}>
            <Plus /> Schedule interview
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {list && <LineupKpis scope={VIEW_LABEL[when]} counts={counts.byStatus} failed={failed} hrefFor={(s) => lineupStatusHref(pathname, searchParams, s)} />}
        {list && (
          <StatusTabs
            label="Interview status"
            maxVisible={MAX_VISIBLE_TABS}
            all={{ count: allCount }}
            tabs={lineupStatusTabs(counts.byStatus, { status, total: listTotal })}
            search={{
              value: q ?? "",
              onSearch: (value) => setParams({ q: value || null, page: null }),
              placeholder: "Search candidate",
              label: "Search interviews",
            }}
          />
        )}
        {outcome && list && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Showing</span>
            <span className="font-medium">{INTERVIEW_OUTCOME_LABEL[outcome]}</span>
            <Button variant="outline" size="sm" onClick={() => setParams({ outcome: null, page: null })}>
              <X /> Clear<span className="sr-only"> {INTERVIEW_OUTCOME_LABEL[outcome]} filter</span>
            </Button>
          </div>
        )}
        {list && !status && lineup.data && allCount !== undefined && <LineupCounts counts={lineup.data} listed={allCount} />}
        {view === "WEEK" ? (
          <InterviewWeek monday={week} onWeek={goWeek} onOpen={(interview) => setSheet({ interview })} enabled={allowed} />
        ) : view === "LINEUP" ? (
          <LineupView enabled={allowed} onEdit={(interview) => setSheet({ interview })} />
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
                  ? `No ${lineupStatusLabel(status).toLowerCase()} interviews.`
                  : outcome
                    ? `No ${INTERVIEW_OUTCOME_LABEL[outcome].toLowerCase()} interviews here.`
                    : WHEN_EMPTY[when]
            }
            hint="Schedule a round for any candidate in the pipeline."
          />
        ) : (
          <InterviewTable data={data} isFetching={isFetching} onPage={goPage} onEdit={(interview) => setSheet({ interview })} />
        )}
      </div>
      <InterviewSheet key={sheet?.interview?.id ?? "new"} open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)} interview={sheet?.interview} />
    </>
  );
}
