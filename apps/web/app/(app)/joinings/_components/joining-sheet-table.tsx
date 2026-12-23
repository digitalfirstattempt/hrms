"use client";

import { canWriteManagerRemark } from "@fa/shared";
import { FileCheck, FileText, MessageSquare, Pencil } from "lucide-react";
import Link from "next/link";
import { Pager } from "@/components/patterns/pager";
import { JoiningStatusBadge, StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import type { Joining } from "./queries";
import { droppedRow, invoiceAction, joinedAmounts, joinedRow, opensInvoices, showsJoinerContact } from "./views";

/** Which tab the table shows: Joined, Dropped, or a date tab (Month, Today, Tomorrow, This week, Due for joining). */
export type JoiningSheetVariant = "joined" | "dropped" | "dates";

/**
 * The one table of the Joinings tabs (T-2506): every tab has the columns of the client's joining sheet, Dropped adds the
 * drop columns, the date tabs Status, Documents and Billing matures. Money columns show only when the API sent `amounts`
 * (T-2464), number and location only when it sent `candidatePhone` (T-2482). Columns hidden on a small screen fold in
 * under the candidate.
 */
export function JoiningSheetTable({
  variant,
  data,
  isFetching,
  canEdit,
  onPage,
  onEdit,
  onDocuments,
  onManagerRemark,
}: {
  variant: JoiningSheetVariant;
  data: { items: Joining[]; total: number; page: number; pageSize: number };
  isFetching: boolean;
  /** The caller schedules joinings, so a row has Edit. */
  canEdit: boolean;
  onPage: (page: number) => void;
  onEdit: (joining: Joining) => void;
  onDocuments: (joining: Joining) => void;
  /** Opens the Lineups remark dialog (T-2515); offered to the roles the API lets write it (`canWriteManagerRemark`). */
  onManagerRemark: (joining: Joining) => void;
}) {
  const me = useCurrentUser();
  const stageLabel = useStageName();
  const dates = variant === "dates";
  const dropped = variant === "dropped";
  // Edit for schedulers, View or Raise invoice for the roles that open invoices (T-2464), the manager remark (T-2515).
  const hasActions = canEdit || opensInvoices(me.role) || canWriteManagerRemark(me.role);
  const showAmounts = data.items.some((j) => j.amounts !== undefined);
  const showContact = showsJoinerContact(data.items);
  // The drop date takes the phone's second column on Dropped; the joining date folds in under the candidate there.
  const joiningDateColumn = dropped ? "hidden md:table-cell" : "";

  return (
    <div className="rounded-xl border bg-card">
      <Table aria-busy={isFetching}>
        <TableHeader>
          <TableRow>
            <TableHead className="hidden text-overline uppercase md:table-cell">Date</TableHead>
            <TableHead className="text-overline uppercase">Candidate</TableHead>
            {dates && (
              <>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className="hidden text-overline uppercase md:table-cell">Documents</TableHead>
              </>
            )}
            <TableHead className="hidden text-overline uppercase md:table-cell">Client</TableHead>
            <TableHead className="hidden text-overline uppercase lg:table-cell">JD</TableHead>
            {dropped && (
              <>
                <TableHead className="text-overline uppercase">Drop date</TableHead>
                <TableHead className="hidden text-overline uppercase md:table-cell">Drop reason</TableHead>
                <TableHead className="hidden text-overline uppercase md:table-cell">Previous stage</TableHead>
                <TableHead className="hidden text-overline uppercase lg:table-cell">Before / after joining</TableHead>
                <TableHead className="hidden text-overline uppercase xl:table-cell">Replacement required</TableHead>
                <TableHead className="hidden text-overline uppercase xl:table-cell">Payout hold</TableHead>
              </>
            )}
            {showContact && (
              <>
                <TableHead className="hidden text-overline uppercase lg:table-cell">Number</TableHead>
                <TableHead className="hidden text-overline uppercase xl:table-cell">Location</TableHead>
              </>
            )}
            <TableHead className="hidden text-overline uppercase lg:table-cell">Recruiter / Vendor</TableHead>
            <TableHead className="hidden text-overline uppercase xl:table-cell">Reference remark</TableHead>
            <TableHead className="hidden text-overline uppercase xl:table-cell">Vendor remark</TableHead>
            <TableHead className={cn("text-overline uppercase", joiningDateColumn)}>Joining date</TableHead>
            {dates && <TableHead className="hidden text-overline uppercase lg:table-cell">Billing matures</TableHead>}
            <TableHead className="hidden text-overline uppercase lg:table-cell">LWD</TableHead>
            <TableHead className="hidden text-overline uppercase md:table-cell">EMP ID</TableHead>
            <TableHead className="hidden text-right text-overline uppercase md:table-cell">CTC</TableHead>
            {showAmounts && (
              <>
                <TableHead className="hidden text-right text-overline uppercase lg:table-cell">Client fee</TableHead>
                <TableHead className="hidden text-right text-overline uppercase xl:table-cell">Vendor</TableHead>
                <TableHead className="hidden text-right text-overline uppercase xl:table-cell">Recruiter</TableHead>
                <TableHead className="hidden text-overline uppercase xl:table-cell">Payment days</TableHead>
              </>
            )}
            <TableHead className="hidden text-overline uppercase xl:table-cell">Replacement period</TableHead>
            <TableHead className="hidden text-overline uppercase xl:table-cell">Payout status</TableHead>
            <TableHead className="hidden text-overline uppercase xl:table-cell">Joining confirmation</TableHead>
            <TableHead className="hidden text-overline uppercase xl:table-cell">Manager remark</TableHead>
            {hasActions && (
              <TableHead className="w-28">
                <span className="sr-only">Actions</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.items.map((joining) => {
            const row = joinedRow(joining);
            const money = joinedAmounts(joining);
            const drop = dropped ? droppedRow(joining, stageLabel) : null;
            return (
              <TableRow key={joining.id}>
                <TableCell className="hidden whitespace-nowrap tabular md:table-cell">{row.date}</TableCell>
                <TableCell className="min-w-40 max-w-72">
                  <p className="font-medium whitespace-normal">{row.candidate}</p>
                  <BillingBadges joining={joining} />
                  <p className="text-xs whitespace-normal text-muted-foreground">
                    <span className="font-mono">{candidateCode(joining.submission.candidate.code)}</span>
                    <span className="md:hidden">
                      {" "}
                      · {row.jd}, {row.client}
                    </span>
                  </p>
                  {drop && (
                    <>
                      <p className="text-xs whitespace-normal text-muted-foreground lg:hidden">
                        {drop.when} · was {drop.previousStage}
                      </p>
                      <p className="text-xs whitespace-normal text-muted-foreground md:hidden">
                        Joining date <span className="tabular">{row.joiningDate}</span>
                      </p>
                    </>
                  )}
                  {dates && <p className="text-xs whitespace-normal text-muted-foreground lg:hidden">{row.source}</p>}
                  <p className="text-xs whitespace-normal text-muted-foreground md:hidden">
                    EMP ID <span className="font-mono">{row.employeeCode}</span> · CTC {row.ctc}
                  </p>
                  {showContact && (
                    <p className="text-xs whitespace-normal text-muted-foreground lg:hidden">
                      <span className="tabular">{row.phone}</span> · {row.location}
                    </p>
                  )}
                  <p className="text-xs whitespace-normal text-muted-foreground md:hidden">
                    Date <span className="tabular">{row.date}</span>
                  </p>
                  {money && (
                    <>
                      <p className="text-xs whitespace-normal text-muted-foreground tabular lg:hidden">
                        Client fee {money.clientFee}
                        {money.clientFeeHint && ` (${money.clientFeeHint})`}
                      </p>
                      <p className="text-xs whitespace-normal text-muted-foreground tabular xl:hidden">
                        Vendor {money.vendor} · Recruiter {money.recruiter}
                        {money.recruiterHint && ` (${money.recruiterHint})`} · Payment {money.paymentDays}
                      </p>
                    </>
                  )}
                  <div className="text-xs whitespace-normal text-muted-foreground xl:hidden">
                    <p>Replacement period {row.replacementPeriod}</p>
                    <p>Reference remark: {row.referenceRemark}</p>
                    <p>Vendor remark: {row.vendorRemark}</p>
                    <p>Manager remark: {row.managerRemark}</p>
                  </div>
                  {dates && (
                    <div className="mt-1 md:hidden">
                      <DocumentsButton joining={joining} onOpen={onDocuments} />
                    </div>
                  )}
                </TableCell>
                {dates && (
                  <>
                    <TableCell>
                      <JoiningStatusBadge status={joining.status} />
                      {joining.droppedAfterJoining && <p className="mt-1 text-xs text-muted-foreground">After joining</p>}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <DocumentsButton joining={joining} onOpen={onDocuments} />
                    </TableCell>
                  </>
                )}
                <TableCell className="hidden min-w-36 whitespace-normal md:table-cell">{row.client}</TableCell>
                <TableCell className="hidden min-w-40 whitespace-normal lg:table-cell">{row.jd}</TableCell>
                {drop && (
                  <>
                    <TableCell className="whitespace-nowrap tabular">{drop.dropDate}</TableCell>
                    <TableCell className="hidden min-w-36 text-sm whitespace-normal md:table-cell">{drop.dropReason}</TableCell>
                    <TableCell className="hidden whitespace-nowrap md:table-cell">{drop.previousStage}</TableCell>
                    <TableCell className="hidden whitespace-nowrap lg:table-cell">{drop.when}</TableCell>
                    <TableCell className="hidden whitespace-nowrap xl:table-cell">{drop.replacementRequired}</TableCell>
                    <TableCell className="hidden min-w-60 text-sm whitespace-normal xl:table-cell">{drop.payoutHold}</TableCell>
                  </>
                )}
                {showContact && (
                  <>
                    <TableCell className="hidden whitespace-nowrap tabular lg:table-cell">{row.phone}</TableCell>
                    <TableCell className="hidden whitespace-normal xl:table-cell">{row.location}</TableCell>
                  </>
                )}
                <TableCell className="hidden min-w-40 text-sm whitespace-normal lg:table-cell">{row.source}</TableCell>
                <TableCell className="hidden min-w-40 max-w-60 text-sm whitespace-normal xl:table-cell">{row.referenceRemark}</TableCell>
                <TableCell className="hidden min-w-40 max-w-60 text-sm whitespace-normal xl:table-cell">{row.vendorRemark}</TableCell>
                <TableCell className={cn("whitespace-nowrap tabular", joiningDateColumn)}>{row.joiningDate}</TableCell>
                {dates && (
                  <TableCell className="hidden whitespace-nowrap lg:table-cell">
                    <span className="tabular">{formatBusinessDate(joining.maturesOn)}</span>
                    <span className="block text-xs text-muted-foreground">{joining.billingDays} billing days</span>
                  </TableCell>
                )}
                <TableCell className="hidden whitespace-nowrap tabular lg:table-cell">{row.lastWorkingDay}</TableCell>
                <TableCell className="hidden font-mono md:table-cell">{row.employeeCode}</TableCell>
                <TableCell className="hidden text-right whitespace-nowrap tabular md:table-cell">{row.ctc}</TableCell>
                {showAmounts && (
                  <>
                    <TableCell className="hidden text-right whitespace-nowrap tabular lg:table-cell">
                      {money?.clientFee ?? "—"}
                      {money?.clientFeeHint && <span className="block text-xs text-muted-foreground">{money.clientFeeHint}</span>}
                    </TableCell>
                    <TableCell className="hidden text-right whitespace-nowrap tabular xl:table-cell">{money?.vendor ?? "—"}</TableCell>
                    <TableCell className="hidden text-right whitespace-nowrap tabular xl:table-cell">
                      {money?.recruiter ?? "—"}
                      {money?.recruiterHint && <span className="block ml-auto max-w-56 whitespace-normal text-xs text-muted-foreground">{money.recruiterHint}</span>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap tabular xl:table-cell">{money?.paymentDays ?? "—"}</TableCell>
                  </>
                )}
                <TableCell className="hidden whitespace-nowrap tabular xl:table-cell">{row.replacementPeriod}</TableCell>
                <TableCell className="hidden whitespace-nowrap xl:table-cell">{row.payoutStatus}</TableCell>
                <TableCell className="hidden text-sm whitespace-normal xl:table-cell">{row.confirmation}</TableCell>
                <TableCell className="hidden min-w-40 max-w-60 text-sm whitespace-normal xl:table-cell">{row.managerRemark}</TableCell>
                {hasActions && <RowActions joining={joining} canEdit={canEdit} onEdit={() => onEdit(joining)} onManagerRemark={() => onManagerRemark(joining)} />}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <div className="border-t px-4 py-3">
        <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
      </div>
    </div>
  );
}

/** "N pending" or "Complete" for a joining's kit; opens the documents sheet (T-768, D-121). */
function DocumentsButton({ joining, onOpen }: { joining: Joining; onOpen: (joining: Joining) => void }) {
  const pending = joining.pendingDocuments;
  return (
    <Button variant="ghost" size="sm" aria-label={`Documents for ${joining.submission.candidate.name}: ${pending === 0 ? "complete" : `${pending} pending`}`} onClick={() => onOpen(joining)}>
      <FileCheck />
      <StatusBadge tone={pending === 0 ? "success" : "warning"}>{pending === 0 ? "Complete" : `${pending} pending`}</StatusBadge>
    </Button>
  );
}

/**
 * The Billed and Replacement badges of a joining (T-2464): Billed links to its invoice for the roles that open invoices,
 * plain otherwise; Replacement names the dropped placement it replaces.
 */
function BillingBadges({ joining }: { joining: Joining }) {
  const me = useCurrentUser();
  const action = invoiceAction(joining, me.role);
  if (!joining.billing && !joining.replacementFor) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {joining.billing &&
        (action?.kind === "view" ? (
          <Link href={action.href} aria-label={`Invoice ${joining.billing.invoiceNumber} for ${joining.submission.candidate.name}`} className="rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <StatusBadge tone="success">Billed</StatusBadge>
          </Link>
        ) : (
          <StatusBadge tone="success">Billed</StatusBadge>
        ))}
      {joining.replacementFor && <StatusBadge tone="info">Replacement for {joining.replacementFor.candidateName}</StatusBadge>}
    </div>
  );
}

/** Edit for schedulers, the manager remark for its writers (T-2515), and what `invoiceAction` gives the role (T-2464). */
function RowActions({ joining, canEdit, onEdit, onManagerRemark }: { joining: Joining; canEdit: boolean; onEdit: () => void; onManagerRemark: () => void }) {
  const me = useCurrentUser();
  const action = invoiceAction(joining, me.role);
  const name = joining.submission.candidate.name;
  return (
    <TableCell className="text-right">
      <div className="flex flex-col items-end gap-1 sm:flex-row sm:justify-end">
        {action?.kind === "later" && <span className="text-xs text-muted-foreground tabular">{action.label}</span>}
        {action && action.kind !== "later" && (
          <Button asChild variant="outline" size="sm">
            <Link href={action.href} aria-label={`${action.label} for ${name}`}>
              <FileText /> {action.label}
            </Link>
          </Button>
        )}
        {canEdit && (
          <Button variant="outline" size="sm" aria-label={`Edit joining of ${name}`} onClick={onEdit}>
            <Pencil /> Edit
          </Button>
        )}
        {canWriteManagerRemark(me.role) && (
          <Button variant="ghost" size="icon-sm" aria-label={`Edit manager remark for ${name}`} title="Edit manager remark" onClick={onManagerRemark}>
            <MessageSquare />
          </Button>
        )}
      </div>
    </TableCell>
  );
}
