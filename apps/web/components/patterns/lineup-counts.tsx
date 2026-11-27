/** The terms of the row: the line-up report's own three, or with `listed` the list's total next to the two line-up kinds. */
export function lineupTerms(counts: { fresh: number; rescheduled: number; total: number }, listed?: number): [label: string, count: number][] {
  if (listed === undefined) {
    return [["Fresh", counts.fresh], ["Rescheduled", counts.rescheduled], ["Total", counts.total]];
  }
  return [["Fresh line-ups", counts.fresh], ["Rescheduled line-ups", counts.rescheduled], ["Total", listed]];
}

/**
 * Fresh, Rescheduled and Total line-ups as a row of terms (T-1648, T-1723). Shared by the Interviews page and the
 * candidate sheet (T-1655). Above a list of interviews pass `listed`, the list's own total (T-2395): the line-up report
 * counts only the agency's line-up statuses and a fresh round on its first day, so its total is not the number of rows
 * and "Total" must be the rows the person sees.
 */
export function LineupCounts({ counts, listed }: { counts: { fresh: number; rescheduled: number; total: number }; listed?: number }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label="Line-up counts">
      {lineupTerms(counts, listed).map(([label, count]) => (
        <div key={label} className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular">{count}</dd>
        </div>
      ))}
    </dl>
  );
}
