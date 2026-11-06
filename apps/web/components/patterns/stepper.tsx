import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The progress indicator of a multi-step flow (T-874, D-367): a numbered list of the steps, the
 * current one marked with `aria-current="step"`, done ones with a check, and "Step 2 of 4: Name"
 * as text (the one line a narrow screen shows; the labels hide below `sm`); pass `id` so a step heading can name it with
 * `aria-describedby` and a screen reader hears the count when focus lands there. Display only: the
 * flow's buttons move between steps, so nothing here is clickable.
 */
export function Stepper({ label, steps, current, id }: { label: string; steps: readonly { key: string; label: string }[]; current: number; id?: string }) {
  return (
    <div className="grid gap-2">
      <ol aria-label={label} className="flex items-center gap-2">
        {steps.map((step, index) => {
          const done = index < current;
          const active = index === current;
          return (
            <li key={step.key} aria-current={active ? "step" : undefined} className={cn("flex items-center gap-2 text-sm", index < steps.length - 1 && "flex-1")}>
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular",
                  done && "border-primary bg-primary text-primary-foreground",
                  active && "border-primary text-primary",
                  !done && !active && "text-muted-foreground",
                )}
              >
                {done ? <Check className="size-4" aria-hidden /> : index + 1}
                <span className="sr-only">{done ? " (done) " : active ? " (current) " : " "}{step.label}</span>
              </span>
              <span className={cn("hidden sm:inline", active ? "font-medium" : "text-muted-foreground")} aria-hidden>
                {step.label}
              </span>
              {index < steps.length - 1 && <span className={cn("h-px min-w-3 flex-1", done ? "bg-primary" : "bg-border")} aria-hidden />}
            </li>
          );
        })}
      </ol>
      <p id={id} className="text-xs text-muted-foreground">
        Step {current + 1} of {steps.length}: {steps[current]?.label}
      </p>
    </div>
  );
}
