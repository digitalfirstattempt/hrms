"use client";

import { useState } from "react";
import {
  BILLING_DISPUTE_ATTACHMENT_MAX,
  BILLING_DISPUTE_KINDS,
  BILLING_DISPUTE_KIND_LABEL,
  BILLING_DISPUTE_OUTCOMES,
  BILLING_DISPUTE_OUTCOME_LABEL,
  BILLING_DISPUTE_REASONS,
  BILLING_DISPUTE_REASON_LABEL,
  BILLING_DISPUTE_STATUSES,
  BILLING_DISPUTE_STATUS_LABEL,
  BILLING_DISPUTE_LIVE_STATUSES,
  BILLING_DISPUTE_TEXT_MAX,
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  canAccess,
  canDecideBillingDispute,
  canWriteBillingDispute,
  findNavItem,
  isOwner,
  type BillingDisputeKind,
  type BillingDisputeOutcome,
  type BillingDisputeReason,
  type BillingDisputeStatus,
} from "@fa/shared";
import { Lock, Scale } from "lucide-react";
import { toast } from "sonner";
import { TicketEvidence } from "@/components/patterns/ticket-evidence";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { saveBlob } from "@/lib/save-blob";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise, paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import {
  useApproveBillingDispute,
  useAttachBillingDisputeFile,
  useDownloadBillingDisputeFile,
  useBillingDispute,
  useBillingDisputes,
  useDeclineBillingDispute,
  useInvoices,
  useProposeBillingDispute,
  useRecordBillingDispute,
  useWithdrawBillingDispute,
  type BillingDispute,
} from "./queries";
import { InvoicesViewSwitch } from "./view-switch";

const ALL = "all";

export const DISPUTE_TONE: Record<BillingDisputeStatus, "info" | "warning" | "success" | "neutral"> = {
  OPEN: "info",
  PENDING_APPROVAL: "warning",
  RESOLVED: "success",
  UPHELD: "neutral",
  WITHDRAWN: "neutral",
};

/**
 * Billing disputes and adjustments (T-909, F-176, D-378 to D-380): disputes and deductions on issued invoices, a
 * proposed resolution, its approval and the credit or debit note it raises. Same roles and scope as Invoices (the API
 * enforces them): the Owner and Accounts record and propose, the Owner and the client's Manager decide, never on their
 * own proposal (the Owner excepted). Status, kind, search and page live in the URL.
 */
export function BillingDisputesView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <DisputesList />;
}

type Step = { row: BillingDispute; kind: "propose" | "approve" | "decline" | "withdraw" | "trail" };

function DisputesList() {
  const me = useCurrentUser();
  const [recording, setRecording] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = BILLING_DISPUTE_STATUSES.find((s) => s === searchParams.get("status"));
  const kind = BILLING_DISPUTE_KINDS.find((k) => k === searchParams.get("kind"));
  const { data, isPending, error, isFetching } = useBillingDisputes({ q: q || undefined, status, kind, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || status || kind);

  return (
    <>
      <PageHeader
        title="Billing disputes"
        description="Disputes and deductions a client raises on an invoice. A resolution is approved by someone else, and approving a credit or debit raises the note on the invoice."
        actions={<InvoicesViewSwitch current="disputes" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          <StatCard label="Contested" value={data ? formatPaise(data.contestedPaise) : undefined} error={Boolean(error)} />
          <StatCard label="Open" value={data ? `${data.openCount} · ${formatPaise(data.openPaise)}` : undefined} error={Boolean(error)} />
          <StatCard label="Waiting for approval" value={data ? String(data.pendingApprovalCount) : undefined} error={Boolean(error)} />
          <StatCard label="Credited" value={data ? formatPaise(data.creditedPaise) : undefined} error={Boolean(error)} />
          <StatCard label="Debited" value={data ? formatPaise(data.debitedPaise) : undefined} error={Boolean(error)} />
          <StatCard label="Upheld" value={data ? formatPaise(data.upheldPaise) : undefined} error={Boolean(error)} />
        </div>
        <p className="text-xs text-muted-foreground">Amounts are before tax, so contested, credited, debited and upheld compare like with like.</p>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client, invoice or description" label="Search disputes" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-52" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {BILLING_DISPUTE_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {BILLING_DISPUTE_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={kind ?? ALL} onValueChange={(v) => setParams({ kind: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All kinds</SelectItem>
              {BILLING_DISPUTE_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {BILLING_DISPUTE_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canWriteBillingDispute(me.role) && (
            <Button type="button" className="sm:ml-auto" onClick={() => setRecording(true)}>
              <Scale /> Record dispute
            </Button>
          )}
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
            icon={Scale}
            title={filtered ? "No disputes match these filters" : "No disputes yet"}
            hint={filtered ? "Try another filter or search." : "A client's dispute or deduction on an invoice shows here until it is resolved."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Invoice</TableHead>
                  <TableHead className="text-overline text-right uppercase">Contested</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Detail</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="hidden w-52 text-overline uppercase md:table-cell">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => {
                  const open = row.status === "OPEN";
                  const waiting = row.status === "PENDING_APPROVAL";
                  const mayWrite = canWriteBillingDispute(me.role);
                  const mayDecide = waiting && canDecideBillingDispute(me.role) && (row.proposedBy?.id !== me.id || isOwner(me.role));
                  const actions = (
                    <div className="flex flex-wrap gap-1.5">
                      {open && mayWrite && (
                        <Button type="button" size="sm" onClick={() => setStep({ row, kind: "propose" })} aria-label={`Propose resolution for ${row.number}`}>
                          Propose
                        </Button>
                      )}
                      {mayDecide && (
                        <>
                          <Button type="button" size="sm" onClick={() => setStep({ row, kind: "approve" })} aria-label={`Approve resolution for ${row.number}`}>
                            Approve
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => setStep({ row, kind: "decline" })} aria-label={`Decline resolution for ${row.number}`}>
                            Decline
                          </Button>
                        </>
                      )}
                      {(open || waiting) && mayWrite && (row.raisedBy.id === me.id || isOwner(me.role)) && (
                        <Button type="button" size="sm" variant="ghost" aria-label={`Withdraw dispute on ${row.number}`} onClick={() => setStep({ row, kind: "withdraw" })}>
                          Withdraw
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="ghost" onClick={() => setStep({ row, kind: "trail" })} aria-label={`History of the dispute on ${row.number}`}>
                        History
                      </Button>
                    </div>
                  );
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="max-w-64 md:min-w-40">
                        <span className="block font-medium whitespace-normal">{row.clientName}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{row.number}</span>
                        <span className="block text-xs whitespace-normal text-muted-foreground md:hidden">
                          {BILLING_DISPUTE_KIND_LABEL[row.kind]} · {BILLING_DISPUTE_REASON_LABEL[row.reason]}
                        </span>
                        <div className="mt-2 md:hidden">{actions}</div>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular">
                        <span className="block font-medium">{formatPaise(row.amountPaise)}</span>
                        <span className="block text-xs text-muted-foreground">owes {formatPaise(row.outstandingPaise)}</span>
                      </TableCell>
                      <TableCell className="hidden max-w-72 md:table-cell">
                        <span className="block text-xs font-medium">
                          {BILLING_DISPUTE_KIND_LABEL[row.kind]} · {BILLING_DISPUTE_REASON_LABEL[row.reason]}
                        </span>
                        <span className="block break-words whitespace-pre-line">{row.description}</span>
                        <span className="block text-xs text-muted-foreground">
                          {row.raisedBy.name} · {formatDateTimeWithYear(row.createdAt)}
                        </span>
                      </TableCell>
                      <TableCell className="md:min-w-32">
                        <StatusBadge tone={DISPUTE_TONE[row.status]}>{BILLING_DISPUTE_STATUS_LABEL[row.status]}</StatusBadge>
                        {row.proposedOutcome && (
                          <span className="mt-1 block text-xs whitespace-normal text-muted-foreground">
                            {BILLING_DISPUTE_OUTCOME_LABEL[row.proposedOutcome]}
                            {row.proposedAmountPaise ? ` ${formatPaise(row.proposedAmountPaise)}` : ""}
                            {row.proposedBy ? ` · ${row.proposedBy.name}` : ""}
                          </span>
                        )}
                        {row.noteNumber && <span className="block font-mono text-xs text-muted-foreground">{row.noteNumber}</span>}
                        {row.decidedBy && row.decidedAt && (
                          <span className="mt-1 hidden text-xs whitespace-normal text-muted-foreground md:block">
                            {row.decidedBy.name} · {formatDateTimeWithYear(row.decidedAt)}
                          </span>
                        )}
                        {row.decisionNote && <span className="hidden text-xs whitespace-normal break-words text-muted-foreground md:block">{row.decisionNote}</span>}
                      </TableCell>
                      <TableCell className="hidden w-52 md:table-cell">{actions}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <Dialog open={recording} onOpenChange={setRecording}>
        <DialogContent>{recording && <RecordForm onDone={() => setRecording(false)} />}</DialogContent>
      </Dialog>
      <Dialog open={step !== null} onOpenChange={(open) => !open && setStep(null)}>
        <DialogContent>
          {step?.kind === "propose" && <ProposeForm key={step.row.id} row={step.row} onDone={() => setStep(null)} />}
          {(step?.kind === "approve" || step?.kind === "decline" || step?.kind === "withdraw") && <DecisionForm key={`${step.kind}-${step.row.id}`} row={step.row} kind={step.kind} onDone={() => setStep(null)} />}
          {step?.kind === "trail" && <Trail row={step.row} onDone={() => setStep(null)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RecordForm({ onDone }: { onDone: () => void }) {
  const record = useRecordBillingDispute();
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<{ id: string; number: string; client: string; subtotalPaise: number } | null>(null);
  const [kind, setKind] = useState<BillingDisputeKind>("DISPUTE");
  const [reason, setReason] = useState<BillingDisputeReason>("DAYS");
  const [amountError, setAmountError] = useState<string | null>(null);
  const term = search.trim();
  const found = useInvoices({ q: term, page: 1, pageSize: 5 });
  const matches = term.length >= 2 ? (found.data?.items ?? []).filter((i) => i.status === "ISSUED") : [];

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!picked) return;
    const data = new FormData(event.currentTarget);
    const amountPaise = rupeeInputToPaise(String(data.get("amount") ?? ""));
    if (!amountPaise) {
      setAmountError("Enter the amount before tax in rupees.");
      return;
    }
    if (amountPaise > picked.subtotalPaise) {
      setAmountError(`The amount can not be more than the ${formatPaise(picked.subtotalPaise)} before tax on ${picked.number}.`);
      return;
    }
    setAmountError(null);
    record.mutate(
      { invoiceId: picked.id, kind, reason, amountPaise, description: String(data.get("description") ?? "") },
      {
        onSuccess: () => {
          toast.success("Dispute recorded.");
          onDone();
        },
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Record a dispute</DialogTitle>
        <DialogDescription>Choose the invoice the client disputes or deducted from. Nothing changes on the invoice until a resolution is approved.</DialogDescription>
      </DialogHeader>
      <Form error={record.error} onSubmit={onSubmit} aria-label="Record dispute" className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {picked ? (
          <div className="flex items-start justify-between gap-2 rounded-xl border bg-muted/40 p-3 text-sm">
            <div>
              <p className="font-medium">{picked.client}</p>
              <p className="font-mono text-xs text-muted-foreground">{picked.number}</p>
              <p className="text-xs text-muted-foreground">{formatPaise(picked.subtotalPaise)} before tax</p>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(null)}>
              Change
            </Button>
          </div>
        ) : (
          <Field id="invoice-search" label="Invoice" required>
            <Input id="invoice-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Client or invoice number" autoComplete="off" autoFocus />
            {term.length >= 2 && (
              <ul className="mt-2 grid gap-1" aria-label="Matching invoices">
                {found.isPending ? (
                  <Skeleton className="h-10" />
                ) : matches.length === 0 ? (
                  <li className="text-sm text-muted-foreground">No issued invoice matches.</li>
                ) : (
                  matches.map((invoice) => (
                    <li key={invoice.id}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => setPicked({ id: invoice.id, number: invoice.number, client: invoice.client.name, subtotalPaise: invoice.subtotalPaise })}
                      >
                        <span>
                          <span className="block font-medium">{invoice.client.name}</span>
                          <span className="block font-mono text-xs text-muted-foreground">{invoice.number}</span>
                        </span>
                        <span className="tabular">{formatPaise(invoice.subtotalPaise)}</span>
                      </button>
                    </li>
                  ))
                )}
              </ul>
            )}
          </Field>
        )}
        {picked && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="kind" label="Kind" required>
                <Select value={kind} onValueChange={(v) => setKind(v as BillingDisputeKind)}>
                  <SelectTrigger id="kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BILLING_DISPUTE_KINDS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {BILLING_DISPUTE_KIND_LABEL[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field id="reason" label="Reason" required>
                <Select value={reason} onValueChange={(v) => setReason(v as BillingDisputeReason)}>
                  <SelectTrigger id="reason" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BILLING_DISPUTE_REASONS.map((r) => (
                      <SelectItem key={r} value={r}>
                        {BILLING_DISPUTE_REASON_LABEL[r]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field id="amount" name="amountPaise" label="Amount contested, before tax (₹)" required error={amountError}>
              <Input id="amount" name="amount" inputMode="decimal" required />
            </Field>
            <Field id="description" label="What the client says" required>
              <Textarea id="description" name="description" rows={3} required maxLength={BILLING_DISPUTE_TEXT_MAX} placeholder="Client says 3 of the 20 people were not deployed in October." />
            </Field>
          </>
        )}
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={!picked || record.isPending}>
            {record.isPending ? "Saving…" : "Record dispute"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}

function ProposeForm({ row, onDone }: { row: BillingDispute; onDone: () => void }) {
  const propose = useProposeBillingDispute();
  const [outcome, setOutcome] = useState<BillingDisputeOutcome>("CREDIT");
  const [amountError, setAmountError] = useState<string | null>(null);
  const needsAmount = outcome !== "NO_CHANGE";

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    let amountPaise: number | undefined;
    if (needsAmount) {
      const parsed = rupeeInputToPaise(String(data.get("amount") ?? ""));
      if (!parsed) {
        setAmountError("Enter the amount before tax in rupees.");
        return;
      }
      if (outcome === "CREDIT" && parsed > row.amountPaise) {
        setAmountError(`A credit can not be more than the ${formatPaise(row.amountPaise)} contested.`);
        return;
      }
      amountPaise = parsed;
    }
    setAmountError(null);
    propose.mutate(
      { id: row.id, outcome, amountPaise, note: String(data.get("note") ?? "") },
      {
        onSuccess: () => {
          toast.success("Resolution sent for approval.");
          onDone();
        },
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Propose a resolution</DialogTitle>
        <DialogDescription>
          {row.number} ({row.clientName}), {formatPaise(row.amountPaise)} contested. The Owner or the client&rsquo;s Manager approves it; a credit or debit note is raised only then.
        </DialogDescription>
      </DialogHeader>
      <Form error={propose.error} onSubmit={onSubmit} aria-label="Propose resolution" className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <Field id="outcome" label="Outcome" required>
          <Select value={outcome} onValueChange={(v) => setOutcome(v as BillingDisputeOutcome)}>
            <SelectTrigger id="outcome" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BILLING_DISPUTE_OUTCOMES.map((o) => (
                <SelectItem key={o} value={o}>
                  {BILLING_DISPUTE_OUTCOME_LABEL[o]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {needsAmount && (
          <Field id="amount" name="amountPaise" label="Amount before tax (₹)" required error={amountError}>
            <Input id="amount" name="amount" inputMode="decimal" required defaultValue={paiseToRupeeInput(row.amountPaise)} />
          </Field>
        )}
        <Field id="note" label="What was agreed" required>
          <Textarea id="note" name="note" rows={3} required maxLength={BILLING_DISPUTE_TEXT_MAX} autoFocus />
        </Field>
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={propose.isPending}>
            {propose.isPending ? "Sending…" : "Send for approval"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}

function DecisionForm({ row, kind, onDone }: { row: BillingDispute; kind: "approve" | "decline" | "withdraw"; onDone: () => void }) {
  const approve = useApproveBillingDispute();
  const decline = useDeclineBillingDispute();
  const withdraw = useWithdrawBillingDispute();
  const approving = kind === "approve";
  const mutation = approving ? approve : kind === "decline" ? decline : withdraw;
  const outcome = row.proposedOutcome;
  const consequence =
    outcome === "NO_CHANGE"
      ? `${row.number} stays as billed and the dispute is upheld.`
      : `A ${outcome === "DEBIT" ? "debit" : "credit"} note for ${formatPaise(row.proposedAmountPaise ?? 0)} before tax is raised on ${row.number}.${outcome === "CREDIT" ? " It is settled on the invoice at once." : ""}`;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "");
    const done = {
      onSuccess: () => {
        toast.success(approving ? "Resolution approved." : kind === "decline" ? "Resolution declined. The dispute is open again." : "Dispute withdrawn.");
        onDone();
      },
    };
    if (approving) approve.mutate({ id: row.id, note: note || null }, done);
    else if (kind === "decline") decline.mutate({ id: row.id, note }, done);
    else withdraw.mutate({ id: row.id, note }, done);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{approving ? "Approve this resolution?" : kind === "decline" ? "Decline this resolution?" : "Withdraw this dispute?"}</DialogTitle>
        <DialogDescription>
          {approving ? `${consequence} It can not be undone from here.` : kind === "withdraw" ? `The dispute on ${row.number} (${row.clientName}) is closed with no change to the invoice.${row.status === "PENDING_APPROVAL" && row.proposedBy ? ` ${row.proposedBy.name} is told.` : ""}` : `The dispute on ${row.number} (${row.clientName}) goes back to open. Say why, so ${row.proposedBy?.name ?? "the proposer"} knows.`}
        </DialogDescription>
      </DialogHeader>
      {row.proposedNote && <p className="rounded-xl border bg-muted/40 p-3 text-sm whitespace-pre-line">{row.proposedNote}</p>}
      <Form error={mutation.error} onSubmit={onSubmit} aria-label={approving ? "Approve resolution" : kind === "decline" ? "Decline resolution" : "Withdraw dispute"} className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <Field id="note" label={approving ? "Note" : "Reason"} required={!approving}>
          <Textarea id="note" name="note" rows={3} required={!approving} maxLength={BILLING_DISPUTE_TEXT_MAX} autoFocus />
        </Field>
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" variant={approving ? "default" : "destructive"} disabled={mutation.isPending}>
            {mutation.isPending ? "Saving…" : approving ? "Approve" : kind === "decline" ? "Decline" : "Withdraw"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}

function Trail({ row, onDone }: { row: BillingDispute; onDone: () => void }) {
  const { data, isPending, error } = useBillingDispute(row.id);
  const me = useCurrentUser();
  const download = useDownloadBillingDisputeFile();
  const attach = useAttachBillingDisputeFile();
  const live = BILLING_DISPUTE_LIVE_STATUSES.some((s) => s === (data?.status ?? row.status));
  return (
    <>
      <DialogHeader>
        <DialogTitle>History and files of the dispute</DialogTitle>
        <DialogDescription>
          {row.number} ({row.clientName}), {formatPaise(row.amountPaise)} contested before tax.
        </DialogDescription>
      </DialogHeader>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <Skeleton className="h-24" />
      ) : (
        <ol className="grid gap-3" aria-label="Approval trail">
          {data.trail.map((c) => (
            <li key={c.id} className="rounded-lg border p-3 text-sm">
              <p className="font-medium">
                {c.fromStatus ? `${BILLING_DISPUTE_STATUS_LABEL[c.fromStatus]} → ` : "Recorded as "}
                {BILLING_DISPUTE_STATUS_LABEL[c.toStatus]}
              </p>
              <p className="text-xs text-muted-foreground">
                {c.changedBy.name} · {formatDateTimeWithYear(c.createdAt)}
              </p>
              {c.note && <p className="mt-1 break-words whitespace-pre-line">{c.note}</p>}
            </li>
          ))}
        </ol>
      )}
      {data && (
        <section aria-labelledby="dispute-files" className="grid gap-2">
          <h3 id="dispute-files" className="text-overline text-muted-foreground uppercase">
            Files
          </h3>
          <TicketEvidence
            evidence={data.attachments.map((a) => ({ id: a.id, fileName: a.fileName, sizeBytes: a.sizeBytes, uploadedAt: a.createdAt, byVendor: a.uploadedBy.id === me.id }))}
            canAdd={live && canWriteBillingDispute(me.role)}
            max={BILLING_DISPUTE_ATTACHMENT_MAX}
            noun="dispute"
            emptyText="No client email or statement attached."
            addLabel="Attach the client email or statement"
            labels={{ own: "you", other: "a teammate" }}
            downloading={download.isPending}
            onDownload={(item) => download.mutate({ id: row.id, attachmentId: item.id }, { onSuccess: (blob) => saveBlob(blob, item.fileName), onError: (e) => toast.error(errorMessage(e)) })}
            upload={{
              mutate: (file, options) =>
                attach.mutate(
                  { id: row.id, file },
                  {
                    onSuccess: () => {
                      toast.success("File added.");
                      options.onSuccess();
                    },
                  },
                ),
              isPending: attach.isPending,
              error: attach.error,
              reset: attach.reset,
            }}
          />
        </section>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Close
        </Button>
      </DialogFooter>
    </>
  );
}
