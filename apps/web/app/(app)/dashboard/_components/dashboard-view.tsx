"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { StatCard } from "@/components/patterns/stat-card";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import { tileValue } from "./format";
import { useDashboard } from "./queries";
import { tileStyle } from "./tile-style";

const SKELETON_TILES = 6;
const HEADLINE_COUNT = 6;
/** The numbers every role reads first, in order (Figma: requirements, interviews, joinings, revenue, payments waiting). The API still decides which tiles exist. */
const HEADLINE_KEYS = ["openRequirements", "interviewsToday", "joiningsThisMonth", "revenueRaisedThisMonth", "invoicesOutstanding", "invoicesOverdue", "tasksDue", "followUpsDue", "submissionsThisWeek", "checkedInToday", "teamAttendanceToday"];

type Tile = { key: string; label: string; value: number; href?: string | null };

/** Headline tiles first (up to six), the rest behind "more numbers". A role with no listed key keeps its first six. */
function splitTiles<T extends Tile>(tiles: T[]): { main: T[]; more: T[] } {
  const ranked = [...tiles].sort((a, b) => {
    const ia = HEADLINE_KEYS.indexOf(a.key);
    const ib = HEADLINE_KEYS.indexOf(b.key);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return { main: ranked.slice(0, HEADLINE_COUNT), more: ranked.slice(HEADLINE_COUNT) };
}

/** The signed-in role's KPI tiles as Figma StatCards (icon, value, tint when something waits). Every number is counted by the API. */
export function DashboardView() {
  const { data, isPending, error, refetch, isFetching } = useDashboard();
  const [showMore, setShowMore] = useState(false);
  const { main, more } = splitTiles(data?.tiles ?? []);

  return (
    <div className="space-y-4">
      {error && !data && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p>{errorMessage(error)}</p>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            Try again
          </Button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-6">
        {isPending
          ? Array.from({ length: SKELETON_TILES }, (_, i) => <StatCard key={i} label="Loading" />)
          : main.map((tile) => <StatCard key={tile.key} label={tile.label} value={tileValue(tile)} href={tile.href} {...tileStyle(tile)} />)}
        {error && !data && Array.from({ length: 4 }, (_, i) => <StatCard key={i} label="—" error />)}
      </div>
      {more.length > 0 && (
        <>
          <Button variant="ghost" size="sm" className="text-muted-foreground" aria-expanded={showMore} aria-controls="dashboard-more-numbers" onClick={() => setShowMore((v) => !v)}>
            {showMore ? "Hide" : "Show"} {more.length} more numbers
            <ChevronDown className={showMore ? "rotate-180" : undefined} aria-hidden="true" />
          </Button>
          {showMore && (
            <div id="dashboard-more-numbers" className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-6">
              {more.map((tile) => (
                <StatCard key={tile.key} label={tile.label} value={tileValue(tile)} href={tile.href} {...tileStyle(tile)} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
