"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Lock, Pencil, Plus, UserCheck } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StageBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, todayInKolkata } from "@/lib/dates";
import { useCurrentUser } from "@/lib/session";
import { candidateCode } from "@/app/(app)/candidates/pipeline/_components/format";
import { JoiningSheet } from "./joining-sheet";
import { useJoinings, type Joining } from "./queries";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Joinings (T-305, D-037): joining dates of selected candidates by month. Joined stays a manual move in the pipeline. */
export function JoiningsView() {
  const me = useCurrentUser();
  const item = findNavItem("joinings", me.role);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryMonth = searchParams.get("month") ?? "";
  const month = MONTH.test(queryMonth) ? queryMonth : todayInKolkata().slice(0, 7);
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const [sheet, setSheet] = useState<{ joining?: Joining } | null>(null);
  const allowed = item !== undefined && canAccess(me.role, item);
  const { data, isPending, error, isFetching } = useJoinings(month, page, DEFAULT_PAGE_SIZE, allowed);
  // Only the people who schedule joinings (the API's write roles) get the button.
  const canSchedule = me.role === "BOSS" || me.role === "MANAGER" || me.role === "TL";

  if (!item) return null;
  if (!allowed) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  const go = (nextMonth: string, nextPage = 1) => {
    const next = new URLSearchParams(searchParams);
    if (MONTH.test(nextMonth)) next.set("month", nextMonth);
    if (nextPage > 1) next.set("page", String(nextPage));
    else next.delete("page");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          canSchedule && (
            <Button onClick={() => setSheet({})}>
              <Plus /> Schedule joining
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid max-w-48 gap-2">
          <Label htmlFor="month">Month</Label>
          <Input id="month" type="month" value={month} onChange={(e) => go(e.target.value)} />
        </div>
        {error ? (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(error)}
          </p>
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={UserCheck} title="No joinings this month." hint="Give a selected candidate a joining date to see them here." />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Joining date</TableHead>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="text-overline uppercase">Stage</TableHead>
                  {canSchedule && (
                    <TableHead className="w-28">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((joining) => (
                  <TableRow key={joining.id}>
                    <TableCell className="whitespace-nowrap tabular">{formatBusinessDate(joining.joiningDate)}</TableCell>
                    <TableCell className="min-w-48 max-w-80">
                      <p className="font-medium whitespace-normal">{joining.submission.candidate.name}</p>
                      <p className="text-xs whitespace-normal text-muted-foreground">
                        <span className="font-mono">{candidateCode(joining.submission.candidate.code)}</span> · {joining.submission.requirement.title},{" "}
                        {joining.submission.requirement.client.name}
                      </p>
                    </TableCell>
                    <TableCell>
                      <StageBadge stage={joining.submission.stage} />
                    </TableCell>
                    {canSchedule && (
                      <TableCell className="text-right">
                        <Button variant="outline" size="sm" aria-label={`Change joining date for ${joining.submission.candidate.name}`} onClick={() => setSheet({ joining })}>
                          <Pencil /> Edit
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go(month, p)} />
            </div>
          </div>
        )}
      </div>
      <JoiningSheet key={sheet?.joining?.id ?? "new"} open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)} joining={sheet?.joining} />
    </>
  );
}
