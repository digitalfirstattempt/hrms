import { cn } from "@/lib/utils";
import { percentOfTarget, targetText } from "./format";

/** "12 of 40" with a thin bar under it. With no target (0) it is only the number. */
export function TargetMeter({ label, actual, target, className }: { label: string; actual: number; target: number; className?: string }) {
  return (
    <div className={cn("grid min-w-24 gap-1", className)}>
      <span className="tabular text-sm">{targetText(actual, target)}</span>
      {target > 0 && (
        <progress
          value={percentOfTarget(actual, target)}
          max={100}
          aria-label={`${label}: ${actual} of ${target}`}
          className="h-1.5 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
        />
      )}
    </div>
  );
}
