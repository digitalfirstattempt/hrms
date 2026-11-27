import { Check, Info } from "lucide-react";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { formatDateTime } from "@/lib/datetime";
import { cn } from "@/lib/utils";

export type TimelineStepState = "done" | "current" | "upcoming";

/** One step of a `StatusTimeline`: its label, state and, once it happened, when (ISO instant) and who did it. */
export type TimelineStep = {
  id: string;
  label: string;
  state: TimelineStepState;
  at?: string | null;
  by?: string | null;
};

const STATE_TEXT: Record<TimelineStepState, string> = { done: "Done", current: "Current step", upcoming: "Upcoming" };

/** The "9 Oct, 5:30 pm · by Deepa" line under a step; empty for a step with neither. */
export function timelineStepMeta(step: Pick<TimelineStep, "at" | "by">) {
  const parts = [step.at ? formatDateTime(step.at) : null, step.by ? `by ${step.by}` : null].filter(Boolean);
  return parts.join(" · ");
}

/**
 * Read-only status timeline (PT-13, T-2387, D-22387) for someone following a record from outside (a vendor's
 * registration, a request): "Current status" with a pill, then the steps top to bottom, each a dot (done: a check,
 * current: a ring, upcoming: hollow) with its date, time and who. `note` is the info line on how the user hears about
 * changes; `nextSteps` sits under it. Pure props: the caller builds the steps from its own record.
 */
export function StatusTimeline({
  status,
  steps,
  note,
  nextSteps,
}: {
  status: { label: string; tone?: Tone };
  steps: readonly TimelineStep[];
  note?: React.ReactNode;
  nextSteps?: React.ReactNode;
}) {
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Current status</h3>
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
      </div>
      <ol className="grid">
        {steps.map((step, index) => {
          const meta = timelineStepMeta(step);
          const last = index === steps.length - 1;
          return (
            <li
              key={step.id}
              data-state={step.state}
              aria-current={step.state === "current" ? "step" : undefined}
              className="relative grid grid-cols-[1.25rem_minmax(0,1fr)] gap-3 pb-4 last:pb-0"
            >
              {!last && (
                <span
                  aria-hidden
                  className={cn("absolute top-6 bottom-0 left-[0.5625rem] w-0.5", step.state === "done" ? "bg-success" : "bg-border")}
                />
              )}
              <span
                aria-hidden
                className={cn(
                  "relative mt-0.5 flex size-5 items-center justify-center rounded-full",
                  step.state === "done" && "bg-success text-background",
                  step.state === "current" && "border-2 border-primary bg-primary-soft",
                  step.state === "upcoming" && "border-2 border-border bg-background",
                )}
              >
                {step.state === "done" && <Check className="size-3" />}
                {step.state === "current" && <span className="size-2 rounded-full bg-primary" />}
              </span>
              <div className="grid min-w-0 gap-0.5">
                <p className={cn("text-sm", step.state === "upcoming" ? "text-muted-foreground" : "font-medium")}>
                  {step.label}
                  <span className="sr-only"> ({STATE_TEXT[step.state]})</span>
                </p>
                {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      {note && (
        <div className="flex gap-2 rounded-md bg-info-soft px-3 py-2 text-sm text-info">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0">{note}</div>
        </div>
      )}
      {nextSteps && (
        <div className="grid gap-1">
          <h4 className="text-sm font-semibold">Next steps</h4>
          <div className="text-sm text-muted-foreground">{nextSteps}</div>
        </div>
      )}
    </div>
  );
}
