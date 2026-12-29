"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Check, Lock, PhoneCall, Plus, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { TaskStatusBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api/errors";
import { candidateCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { ReplacementCasesTable } from "@/app/(app)/joinings/_components/replacement-cases-table";
import { FollowUpSheet } from "./follow-up-sheet";
import { useFollowUps, useSetFollowUpDone, type DueWindow } from "./queries";

const WINDOWS: readonly DueWindow[] = ["DUE", "OVERDUE", "TODAY", "TOMORROW", "LATER"];
const WINDOW_LABEL: Record<DueWindow, string> = { DUE: "Due now", OVERDUE: "Overdue", TODAY: "Today", TOMORROW: "Tomorrow", LATER: "Later" };
const WINDOW_EMPTY: Record<DueWindow, string> = {
  DUE: "Nothing due today or overdue. Well done.",
  OVERDUE: "Nothing overdue. Well done.",
  TODAY: "No follow-ups due today.",
  TOMORROW: "No follow-ups due tomorrow.",
  LATER: "Nothing planned after tomorrow.",
};

/** The Replacements tab (`?view=replacements`, T-1803): the recruiter's own replacement cases, with Email reminder. */
const REPLACEMENTS = "REPLACEMENTS";

/**
 * Follow-ups (T-403, F-036): the recruiter's own calls and WhatsApp follow-ups by due day (India time), and their own
 * replacement cases (T-1803), since a Recruiter cannot open Joinings. The API scopes the cases to their placements.
 */
export function FollowUpsView() {
  const me = useCurrentUser();
  const item = findNavItem("follow-ups", me.role);
  const { searchParams, page, setParams } = useListParams();
  const due = WINDOWS.find((w) => w === searchParams.get("due")) ?? "TODAY";
  const seesReplacements = useCan("replacement_cases", "view");
  const replacements = searchParams.get("view") === "replacements" && seesReplacements;
  const [adding, setAdding] = useState(false);
  const { data, isPending, error, isFetching } = useFollowUps(due, page, DEFAULT_PAGE_SIZE, !replacements && item !== undefined && canAccess(me.role, item));
  const setDone = useSetFollowUpDone();

  const go = (nextDue: DueWindow, nextPage = 1) =>
    setParams({ due: nextDue === "TODAY" ? null : nextDue, view: null, page: nextPage > 1 ? String(nextPage) : null });
  const goTab = (value: string) =>
    value === REPLACEMENTS ? setParams({ view: "replacements", due: null, page: null }) : go(WINDOWS.find((w) => w === value) ?? "TODAY");

  useClampPage(data, (p) => go(due, p));

  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  const toggle = (id: string, done: boolean) =>
    setDone.mutate(
      { id, done },
      {
        onSuccess: () => toast.success(done ? "Marked done." : "Opened again."),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus /> Add follow-up
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Tabs value={replacements ? REPLACEMENTS : due} onValueChange={goTab} className="max-w-full overflow-x-auto">
          <TabsList>
            {WINDOWS.map((w) => (
              <TabsTrigger key={w} value={w}>
                {WINDOW_LABEL[w]}
              </TabsTrigger>
            ))}
            {seesReplacements && <TabsTrigger value={REPLACEMENTS}>Replacements</TabsTrigger>}
          </TabsList>
        </Tabs>
        {replacements ? (
          <ReplacementCasesTable page={page} setPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
        ) : error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={PhoneCall} title={WINDOW_EMPTY[due]} hint="Add a follow-up for any call or message you promised." />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Follow-up</TableHead>
                  <TableHead className="text-overline uppercase">Due</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="w-32">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((followUp) => (
                  <TableRow key={followUp.id}>
                    <TableCell className="min-w-48 max-w-96">
                      <p className="font-medium whitespace-normal">{followUp.title}</p>
                      {followUp.candidate && (
                        <Link href={`/candidates?candidate=${followUp.candidate.id}`} className="text-xs whitespace-normal text-primary underline-offset-2 hover:underline">
                          {followUp.candidate.name} <span className="font-mono">{candidateCode(followUp.candidate.code)}</span>
                        </Link>
                      )}
                      {followUp.notes && <p className="line-clamp-2 text-xs whitespace-normal text-muted-foreground">{followUp.notes}</p>}
                      {followUp.createdBy.id !== me.id && <p className="text-xs text-muted-foreground">From {followUp.createdBy.name}</p>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatBusinessDate(followUp.dueDate)}</TableCell>
                    <TableCell>
                      <TaskStatusBadge status={followUp.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      {followUp.status === "DONE" ? (
                        <Button variant="ghost" size="sm" disabled={setDone.isPending} onClick={() => toggle(followUp.id, false)}>
                          <RotateCcw /> Reopen
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" disabled={setDone.isPending} onClick={() => toggle(followUp.id, true)}>
                          <Check /> Mark done
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go(due, p)} />
            </div>
          </div>
        )}
      </div>
      <FollowUpSheet open={adding} onOpenChange={setAdding} />
    </>
  );
}
