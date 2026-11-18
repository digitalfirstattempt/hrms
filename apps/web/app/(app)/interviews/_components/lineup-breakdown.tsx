"use client";

import { LoadError } from "@/components/patterns/load-error";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDay } from "@/lib/datetime";
import { useLineupBreakdown, type LineupBreakdownBy } from "@/lib/interviews";

export const BREAKDOWN_BY: readonly LineupBreakdownBy[] = ["DAY", "WEEK", "RECRUITER", "CLIENT", "JOB"];
const BY_LABEL: Record<LineupBreakdownBy, string> = { DAY: "Day", WEEK: "Week", RECRUITER: "Recruiter", CLIENT: "Client", JOB: "Job" };

/** A row's name: a day or week reads as a date, a recruiter, client or job as the API's label. */
function rowLabel(by: LineupBreakdownBy, label: string) {
  if (by === "DAY") return formatBusinessDay(label);
  if (by === "WEEK") return `Week of ${formatBusinessDay(label)}`;
  return label;
}

/**
 * The line-up report (T-2060, Excel FLOW-035): Fresh, Rescheduled and Total for the same day range as the sheet,
 * grouped by day, week, recruiter, client or job (`GET /interviews/lineup/breakdown`, in the API's scope). The footer
 * is the sum of the rows, which equals the counts above the sheet.
 */
export function LineupBreakdown({ by, onBy, from, to, enabled }: { by: LineupBreakdownBy; onBy: (by: LineupBreakdownBy) => void; from: string; to: string; enabled: boolean }) {
  const { data, isPending, error, isFetching } = useLineupBreakdown(by, from, to, enabled);
  return (
    <section aria-labelledby="lineup-report" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="lineup-report" className="text-base font-semibold">
          Line-up report
        </h2>
        <div className="flex items-center gap-2">
          <span aria-hidden className="text-sm text-muted-foreground">
            By
          </span>
          <Select value={by} onValueChange={(v) => onBy(BREAKDOWN_BY.find((b) => b === v) ?? "DAY")}>
            <SelectTrigger className="w-36" aria-label="Group the line-up report by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BREAKDOWN_BY.map((b) => (
                <SelectItem key={b} value={b}>
                  {BY_LABEL[b]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <Skeleton className="h-24" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No line-ups to report in these days.</p>
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching} aria-labelledby="lineup-report">
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">{BY_LABEL[by]}</TableHead>
                <TableHead className="text-right text-overline uppercase">Fresh</TableHead>
                <TableHead className="text-right text-overline uppercase">Rescheduled</TableHead>
                <TableHead className="text-right text-overline uppercase">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="min-w-40 whitespace-normal">{rowLabel(by, row.label)}</TableCell>
                  <TableCell className="text-right tabular">{row.fresh}</TableCell>
                  <TableCell className="text-right tabular">{row.rescheduled}</TableCell>
                  <TableCell className="text-right font-medium tabular">{row.total}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="font-medium">Total</TableCell>
                <TableCell className="text-right tabular">{data.fresh}</TableCell>
                <TableCell className="text-right tabular">{data.rescheduled}</TableCell>
                <TableCell className="text-right font-medium tabular">{data.total}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      )}
    </section>
  );
}
