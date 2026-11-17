import Link from "next/link";
import { TrendingDown, TrendingUp, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export type StatTone = "primary" | "success" | "warning" | "danger" | "info";

/** The icon chip's colours per tone, as in the Figma StatCard. */
const ICON_TONE: Record<StatTone, string> = {
  primary: "bg-primary-soft text-primary",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
};

/** A highlighted tile (something waits) takes a tinted card and border in its tone. */
const HIGHLIGHT_TONE: Record<StatTone, string> = {
  primary: "border-primary/40 bg-primary-soft/40",
  success: "border-success/40 bg-success-soft/40",
  warning: "border-warning/50 bg-warning-soft/50",
  danger: "border-danger/50 bg-danger-soft/50",
  info: "border-info/40 bg-info-soft/40",
};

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
  /** Icon in a soft chip beside the label (dashboard tiles). */
  icon?: LucideIcon;
  /** Colour of the icon chip and of the highlight. */
  tone?: StatTone;
  /** Tints the card in `tone`: use it only when the number needs action. */
  highlight?: boolean;
  /** One short line under the value. */
  hint?: string;
};

/** KPI tile: label, value, optional icon, hint, delta and link. No `value` renders the loading skeleton. */
export function StatCard({ label, value, delta, deltaLabel, href, error, icon: Icon, tone = "primary", highlight, hint }: StatCardProps) {
  const card = (
    <Card
      className={cn(
        "h-full gap-0 py-0",
        highlight && HIGHLIGHT_TONE[tone],
        href && "transition-colors group-hover/stat:bg-muted/50 group-focus-visible/stat:ring-2 group-focus-visible/stat:ring-ring",
      )}
    >
      <CardContent className="p-4">
        <div className={cn(Icon && "flex items-center gap-3")}>
          {Icon && (
            <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", ICON_TONE[tone])}>
              <Icon className="size-4" aria-hidden="true" />
            </span>
          )}
          <p className="line-clamp-2 text-xs font-medium text-muted-foreground">{label}</p>
        </div>
        {error ? (
          <p className="mt-2 text-sm text-muted-foreground">Couldn&rsquo;t load this number.</p>
        ) : value === undefined ? (
          <Skeleton className="mt-2 h-7 w-20" />
        ) : (
          <p className={cn("tabular text-2xl font-semibold tracking-tight", Icon ? "mt-3" : "mt-1")}>{value}</p>
        )}
        {hint && !error && value !== undefined && <p className="mt-1 truncate text-xs text-muted-foreground">{hint}</p>}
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
    <Link href={href} className="group/stat block h-full rounded-xl outline-none">
      {card}
    </Link>
  );
}
