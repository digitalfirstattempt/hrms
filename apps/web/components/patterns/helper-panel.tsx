import { Check, Lightbulb, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The right panel of a create wizard (T-2386, D-22386, spec PT-7): an icon, "A new <thing>" with one line on what it is,
 * the steps as a checklist (ticked by `done`, the current one bold) and a "Good to know" box with 2–3 bullets.
 */
export function HelperPanel({
  icon: Icon,
  title,
  line,
  steps,
  current,
  done,
  tips,
}: {
  icon: LucideIcon;
  /** "A new requirement". */
  title: string;
  line: string;
  steps: readonly { key: string; label: string }[];
  current: number;
  done: (index: number) => boolean;
  tips: readonly string[];
}) {
  return (
    <aside aria-label="Help" className="grid content-start gap-4 rounded-xl border bg-muted/40 p-4 text-sm">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="grid gap-0.5">
          <p className="font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{line}</p>
        </div>
      </div>
      <ol className="grid gap-2" aria-label="Steps">
        {steps.map((step, index) => {
          const ticked = done(index);
          return (
            <li key={step.key} className={cn("flex items-center gap-2", index === current ? "font-medium" : "text-muted-foreground")}>
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-full border text-xs tabular",
                  ticked && "border-primary bg-primary text-primary-foreground",
                )}
              >
                {ticked ? <Check className="size-3" aria-hidden /> : index + 1}
              </span>
              <span>
                {step.label}
                {ticked && <span className="sr-only"> (done)</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {tips.length > 0 && (
        <div className="grid gap-2 rounded-lg border bg-card p-3">
          <p className="flex items-center gap-1.5 font-medium">
            <Lightbulb className="size-4 text-warning" aria-hidden /> Good to know
          </p>
          <ul className="grid list-disc gap-1 pl-4 text-xs text-muted-foreground">
            {tips.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
