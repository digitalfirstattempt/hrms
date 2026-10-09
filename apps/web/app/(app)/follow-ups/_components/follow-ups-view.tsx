"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Check, ChevronLeft, ChevronRight, Lock, PhoneCall, Plus, RotateCcw } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { TaskStatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/dates";
import { useCurrentUser } from "@/lib/session";
import { FollowUpSheet } from "./follow-up-sheet";
import { useFollowUps, useSetFollowUpDone, type DueWindow } from "./queries";

const WINDOWS: readonly DueWindow[] = ["OVERDUE", "TODAY", "TOMORROW", "LATER"];
const WINDOW_LABEL: Record<DueWindow, string> = { OVERDUE: "Overdue", TODAY: "Today", TOMORROW: "Tomorrow", LATER: "Later" };
const WINDOW_EMPTY: Record<DueWindow, string> = {
  OVERDUE: "Nothing overdue. Well done.",
  TODAY: "No follow-ups due today.",
  TOMORROW: "No follow-ups due tomorrow.",
  LATER: "Nothing planned after tomorrow.",
};

/** Follow-ups (T-403, F-036): the recruiter's own calls and WhatsApp follow-ups by due day (India time). */
export function FollowUpsView() {
  const me = useCurrentUser();
  const item = findNavItem("follow-ups", me.role);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const due = WINDOWS.find((w) => w === searchParams.get("due")) ?? "TODAY";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const [adding, setAdding] = useState(false);
  const { data, isPending, error, isFetching } = useFollowUps(due, page, DEFAULT_PAGE_SIZE, item !== undefined && canAccess(me.role, item));
  const setDone = useSetFollowUpDone();

  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  const go = (nextDue: DueWindow, nextPage = 1) => {
    const next = new URLSearchParams(searchParams);
    if (nextDue === "TODAY") next.delete("due");
    else next.set("due", nextDue);
    if (nextPage > 1) next.set("page", String(nextPage));
    else next.delete("page");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const toggle = (id: string, done: boolean) =>
    setDone.mutate(
      { id, done },
      {
        onSuccess: () => toast.success(done ? "Marked done." : "Opened again."),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  const last = data ? Math.min(data.page * data.pageSize, data.total) : 0;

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
        <Tabs value={due} onValueChange={(v) => go(WINDOWS.find((w) => w === v) ?? "TODAY")}>
          <TabsList>
            {WINDOWS.map((w) => (
              <TabsTrigger key={w} value={w}>
                {WINDOW_LABEL[w]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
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
            <div className="flex items-center justify-between gap-2 border-t px-4 py-3">
              <p className="tabular text-xs text-muted-foreground">
                Showing {(data.page - 1) * data.pageSize + 1}–{last} of {data.total}
              </p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={data.page <= 1} onClick={() => go(due, data.page - 1)}>
                  <ChevronLeft /> Previous
                </Button>
                <Button variant="outline" size="sm" disabled={last >= data.total} onClick={() => go(due, data.page + 1)}>
                  Next <ChevronRight />
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
      <FollowUpSheet open={adding} onOpenChange={setAdding} />
    </>
  );
}
