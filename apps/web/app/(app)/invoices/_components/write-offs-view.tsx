"use client";

import { useState } from "react";
import {
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  WRITE_OFF_NOTE_MAX,
  WRITE_OFF_STATUSES,
  WRITE_OFF_STATUS_LABEL,
  canAccess,
  canDecideWriteOff,
  canRequestWriteOff,
  findNavItem,
  isOwner,
  type WriteOffStatus,
} from "@fa/shared";
import { FileMinus, Lock } from "lucide-react";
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
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise, paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useApproveWriteOff, useCancelWriteOff, useInvoices, useRejectWriteOff, useRequestWriteOff, useWriteOffs, type WriteOff } from "./queries";
import { InvoicesViewSwitch } from "./view-switch";

const ALL = "all";

const TONE: Record<WriteOffStatus, "warning" | "success" | "danger" | "neutral"> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  CANCELLED: "neutral",
};

/**
 * Write-off approval (T-862, F-129, D-204 to D-206): requests to forgive part or all of what an invoice
 * owes. Same roles and scope as Invoices (the API enforces them); the Owner and Accounts ask, the Owner and
 * the client's Manager decide, and the asker can withdraw a waiting request. Status, search and page live in
 * the URL.
 */
export function WriteOffsView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <WriteOffsList />;
}

type Decision = { row: WriteOff; kind: "approve" | "reject" };

function WriteOffsList() {
  const me = useCurrentUser();
  const [asking, setAsking] = useState(false);
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = WRITE_OFF_STATUSES.find((s) => s === searchParams.get("status"));
  const { data, isPending, error, isFetching } = useWriteOffs({ q: q || undefined, status, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const cancel = useCancelWriteOff();
  const filtered = Boolean(q || status);

  return (
    <>
      <PageHeader
        title="Write-offs"
        description="Requests to forgive part or all of what an invoice still owes. An approved write-off settles that amount on the invoice."
        actions={<InvoicesViewSwitch current="write-offs" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <StatCard label="Waiting for a decision" value={data ? String(data.pendingCount) : undefined} error={Boolean(error)} />
          <StatCard label="Waiting amount" value={data ? formatPaise(data.pendingPaise) : undefined} error={Boolean(error)} />
          <StatCard label="Written off" value={data ? formatPaise(data.approvedPaise) : undefined} error={Boolean(error)} />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client or invoice number" label="Search write-offs" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {WRITE_OFF_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {WRITE_OFF_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canRequestWriteOff(me.role) && (
            <Button type="button" className="sm:ml-auto" onClick={() => setAsking(true)}>
              <FileMinus /> Request write-off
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
            icon={FileMinus}
            title={filtered ? "No write-offs match these filters" : "No write-offs yet"}
            hint={filtered ? "Try another filter or search." : "A request to forgive an unpaid balance shows here until it is decided."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Invoice</TableHead>
                  <TableHead className="text-overline text-right uppercase">Write off</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Reason</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="hidden w-40 text-overline uppercase md:table-cell">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => {
                  const pending = row.status === "PENDING";
                  const mayDecide = pending && canDecideWriteOff(me.role) && (row.requestedBy.id !== me.id || isOwner(me.role));
                  const mayCancel = pending && canRequestWriteOff(me.role) && row.requestedBy.id === me.id;
                  const actions = (
                    <div className="flex flex-wrap gap-1.5">
                    {mayDecide && (
                      <>
                        <Button type="button" size="sm" onClick={() => setDeciding({ row, kind: "approve" })} aria-label={`Approve write-off of ${row.number}`}>
                          Approve
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => setDeciding({ row, kind: "reject" })} aria-label={`Reject write-off of ${row.number}`}>
                          Reject
                        </Button>
                      </>
                    )}
                    {mayCancel && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={cancel.isPending}
                        aria-label={`Cancel write-off of ${row.number}`}
                        onClick={() => cancel.mutate(row.id, { onSuccess: () => toast.success("Write-off cancelled."), onError: (e) => toast.error(e.message) })}
                      >
                        Cancel
                      </Button>
                    )}
                    </div>
                  );
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="max-w-64 md:min-w-40">
                        <span className="block font-medium whitespace-normal">{row.clientName}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{row.number}</span>
                        <span className="block text-xs whitespace-normal text-muted-foreground md:hidden">{row.reason}</span>
                        <div className="mt-2 md:hidden">{actions}</div>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular">
                        <span className="block font-medium">{formatPaise(row.amountPaise)}</span>
                        <span className="block text-xs text-muted-foreground">owes {formatPaise(row.outstandingPaise)}</span>
                      </TableCell>
                      <TableCell className="hidden max-w-72 md:table-cell">
                        <span className="block break-words whitespace-pre-line">{row.reason}</span>
                        <span className="block text-xs text-muted-foreground">
                          {row.requestedBy.name} · {formatDateTimeWithYear(row.createdAt)}
                        </span>
                      </TableCell>
                      <TableCell className="md:min-w-32">
                        <StatusBadge tone={TONE[row.status]}>{WRITE_OFF_STATUS_LABEL[row.status]}</StatusBadge>
                        {row.decidedBy && row.decidedAt && (
                          <span className="mt-1 hidden text-xs whitespace-normal text-muted-foreground md:block">
                            {row.decidedBy.name} · {formatDateTimeWithYear(row.decidedAt)}
                          </span>
                        )}
                        {row.decisionNote && <span className="hidden text-xs whitespace-normal break-words text-muted-foreground md:block">{row.decisionNote}</span>}
                      </TableCell>
                      <TableCell className="hidden w-40 md:table-cell">{actions}</TableCell>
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
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>{asking && <RequestForm onDone={() => setAsking(false)} />}</DialogContent>
      </Dialog>
      <Dialog open={deciding !== null} onOpenChange={(open) => !open && setDeciding(null)}>
        <DialogContent>{deciding && <DecisionForm key={`${deciding.kind}-${deciding.row.id}`} decision={deciding} onDone={() => setDeciding(null)} />}</DialogContent>
      </Dialog>
    </>
  );
}

function RequestForm({ onDone }: { onDone: () => void }) {
  const request = useRequestWriteOff();
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<{ id: string; number: string; client: string; outstandingPaise: number } | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const term = search.trim();
  const found = useInvoices({ q: term, outstanding: true, page: 1, pageSize: 5 });
  const matches = term.length >= 2 ? (found.data?.items ?? []) : [];

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!picked) return;
    const data = new FormData(event.currentTarget);
    const amountPaise = rupeeInputToPaise(String(data.get("amount") ?? ""));
    if (!amountPaise) {
      setAmountError("Enter the amount to write off in rupees.");
      return;
    }
    setAmountError(null);
    request.mutate(
      { invoiceId: picked.id, amountPaise, reason: String(data.get("reason") ?? "") },
      {
        onSuccess: () => {
          toast.success("Write-off requested.");
          onDone();
        },
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Request a write-off</DialogTitle>
        <DialogDescription>Choose an invoice that still owes money. The Owner or the client&rsquo;s Manager decides; nothing changes on the invoice until it is approved.</DialogDescription>
      </DialogHeader>
      <Form error={request.error} onSubmit={onSubmit} aria-label="Request write-off" className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {picked ? (
          <div className="flex items-start justify-between gap-2 rounded-xl border bg-muted/40 p-3 text-sm">
            <div>
              <p className="font-medium">{picked.client}</p>
              <p className="font-mono text-xs text-muted-foreground">{picked.number}</p>
              <p className="text-xs text-muted-foreground">Owes {formatPaise(picked.outstandingPaise)}</p>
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
                  <li className="text-sm text-muted-foreground">No invoice with a balance matches.</li>
                ) : (
                  matches.map((invoice) => (
                    <li key={invoice.id}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => setPicked({ id: invoice.id, number: invoice.number, client: invoice.client.name, outstandingPaise: invoice.outstandingPaise })}
                      >
                        <span>
                          <span className="block font-medium">{invoice.client.name}</span>
                          <span className="block font-mono text-xs text-muted-foreground">{invoice.number}</span>
                        </span>
                        <span className="tabular">{formatPaise(invoice.outstandingPaise)}</span>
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
            <Field id="amount" name="amountPaise" label="Amount to write off (₹)" required error={amountError}>
              <Input id="amount" name="amount" inputMode="decimal" required defaultValue={paiseToRupeeInput(picked.outstandingPaise)} />
            </Field>
            <Field id="reason" label="Reason" required>
              <Textarea id="reason" name="reason" rows={3} required maxLength={WRITE_OFF_NOTE_MAX} placeholder="Client closed down; the balance can not be collected." />
            </Field>
          </>
        )}
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={!picked || request.isPending}>
            {request.isPending ? "Sending…" : "Request write-off"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}

function DecisionForm({ decision, onDone }: { decision: Decision; onDone: () => void }) {
  const { row, kind } = decision;
  const approve = useApproveWriteOff();
  const reject = useRejectWriteOff();
  const mutation = kind === "approve" ? approve : reject;
  const approving = kind === "approve";

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "");
    const done = {
      onSuccess: () => {
        toast.success(approving ? `${formatPaise(row.amountPaise)} written off on ${row.number}.` : "Write-off rejected.");
        onDone();
      },
    };
    if (approving) approve.mutate({ id: row.id, note: note || null }, done);
    else reject.mutate({ id: row.id, note }, done);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{approving ? "Approve this write-off?" : "Reject this write-off?"}</DialogTitle>
        <DialogDescription>
          {approving
            ? `${formatPaise(row.amountPaise)} of ${row.number} (${row.clientName}) will be settled as written off. It can not be undone from here.`
            : `${row.number} (${row.clientName}) keeps owing ${formatPaise(row.outstandingPaise)}. Say why, so ${row.requestedBy.name} knows.`}
        </DialogDescription>
      </DialogHeader>
      <Form error={mutation.error} onSubmit={onSubmit} aria-label={approving ? "Approve write-off" : "Reject write-off"} className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <Field id="note" label={approving ? "Note" : "Reason"} required={!approving}>
          <Textarea id="note" name="note" rows={3} required={!approving} maxLength={WRITE_OFF_NOTE_MAX} autoFocus />
        </Field>
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" variant={approving ? "default" : "destructive"} disabled={mutation.isPending}>
            {mutation.isPending ? "Saving…" : approving ? "Approve" : "Reject"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}
