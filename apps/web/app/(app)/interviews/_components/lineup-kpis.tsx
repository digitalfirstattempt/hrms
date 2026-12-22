import { INTERVIEW_RESULT_SELECTED_LABEL, INTERVIEW_STATUS_LABEL } from "@fa/shared";
import { CalendarClock, CalendarDays, CalendarRange, Hourglass, UserCheck, UserX, type LucideIcon } from "lucide-react";
import { KpiStrip } from "@/components/patterns/kpi-strip";
import { StatCard, type StatTone } from "@/components/patterns/stat-card";
import type { InterviewCounts } from "@/lib/interviews";
import { INTERVIEW_KPIS, type InterviewKpi } from "./status-tabs";

const KPI_LOOK: Record<InterviewKpi, { label: string; icon: LucideIcon; tone: StatTone; hint?: string; compare?: string }> = {
  today: { label: "Today", icon: CalendarDays, tone: "primary", compare: "vs yesterday" },
  thisWeek: { label: "This week", icon: CalendarRange, tone: "info", compare: "vs last week" },
  upcoming: { label: "Upcoming", icon: CalendarClock, tone: "primary", hint: "Not started yet" },
  pending: { label: "Pending outcome", icon: Hourglass, tone: "warning", hint: "Time passed, no result yet" },
  selected: { label: INTERVIEW_RESULT_SELECTED_LABEL, icon: UserCheck, tone: "success", compare: "vs last week" },
  noShow: { label: INTERVIEW_STATUS_LABEL.NO_SHOW, icon: UserX, tone: "danger", compare: "vs last week" },
};

/** The number of the period before for a card; Upcoming and Pending are counts of now and have none. */
function previousOf(counts: InterviewCounts, kpi: InterviewKpi): number | undefined {
  return kpi === "upcoming" || kpi === "pending" ? undefined : counts.previous[kpi];
}

/**
 * The KPI strip of the Lineups list (PT-4, T-2462): six cards from one `GET /interviews/counts`, each the total of the
 * list it links to (`hrefFor`) under the caller's scope, independent of the table's time choice and tab. Today compares
 * with yesterday, This week, Selected and No show with last week (Selected and No show count this week, D-22462);
 * Upcoming and Pending have no change line. No counts yet shows the skeleton, a failed read the "can't load" note on
 * every card. Pending is tinted while any interview waits for a result.
 */
export function LineupKpis({
  counts,
  failed,
  hrefFor,
}: {
  /** Leave out while loading. */
  counts: InterviewCounts | undefined;
  /** The counts could not be read. */
  failed: boolean;
  hrefFor: (kpi: InterviewKpi) => string;
}) {
  return (
    <KpiStrip label="Interview numbers">
      {INTERVIEW_KPIS.map((kpi) => {
        const count = counts?.[kpi];
        const { label, icon, tone, hint, compare } = KPI_LOOK[kpi];
        return (
          <StatCard
            key={kpi}
            label={label}
            value={count === undefined ? undefined : String(count)}
            error={failed}
            href={hrefFor(kpi)}
            icon={icon}
            tone={tone}
            hint={hint}
            current={count}
            previous={counts ? previousOf(counts, kpi) : undefined}
            compareLabel={compare}
            highlight={kpi === "pending" && count !== undefined && count > 0}
          />
        );
      })}
    </KpiStrip>
  );
}
