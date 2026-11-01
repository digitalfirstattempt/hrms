"use client";

import { DEFAULT_PAGE_SIZE, canGrantRewards } from "@fa/shared";
import { Users } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { currentMonthInIndia } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useTeams, type TeamRow } from "./queries";
import { TargetMeter } from "./target-meter";
import { TeamTargetSheet } from "./team-target-sheet";

/**
 * One month's team targets (T-817, D-155): each team lead's team (the lead and their active direct reports) with the team's counted
 * submissions and joinings against the team target. The Owner and Managers set the target; a team lead sees only their own team.
 */
export function TeamsList({ month, page, onPage }: { month: string; page: number; onPage: (page: number) => void }) {
  const me = useCurrentUser();
  const { data, isPending, error, isFetching } = useTeams({ month, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, onPage);
  const [editing, setEditing] = useState<TeamRow | null>(null);
  // The Owner and Managers set team targets (the same roles that give rewards); the API decides.
  const maySet = canGrantRewards(me.role) && month >= currentMonthInIndia();

  if (error) return <LoadError error={error} />;
  if (isPending) {
    return (
      <div className="grid gap-2 rounded-xl border bg-card p-4">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    );
  }
  if (data.items.length === 0) {
    return <EmptyState icon={Users} title="No teams yet" hint="Teams appear here once a team lead is added under you." />;
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="rounded-xl border bg-card">
        <Table aria-busy={isFetching}>
          <TableHeader>
            <TableRow>
              <TableHead className="text-overline uppercase">Team lead</TableHead>
              <TableHead className="text-right text-overline uppercase">People</TableHead>
              <TableHead className="text-overline uppercase">Submissions</TableHead>
              <TableHead className="text-overline uppercase">Joinings</TableHead>
              {maySet && (
                <TableHead className="text-right text-overline uppercase">
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((row) => (
              <TableRow key={row.teamLead.id}>
                <TableCell className="min-w-40 font-medium whitespace-normal">{row.teamLead.name}</TableCell>
                <TableCell className="tabular text-right">{row.members}</TableCell>
                <TableCell>
                  <TargetMeter label={`${row.teamLead.name} team submissions`} actual={row.submissions} target={row.submissionsTarget} />
                </TableCell>
                <TableCell>
                  <TargetMeter label={`${row.teamLead.name} team joinings`} actual={row.joinings} target={row.joiningsTarget} />
                </TableCell>
                {maySet && (
                  <TableCell className="text-right whitespace-nowrap">
                    <Button size="sm" variant="outline" onClick={() => setEditing(row)} aria-label={`Set team target for ${row.teamLead.name}`}>
                      Set team target
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="border-t px-4 py-3">
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        A team is the team lead and their active direct reports. Submissions are candidates put forward in the month; joinings are candidates at Joined whose joining date is in the month. A target of 0 means none. Months are counted in India time.
      </p>
      <TeamTargetSheet row={editing} month={month} onOpenChange={(open) => !open && setEditing(null)} />
    </div>
  );
}
