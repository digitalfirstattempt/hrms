import { Filter } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { STAGE_DOT } from "@/components/patterns/status-badge";
import { formatPercent } from "@/lib/percent";
import { cn } from "@/lib/utils";
import type { MyOverview } from "./queries";
import { useStageName } from "@/lib/pipeline-config";

/** The step's share of the one before; a dash when nothing reached the step before. */
function sharePrevious(reached: number, previous: number) {
  return formatPercent(previous > 0 ? (reached / previous) * 100 : null);
}

/**
 * The person's funnel (T-782, F-068): of the submissions made this month, how many reached each stage. The API counts
 * every step; the bar is a picture of the number printed beside it. Dropped is shown apart: it is a way out, not a step.
 */
export function Funnel({ data }: { data: MyOverview }) {
  const stageLabel = useStageName();
  const first = data.funnel[0]?.reached ?? 0;
  if (first === 0) {
    return <EmptyState compact icon={Filter} title="No submissions this month" hint="Put a candidate forward and your funnel starts here." />;
  }
  return (
    <div className="grid gap-3 rounded-xl border bg-card p-4">
      <ol className="grid gap-3" aria-label="Submissions that reached each stage">
        {data.funnel.map((step, index) => {
          const previous = data.funnel[index - 1]?.reached ?? 0;
          return (
            <li key={step.stage} className="grid gap-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium">{stageLabel(step.stage)}</span>
                <span className="tabular text-muted-foreground">
                  <span className="font-semibold text-foreground">{step.reached}</span>
                  {index > 0 && ` · ${sharePrevious(step.reached, previous)} of ${stageLabel(data.funnel[index - 1]?.stage ?? step.stage)}`}
                </span>
              </div>
              <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
                <div className={cn("h-full rounded-full", STAGE_DOT[step.stage])} style={{ width: `${Math.max(2, Math.round((step.reached / first) * 100))}%` }} />
              </div>
            </li>
          );
        })}
      </ol>
      <p className="border-t pt-3 text-sm text-muted-foreground">
        <span className="tabular font-semibold text-foreground">{data.dropped}</span> of these {first} are {stageLabel("DROPPED").toLowerCase()} now.
        A candidate counts at a stage once they reached it, even if they moved on or were dropped later.
      </p>
    </div>
  );
}
