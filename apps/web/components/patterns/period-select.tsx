"use client";

import { DateRangeFilter } from "@/components/patterns/date-filter";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useListParams } from "@/lib/list-params";
import { PERIODS, PERIOD_LABEL, parsePeriod, type Period } from "./period-range";

/**
 * The page header's period slot (PT-3, T-2384): This month, Last month, This quarter or Custom range. The choice lives
 * in the URL (`?period`, the custom ends in `?from` / `?to`), so the page reads it with `parsePeriod` + `periodRange`.
 * A change goes back to page 1; leaving Custom clears its ends.
 */
export function PeriodSelect({ param = "period", fromParam = "from", toParam = "to", fallback = "this-month" }: { param?: string; fromParam?: string; toParam?: string; fallback?: Period }) {
  const { get, setParams } = useListParams();
  const period = parsePeriod(get(param), fallback);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={period}
        onValueChange={(value) =>
          setParams({ [param]: value === fallback ? null : value, ...(value === "custom" ? {} : { [fromParam]: null, [toParam]: null }), page: null })
        }
      >
        <SelectTrigger aria-label="Period" className="w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PERIODS.map((p) => (
            <SelectItem key={p} value={p}>
              {PERIOD_LABEL[p]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {period === "custom" && (
        <DateRangeFilter
          label="From"
          fromLabel="Period from"
          toLabel="Period to"
          from={get(fromParam)}
          to={get(toParam)}
          onFrom={(value) => setParams({ [fromParam]: value, page: null })}
          onTo={(value) => setParams({ [toParam]: value, page: null })}
        />
      )}
    </div>
  );
}
