import { Check } from "lucide-react";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { cn } from "@/lib/utils";

export type ActivityStepState = "done" | "current" | "upcoming";

export type ActivityStep = {
  key: string;
  label: string;
  state: ActivityStepState;
  /** ISO instant the step happened; shown as "9 Oct 2026, 12:30 pm" in India time. */
  at?: string | null;
};

const STATE_WORD: Record<ActivityStepState, string> = {
  done: "done",
  current: "current",
  upcoming: "upcoming",
};

/**
 * The activity stepper at the bottom of a record under review (PT-11, T-2385, D-22385): Application submitted →
 * Documents uploaded → Under review → Approved, each with its date and time. Horizontal from `sm`, a vertical list
 * on a phone. Display only; the API says which step is done.
 */
export function ActivityStepper({ steps, label = "Activity" }: { steps: ActivityStep[]; label?: string }) {
  if (steps.length === 0) return null;
  return (
    <ol aria-label={label} className="flex flex-col gap-4 sm:flex-row sm:gap-2">
      {steps.map((step, index) => {
        const done = step.state === "done";
        const current = step.state === "current";
        const last = index === steps.length - 1;
        return (
          <li
            key={step.key}
            data-state={step.state}
            aria-current={current ? "step" : undefined}
            className={cn("flex gap-3 sm:flex-col sm:gap-2", !last && "sm:flex-1")}
          >
            <div className="flex flex-col items-center gap-1 sm:flex-row">
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular",
                  done && "border-success bg-success text-background",
                  current && "border-primary bg-primary-soft text-primary",
                  !done && !current && "text-muted-foreground",
                )}
              >
                {done ? <Check className="size-4" aria-hidden="true" /> : index + 1}
              </span>
              {!last && <span className={cn("w-px flex-1 sm:h-px sm:w-auto", done ? "bg-success" : "bg-border")} aria-hidden="true" />}
            </div>
            <div className="min-w-0 pb-1 text-sm">
              <p className={cn(current ? "font-semibold" : done ? "font-medium" : "text-muted-foreground")}>
                {step.label}
                <span className="sr-only"> ({STATE_WORD[step.state]})</span>
              </p>
              <p className="text-xs text-muted-foreground">{step.at ? formatDateTimeWithYear(step.at) : current ? "In progress" : "—"}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
