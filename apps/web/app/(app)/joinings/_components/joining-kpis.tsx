import { CalendarCheck, Hourglass, UserCheck, UserX, type LucideIcon } from "lucide-react";
import { KpiStrip } from "@/components/patterns/kpi-strip";
import { StatCard, type StatTone } from "@/components/patterns/stat-card";
import type { JoiningCounts } from "./queries";
import { JOINING_KPIS, type JoiningKpi } from "./views";

const KPI_LOOK: Record<JoiningKpi, { label: string; icon: LucideIcon; tone: StatTone; hint?: string }> = {
  today: { label: "Joining today", icon: CalendarCheck, tone: "primary" },
  pending: { label: "Pending", icon: Hourglass, tone: "warning", hint: "Waiting for confirmation" },
  joinedThisMonth: { label: "Joined this month", icon: UserCheck, tone: "success" },
  dropped: { label: "Dropped", icon: UserX, tone: "danger", hint: "Before or after joining" },
};

/**
 * The KPI strip of the Joinings page (T-2434, CH-39): one card per `JOINING_KPIS`, each the total of the list view it
 * links to for the same scope (`GET /joinings/counts`). No counts yet shows the skeleton, a failed read the "can't load"
 * note on every card. Pending is tinted while any joining waits. No delta line: the API has no count for the period before.
 */
export function JoiningKpis({
  counts,
  failed,
  hrefFor,
}: {
  /** Leave out while loading. */
  counts: JoiningCounts | undefined;
  /** The counts could not be read. */
  failed: boolean;
  hrefFor: (kpi: JoiningKpi) => string;
}) {
  return (
    <KpiStrip label="Joining numbers">
      {JOINING_KPIS.map((kpi) => {
        const count = counts?.[kpi];
        const { label, icon, tone, hint } = KPI_LOOK[kpi];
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
            highlight={kpi === "pending" && count !== undefined && count > 0}
          />
        );
      })}
    </KpiStrip>
  );
}
