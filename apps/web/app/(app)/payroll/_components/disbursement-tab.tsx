"use client";

import { DEFAULT_PAGE_SIZE, DISBURSEMENT_STATES, isMonth, type DisbursementState } from "@fa/shared";
import { Banknote, CheckCheck, Undo2, Download, FileDown, FileUp, History, Layers, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { currentMonthInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { ApprovePayslipsDialog, otherApproverNote } from "./approve-payslips-dialog";
import { BankFileDialog } from "./bank-file-dialog";
import { StatementImportDialog } from "./statement-import-dialog";
import { BatchDisbursementDialog } from "./batch-disbursement-dialog";
import { DISBURSEMENT_EXCEPTION_LABEL, DISBURSEMENT_STATE_LABEL, EXCEPTION_TONE, STATE_TONE } from "./disbursement";
import { DisbursementHistoryDialog } from "./disbursement-history-dialog";
import { errorMessage } from "@/lib/api/errors";
import { useApprovePayslips, useDownloadReconciliation, useReconciliation, type ReconciliationRow } from "./disbursement-queries";
import { payslipCode, payslipPeriod } from "./format";
import { RevokeApprovalDialog } from "./revoke-approval-dialog";
import { RecordDisbursementDialog } from "./record-disbursement-dialog";
import { SettlementPayments } from "./settlement-payments";

const ALL = "all";

/**
 * Disbursement tab of the Payroll page (T-902, F-169, D-339 to D-341): per month, what each payslip's net pay is, what the bank has paid,
 * what is left, and the payslips with a failed, reversed or part payment. Every figure is the API's. Month, search, state, exceptions and page live in the URL.
 */
export function DisbursementTab() {
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const rawMonth = searchParams.get("month") ?? "";
  const month = isMonth(rawMonth) ? rawMonth : currentMonthInIndia();
  const rawState = searchParams.get("state") ?? "";
  const state = DISBURSEMENT_STATES.find((s) => s === rawState);
  const exceptionsOnly = searchParams.get("exceptions") === "1";

  const [recording, setRecording] = useState<ReconciliationRow | null>(null);
  const [viewing, setViewing] = useState<ReconciliationRow | null>(null);
  const [selected, setSelected] = useState<ReadonlyMap<string, number>>(new Map());
  const [batching, setBatching] = useState(false);
  const [revoking, setRevoking] = useState<ReconciliationRow | null>(null);
  const [approving, setApproving] = useState(false);
  const [bankFile, setBankFile] = useState(false);
  const [importing, setImporting] = useState(false);
  const approve = useApprovePayslips();
  const exportFile = useDownloadReconciliation();

  const { data, isPending, error, isFetching, isPlaceholderData } = useReconciliation({ month, q: q || undefined, state, exceptionsOnly: exceptionsOnly || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const change = (changes: Record<string, string | null>) => {
    setSelected(new Map());
    setParams({ ...changes, page: null });
  };
  const toggle = (row: ReconciliationRow) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (!next.delete(row.id)) next.set(row.id, row.balancePaise);
      return next;
    });
  const owedPaise = [...selected.values()].reduce((sum, paise) => sum + paise, 0);
  const totals = data?.totals;
  const filtered = Boolean(q || state || exceptionsOnly);
  // The whole month, whatever the filters show; the figures of the month before stay on screen while a new one loads.
  const awaiting = data && !isPlaceholderData ? data.awaitingApproval : undefined;
  const otherApprover = awaiting ? otherApproverNote(awaiting.needOtherApprover) : null;

  const onApproveRow = (row: ReconciliationRow) =>
    approve.mutate(
      { payslipIds: [row.id] },
      {
        onSuccess: (result) =>
          result.approved > 0 ? toast.success(`${payslipCode(row.code)} approved for payment.`) : toast.error("You can't approve a payslip you ran yourself. Another approver must."),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MonthSwitch month={month} onChange={(m) => change({ month: m })} />
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setApproving(true)} disabled={!awaiting || awaiting.count === 0}>
            <CheckCheck /> Approve for payment{awaiting && awaiting.count > 0 ? ` (${awaiting.count})` : ""}
          </Button>
          <Button
            variant="outline"
            disabled={exportFile.isPending}
            onClick={() =>
              exportFile.mutate({ month, q: q || undefined, state, exceptionsOnly: exceptionsOnly || undefined }, { onError: (err) => toast.error(errorMessage(err)) })
            }
          >
            <Download /> {exportFile.isPending ? "Preparing…" : "Export CSV"}
          </Button>
          <Button variant="outline" onClick={() => setBankFile(true)}>
            <FileDown /> Bank file
          </Button>
          <Button variant="outline" onClick={() => setImporting(true)}>
            <FileUp /> Import statement
          </Button>
          <Button variant="outline" disabled={selected.size === 0} onClick={() => setBatching(true)}>
            <Layers /> Record batch payment{selected.size > 0 ? ` (${selected.size})` : ""}
          </Button>
        </div>
      </div>

      {otherApprover && <p className="text-sm text-muted-foreground">{otherApprover}</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Net pay due" value={totals ? formatPaise(totals.duePaise) : undefined} error={Boolean(error)} />
        <StatCard label="Paid by the bank" value={totals ? formatPaise(totals.disbursedPaise) : undefined} error={Boolean(error)} />
        <StatCard label="Still owed" value={totals ? formatPaise(totals.balancePaise) : undefined} error={Boolean(error)} />
        <StatCard label="Need attention" value={totals ? String(totals.exceptionCount) : undefined} error={Boolean(error)} />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox value={q} onSearch={(value) => change({ q: value })} placeholder="Search name or email" label="Search payslips" />
        <Select value={state ?? ALL} onValueChange={(v) => change({ state: v === ALL ? null : v })}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by payment state">
            <SelectValue placeholder="All states" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All states</SelectItem>
            {DISBURSEMENT_STATES.map((s: DisbursementState) => (
              <SelectItem key={s} value={s}>
                {DISBURSEMENT_STATE_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={exceptionsOnly} onChange={(event) => change({ exceptions: event.target.checked ? "1" : null })} /> Only those needing attention
        </label>
      </div>

      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Banknote}
          title={filtered ? "No payslips match these filters" : "No payslips this month"}
          hint={filtered ? "Try another state or search." : "Run payroll for the month on the Payslips tab first."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">
                  <span className="sr-only">Select for a batch payment</span>
                </TableHead>
                <TableHead className="text-overline uppercase">Employee</TableHead>
                <TableHead className="text-overline uppercase">Period</TableHead>
                <TableHead className="text-overline text-right uppercase">Net pay</TableHead>
                <TableHead className="text-overline text-right uppercase">Paid</TableHead>
                <TableHead className="text-overline text-right uppercase">Owed</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className="text-overline text-right uppercase">Payments</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <input
                      type="checkbox"
                      checked={selected.has(row.id)}
                      disabled={row.balancePaise === 0 || !row.approvedAt}
                      onChange={() => toggle(row)}
                      aria-label={`Select ${payslipCode(row.code)} for ${row.employee.name} for a batch payment`}
                    />
                  </TableCell>
                  <TableCell>
                    <span className="block font-medium">{row.employee.name}</span>
                    <span className="block font-mono text-xs text-muted-foreground">{payslipCode(row.code)}</span>
                    {row.approvedBy && <span className="block text-xs text-muted-foreground">Approved by {row.approvedBy.name}</span>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{payslipPeriod(row)}</TableCell>
                  <TableCell className="tabular text-right whitespace-nowrap">{formatPaise(row.netPaise)}</TableCell>
                  <TableCell className="tabular text-right whitespace-nowrap">{formatPaise(row.disbursedPaise)}</TableCell>
                  <TableCell className="tabular text-right font-medium whitespace-nowrap">{formatPaise(row.balancePaise)}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge tone={STATE_TONE[row.state]}>{DISBURSEMENT_STATE_LABEL[row.state]}</StatusBadge>
                      {!row.approvedAt && <StatusBadge tone="info">Awaiting approval</StatusBadge>}
                      {row.exception && row.exception !== "PART_PAID" && <StatusBadge tone={EXCEPTION_TONE[row.exception]}>{DISBURSEMENT_EXCEPTION_LABEL[row.exception]}</StatusBadge>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-wrap justify-end gap-2">
                      {!row.approvedAt && (
                        <Button variant="outline" size="sm" onClick={() => onApproveRow(row)} disabled={!row.canApprove || approve.isPending} aria-label={`Approve ${payslipCode(row.code)} for ${row.employee.name} for payment`}>
                          <CheckCheck /> Approve
                        </Button>
                      )}
                      {row.canRevoke && (
                        <Button variant="outline" size="sm" onClick={() => setRevoking(row)} aria-label={`Revoke approval of ${payslipCode(row.code)} for ${row.employee.name}`}>
                          <Undo2 /> Revoke
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={() => setRecording(row)} disabled={!row.approvedAt || row.state === "PAID"} aria-label={`Record a payment for ${payslipCode(row.code)} for ${row.employee.name}`}>
                        <Plus /> Record
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setViewing(row)} aria-label={`Payment history of ${payslipCode(row.code)} for ${row.employee.name}`}>
                        <History /> History
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}
      <SettlementPayments key={month} month={month} q={q} />
      {awaiting && <ApprovePayslipsDialog month={month} awaiting={awaiting} open={approving} onOpenChange={setApproving} />}
      <BankFileDialog month={month} open={bankFile} onOpenChange={setBankFile} />
      <StatementImportDialog open={importing} onOpenChange={setImporting} />
      <RecordDisbursementDialog row={recording} onOpenChange={(open) => !open && setRecording(null)} />
      <RevokeApprovalDialog row={revoking} onOpenChange={(open) => !open && setRevoking(null)} />
      <DisbursementHistoryDialog row={viewing} onOpenChange={(open) => !open && setViewing(null)} />
      <BatchDisbursementDialog
        open={batching}
        payslipIds={[...selected.keys()]}
        owedPaise={owedPaise}
        onOpenChange={setBatching}
        onDone={() => {
          setBatching(false);
          setSelected(new Map());
        }}
      />
    </div>
  );
}
