"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { CalendarDays, Lock, Pencil, Plus } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { InterviewStatusBadge } from "@/components/patterns/interview-status-badge";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StageBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { candidateCode } from "@/lib/codes";
import { formatDateTime } from "@/lib/datetime";
import { useInterviews, type When } from "@/lib/interviews";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { InterviewSheet } from "./interview-sheet";
import { type Interview } from "./queries";

const WHENS: readonly When[] = ["TODAY", "UPCOMING", "PAST"];
const WHEN_LABEL: Record<When, string> = { TODAY: "Today", UPCOMING: "Upcoming", PAST: "Past" };
const WHEN_EMPTY: Record<When, string> = {
  TODAY: "No interviews today.",
  UPCOMING: "No interviews coming up.",
  PAST: "No past interviews.",
};

/** Interviews (T-305, D-037): rounds by when (India time), scheduled from the pipeline and re-done from here. */
export function InterviewsView() {
  const me = useCurrentUser();
  const item = findNavItem("interviews", me.role);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const when = WHENS.find((w) => w === searchParams.get("when")) ?? "UPCOMING";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const [sheet, setSheet] = useState<{ interview?: Interview } | null>(null);
  const { data, isPending, error, isFetching } = useInterviews(when, page, DEFAULT_PAGE_SIZE, item !== undefined && canAccess(me.role, item));

  const go = (nextWhen: When, nextPage = 1) => {
    const next = new URLSearchParams(searchParams);
    if (nextWhen === "UPCOMING") next.delete("when");
    else next.set("when", nextWhen);
    if (nextPage > 1) next.set("page", String(nextPage));
    else next.delete("page");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  useClampPage(data, (p) => go(when, p));

  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          <Button onClick={() => setSheet({})}>
            <Plus /> Schedule interview
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Tabs value={when} onValueChange={(v) => go(WHENS.find((w) => w === v) ?? "UPCOMING")}>
          <TabsList>
            {WHENS.map((w) => (
              <TabsTrigger key={w} value={w}>
                {WHEN_LABEL[w]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={CalendarDays} title={WHEN_EMPTY[when]} hint="Schedule a round for any candidate in the pipeline." />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">When</TableHead>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="text-overline uppercase">Round</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="text-overline uppercase">Stage</TableHead>
                  <TableHead className="w-28">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((interview) => (
                  <TableRow key={interview.id}>
                    <TableCell className="whitespace-nowrap tabular">{formatDateTime(interview.scheduledAt)}</TableCell>
                    <TableCell className="min-w-48 max-w-80">
                      <p className="font-medium whitespace-normal">{interview.submission.candidate.name}</p>
                      <p className="text-xs whitespace-normal text-muted-foreground">
                        <span className="font-mono">{candidateCode(interview.submission.candidate.code)}</span> · {interview.submission.requirement.title},{" "}
                        {interview.submission.requirement.client.name}
                      </p>
                    </TableCell>
                    <TableCell className="tabular">{interview.round}</TableCell>
                    <TableCell>
                      <InterviewStatusBadge status={interview.status} />
                    </TableCell>
                    <TableCell>
                      <StageBadge stage={interview.submission.stage} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" aria-label={`Reschedule round ${interview.round} for ${interview.submission.candidate.name}`} onClick={() => setSheet({ interview })}>
                        <Pencil /> Edit
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go(when, p)} />
            </div>
          </div>
        )}
      </div>
      <InterviewSheet key={sheet?.interview?.id ?? "new"} open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)} interview={sheet?.interview} />
    </>
  );
}
