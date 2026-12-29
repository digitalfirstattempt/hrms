"use client";

import { useState } from "react";
import {
  DEFAULT_PAGE_SIZE,
  INVOICE_DRAFT_NOTE_MAX,
  INVOICE_DRAFT_STATUSES,
  INVOICE_DRAFT_STATUS_LABEL,
  REPLACEMENT_ALREADY_BILLED,
  ROLE_LABEL,
  canAccess,
  canOverrideEligibility,
  findNavItem,
  type InvoiceDraftStatus,
} from "@fa/shared";
import { FilePen, Lock } from "lucide-react";
import { toast } from "sonner";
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
import { ApiError } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTimeWithYear, formatMonth, todayInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { ConfirmReplacementBilling } from "./confirm-replacement-billing";
import { useInvoiceDraftChanges, useInvoiceDraftStep, useInvoiceDrafts, useIssueInvoiceDraft, useUpdateInvoiceDraft, type InvoiceDraft } from "./queries";

const ALL = "all";

const TONE: Record<InvoiceDraftStatus, "warning" | "success" | "danger" | "neutral" | "info"> = {
  DRAFT: "neutral",
  PENDING: "warning",
  APPROVED: "info",
  REJECTED: "danger",
  ISSUED: "success",
  CANCELLED: "neutral",
};

const draftCode = (code: number) => `DRAFT-${String(code).padStart(4, "0")}`;

/** What a draft bills: a staffing draft a month, a placement draft its candidates (T-1070). */
const billsWhat = (row: InvoiceDraft) =>
  row.kind === "STAFFING" && row.billingMonth
    ? `staffing for ${formatMonth(row.billingMonth)}${row.site ? `, ${row.site}` : ""}`
    : `${row.lineCount} ${row.lineCount === 1 ? "candidate" : "candidates"}`;

/**
 * Invoice approval workflow (T-856, F-123, D-252 to D-254): the drafts of invoices, prepared by the Owner or
 * Accounts (from "Raise invoice", Save as draft), approved or rejected by the Owner or the client's Manager, and
 * issued once approved. The API enforces roles and scope; this only hides buttons. Status, search and page live in the URL.
 */
export function InvoiceDraftsView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <DraftsList />;
}

type Dialogs = { kind: "approve" | "reject" | "issue" | "edit" | "history"; row: InvoiceDraft };

function DraftsList() {
  const me = useCurrentUser();
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = INVOICE_DRAFT_STATUSES.find((s) => s === searchParams.get("status"));
  const { data, isPending, error, isFetching } = useInvoiceDrafts({ q: q || undefined, status, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const step = useInvoiceDraftStep();
  const filtered = Boolean(q || status);
  const mayWrite = useCan("invoice_drafts", "edit");
  const mayRaise = useCan("invoices", "create");
  const mayDecide = useCan("invoice_drafts", "approve");

  const run = (row: InvoiceDraft, which: "submit" | "cancel", done: string) =>
    step.mutate({ id: row.id, step: which }, { onSuccess: () => toast.success(done), onError: (e) => toast.error(e.message) });

  return (
    <>
      <PageHeader
        title="Invoice drafts"
        description="An invoice is drafted, approved by the Owner or the client's Manager, then issued. It gets its invoice number only when it is issued."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <StatCard label="Waiting for a decision" value={data ? String(data.pendingCount) : undefined} error={Boolean(error)} />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client or draft code" label="Search drafts" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {INVOICE_DRAFT_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {INVOICE_DRAFT_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
            icon={FilePen}
            title={filtered ? "No drafts match these filters" : "No invoice drafts yet"}
            hint={filtered ? "Try another filter or search." : "Choose Raise invoice on the Invoices page, then Save as draft, to start one."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Draft</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Dates</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => {
                  const editable = row.status === "DRAFT" || row.status === "REJECTED";
                  const label = draftCode(row.code);
                  const actions = (
                    <div className="flex flex-wrap gap-1.5">
                      {mayWrite && editable && (
                        <>
                          <Button type="button" size="sm" disabled={step.isPending} aria-label={`Submit ${label}`} onClick={() => run(row, "submit", `${label} submitted for approval.`)}>
                            Submit
                          </Button>
                          <Button type="button" size="sm" variant="outline" aria-label={`Edit ${label}`} onClick={() => setDialog({ kind: "edit", row })}>
                            Edit
                          </Button>
                        </>
                      )}
                      {mayDecide && row.status === "PENDING" && (
                        <>
                          <Button type="button" size="sm" aria-label={`Approve ${label}`} onClick={() => setDialog({ kind: "approve", row })}>
                            Approve
                          </Button>
                          <Button type="button" size="sm" variant="outline" aria-label={`Reject ${label}`} onClick={() => setDialog({ kind: "reject", row })}>
                            Reject
                          </Button>
                        </>
                      )}
                      {mayWrite && mayRaise && row.status === "APPROVED" && (
                        <Button type="button" size="sm" aria-label={`Issue ${label}`} onClick={() => setDialog({ kind: "issue", row })}>
                          Issue invoice
                        </Button>
                      )}
                      {mayWrite && row.status !== "ISSUED" && row.status !== "CANCELLED" && (
                        <Button type="button" size="sm" variant="ghost" disabled={step.isPending} aria-label={`Cancel ${label}`} onClick={() => run(row, "cancel", `${label} cancelled.`)}>
                          Cancel
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="ghost" aria-label={`History of ${label}`} onClick={() => setDialog({ kind: "history", row })}>
                        History
                      </Button>
                    </div>
                  );
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="min-w-40 max-w-64">
                        <span className="block font-medium whitespace-normal">{row.clientName}</span>
                        <span className="block font-mono text-xs text-muted-foreground">
                          {label} · {billsWhat(row)}
                        </span>
                        {row.invoice && <span className="block font-mono text-xs text-muted-foreground">{row.invoice.number}</span>}
                        <div className="mt-2 md:hidden">{actions}</div>
                      </TableCell>
                      <TableCell className="hidden text-sm md:table-cell">
                        <span className="block">Invoice {row.invoiceDate ? formatBusinessDate(row.invoiceDate) : "today"}</span>
                        <span className="block text-xs text-muted-foreground">Due {row.dueDate ? formatBusinessDate(row.dueDate) : "by client terms"}</span>
                        <span className="block text-xs text-muted-foreground">
                          {row.createdBy.name} · {formatDateTimeWithYear(row.createdAt)}
                        </span>
                      </TableCell>
                      <TableCell className="min-w-32">
                        <StatusBadge tone={TONE[row.status]}>{INVOICE_DRAFT_STATUS_LABEL[row.status]}</StatusBadge>
                        {row.decidedBy && row.decidedAt && (row.status === "REJECTED" || row.status === "APPROVED" || row.status === "ISSUED") && (
                          <span className="mt-1 block text-xs whitespace-normal text-muted-foreground">
                            {row.decidedBy.name} · {formatDateTimeWithYear(row.decidedAt)}
                          </span>
                        )}
                        {row.decisionNote && <span className="block text-xs whitespace-normal break-words text-muted-foreground">{row.decisionNote}</span>}
                      </TableCell>
                      <TableCell className="hidden w-56 md:table-cell">{actions}</TableCell>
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
      <Dialog open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent>
          {dialog?.kind === "edit" && <EditForm key={dialog.row.id} row={dialog.row} onDone={() => setDialog(null)} />}
          {(dialog?.kind === "approve" || dialog?.kind === "reject") && <DecisionForm key={`${dialog.kind}-${dialog.row.id}`} kind={dialog.kind} row={dialog.row} onDone={() => setDialog(null)} />}
          {dialog?.kind === "issue" && <IssueForm key={dialog.row.id} row={dialog.row} onDone={() => setDialog(null)} />}
          {dialog?.kind === "history" && <History row={dialog.row} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function EditForm({ row, onDone }: { row: InvoiceDraft; onDone: () => void }) {
  const update = useUpdateInvoiceDraft();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim() || null;
    update.mutate(
      { id: row.id, body: { invoiceDate: value("invoiceDate"), dueDate: value("dueDate"), notes: value("notes") } },
      {
        onSuccess: () => {
          toast.success(`${draftCode(row.code)} saved.`);
          onDone();
        },
      },
    );
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Edit {draftCode(row.code)}</DialogTitle>
        <DialogDescription>
          {row.clientName}, {billsWhat(row)}. {row.kind === "STAFFING" ? "To bill another month, cancel this draft and make a new one." : "To bill other candidates, cancel this draft and make a new one."} Leave a date empty to use today and the client&rsquo;s credit days when it is issued.
        </DialogDescription>
      </DialogHeader>
      <Form error={update.error} onSubmit={onSubmit} aria-label="Edit invoice draft" className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
          <Field id="invoiceDate" label="Invoice date">
            <Input id="invoiceDate" name="invoiceDate" type="date" max={todayInIndia()} defaultValue={row.invoiceDate ?? ""} />
          </Field>
          <Field id="dueDate" label="Due date">
            <Input id="dueDate" name="dueDate" type="date" defaultValue={row.dueDate ?? ""} />
          </Field>
        </div>
        <Field id="notes" label="Notes on the invoice">
          <Textarea id="notes" name="notes" rows={3} maxLength={1000} defaultValue={row.notes ?? ""} />
        </Field>
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={update.isPending}>
            {update.isPending ? "Saving…" : "Save draft"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}

function DecisionForm({ kind, row, onDone }: { kind: "approve" | "reject"; row: InvoiceDraft; onDone: () => void }) {
  const step = useInvoiceDraftStep();
  const approving = kind === "approve";
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "");
    step.mutate(
      { id: row.id, step: kind, note: approving ? note || null : note },
      {
        onSuccess: () => {
          toast.success(approving ? `${draftCode(row.code)} approved.` : `${draftCode(row.code)} rejected.`);
          onDone();
        },
      },
    );
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{approving ? "Approve this invoice draft?" : "Reject this invoice draft?"}</DialogTitle>
        <DialogDescription>
          {approving
            ? `${draftCode(row.code)} for ${row.clientName} (${billsWhat(row)}) can then be issued as an invoice.`
            : `${draftCode(row.code)} goes back to ${row.submittedBy?.name ?? "the person who drafted it"} to change. Say why.`}
        </DialogDescription>
      </DialogHeader>
      <Form error={step.error} onSubmit={onSubmit} aria-label={approving ? "Approve draft" : "Reject draft"} className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <Field id="note" label={approving ? "Note" : "Reason"} required={!approving}>
          <Textarea id="note" name="note" rows={3} required={!approving} maxLength={INVOICE_DRAFT_NOTE_MAX} autoFocus />
        </Field>
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" variant={approving ? "default" : "destructive"} disabled={step.isPending}>
            {step.isPending ? "Saving…" : approving ? "Approve" : "Reject"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}

function IssueForm({ row, onDone }: { row: InvoiceDraft; onDone: () => void }) {
  const me = useCurrentUser();
  const step = useIssueInvoiceDraft();
  // The API says when a candidate replaces a placement already billed (T-2506); the next try then needs the confirmation.
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("overrideReason") ?? "").trim();
    step.mutate(
      { id: row.id, overrideReason: reason || null, confirmReplacementBilling: needsConfirm ? confirmed : undefined },
      {
        onError: (error) => {
          if (error instanceof ApiError && error.code === REPLACEMENT_ALREADY_BILLED) setNeedsConfirm(true);
        },
        onSuccess: (invoice) => {
          toast.success(`Invoice ${invoice.number} issued for ${row.clientName}.`);
          onDone();
        },
      },
    );
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Issue this invoice?</DialogTitle>
        <DialogDescription>
          {draftCode(row.code)} for {row.clientName} is raised now: the fee, GST and the invoice number are worked out today and {row.kind === "STAFFING" ? "the month's people and costs are read again" : "the candidates are checked again"}.
        </DialogDescription>
      </DialogHeader>
      <Form error={step.error} onSubmit={onSubmit} aria-label="Issue invoice" className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {canOverrideEligibility(me.role) && (
          <Field id="overrideReason" label="Reason to bill past a failed check (optional)">
            <Textarea id="overrideReason" name="overrideReason" rows={2} maxLength={500} />
          </Field>
        )}
        <FormErrorNote />
        {needsConfirm && <ConfirmReplacementBilling lines={[]} confirmed={confirmed} onConfirmed={setConfirmed} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={step.isPending || (needsConfirm && !confirmed)}>
            {step.isPending ? "Issuing…" : "Issue invoice"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}

function History({ row }: { row: InvoiceDraft }) {
  const { data, isPending, error } = useInvoiceDraftChanges(row.id);
  return (
    <>
      <DialogHeader>
        <DialogTitle>History of {draftCode(row.code)}</DialogTitle>
        <DialogDescription>Every step, newest first.</DialogDescription>
      </DialogHeader>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <Skeleton className="h-24" />
      ) : (
        <ol className="grid gap-2 text-sm" aria-label="Draft history">
          {data.items.map((change) => (
            <li key={change.id} className="rounded-lg border px-3 py-2">
              <span className="font-medium">{INVOICE_DRAFT_STATUS_LABEL[change.toStatus]}</span>
              <span className="block text-xs text-muted-foreground">
                {change.changedBy.name} · {formatDateTimeWithYear(change.createdAt)}
              </span>
              {change.note && <span className="block text-xs whitespace-pre-line text-muted-foreground">{change.note}</span>}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
