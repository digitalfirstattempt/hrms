import { cn } from "@/lib/utils";

export function Logo({ className, withName = true }: { className?: string; withName?: boolean }) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-[13px] font-bold tracking-tight text-primary-foreground">
        FA
      </div>
      {withName && (
        <div className="grid leading-tight">
          <span className="truncate text-sm font-semibold text-foreground">First Attempt</span>
          <span className="truncate text-xs text-muted-foreground">HRMS</span>
        </div>
      )}
    </div>
  );
}
