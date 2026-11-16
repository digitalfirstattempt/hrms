"use client";

import { ChevronRight } from "lucide-react";
import { Fragment } from "react";
import { STAGE_DOT } from "@/components/patterns/status-badge";
import { useStageName } from "@/lib/pipeline-config";
import { cn } from "@/lib/utils";
import { useDashboard } from "./queries";

/**
 * The Figma pipeline strip: one step per stage with its count, joined by chevrons. Counts are the API's (`pipeline` in `GET /dashboard`); roles with no pipeline (Accounts) get none.
 */
export function PipelineStrip() {
  const stageLabel = useStageName();
  const { data } = useDashboard();
  const pipeline = data?.pipeline;
  if (!pipeline) return null;

  return (
    <section aria-labelledby="pipeline-heading" className="rounded-xl border bg-card">
      <h2 id="pipeline-heading" className="sr-only">
        Pipeline by stage
      </h2>
      <ol className="flex items-stretch overflow-x-auto p-2">
        {pipeline.map(({ stage, count }, i) => (
          <Fragment key={stage}>
            {i > 0 && (
              <li aria-hidden="true" className="flex shrink-0 items-center text-muted-foreground">
                <ChevronRight className="size-4" />
              </li>
            )}
            <li className="min-w-28 flex-1">
              <div className="flex h-full items-center gap-2.5 rounded-lg px-2.5 py-2">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                  <span className={cn("size-2.5 rounded-full", STAGE_DOT[stage])} />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs leading-tight text-muted-foreground">{stageLabel(stage)}</span>
                  <span className="tabular block text-xl font-semibold tracking-tight">{count}</span>
                </span>
              </div>
            </li>
          </Fragment>
        ))}
      </ol>
    </section>
  );
}
