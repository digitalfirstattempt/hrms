import { CalendarDays } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { formatBusinessDay, todayInIndia } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { HEAT_LEVELS, busiestDay, heatLevel, weekColumns } from "./heatmap";
import type { MyOverview } from "./queries";

const LEVEL_CLASS = ["border bg-muted", "bg-primary/25", "bg-primary/50", "bg-primary/75", "bg-primary"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const movesText = (moves: number) => `${moves} ${moves === 1 ? "move" : "moves"}`;

/**
 * A day-by-day activity heatmap for the month (T-782, F-068): each cell is a day, darker for more stage moves the person
 * wrote that day (the API counts them from the stage log in India days). Weeks run down the columns, Monday on top.
 * The total and the busiest day are printed beside the picture, and each cell names its day and count.
 */
export function ActivityHeatmap({ activity }: { activity: MyOverview["activity"] }) {
  if (activity.total === 0) {
    return <EmptyState compact icon={CalendarDays} title="No activity this month" hint="Every stage you move a candidate to, and every submission you add, lights up its day here." />;
  }
  const busiest = busiestDay(activity.days);
  const today = todayInIndia();
  const weeks = weekColumns(activity.days);
  return (
    <div className="grid gap-4 rounded-xl border bg-card p-4">
      <div className="flex gap-2 overflow-x-auto pb-1">
        <div aria-hidden="true" className="grid grid-rows-7 gap-1 pr-1 text-xs text-muted-foreground">
          {WEEKDAYS.map((name, i) => (
            <span key={name} className="flex size-7 items-center sm:size-8">
              {i % 2 === 0 ? name : ""}
            </span>
          ))}
        </div>
        <ol aria-label="Stage moves by day" className="flex gap-1">
          {weeks.map((week, w) => (
            <li key={w} className="grid grid-rows-7 gap-1">
              {week.map((cell, d) =>
                cell === null ? (
                  <span key={d} className="size-7 sm:size-8" />
                ) : (
                  <span
                    key={cell.day}
                    role="img"
                    aria-label={`${formatBusinessDay(cell.day)}: ${movesText(cell.moves)}`}
                    title={`${formatBusinessDay(cell.day)}: ${movesText(cell.moves)}`}
                    className={cn("size-7 rounded-md sm:size-8", LEVEL_CLASS[heatLevel(cell.moves, busiest?.moves ?? 0)], cell.day === today && "ring-2 ring-ring ring-offset-1 ring-offset-card")}
                  />
                ),
              )}
            </li>
          ))}
        </ol>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <p>
          <span className="tabular font-semibold text-foreground">{activity.total}</span> stage {activity.total === 1 ? "move" : "moves"} this month
          {busiest && (
            <>
              , busiest on {formatBusinessDay(busiest.day)} ({busiest.moves})
            </>
          )}
          .
        </p>
        <div aria-hidden="true" className="flex items-center gap-1 text-xs">
          Less
          {Array.from({ length: HEAT_LEVELS + 1 }, (_, level) => (
            <span key={level} className={cn("size-3 rounded-sm", LEVEL_CLASS[level])} />
          ))}
          More
        </div>
      </div>
    </div>
  );
}
