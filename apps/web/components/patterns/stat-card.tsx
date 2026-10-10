import Link from "next/link";
import { TrendingDown, TrendingUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type StatCardProps = {
  label: string;
  /** Leave out to show the loading skeleton. */
  value?: string;
  /** Percent change; shown with `deltaLabel` ("vs last month"). */
  delta?: number;
  deltaLabel?: string;
  /** Makes the whole card a link to the page that lists what it counts. */
  href?: string;
  /** Replaces the value with a short "can't load" note. */
  error?: boolean;
};

/** KPI tile: label, value, optional delta and link. No `value` renders the loading skeleton. */
export function StatCard({ label, value, delta, deltaLabel, href, error }: StatCardProps) {
  const card = (
    <Card className={cn("gap-0 py-0", href && "transition-colors group-hover/stat:bg-muted/50 group-focus-visible/stat:ring-2 group-focus-visible/stat:ring-ring")}>
      <CardContent className="p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {error ? (
          <p className="mt-2 text-sm text-muted-foreground">Couldn&rsquo;t load this number.</p>
        ) : value === undefined ? (
          <Skeleton className="mt-2 h-7 w-20" />
        ) : (
          <p className="tabular mt-1 text-2xl font-semibold tracking-tight">{value}</p>
        )}
        {delta !== undefined && !error && (
          <p className={cn("mt-1 flex items-center gap-1 text-xs font-medium", delta >= 0 ? "text-success" : "text-danger")}>
            {delta >= 0 ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
            {delta >= 0 ? "+" : ""}
            {delta}%{deltaLabel ? ` ${deltaLabel}` : ""}
          </p>
        )}
      </CardContent>
    </Card>
  );
  if (!href) return card;
  return (
    <Link href={href} className="group/stat block rounded-xl outline-none">
      {card}
    </Link>
  );
}
