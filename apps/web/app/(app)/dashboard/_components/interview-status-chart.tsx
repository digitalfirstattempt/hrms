"use client";

import { INTERVIEW_OUTCOME_LABEL, canManage, todaysInterviewsHref, type InterviewOutcome } from "@fa/shared";
import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EmptyState } from "@/components/patterns/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { DashboardCard } from "./dashboard-card";
import { useDashboard } from "./queries";

/** Chart colours in the design system's order; the legend's counts carry the numbers, so colour is never the only cue. */
const OUTCOME_STYLE: Record<InterviewOutcome, { stroke: string; dot: string }> = {
  SCHEDULED: { stroke: "stroke-chart-5", dot: "bg-chart-5" },
  COMPLETED: { stroke: "stroke-chart-1", dot: "bg-chart-1" },
  NO_SHOW: { stroke: "stroke-chart-3", dot: "bg-chart-3" },
  SELECTED: { stroke: "stroke-chart-2", dot: "bg-chart-2" },
};

const RADIUS = 48;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** Space between two segments, in SVG units. */
const GAP = 2;

/**
 * Today's interviews by outcome (T-776, F-083): a donut for the Owner and Manager. The API counts each segment
 * (`interviewOutcomes` in `GET /dashboard`, cancelled left out); a segment opens the Interviews Today list narrowed to it.
 * The donut is a picture of the legend: the legend links are the accessible, keyboard way in.
 */
export function InterviewStatusChart() {
  const me = useCurrentUser();
  const { data, isPending } = useDashboard();
  const outcomes = data?.interviewOutcomes;

  if (!canManage(me.role)) return null;
  // An error shows once, in the dashboard's own banner.
  if (!isPending && !outcomes) return null;

  return (
    <DashboardCard id="interview-status-heading" title="Today's interview status" action={{ href: todaysInterviewsHref(), label: "View all" }}>
      {!outcomes ? <Skeleton className="h-44 rounded-lg" /> : <Chart outcomes={outcomes} />}
    </DashboardCard>
  );
}

function Chart({ outcomes }: { outcomes: readonly { outcome: InterviewOutcome; count: number }[] }) {
  const router = useRouter();
  const stageLabel = useStageName();
  const total = outcomes.reduce((sum, o) => sum + o.count, 0);

  if (total === 0) {
    return <EmptyState compact icon={CalendarDays} title="No interviews today" hint="Scheduled, completed, no show and selected rounds appear here. Cancelled rounds are not counted." />;
  }

  const visible = outcomes.filter((o) => o.count > 0);
  const gap = visible.length > 1 ? GAP : 0;
  const arcs = visible.map(({ outcome, count }, i) => {
    const before = visible.slice(0, i).reduce((sum, o) => sum + o.count, 0);
    return { outcome, count, length: Math.max((count / total) * CIRCUMFERENCE - gap, 0.5), offset: (before / total) * CIRCUMFERENCE };
  });

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative size-36 shrink-0">
        <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden="true">
          <circle cx="60" cy="60" r={RADIUS} fill="none" strokeWidth="16" className="stroke-border" />
          {arcs.map(({ outcome, count, length, offset: start }) => (
            <circle
              key={outcome}
              cx="60"
              cy="60"
              r={RADIUS}
              fill="none"
              strokeWidth="16"
              strokeDasharray={`${length} ${CIRCUMFERENCE - length}`}
              strokeDashoffset={-start}
              className={cn("cursor-pointer", OUTCOME_STYLE[outcome].stroke)}
              onClick={() => router.push(todaysInterviewsHref(outcome))}
            >
              <title>{`${INTERVIEW_OUTCOME_LABEL[outcome]}: ${count}`}</title>
            </circle>
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xs text-muted-foreground">Total</span>
          <span className="tabular text-2xl font-bold">{total}</span>
        </div>
      </div>
      <ul className="grid w-full flex-1 gap-1 text-sm" aria-label="Interviews today by status">
        {outcomes.map(({ outcome, count }) => (
          <li key={outcome}>
            <Link href={todaysInterviewsHref(outcome)} className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
              <span className="flex items-center gap-2">
                <span className={cn("size-2.5 shrink-0 rounded-full", OUTCOME_STYLE[outcome].dot)} aria-hidden="true" />
                {INTERVIEW_OUTCOME_LABEL[outcome]}
              </span>
              <span className="tabular font-semibold">{count}</span>
            </Link>
          </li>
        ))}
        <li className="px-2 pt-1 text-xs text-muted-foreground">Cancelled rounds are not counted. Candidate selected means the round was completed and the candidate is now at {stageLabel("SELECTED")} or {stageLabel("JOINED")}.</li>
      </ul>
    </div>
  );
}
