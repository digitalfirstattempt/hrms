import { TrendingDown, TrendingUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** KPI tile. Omit `value` to render the loading skeleton. */
export function StatCard({ label, value, delta }: { label: string; value?: string; delta?: number }) {
  return (
    <Card className="gap-0 py-0">
      <CardContent className="p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {value === undefined ? (
          <Skeleton className="mt-2 h-7 w-20" />
        ) : (
          <p className="tabular mt-1 text-2xl font-semibold tracking-tight">{value}</p>
        )}
        {delta !== undefined && (
          <p className={cn("mt-1 flex items-center gap-1 text-xs font-medium", delta >= 0 ? "text-success" : "text-danger")}>
            {delta >= 0 ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
            {delta >= 0 ? "+" : ""}
            {delta}% vs last month
          </p>
        )}
      </CardContent>
    </Card>
  );
}
