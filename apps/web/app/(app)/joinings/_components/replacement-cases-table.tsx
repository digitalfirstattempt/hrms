"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { HandCoins, History, Link2, Mail, Repeat, X } from "lucide-react";
import { useState } from "react";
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
import { useCan } from "@/lib/permissions";
import { CancelReplacementDialog, LinkReplacementDialog } from "./replacement-case-dialogs";
import { ReplacementEmailsSheet } from "./replacement-emails-sheet";
import { ReplacementLiability } from "./replacement-liability";
import { useEmailReplacementReminder, useReplacementCases, type ReplacementCase } from "./queries";
import { replacementDaysLabel, sourceLabel } from "./views";

/**
 * Replacement cases (T-1745, FLOW-043): who is owed a replacement and by when, with "Email reminder" on an open case, and
 * Link and Cancel for the roles that write cases (T-1699), and Liability on an overdue case (T-1700). A case is opened from the joining sheet of a dropped placement.
 * The API chooses the recipients and answers 409 (closed, or email not set up) and 502 (relay refused); this prints them.
 */
export function ReplacementCasesTable({ page, setPage }: { page: number; setPage: (page: number) => void }) {
  const { data, isPending, error, isFetching } = useReplacementCases(page, DEFAULT_PAGE_SIZE);
  const email = useEmailReplacementReminder();
  const canRemind = useCan("replacement_reminders", "create");
  const canLink = useCan("replacement_cases", "edit");
  const canCancel = useCan("replacement_cases", "delete");
  const canRecordLiability = useCan("vendor_recoveries", "create");
  const canDecideLiability = useCan("vendor_recoveries", "approve");
  // A missed deadline offers the vendor liability to the people who record or approve one (T-1700, FLOW-044).
  const canLiability = canRecordLiability || canDecideLiability;
  const [liability, setLiability] = useState<ReplacementCase | null>(null);
  const [history, setHistory] = useState<ReplacementCase | null>(null);
  const [linking, setLinking] = useState<ReplacementCase | null>(null);
  const [cancelling, setCancelling] = useState<ReplacementCase | null>(null);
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
            <TableHead className="hidden text-overline uppercase md:table-cell">Owed by</TableHead>
            <TableHead className="hidden text-overline uppercase sm:table-cell">Replace by</TableHead>
            <TableHead className="hidden text-overline uppercase md:table-cell">Last reminder</TableHead>
            <TableHead className="w-12 sm:w-80">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.items.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="min-w-36 max-w-80 sm:min-w-48">
                <p className="font-medium whitespace-normal">{row.originalJoining.candidate.name}</p>
                <p className="text-xs whitespace-normal text-muted-foreground">
                  <span className="font-mono">{candidateCode(row.originalJoining.candidate.code)}</span> · {row.client.name}
                </p>
                <p className="text-xs whitespace-normal text-muted-foreground md:hidden">Owed by {sourceLabel(row.originalJoining)}</p>
                {/* On a phone the Replace by column folds in here, so the actions stay in view (T-2410). */}
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs sm:hidden">
                  <span className="tabular">{formatBusinessDate(row.deadlineOn)}</span>
                  <CaseStatus row={row} />
                </div>
              </TableCell>
              <TableCell className="hidden text-sm whitespace-normal md:table-cell">{sourceLabel(row.originalJoining)}</TableCell>
              <TableCell className="hidden whitespace-nowrap sm:table-cell">
                <span className="tabular">{formatBusinessDate(row.deadlineOn)}</span>
                <span className="mt-1 block">
                  <CaseStatus row={row} />
                </span>
              </TableCell>
              <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                {row.lastReminder ? `${formatDateTime(row.lastReminder.at)} by ${row.lastReminder.by.name}` : "Not emailed"}
              </TableCell>
              <TableCell className="min-w-24 text-right sm:min-w-28">
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="ghost" size="sm" aria-label={`Email history for ${row.originalJoining.candidate.name}`} onClick={() => setHistory(row)}>
                    <History /> <span className="max-sm:sr-only">History</span>
                  </Button>
                {row.status === "OPEN" && (
                  <>
                    {canRemind && (
                      <Button variant="outline" size="sm" disabled={email.isPending} aria-label={`Email reminder for ${row.originalJoining.candidate.name}`} onClick={() => send(row)}>
                        <Mail /> <span className="max-sm:sr-only">Email reminder</span>
                      </Button>
                    )}
                    {canLiability && row.overdue && (
                      <Button variant="outline" size="sm" aria-label={`Vendor liability for ${row.originalJoining.candidate.name}`} onClick={() => setLiability(row)}>
                        <HandCoins /> <span className="max-sm:sr-only">Liability</span>
                      </Button>
                    )}
                    {canLink && (
                      <Button variant="outline" size="sm" aria-label={`Link replacement for ${row.originalJoining.candidate.name}`} onClick={() => setLinking(row)}>
                        <Link2 /> <span className="max-sm:sr-only">Link</span>
                      </Button>
                    )}
                    {canCancel && (
                      <Button variant="ghost" size="sm" aria-label={`Cancel replacement case for ${row.originalJoining.candidate.name}`} onClick={() => setCancelling(row)}>
                        <X /> <span className="max-sm:sr-only">Cancel</span>
                      </Button>
                    )}
                  </>
                )}
                </div>
                {row.status === "FULFILLED" && row.replacementJoining && (
                  <p className="text-xs whitespace-normal text-muted-foreground">Replaced by {row.replacementJoining.candidate.name}</p>
                )}
                {row.status === "CANCELLED" && row.note && <p className="text-xs whitespace-normal text-muted-foreground">{row.note}</p>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="border-t px-4 py-3">
        <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
      </div>
      <LinkReplacementDialog row={linking} onOpenChange={(open) => !open && setLinking(null)} />
      <CancelReplacementDialog row={cancelling} onOpenChange={(open) => !open && setCancelling(null)} />
      <ReplacementEmailsSheet row={history} onOpenChange={(open) => !open && setHistory(null)} />
      <ReplacementLiability row={liability} onOpenChange={(open) => !open && setLiability(null)} />
    </div>
  );
}

/** Days left on an open case, or how a closed one ended. */
function CaseStatus({ row }: { row: ReplacementCase }) {
  if (row.status === "OPEN") {
    return <StatusBadge tone={row.overdue ? "danger" : "warning"}>{replacementDaysLabel(row.daysLeft ?? 0)}</StatusBadge>;
  }
  return <StatusBadge tone={row.status === "FULFILLED" ? "success" : "neutral"}>{row.status === "FULFILLED" ? "Replaced" : "Cancelled"}</StatusBadge>;
}
