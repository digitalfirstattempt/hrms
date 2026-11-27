import { Check, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** One step of a flow. `subtitle`, `icon` and `value` show only in the `tabs` variant. */
export type StepperStep = {
  key: string;
  label: string;
  /** One line under the title ("Who is going"). */
  subtitle?: string;
  /** Shown in the marker with the step number as a small badge on it, while the step is not done. */
  icon?: LucideIcon;
  /** What was chosen in a done step (a job title, a client), shown under its title. */
  value?: string | null;
};

/**
 * The progress indicator of a multi-step flow (T-874, D-367): a numbered list of the steps, the
 * current one marked with `aria-current="step"`, done ones with a check, and "Step 2 of 4: Name"
 * as text (the one line a narrow screen shows; the labels hide below `sm`); pass `id` so a step heading can name it with
 * `aria-describedby` and a screen reader hears the count when focus lands there. Without `onSelect` it is display
 * only and the flow's buttons move between steps. With `onSelect` (T-2374, D-22374) each step whose index passes
 * `reachable` (default: every step) is a button that opens it; `done` overrides which steps show a check.
 *
 * `variant="tabs"` (T-2386, D-22386, spec PT-7) is the step tabs of a full-page wizard: a row of tabs with the numbered
 * icon (the number alone without an `icon`), the title, a one-line subtitle and, on a done step, the value chosen in it. It scrolls sideways on a phone and
 * prints no "Step n of N" line: `WizardLayout` shows that in its card.
 */
export function Stepper({
  label,
  steps,
  current,
  id,
  onSelect,
  reachable,
  done: doneAt,
  variant = "line",
}: {
  label: string;
  steps: readonly StepperStep[];
  current: number;
  id?: string;
  onSelect?: (index: number) => void;
  reachable?: (index: number) => boolean;
  done?: (index: number) => boolean;
  variant?: "line" | "tabs";
}) {
  const tabs = variant === "tabs";
  return (
    <div className={cn("grid gap-2", tabs && "relative min-w-0 overflow-x-auto")}>
      <ol aria-label={label} className={cn("flex items-center gap-2", tabs && "items-stretch gap-0 border-b")}>
        {steps.map((step, index) => {
          const active = index === current;
          const done = !active && (doneAt ? doneAt(index) : index < current);
          const Icon = step.icon;
          const stepNumber = <span data-slot="step-number">{index + 1}</span>;
          const markerFace = done ? (
            <Check className="size-4" aria-hidden />
          ) : Icon && tabs ? (
            <>
              <Icon className="size-4" aria-hidden />
              <span className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full border border-current bg-card text-[10px] leading-none font-semibold">
                {stepNumber}
              </span>
            </>
          ) : (
            stepNumber
          );
          const state = <span className="sr-only">{done ? " (done) " : active ? " (current) " : " "}{step.label}</span>;
          const circle = (
            <span
              className={cn(
                "relative flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular",
                done && "border-primary bg-primary text-primary-foreground",
                active && "border-primary text-primary",
                active && tabs && "bg-primary-soft",
                !done && !active && "text-muted-foreground",
              )}
            >
              {markerFace}
              {state}
            </span>
          );
          const marker = tabs ? (
            <>
              {circle}
              <span className="grid min-w-0 text-left" aria-hidden>
                <span className={cn("truncate text-sm", active ? "font-medium text-foreground" : done ? "text-foreground" : "text-muted-foreground")}>{step.label}</span>
                {step.subtitle && <span className="truncate text-xs text-muted-foreground">{step.subtitle}</span>}
                {done && step.value && <span className="truncate text-xs font-medium text-primary">{step.value}</span>}
              </span>
            </>
          ) : (
            <>
              {circle}
              <span className={cn("hidden sm:inline", active ? "font-medium" : "text-muted-foreground")} aria-hidden>
                {step.label}
              </span>
            </>
          );
          const canOpen = onSelect !== undefined && !active && (reachable ? reachable(index) : true);
          const inner = tabs ? "flex w-full min-w-0 items-start gap-3 px-3 py-3" : "flex items-center gap-2";
          return (
            <li
              key={step.key}
              aria-current={active ? "step" : undefined}
              className={cn(
                "flex items-center gap-2 text-sm",
                !tabs && index < steps.length - 1 && "flex-1",
                tabs && "min-w-44 flex-1 border-b-2 border-transparent",
                tabs && active && "border-primary",
              )}
            >
              {canOpen ? (
                <button type="button" onClick={() => onSelect(index)} className={cn(inner, "rounded-md outline-none hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50")}>
                  {marker}
                </button>
              ) : (
                <span className={inner}>{marker}</span>
              )}
              {!tabs && index < steps.length - 1 && <span className={cn("h-px min-w-3 flex-1", done ? "bg-primary" : "bg-border")} aria-hidden />}
            </li>
          );
        })}
      </ol>
      {!tabs && (
        <p id={id} className="text-xs text-muted-foreground">
          Step {current + 1} of {steps.length}: {steps[current]?.label}
        </p>
      )}
    </div>
  );
}
