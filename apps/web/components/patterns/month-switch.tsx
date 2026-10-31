"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { currentMonthInIndia, formatMonth, shiftMonth } from "@/lib/datetime";

/** Previous and next month with the month's name. Next stops one month after this one, enough to set next month's targets. */
export function MonthSwitch({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  const thisMonth = currentMonthInIndia();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h2 aria-live="polite" className="min-w-36 text-base font-semibold">
        {formatMonth(month)}
      </h2>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon" aria-label="Previous month" onClick={() => onChange(shiftMonth(month, -1))}>
          <ChevronLeft />
        </Button>
        <Button variant="outline" onClick={() => onChange(thisMonth)} disabled={month === thisMonth}>
          This month
        </Button>
        <Button variant="outline" size="icon" aria-label="Next month" onClick={() => onChange(shiftMonth(month, 1))} disabled={month >= shiftMonth(thisMonth, 1)}>
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
