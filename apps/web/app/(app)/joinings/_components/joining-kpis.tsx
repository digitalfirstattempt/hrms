import { CalendarCheck, CalendarRange, Hourglass, Percent, UserCheck, UserX, type LucideIcon } from "lucide-react";
import { KpiStrip } from "@/components/patterns/kpi-strip";
import { StatCard, type StatTone } from "@/components/patterns/stat-card";
import { formatPercent } from "@/lib/percent";
import type { JoiningCounts } from "./queries";
import { JOINING_KPIS, joiningKpiValue, type JoiningKpi } from "./views";

const KPI_LOOK: Record<JoiningKpi, { label: string; icon: LucideIcon; tone: StatTone; hint?: string; compareLabel?: string }> = {
  today: { label: "Joining today", icon: CalendarCheck, tone: "primary" },
  thisWeek: { label: "This week", icon: CalendarRange, tone: "info", compareLabel: "vs last week" },
  pending: { label: "Pending", icon: Hourglass, tone: "warning", hint: "Waiting for confirmation" },
  joinedThisMonth: { label: "Joined (month)", icon: UserCheck, tone: "success", compareLabel: "vs last month" },
  notJoinedOrDropped: { label: "Not joined / Dropped (month)", icon: UserX, tone: "danger", hint: "Before or after joining", compareLabel: "vs last month" },
  joiningRatio: { label: "Joining ratio", icon: Percent, tone: "primary", hint: "Joined of joined, not joined and dropped" },
};

/** The ratio as "67%", or a dash when the month has nothing to divide by. */
function shown(kpi: JoiningKpi, current: number | null): string {
  if (current === null) return "—";
  return kpi === "joiningRatio" ? formatPercent(current) : String(current);
}

/**
 * The KPI strip of the Joinings page (T-2434, CH-39; T-2463): one card per `JOINING_KPIS`, each the total of the list
 * view it links to for the same scope (`GET /joinings/counts?month=`), the ratio linking to the month's Joined view. This
 * week and the month cards carry the change line against the week or month before; Today, Pending and the ratio have
 * none. No counts yet shows the skeleton, a failed read the "can't load" note on every card. Pending is tinted while
 * any joining waits.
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
        const value = counts ? joiningKpiValue(kpi, counts) : undefined;
        const { label, icon, tone, hint, compareLabel } = KPI_LOOK[kpi];
        return (
          <StatCard
            key={kpi}
            label={label}
            value={value === undefined ? undefined : shown(kpi, value.current)}
            current={value?.current}
            previous={value?.previous}
            compareLabel={compareLabel}
            error={failed}
            href={hrefFor(kpi)}
            icon={icon}
            tone={tone}
            hint={hint}
            highlight={kpi === "pending" && (value?.current ?? 0) > 0}
          />
        );
      })}
    </KpiStrip>
  );
}
