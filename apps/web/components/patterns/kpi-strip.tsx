import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * KPI strip (PT-4, T-2384): `StatCard`s in one row of equal columns. On a phone the row scrolls sideways instead of
 * wrapping, each card keeping a readable width. `label` names the group for screen readers ("Lineup numbers").
 */
export function KpiStrip({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-1 *:min-w-44 *:shrink-0 *:snap-start",
        "md:grid md:auto-cols-fr md:grid-flow-col md:overflow-visible md:*:min-w-0",
        className,
      )}
    >
      {children}
    </div>
  );
}
