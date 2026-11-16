"use client";

import { DROPOUT_NO_REASON_LABEL, matchPeriod, periodRange } from "@fa/shared";
import { UserX } from "lucide-react";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { StatCard } from "@/components/patterns/stat-card";
import { STAGE_DOT } from "@/components/patterns/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { todayInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatCell } from "./format";
import { SavedFilters } from "./saved-filters";
import { useDropouts } from "./queries";
import { useStageName } from "@/lib/pipeline-config";

/** A percent the API sent, or a dash when there was nothing to divide. */
const percent = (value: number | null) => (value === null ? "—" : formatCell("PERCENT", value));

/**
 * No-shows and dropouts (T-842, F-109): interview no-show rates with the effect of rescheduling, why candidates dropped and the
 * stages they dropped from, over a window kept in the URL (`from`, `to`). The API counts, applies the data scope and divides;
 * the page prints what it returns.
 */
export function DropoutsTab() {
  const stageLabel = useStageName();
  const { searchParams, setParams } = useListParams();
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const { data, error, isPending, isFetching } = useDropouts({ from: from || undefined, to: to || undefined });
  const empty = data && data.noShows.decided === 0 && data.noShows.cancelled === 0 && data.dropped === 0;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <SavedFilters
        target={{ tab: "DROPOUTS" }}
        current={{ period: matchPeriod(from || data?.from || "", to || data?.to || "", todayInIndia()) }}
        onApply={(f) => {
          if (f.period) setParams(periodRange(f.period, todayInIndia()));
        }}
      />
      <DateRangeFilter
        label="Period"
        fromLabel="From date"
        toLabel="To date"
        from={from || data?.from || ""}
        to={to || data?.to || ""}
        onFrom={(value) => setParams({ from: value })}
        onTo={(value) => setParams({ to: value })}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="No-show rate" value={data && percent(data.noShows.noShowPercent)} error={!!error} />
        <StatCard label="No-shows" value={data && formatCell("COUNT", data.noShows.noShows)} error={!!error} />
        <StatCard label="Cancelled interviews" value={data && formatCell("COUNT", data.noShows.cancelled)} error={!!error} />
        <StatCard label="Candidates dropped" value={data && formatCell("COUNT", data.dropped)} error={!!error} />
      </div>
      {error ? (
        <ErrorNote>{errorMessage(error)}</ErrorNote>
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : empty ? (
        <EmptyState icon={UserX} title="No interviews or drops in this period" hint="Pick a longer period to see no-shows and dropouts." />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2" aria-busy={isFetching}>
          <section className="grid content-start gap-2" aria-labelledby="noshow-rescheduling">
            <h2 id="noshow-rescheduling" className="text-sm font-medium">
              Rescheduling and no-shows
            </h2>
            <div className="overflow-x-auto rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-overline uppercase">Interviews</TableHead>
                    <TableHead className="text-right text-overline uppercase">Held or missed</TableHead>
                    <TableHead className="text-right text-overline uppercase">No-show rate</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell>Moved to a new time</TableCell>
                    <TableCell className="tabular text-right">{formatCell("COUNT", data.noShows.rescheduledDecided)}</TableCell>
                    <TableCell className="tabular text-right">{percent(data.noShows.rescheduledNoShowPercent)}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>Never moved</TableCell>
                    <TableCell className="tabular text-right">{formatCell("COUNT", data.noShows.notRescheduledDecided)}</TableCell>
                    <TableCell className="tabular text-right">{percent(data.noShows.notRescheduledNoShowPercent)}</TableCell>
                  </TableRow>
                  {data.noShows.rounds.map((round) => (
                    <TableRow key={round.round}>
                      <TableCell>Round {round.round}</TableCell>
                      <TableCell className="tabular text-right">{formatCell("COUNT", round.decided)}</TableCell>
                      <TableCell className="tabular text-right">{percent(round.noShowPercent)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {data.noShows.movesPerRescheduled !== null && (
              <p className="text-xs text-muted-foreground">A moved interview was moved {data.noShows.movesPerRescheduled} times on average.</p>
            )}
          </section>
          <section className="grid content-start gap-2" aria-labelledby="dropout-leakage">
            <h2 id="dropout-leakage" className="text-sm font-medium">
              Where candidates drop out
            </h2>
            {data.leakage.length === 0 ? (
              <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Nobody dropped in this period.</p>
            ) : (
              <ul className="grid gap-2 rounded-xl border bg-card p-4">
                {data.leakage.map((row) => (
                  <li key={row.stage} className="grid gap-1">
                    <div className="flex justify-between gap-2 text-sm">
                      <span>{stageLabel(row.stage)}</span>
                      <span className="tabular text-muted-foreground">
                        {formatCell("COUNT", row.count)} · {percent(row.percent)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-muted" aria-hidden>
                      <div className={`h-2 rounded-full ${STAGE_DOT[row.stage]}`} style={{ width: `${row.percent}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="grid content-start gap-2 lg:col-span-2" aria-labelledby="dropout-reasons">
            <h2 id="dropout-reasons" className="text-sm font-medium">
              Why candidates dropped
            </h2>
            {data.reasons.length === 0 ? (
              <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Nobody dropped in this period.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-overline uppercase">Reason</TableHead>
                      <TableHead className="text-right text-overline uppercase">Candidates</TableHead>
                      <TableHead className="text-right text-overline uppercase">Share</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.reasons.map((row) => (
                      <TableRow key={row.reasonId ?? "none"}>
                        <TableCell className={row.label ? "font-medium" : "text-muted-foreground"}>{row.label ?? DROPOUT_NO_REASON_LABEL}</TableCell>
                        <TableCell className="tabular text-right">{formatCell("COUNT", row.count)}</TableCell>
                        <TableCell className="tabular text-right">{percent(row.percent)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        The no-show rate counts interviews held or missed in the period; scheduled and cancelled ones are left out. Drops are candidates still dropped whose move to Dropped fell in the period. You see only the interviews and candidates in your data.
      </p>
    </div>
  );
}
