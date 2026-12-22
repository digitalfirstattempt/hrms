"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { STAGE_DOT } from "@/components/patterns/status-badge";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { stageHref } from "./pipeline-flow";
import { useDashboard } from "./queries";

const STEP = "flex h-full items-center gap-2 rounded-lg px-2 py-2";

/**
 * The map of the work (T-2394, spec 12.2): one numbered step per stage with its count, joined by chevrons. A step is
 * a link to the page that lists that stage (`stageHref`) when the role can open it, plain text otherwise. Counts are
 * the API's (`pipeline` in `GET /dashboard`); roles with no pipeline (Accounts) get no strip. The eight steps fit a
 * desktop card; on a narrower screen only the step row scrolls sideways, inside its own padding.
 */
export function PipelineStrip() {
  const me = useCurrentUser();
  const stageLabel = useStageName();
  const { data } = useDashboard();
  const pipeline = data?.pipeline;
  if (!pipeline) return null;

  return (
    <section aria-labelledby="pipeline-heading" className="min-w-0 rounded-xl border bg-card">
      <div className="px-4 pt-3">
        <h2 id="pipeline-heading" className="text-sm font-semibold">
          How work flows
        </h2>
        <p className="text-xs text-muted-foreground">A candidate moves through these steps. Open a step to see who is in it.</p>
        <p className="text-xs text-muted-foreground">Each step counts a candidate once; {stageLabel("SELECTED")} counts applications.</p>
      </div>
      {/* `relative`: the row is the containing block of its `sr-only` (absolute) text, so that text scrolls with the
          row and cannot widen the page (T-2395). */}
      <ol className="relative flex items-stretch overflow-x-auto p-2">
        {pipeline.map(({ stage, count }, i) => {
          const href = stageHref(stage, me.role);
          const step = (
            <>
              <span className="tabular flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-sm font-semibold">
                <span className="sr-only">Step </span>
                {i + 1}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-xs leading-tight text-muted-foreground">
                  <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", STAGE_DOT[stage])} />
                  {stageLabel(stage)}
                </span>
                <span className="tabular block text-xl font-semibold tracking-tight">{count}</span>
              </span>
            </>
          );
          return (
            <Fragment key={stage}>
              {i > 0 && (
                <li aria-hidden="true" className="flex shrink-0 items-center text-muted-foreground">
                  <ChevronRight className="size-3" />
                </li>
              )}
              <li className="min-w-[7.25rem] flex-1">
                {href ? (
                  <Link href={href} className={cn(STEP, "hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring")}>
                    {step}
                  </Link>
                ) : (
                  <div className={STEP}>{step}</div>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </section>
  );
}
