"use client";

import { DAILY_COUNT_KINDS, DAILY_COUNT_LABEL, DEFAULT_PAGE_SIZE, isOwner } from "@fa/shared";
import { Trophy } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { currentMonthInIndia } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { ActivitySheet } from "./activity-sheet";
import { useLeaderboard, type LeaderboardRow } from "./queries";
import { TargetMeter } from "./target-meter";
import { TargetSheet } from "./target-sheet";

/**
 * One month's leaderboard (T-405, D-055): the recruiters the caller may see, ranked by joinings then submissions, with
 * their targets. The API counts and ranks; this only shows. Targets can be set for this month and later. `role` "TL" is
 * the separate team lead list the Owner's setting turns on (T-431, D-074).
 */
export function Leaderboard({
  role,
  month,
  q,
  page,
  onSearch,
  onPage,
}: {
  role: "RECRUITER" | "TL";
  month: string;
  q: string;
  page: number;
  onSearch: (q: string) => void;
  onPage: (page: number) => void;
}) {
  const person = role === "TL" ? "team lead" : "recruiter";
  const { data, isPending, error, isFetching } = useLeaderboard({ role, month, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, onPage);
  const [editing, setEditing] = useState<LeaderboardRow | null>(null);
  const [viewing, setViewing] = useState<LeaderboardRow | null>(null);
  const me = useCurrentUser();
  const canSetForMonth = month >= currentMonthInIndia();

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <SearchBox value={q} onSearch={onSearch} placeholder={`Search ${person}`} label={`Search ${person}s`} className="w-full" />

      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Trophy}
          title={q ? `No ${person} matches your search` : `No ${person}s to rank yet`}
          hint={q ? "Try a different name." : `${role === "TL" ? "Team leads" : "Recruiters"} in your team appear here once they are added under you.`}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16 text-overline uppercase">Rank</TableHead>
                <TableHead className="text-overline uppercase">{role === "TL" ? "Team lead" : "Recruiter"}</TableHead>
                <TableHead className="text-overline uppercase">{role === "TL" ? "Manager" : "Team lead"}</TableHead>
                <TableHead className="text-overline uppercase">Submissions</TableHead>
                <TableHead className="text-overline uppercase">Joinings</TableHead>
                {DAILY_COUNT_KINDS.map((kind) => (
                  <TableHead key={kind} className="text-right text-overline uppercase">
                    {DAILY_COUNT_LABEL[kind]}
                  </TableHead>
                ))}
                <TableHead className="text-right text-overline uppercase">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.userId}>
                  <TableCell className="tabular font-semibold">{row.rank}</TableCell>
                  <TableCell className="min-w-40 font-medium whitespace-normal">{row.name}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{row.reportsTo?.name ?? "—"}</TableCell>
                  <TableCell>
                    <TargetMeter label={`${row.name} submissions`} actual={row.submissions} target={row.submissionsTarget} />
                  </TableCell>
                  <TableCell>
                    <TargetMeter label={`${row.name} joinings`} actual={row.joinings} target={row.joiningsTarget} />
                  </TableCell>
                  {DAILY_COUNT_KINDS.map((kind) => (
                    <TableCell key={kind} className="tabular text-right">
                      {row.activity[kind]}
                    </TableCell>
                  ))}
                  <TableCell className="text-right whitespace-nowrap">
                    <Button size="sm" variant="outline" onClick={() => setViewing(row)} aria-label={`Calls and activity of ${row.name}`}>
                      Activity
                    </Button>
                    {canSetForMonth && (
                      <Button size="sm" variant="outline" className="ml-2" onClick={() => setEditing(row)} aria-label={`Set targets for ${row.name}`}>
                        Set targets
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Submissions are candidates put forward in the month. Joinings are candidates at Joined whose joining date is in the month. Ranked by joinings, then submissions;
        a tie shares a rank. Calls, lineups, interviews and selections are what each person typed in for their days of the month. Months are counted in India time.
      </p>
      <ActivitySheet person={viewing} month={month} canCorrect={isOwner(me.role)} onOpenChange={(open) => !open && setViewing(null)} />
      <TargetSheet row={editing} month={month} onOpenChange={(open) => !open && setEditing(null)} />
    </div>
  );
}
