"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { Mail, Repeat } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { candidateCode } from "@/lib/codes";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useEmailReplacementReminder, useReplacementCases, type ReplacementCase } from "./queries";
import { replacementDaysLabel } from "./views";

/**
 * Replacement cases (T-1745, FLOW-043): who is owed a replacement and by when, with "Email reminder" on an open case.
 * The API chooses the recipients and answers 409 (closed, or email not set up) and 502 (relay refused); this prints them.
 */
export function ReplacementCasesTable({ page, setPage }: { page: number; setPage: (page: number) => void }) {
  const { data, isPending, error, isFetching } = useReplacementCases(page, DEFAULT_PAGE_SIZE);
  const email = useEmailReplacementReminder();
  useClampPage(data, setPage);

  function send(row: ReplacementCase) {
    email.mutate(row.id, {
      onSuccess: (r) => toast.success(`Reminder emailed to ${r.recipients} ${r.recipients === 1 ? "person" : "people"}.`),
      onError: (e) => toast.error(errorMessage(e)),
    });
  }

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
    return <EmptyState icon={Repeat} title="No replacement cases." hint="A case opens when a placed candidate drops and the client is owed a replacement." />;
  }
  return (
    <div className="rounded-xl border bg-card">
      <Table aria-busy={isFetching}>
        <TableHeader>
          <TableRow>
            <TableHead className="text-overline uppercase">Candidate</TableHead>
            <TableHead className="text-overline uppercase">Replace by</TableHead>
            <TableHead className="hidden text-overline uppercase md:table-cell">Last reminder</TableHead>
            <TableHead className="w-12 sm:w-40">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.items.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="min-w-48 max-w-80">
                <p className="font-medium whitespace-normal">{row.originalJoining.candidate.name}</p>
                <p className="text-xs whitespace-normal text-muted-foreground">
                  <span className="font-mono">{candidateCode(row.originalJoining.candidate.code)}</span> · {row.client.name}
                </p>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <span className="tabular">{formatBusinessDate(row.deadlineOn)}</span>
                <span className="mt-1 block">
                  {row.status === "OPEN" ? (
                    <StatusBadge tone={row.overdue ? "danger" : "warning"}>{replacementDaysLabel(row.daysLeft ?? 0)}</StatusBadge>
                  ) : (
                    <StatusBadge tone={row.status === "FULFILLED" ? "success" : "neutral"}>{row.status === "FULFILLED" ? "Replaced" : "Cancelled"}</StatusBadge>
                  )}
                </span>
              </TableCell>
              <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                {row.lastReminder ? `${formatDateTime(row.lastReminder.at)} by ${row.lastReminder.by.name}` : "Not emailed"}
              </TableCell>
              <TableCell className="text-right">
                {row.status === "OPEN" && (
                  <Button variant="outline" size="sm" disabled={email.isPending} aria-label={`Email reminder for ${row.originalJoining.candidate.name}`} onClick={() => send(row)}>
                    <Mail /> <span className="max-sm:sr-only">Email reminder</span>
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="border-t px-4 py-3">
        <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
      </div>
    </div>
  );
}
