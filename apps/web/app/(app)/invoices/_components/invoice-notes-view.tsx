"use client";

import { useState } from "react";
import {
  DEFAULT_PAGE_SIZE,
  INVOICE_NOTE_EXCESS_MODES,
  INVOICE_NOTE_EXCESS_MODE_LABEL,
  INVOICE_NOTE_KINDS,
  INVOICE_NOTE_KIND_LABEL,
  INVOICE_NOTE_REASONS,
  INVOICE_NOTE_REASON_LABEL,
  INVOICE_NOTE_TEXT_MAX,
  ROLE_LABEL,
  canAccess,
  findNavItem,
  reasonsForKind,
  type InvoiceNoteExcessMode,
  type InvoiceNoteKind,
  type InvoiceNoteReason,
} from "@fa/shared";
import { FileDiff, Lock } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { ErrorNote } from "@/components/patterns/error-note";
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
import { formatBusinessDate, formatDateTimeWithYear } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { useInvoiceNotes, useInvoices, useRaiseInvoiceNote, useReplacementLines, useSetDebitNotePaid } from "./queries";

const ALL = "all";

/**
 * Credit and debit notes (T-858, F-125, D-285 to D-287): the statutory papers that correct an issued invoice.
 * Same roles and scope as Invoices (the API enforces them); the Owner and Accounts raise a note, nobody edits or
 * deletes one. Kind, reason, search and page live in the URL.
 */
export function InvoiceNotesView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <InvoiceNotesList />;
}

function InvoiceNotesList() {
  const mayRaise = useCan("invoice_notes", "create");
  const mayMarkPaid = useCan("invoice_notes", "edit");
  const [raising, setRaising] = useState(false);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const kind = INVOICE_NOTE_KINDS.find((k) => k === searchParams.get("kind"));
  const reason = INVOICE_NOTE_REASONS.find((r) => r === searchParams.get("reason"));
  const { data, isPending, error, isFetching } = useInvoiceNotes({ q: q || undefined, kind, reason, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || kind || reason);

  return (
    <>
      <PageHeader
        title="Credit & debit notes"
        description="Corrections, replacements and cancellations against issued invoices. A credit note lowers what an invoice owes; a debit note is recorded and leaves the invoice as it is."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <StatCard label="Credit notes" value={data ? String(data.creditCount) : undefined} error={Boolean(error)} />
          <StatCard label="Credited" value={data ? formatPaise(data.creditPaise) : undefined} error={Boolean(error)} />
          <StatCard label="Debit notes" value={data ? String(data.debitCount) : undefined} error={Boolean(error)} />
          <StatCard label="Debited" value={data ? formatPaise(data.debitPaise) : undefined} error={Boolean(error)} />
          <StatCard label="Debit notes unpaid" value={data ? `${formatPaise(data.debitUnpaidPaise)} (${data.debitUnpaidCount})` : undefined} error={Boolean(error)} />
          <StatCard label="Client credit held" value={data ? formatPaise(data.heldCreditPaise) : undefined} error={Boolean(error)} />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client, invoice or note number" label="Search notes" />
          <Select value={kind ?? ALL} onValueChange={(v) => setParams({ kind: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Credit and debit</SelectItem>
              {INVOICE_NOTE_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {INVOICE_NOTE_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={reason ?? ALL} onValueChange={(v) => setParams({ reason: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by reason">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All reasons</SelectItem>
              {INVOICE_NOTE_REASONS.map((r) => (
                <SelectItem key={r} value={r}>
                  {INVOICE_NOTE_REASON_LABEL[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {mayRaise && (
            <Button type="button" className="sm:ml-auto" onClick={() => setRaising(true)}>
              <FileDiff /> Raise note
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
            icon={FileDiff}
            title={filtered ? "No notes match these filters" : "No credit or debit notes yet"}
            hint={filtered ? "Try another filter or search." : "A note raised against an invoice shows here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Note</TableHead>
                  <TableHead className="text-overline uppercase">Invoice</TableHead>
                  <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">What it corrects</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="min-w-36">
                      <span className="block font-mono text-xs">{row.number}</span>
                      <span className="mt-1 flex flex-wrap gap-1">
                        <StatusBadge tone={row.kind === "CREDIT" ? "success" : "warning"}>{INVOICE_NOTE_KIND_LABEL[row.kind]}</StatusBadge>
                        <StatusBadge>{INVOICE_NOTE_REASON_LABEL[row.reason]}</StatusBadge>
                        {row.excessMode && <StatusBadge tone="warning">{INVOICE_NOTE_EXCESS_MODE_LABEL[row.excessMode]}</StatusBadge>}
                        {row.kind === "DEBIT" && !row.carriedOn && <StatusBadge tone={row.paidAt ? "success" : "warning"}>{row.paidAt ? "Paid" : "Unpaid"}</StatusBadge>}
                        {row.carriedOn && <StatusBadge>Carried on {row.carriedOn.number}</StatusBadge>}
                      </span>
                      {row.candidateName && <span className="mt-1 block text-xs whitespace-normal break-words">For {row.candidateName}</span>}
                      <span className="mt-1 block text-xs whitespace-normal break-words text-muted-foreground md:hidden">{row.description}</span>
                      {row.kind === "DEBIT" && !row.carriedOn && mayMarkPaid && <PaidToggle id={row.id} number={row.number} paid={Boolean(row.paidAt)} />}
                    </TableCell>
                    <TableCell className="min-w-36 max-w-56">
                      <span className="block font-medium whitespace-normal">{row.clientName}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{row.invoiceNumber}</span>
                      <span className="block text-xs text-muted-foreground">owes {formatPaise(row.outstandingPaise)}</span>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap tabular">
                      <span className="block font-medium">{formatPaise(row.totalPaise)}</span>
                      <span className="block text-xs text-muted-foreground">{formatPaise(row.subtotalPaise)} + tax</span>
                      {row.excessPaise > 0 && <span className="block text-xs text-muted-foreground">{formatPaise(row.excessPaise)} above what was owed</span>}
                    </TableCell>
                    <TableCell className="hidden max-w-72 md:table-cell">
                      <span className="block break-words whitespace-pre-line">{row.description}</span>
                      <span className="block text-xs text-muted-foreground">
                        {row.createdBy.name} · {formatBusinessDate(row.noteDate)} · {formatDateTimeWithYear(row.createdAt)}
                      </span>
                      {row.kind === "DEBIT" && row.paidAt && row.paidBy && (
                        <span className="block text-xs text-muted-foreground">
                          Paid {formatDateTimeWithYear(row.paidAt)}, recorded by {row.paidBy.name}
                        </span>
                      )}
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
      </div>
      <Dialog open={raising} onOpenChange={setRaising}>
        <DialogContent>{raising && <RaiseForm onDone={() => setRaising(false)} />}</DialogContent>
      </Dialog>
    </>
  );
}

function PaidToggle({ id, number, paid }: { id: string; number: string; paid: boolean }) {
  const setPaid = useSetDebitNotePaid();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="mt-1"
      disabled={setPaid.isPending}
      onClick={() =>
        setPaid.mutate(
          { id, paid: !paid },
          { onSuccess: () => toast.success(paid ? `${number} marked unpaid.` : `${number} marked paid.`), onError: (e) => toast.error(e instanceof Error ? e.message : "Could not update the note.") },
        )
      }
    >
      {paid ? "Mark unpaid" : "Mark paid"}
    </Button>
  );
}

function RaiseForm({ onDone }: { onDone: () => void }) {
  const raise = useRaiseInvoiceNote();
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<{ id: string; number: string; client: string; outstandingPaise: number; exemptPaise: number } | null>(null);
  const [kind, setKind] = useState<InvoiceNoteKind>("CREDIT");
  const [reason, setReason] = useState<InvoiceNoteReason>("CORRECTION");
  const [excessMode, setExcessMode] = useState<InvoiceNoteExcessMode | "none">("none");
  const [amountError, setAmountError] = useState<string | null>(null);
  const term = search.trim();
  const found = useInvoices({ q: term, page: 1, pageSize: 5 });
  const matches = term.length >= 2 ? (found.data?.items ?? []) : [];
  const whole = reason === "CANCELLATION";
  // A replacement credit note is for one candidate (T-2524): chosen when several could be meant, else filled in by the API.
  const [lineId, setLineId] = useState("");
  const forReplacement = kind === "CREDIT" && reason === "REPLACEMENT";
  const lines = useReplacementLines(picked?.id ?? "", Boolean(picked) && forReplacement);
  const candidates = forReplacement ? (lines.data?.items ?? []) : [];
  const chosen = candidates.length > 1 ? candidates.find((line) => line.id === lineId) : candidates[0];
  const candidateMissing = forReplacement && (!lines.data || (candidates.length > 1 && !chosen));

  const changeKind = (next: InvoiceNoteKind) => {
    setKind(next);
    if (!reasonsForKind(next).includes(reason)) setReason("CORRECTION");
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!picked) return;
    const data = new FormData(event.currentTarget);
    let amountPaise: number | undefined;
    if (!whole) {
      const parsed = rupeeInputToPaise(String(data.get("amount") ?? ""));
      if (!parsed) {
        setAmountError("Enter the amount before tax in rupees.");
        return;
      }
      amountPaise = parsed;
    }
    // The part of the amount that is a pure-agent reimbursement carries no GST (D-1135); only an invoice that has one offers it.
    let exemptPaise: number | undefined;
    const exemptText = String(data.get("exempt") ?? "").trim();
    if (!whole && picked.exemptPaise > 0 && exemptText) {
      const parsed = rupeeInputToPaise(exemptText);
      if (!parsed || parsed > (amountPaise ?? 0)) {
        setAmountError("Enter the part without GST in rupees, above zero and not more than the amount.");
        return;
      }
      exemptPaise = parsed;
    }
    setAmountError(null);
    raise.mutate(
      { invoiceId: picked.id, invoiceLineId: chosen?.id, kind, reason, amountPaise, exemptPaise, excessMode: kind === "CREDIT" && !whole && excessMode !== "none" ? excessMode : undefined, description: String(data.get("description") ?? "") },
      {
        onSuccess: (note) => {
          toast.success(`${INVOICE_NOTE_KIND_LABEL[note.kind]} ${note.number} raised.`);
          onDone();
        },
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Raise a credit or debit note</DialogTitle>
        <DialogDescription>
          Choose the invoice. A credit note lowers what it owes at once and can not be undone; a debit note is recorded and the invoice stays as it is. Tax is worked out at the invoice&rsquo;s rate.
        </DialogDescription>
      </DialogHeader>
      <Form error={raise.error} onSubmit={onSubmit} aria-label="Raise note" className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {picked ? (
          <div className="flex items-start justify-between gap-2 rounded-xl border bg-muted/40 p-3 text-sm">
            <div>
              <p className="font-medium">{picked.client}</p>
              <p className="font-mono text-xs text-muted-foreground">{picked.number}</p>
              <p className="text-xs text-muted-foreground">Owes {formatPaise(picked.outstandingPaise)}</p>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setPicked(null); setLineId(""); }}>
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
                  <li className="text-sm text-muted-foreground">No invoice matches.</li>
                ) : (
                  matches.map((invoice) => (
                    <li key={invoice.id}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => setPicked({ id: invoice.id, number: invoice.number, client: invoice.client.name, outstandingPaise: invoice.outstandingPaise, exemptPaise: invoice.exemptPaise })}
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
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="kind" label="Kind" required>
                <Select value={kind} onValueChange={(v) => changeKind(v as InvoiceNoteKind)}>
                  <SelectTrigger id="kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INVOICE_NOTE_KINDS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {INVOICE_NOTE_KIND_LABEL[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field id="reason" label="Reason" required>
                <Select value={reason} onValueChange={(v) => setReason(v as InvoiceNoteReason)}>
                  <SelectTrigger id="reason" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {reasonsForKind(kind).map((r) => (
                      <SelectItem key={r} value={r}>
                        {INVOICE_NOTE_REASON_LABEL[r]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            {forReplacement &&
              (lines.error ? (
                <ErrorNote>{errorMessage(lines.error)}</ErrorNote>
              ) : !lines.data ? (
                <Skeleton className="h-10" />
              ) : candidates.length > 1 ? (
                <Field id="credited-line" name="invoiceLineId" label="Candidate" required hint="Who the credit is for. Billing their replacement then needs no confirmation once the fee is credited.">
                  <Select value={chosen?.id ?? ""} onValueChange={setLineId}>
                    <SelectTrigger id="credited-line" className="w-full">
                      <SelectValue placeholder="Choose the candidate" />
                    </SelectTrigger>
                    <SelectContent>
                      {candidates.map((line) => (
                        <SelectItem key={line.id} value={line.id}>
                          {line.candidateName} · {line.requirementTitle} · {formatPaise(line.feePaise)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              ) : (
                <p className="rounded-xl border bg-muted/40 p-3 text-sm break-words">
                  {chosen
                    ? `For ${chosen.candidateName}, billed ${formatPaise(chosen.feePaise)} before tax.`
                    : "Nobody on this invoice has dropped or has a replacement case, so the note names no candidate."}
                </p>
              ))}
            {whole ? (
              <p className="rounded-xl border bg-muted/40 p-3 text-sm">A cancellation credits the whole invoice. It is only possible while nothing has been paid or credited on it.</p>
            ) : (
              <Field id="amount" name="amountPaise" label="Amount before tax (₹)" required error={amountError}>
                <Input id="amount" name="amount" inputMode="decimal" required />
              </Field>
            )}
            {!whole && picked.exemptPaise > 0 && (
              <Field
                id="exempt"
                name="exempt"
                label="Part without GST (₹)"
                hint={`Optional. This invoice has ${formatPaise(picked.exemptPaise)} of pure-agent reimbursement; that part carries no GST.`}
              >
                <Input id="exempt" name="exempt" inputMode="decimal" />
              </Field>
            )}
            {kind === "CREDIT" && !whole && (
              <Field id="excess" label="If it is more than the invoice owes">
                <Select value={excessMode} onValueChange={(v) => setExcessMode(v as InvoiceNoteExcessMode | "none")}>
                  <SelectTrigger id="excess" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not needed, it fits what is owed</SelectItem>
                    {INVOICE_NOTE_EXCESS_MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {INVOICE_NOTE_EXCESS_MODE_LABEL[m]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            <Field id="description" label="What it corrects" required>
              <Textarea id="description" name="description" rows={3} required maxLength={INVOICE_NOTE_TEXT_MAX} placeholder="Fee billed above the agreed rate." />
            </Field>
          </>
        )}
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={!picked || candidateMissing || raise.isPending}>
            {raise.isPending ? "Raising…" : "Raise note"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}
