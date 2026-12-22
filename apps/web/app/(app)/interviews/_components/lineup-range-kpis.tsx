import { INTERVIEW_RESULT_SELECTED_LABEL, INTERVIEW_STATUS_LABEL } from "@fa/shared";
import { CalendarPlus, ClipboardList, Repeat, UserCheck, UserX, type LucideIcon } from "lucide-react";
import { KpiStrip } from "@/components/patterns/kpi-strip";
import { StatCard, type StatTone } from "@/components/patterns/stat-card";
import type { Lineup, LineupCountsData } from "@/lib/interviews";
import { daysInRange } from "@/lib/datetime";

const CARDS = ["total", "fresh", "rescheduled", "selected", "noShow"] as const;
type Card = (typeof CARDS)[number];

const LOOK: Record<Card, { label: string; icon: LucideIcon; tone: StatTone; kind?: Lineup }> = {
  total: { label: "Total line-ups", icon: ClipboardList, tone: "primary" },
  fresh: { label: "Fresh", icon: CalendarPlus, tone: "info", kind: "FRESH" },
  rescheduled: { label: "Rescheduled", icon: Repeat, tone: "warning", kind: "RESCHEDULED" },
  selected: { label: INTERVIEW_RESULT_SELECTED_LABEL, icon: UserCheck, tone: "success" },
  noShow: { label: INTERVIEW_STATUS_LABEL.NO_SHOW, icon: UserX, tone: "danger" },
};

/** The change line's words for a range of `days` India days: "vs previous day", "vs previous 7 days". */
export function rangeCompareLabel(days: number): string {
  return days === 1 ? "vs previous day" : `vs previous ${days} days`;
}

/**
 * The KPI strip of the line-up sheet (PT-4, T-2462): Total, Fresh and Rescheduled line-ups (the agency's line-up rule,
 * D-1764) and Selected and No show rounds for the chosen India day range, each with the change against the range of
 * equal length before (`GET /interviews/lineup` `previous`). Fresh and Rescheduled open their tab of the sheet
 * (`hrefFor`). No counts yet shows the skeleton, a failed read the "can't load" note on every card.
 */
export function LineupRangeKpis({
  counts,
  failed,
  from,
  to,
  hrefFor,
}: {
  /** Leave out while loading. */
  counts: LineupCountsData | undefined;
  failed: boolean;
  from: string;
  to: string;
  hrefFor: (kind: Lineup) => string;
}) {
  const compare = rangeCompareLabel(daysInRange(from, to));
  return (
    <KpiStrip label="Line-up numbers">
      {CARDS.map((card) => {
        const count = counts?.[card];
        const { label, icon, tone, kind } = LOOK[card];
        return (
          <StatCard
            key={card}
            label={label}
            value={count === undefined ? undefined : String(count)}
            error={failed}
            href={kind ? hrefFor(kind) : undefined}
            icon={icon}
            tone={tone}
            current={count}
            previous={counts?.previous?.[card]}
            compareLabel={compare}
          />
        );
      })}
    </KpiStrip>
  );
}
