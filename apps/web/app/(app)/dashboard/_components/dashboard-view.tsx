"use client";

import { StatCard } from "@/components/patterns/stat-card";
import { STAGE_DOT } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { errorMessage } from "@/lib/api/errors";
import { cn } from "@/lib/utils";
import { tileValue } from "./format";
import { useDashboard, type Dashboard } from "./queries";
import { useStageName } from "@/lib/pipeline-config";

const SKELETON_TILES = 8;

/** KPI tiles and the pipeline strip for the signed-in role. Every number is counted by the API. */
export function DashboardView() {
  const { data, isPending, error, refetch, isFetching } = useDashboard();

  return (
    <div className="space-y-6">
      {error && !data && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p>{errorMessage(error)}</p>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            Try again
          </Button>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {isPending
          ? Array.from({ length: SKELETON_TILES }, (_, i) => <StatCard key={i} label="Loading" />)
          : data?.tiles.map((tile) => <StatCard key={tile.key} label={tile.label} value={tileValue(tile)} href={tile.href} />)}
        {error && !data && Array.from({ length: 4 }, (_, i) => <StatCard key={i} label="—" error />)}
      </div>
      {data?.pipeline && <PipelineStrip pipeline={data.pipeline} />}
    </div>
  );
}

function PipelineStrip({ pipeline }: { pipeline: NonNullable<Dashboard["pipeline"]> }) {
  const stageLabel = useStageName();
  return (
    <section aria-labelledby="pipeline-heading">
      <h2 id="pipeline-heading" className="mb-3 text-sm font-semibold">
        Pipeline by stage
      </h2>
      <Card className="py-0">
        <CardContent className="grid grid-cols-2 gap-px bg-border p-0 sm:grid-cols-4 lg:grid-cols-8">
          {pipeline.map(({ stage, count }) => (
            <div key={stage} className="bg-card p-3">
              <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <span className={cn("size-1.5 shrink-0 rounded-full", STAGE_DOT[stage])} />
                {stageLabel(stage)}
              </p>
              <p className="tabular mt-1 text-xl font-semibold tracking-tight">{count}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </section>
  );
}
