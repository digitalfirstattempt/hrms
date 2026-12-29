import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Minus, TrendingDown, TrendingUp, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { statDelta, statDeltaText, type DeltaDirection } from "./stat-delta";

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

/** The delta line's colour and arrow: green up, red down, grey flat (PT-4). */
const DELTA_STYLE: Record<DeltaDirection, { className: string; icon: LucideIcon }> = {
  up: { className: "text-success", icon: ArrowUpRight },
  down: { className: "text-danger", icon: ArrowDownRight },
  flat: { className: "text-muted-foreground", icon: Minus },
};

type StatCardProps = {
  label: string;
  /** Leave out to show the loading skeleton. */
  value?: string;
  /** Percent change; shown with `deltaLabel` ("vs last month"). Prefer `current` + `previous`, which compute it. */
  delta?: number;
  deltaLabel?: string;
  /** The number now and in the period before: together they draw the delta line "up 25.2% vs last month" (PT-4). */
  current?: number | null;
  previous?: number | null;
  /** The period the delta compares with; default "vs last month". */
  compareLabel?: string;
  /** Makes the whole card a link to the page that lists what it counts. */
  href?: string;
  /** A second small link under the value ("Show only these"), e.g. to filter the list below. */
  secondary?: { label: string; href: string };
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

/** The longest part of a value that cannot wrap. From ₹1,00,000.00 up it does not fit a six-across tile at full size, so it is set smaller (T-2507). */
const longestWord = (value: string) => Math.max(...value.split(" ").map((word) => word.length));

/**
 * KPI tile: label, value, optional tinted icon chip, hint, delta line, secondary link and link. No `value` renders the
 * loading skeleton. In a card too narrow for both, the chip hides so the label stays whole (T-2567). With `secondary` the card itself is not one big link (links cannot nest): `href` then sits on the value.
 */
export function StatCard({
  label,
  value,
  delta,
  deltaLabel,
  current,
  previous,
  compareLabel,
  href,
  secondary,
  error,
  icon: Icon,
  tone = "primary",
  highlight,
  hint,
}: StatCardProps) {
  const ready = !error && value !== undefined;
  const computed = statDelta(current, previous);
  const wholeLink = href && !secondary;
  const card = (
    <Card
      className={cn(
        "h-full gap-0 py-0",
        highlight && HIGHLIGHT_TONE[tone],
        wholeLink && "transition-colors group-hover/stat:bg-muted/50 group-focus-visible/stat:ring-2 group-focus-visible/stat:ring-ring",
      )}
    >
      <CardContent className="@container p-4">
        <div className={cn(Icon && "flex items-center gap-3")}>
          {Icon && (
            <span data-slot="stat-icon" className={cn("hidden size-9 shrink-0 items-center @[8rem]:flex justify-center rounded-lg", ICON_TONE[tone])}>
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
          <p className={cn("tabular font-semibold tracking-tight wrap-anywhere", longestWord(value) > 11 ? "text-base leading-8 min-[1400px]:text-lg min-[1400px]:leading-8" : "text-2xl", Icon ? "mt-3" : "mt-1")}>
            {href && secondary ? (
              <Link href={href} className="rounded-sm hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                {value}
              </Link>
            ) : (
              value
            )}
          </p>
        )}
        {hint && ready && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{hint}</p>}
        {computed && ready ? (
          <DeltaLine direction={computed.direction} text={statDeltaText(computed, compareLabel ?? "vs last month")} />
        ) : (
          delta !== undefined &&
          !error && (
            <p className={cn("mt-1 flex items-center gap-1 text-xs font-medium", delta >= 0 ? "text-success" : "text-danger")}>
              {delta >= 0 ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
              {delta >= 0 ? "+" : ""}
              {delta}%{deltaLabel ? ` ${deltaLabel}` : ""}
            </p>
          )
        )}
        {secondary && ready && (
          <Link href={secondary.href} className="mt-2 inline-block text-xs font-medium text-primary hover:underline">
            {secondary.label}
          </Link>
        )}
      </CardContent>
    </Card>
  );
  if (!wholeLink) return card;
  return (
    <Link href={href} className="group/stat block h-full rounded-xl outline-none">
      {card}
    </Link>
  );
}

function DeltaLine({ direction, text }: { direction: DeltaDirection; text: string }) {
  const { className, icon: Arrow } = DELTA_STYLE[direction];
  return (
    <p data-direction={direction} className={cn("mt-1 flex items-center gap-1 text-xs font-medium", className)}>
      <Arrow className="size-3.5" aria-hidden="true" />
      {text}
    </p>
  );
}
