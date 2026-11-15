"use client";

import { DEFAULT_PAGE_SIZE, INTERVIEW_OUTCOMES, INTERVIEW_OUTCOME_LABEL, RESCHEDULE_SIDE_LABEL, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { CalendarDays, Lock, Pencil, Plus, X } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { InterviewStatusBadge } from "@/components/patterns/interview-status-badge";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StageBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { candidateCode } from "@/lib/codes";
import { formatDateTime, isDay, mondayOf, todayInIndia } from "@/lib/datetime";
import { useInterviews, useLineupCounts, type When } from "@/lib/interviews";
import { useListParams, type ParamChanges } from "@/lib/list-params";
import { useOpenCreateFromUrl } from "@/lib/quick-action";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { InterviewSheet } from "./interview-sheet";
import { InterviewWeek } from "./interview-week";
import { type Interview } from "./queries";

/** The list tabs are the API's `when`; Week is the calendar (T-766), read by day range. */
type View = When | "WEEK";
const VIEWS: readonly View[] = ["TODAY", "UPCOMING", "PAST", "WEEK"];
const VIEW_LABEL: Record<View, string> = { TODAY: "Today", UPCOMING: "Upcoming", PAST: "Past", WEEK: "Week" };
const WHEN_EMPTY: Record<When, string> = {
  TODAY: "No interviews today.",
  UPCOMING: "No interviews coming up.",
  PAST: "No past interviews.",
};

/**
 * Interviews (T-305, D-037): rounds by when (India time), scheduled from the pipeline and re-done from here.
 * `?when=WEEK&week=<Monday>` is the week calendar (T-766); no `week` is this week.
 * `?outcome=` narrows a list to one dashboard donut segment (T-776); changing the tab clears it.
 */
export function InterviewsView() {
  const me = useCurrentUser();
  const item = findNavItem("interviews", me.role);
  const { searchParams, page, setParams } = useListParams();
  const view = VIEWS.find((v) => v === searchParams.get("when")) ?? "UPCOMING";
  const when = view === "WEEK" ? "UPCOMING" : view;
  const outcome = INTERVIEW_OUTCOMES.find((o) => o === searchParams.get("outcome"));
  const rawWeek = searchParams.get("week") ?? "";
  const thisWeek = mondayOf(todayInIndia());
  const week = isDay(rawWeek) ? mondayOf(rawWeek) : thisWeek;
  const [sheet, setSheet] = useState<{ interview?: Interview } | null>(null);
  const allowed = item !== undefined && canAccess(me.role, item);

  useOpenCreateFromUrl(allowed, () => setSheet({}));
  const { data, isPending, error, isFetching } = useInterviews(when, page, DEFAULT_PAGE_SIZE, allowed && view !== "WEEK", outcome);

  const go = (nextView: View, nextPage = 1, extra: ParamChanges = {}) =>
    setParams({ when: nextView === "UPCOMING" ? null : nextView, page: nextPage > 1 ? String(nextPage) : null, week: null, ...extra });
  const goWeek = (monday: string) => setParams({ week: monday === thisWeek ? null : monday });

  const lineup = useLineupCounts(when, allowed && view !== "WEEK");

  useClampPage(view === "WEEK" ? undefined : data, (p) => go(view, p));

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
        <Tabs value={view} onValueChange={(v) => go(VIEWS.find((w) => w === v) ?? "UPCOMING", 1, { outcome: null })}>
          <TabsList>
            {VIEWS.map((v) => (
              <TabsTrigger key={v} value={v}>
                {VIEW_LABEL[v]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {outcome && view !== "WEEK" && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Showing</span>
            <span className="font-medium">{INTERVIEW_OUTCOME_LABEL[outcome]}</span>
            <Button variant="outline" size="sm" onClick={() => setParams({ outcome: null, page: null })}>
              <X /> Clear<span className="sr-only"> {INTERVIEW_OUTCOME_LABEL[outcome]} filter</span>
            </Button>
          </div>
        )}
        {view !== "WEEK" && lineup.data && (
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label="Line-up counts">
            {([["Fresh", lineup.data.fresh], ["Rescheduled", lineup.data.rescheduled], ["Total", lineup.data.total]] as const).map(([label, count]) => (
              <div key={label} className="flex items-baseline gap-1.5">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium tabular">{count}</dd>
              </div>
            ))}
          </dl>
        )}
        {view === "WEEK" ? (
          <InterviewWeek monday={week} onWeek={goWeek} onOpen={(interview) => setSheet({ interview })} enabled={allowed} />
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
            title={outcome ? `No ${INTERVIEW_OUTCOME_LABEL[outcome].toLowerCase()} interviews here.` : WHEN_EMPTY[when]}
            hint="Schedule a round for any candidate in the pipeline."
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">When</TableHead>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="text-overline uppercase">Round</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="text-overline uppercase">Stage</TableHead>
                  <TableHead className="w-28">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((interview) => (
                  <TableRow key={interview.id}>
                    <TableCell className="whitespace-nowrap tabular">
                      {formatDateTime(interview.scheduledAt)}
                      {interview.rescheduleCount > 0 && (
                        <p className="text-xs text-muted-foreground">
                          Was {formatDateTime(interview.originalScheduledAt)}
                          {interview.rescheduleSide ? ` · ${RESCHEDULE_SIDE_LABEL[interview.rescheduleSide]}` : ""}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="min-w-48 max-w-80">
                      <p className="font-medium whitespace-normal">{interview.submission.candidate.name}</p>
                      <p className="text-xs whitespace-normal text-muted-foreground">
                        <span className="font-mono">{candidateCode(interview.submission.candidate.code)}</span> · {interview.submission.requirement.title},{" "}
                        {interview.submission.requirement.client.name}
                      </p>
                    </TableCell>
                    <TableCell className="tabular">{interview.round}</TableCell>
                    <TableCell>
                      <InterviewStatusBadge status={interview.status} />
                    </TableCell>
                    <TableCell>
                      <StageBadge stage={interview.submission.stage} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" aria-label={`Reschedule round ${interview.round} for ${interview.submission.candidate.name}`} onClick={() => setSheet({ interview })}>
                        <Pencil /> Edit
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go(when, p)} />
            </div>
          </div>
        )}
      </div>
      <InterviewSheet key={sheet?.interview?.id ?? "new"} open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)} interview={sheet?.interview} />
    </>
  );
}
