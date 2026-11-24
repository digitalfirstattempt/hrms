"use client";

import {
  DEFAULT_PAGE_SIZE,
  INTERVIEW_OUTCOMES,
  INTERVIEW_OUTCOME_LABEL,
  INTERVIEW_RESULT_FILTERS,
  INTERVIEW_RESULT_FILTER_LABEL,
  ROLE_LABEL, canAccess, findNavItem,
} from "@fa/shared";
import { CalendarDays, Lock, Plus, X } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isDay, mondayOf, todayInIndia } from "@/lib/datetime";
import { useInterviews, useLineupCounts, type When } from "@/lib/interviews";
import { useListParams, type ParamChanges } from "@/lib/list-params";
import { useOpenCreateFromUrl } from "@/lib/quick-action";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { InterviewSheet } from "./interview-sheet";
import { LineupCounts } from "@/components/patterns/lineup-counts";
import { InterviewTable } from "./interview-table";
import { InterviewWeek } from "./interview-week";
import { LineupView } from "./lineup-view";
import { type Interview } from "./queries";

/** The list tabs are the API's `when`; Week is the calendar (T-766), read by day range; Line-up is the line-up sheet (T-1714). */
type View = When | "WEEK" | "LINEUP";
const VIEWS: readonly View[] = ["TODAY", "UPCOMING", "PAST", "WEEK", "LINEUP"];
const VIEW_LABEL: Record<View, string> = { TODAY: "Today", UPCOMING: "Upcoming", PAST: "Past", WEEK: "Week", LINEUP: "Line-up" };
const WHEN_EMPTY: Record<When, string> = {
  TODAY: "No interviews today.",
  UPCOMING: "No interviews coming up.",
  PAST: "No past interviews.",
};

/**
 * Interviews (T-305, D-037): rounds by when (India time), scheduled from the pipeline and re-done from here.
 * `?when=WEEK&week=<Monday>` is the week calendar (T-766); no `week` is this week.
 * `?result=` (Selected, Rejected, Not interested, Hold or Pending, T-2332) lists that result on every date; changing the tab clears it.
 * `?outcome=` narrows a list to one dashboard donut segment (T-776); changing the tab clears it.
 * `?when=LINEUP` is the line-up sheet (T-1714) with its own `from`, `to` and `lineup` keys.
 */
export function InterviewsView() {
  const me = useCurrentUser();
  const item = findNavItem("interviews", me.role);
  const { searchParams, page, setParams } = useListParams();
  const view = VIEWS.find((v) => v === searchParams.get("when")) ?? "UPCOMING";
  const when = view === "WEEK" || view === "LINEUP" ? "UPCOMING" : view;
  const list = view !== "WEEK" && view !== "LINEUP";
  const outcome = INTERVIEW_OUTCOMES.find((o) => o === searchParams.get("outcome"));
  const result = INTERVIEW_RESULT_FILTERS.find((r) => r === searchParams.get("result"));
  const rawWeek = searchParams.get("week") ?? "";
  const thisWeek = mondayOf(todayInIndia());
  const week = isDay(rawWeek) ? mondayOf(rawWeek) : thisWeek;
  const [sheet, setSheet] = useState<{ interview?: Interview } | null>(null);
  const allowed = item !== undefined && canAccess(me.role, item);

  useOpenCreateFromUrl(allowed, () => setSheet({}));
  const { data, isPending, error, isFetching } = useInterviews(result ? undefined : when, page, DEFAULT_PAGE_SIZE, allowed && list, outcome, result);

  const go = (nextView: View, nextPage = 1, extra: ParamChanges = {}) =>
    setParams({ when: nextView === "UPCOMING" ? null : nextView, page: nextPage > 1 ? String(nextPage) : null, week: null, from: null, to: null, lineup: null, by: null, ...extra });
  const goWeek = (monday: string) => setParams({ week: monday === thisWeek ? null : monday });

  const lineup = useLineupCounts({ when }, allowed && list);

  useClampPage(list ? data : undefined, (p) => go(view, p));

  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          <Button onClick={() => setSheet({})}>
            <Plus /> Schedule interview
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Tabs value={view} onValueChange={(v) => go(VIEWS.find((w) => w === v) ?? "UPCOMING", 1, { outcome: null, result: null })}>
          <TabsList>
            {VIEWS.map((v) => (
              <TabsTrigger key={v} value={v}>
                {VIEW_LABEL[v]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {outcome && list && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Showing</span>
            <span className="font-medium">{INTERVIEW_OUTCOME_LABEL[outcome]}</span>
            <Button variant="outline" size="sm" onClick={() => setParams({ outcome: null, page: null })}>
              <X /> Clear<span className="sr-only"> {INTERVIEW_OUTCOME_LABEL[outcome]} filter</span>
            </Button>
          </div>
        )}
        {list && (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Filter by result">
            <span className="text-muted-foreground">Result</span>
            {INTERVIEW_RESULT_FILTERS.map((r) => (
              <Button
                key={r}
                size="sm"
                variant={result === r ? "default" : "outline"}
                aria-pressed={result === r}
                onClick={() => setParams({ result: result === r ? null : r, page: null })}
              >
                {INTERVIEW_RESULT_FILTER_LABEL[r]}
              </Button>
            ))}
            {result && (
              <>
                <span className="text-muted-foreground">on every date</span>
                <Button variant="outline" size="sm" onClick={() => setParams({ result: null, page: null })}>
                  <X /> Clear<span className="sr-only"> {INTERVIEW_RESULT_FILTER_LABEL[result]} filter</span>
                </Button>
              </>
            )}
          </div>
        )}
        {list && lineup.data && <LineupCounts counts={lineup.data} />}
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
              result
                ? `No ${INTERVIEW_RESULT_FILTER_LABEL[result].toLowerCase()} interviews.`
                : outcome
                  ? `No ${INTERVIEW_OUTCOME_LABEL[outcome].toLowerCase()} interviews here.`
                  : WHEN_EMPTY[when]
            }
            hint="Schedule a round for any candidate in the pipeline."
          />
        ) : (
          <InterviewTable data={data} isFetching={isFetching} onPage={(p) => go(when, p)} onEdit={(interview) => setSheet({ interview })} />
        )}
      </div>
      <InterviewSheet key={sheet?.interview?.id ?? "new"} open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)} interview={sheet?.interview} />
    </>
  );
}
