/** Fresh, Rescheduled and Total line-ups as a row of terms (T-1648, T-1723). Shared by the Interviews page and the candidate sheet (T-1655). */
export function LineupCounts({ counts }: { counts: { fresh: number; rescheduled: number; total: number } }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label="Line-up counts">
      {([["Fresh", counts.fresh], ["Rescheduled", counts.rescheduled], ["Total", counts.total]] as const).map(([label, count]) => (
        <div key={label} className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular">{count}</dd>
        </div>
      ))}
    </dl>
  );
}
