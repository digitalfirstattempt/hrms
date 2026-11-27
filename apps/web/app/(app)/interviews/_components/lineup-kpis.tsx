import { CalendarClock, Hourglass, UserCheck, UserX, type LucideIcon } from "lucide-react";
import { KpiStrip } from "@/components/patterns/kpi-strip";
import { StatCard, type StatTone } from "@/components/patterns/stat-card";
import { KPI_STATUSES, lineupStatusLabel, type LineupStatus } from "./status-tabs";

type KpiStatus = (typeof KPI_STATUSES)[number];

const KPI_LOOK: Record<KpiStatus, { icon: LucideIcon; tone: StatTone; hint?: string }> = {
  SCHEDULED: { icon: CalendarClock, tone: "primary" },
  PENDING: { icon: Hourglass, tone: "warning", hint: "Time passed, no result yet" },
  NO_SHOW: { icon: UserX, tone: "danger" },
  SELECTED: { icon: UserCheck, tone: "success" },
};

/**
 * The KPI strip of the Lineups list (PT-4, T-2377): one card per `KPI_STATUSES`, counted under the same filters as the
 * table and its status tab (T-2395), and a link to that tab. `scope` names the time choice the numbers are for
 * ("Upcoming"). A count still loading shows the skeleton, a failed one the "can't load" note. Pending is tinted while
 * any interview waits for a result. No delta line: the API has no count for the period before (T-2377a).
 */
export function LineupKpis({
  counts,
  failed,
  hrefFor,
  scope,
}: {
  counts: Partial<Record<LineupStatus, number>>;
  /** The statuses whose count could not be read. */
  failed: ReadonlySet<LineupStatus>;
  hrefFor: (status: LineupStatus) => string;
  /** The time choice of the list, as its label. */
  scope: string;
}) {
  return (
    <KpiStrip label={`Interview numbers: ${scope}`}>
      {KPI_STATUSES.map((status) => {
        const count = counts[status];
        const { icon, tone, hint } = KPI_LOOK[status];
        return (
          <StatCard
            key={status}
            label={lineupStatusLabel(status)}
            value={count === undefined ? undefined : String(count)}
            error={failed.has(status)}
            href={hrefFor(status)}
            icon={icon}
            tone={tone}
            hint={hint}
            highlight={status === "PENDING" && count !== undefined && count > 0}
          />
        );
      })}
    </KpiStrip>
  );
}
