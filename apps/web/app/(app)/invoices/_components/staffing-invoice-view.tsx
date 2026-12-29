"use client";

import { useState } from "react";
import {
  CLIENT_APPROVAL_STATUS_LABEL,
  INVOICE_LINE_KIND_LABEL,
  MAX_STAFFING_ADJUSTMENTS,
  MINIMUM_EXCEPTION_KIND_LABEL,
  ROLE_LABEL,
  STAFFING_ADJUSTMENT_TEXT_MAX,
  STAFFING_EXTRA_KIND_LABEL,
  canAccess,
  canWriteInvoices,
  findNavItem,
  isMonth,
} from "@fa/shared";
import { Lock, Plus, Trash2, UsersRound } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { OptionPicker, pagedPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { PageHeader } from "@/components/patterns/page-header";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { currentMonthInIndia, formatBusinessDate, formatMonth, shiftMonth } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { useCreateStaffingInvoiceDraft, useInvoiceClientOptions, usePreviewStaffingInvoice, useRaiseStaffingInvoice, useStaffingSites, type Invoice, type StaffingInvoiceBody } from "./queries";
import { StaffingExtrasPanel } from "./staffing-extras-panel";

type AdjustmentRow = { key: number; description: string; amount: string; direction: "CREDIT" | "CHARGE" };

/**
 * Monthly payroll staffing invoice (T-901, F-168, D-348 to D-350): pick a client and a month, preview what the API
 * builds from the client-approved timesheets, the cost sheet and the fee terms in force that month, then raise it.
 * The API works out every figure (people, cost, fee, GST); this page only prints them and sends the adjustments typed in.
 * The Owner and Accounts only; a Manager reads the raised invoice in the list.
 */
export function StaffingInvoiceView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canWriteInvoices(me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't raise staffing invoices. Ask the Owner or Accounts.`} />;
  }
  return <StaffingInvoiceForm />;
}

function StaffingInvoiceForm() {
  const { searchParams, setParams } = useListParams();
  const monthParam = searchParams.get("month") ?? "";
  const month = isMonth(monthParam) ? monthParam : shiftMonth(currentMonthInIndia(), -1);
  const search = useSettledSearch();
  const clients = pagedPicker(useInvoiceClientOptions(search.q));
  const [client, setClient] = useState<PickerOption | null>(null);
  const [invoiceDate, setInvoiceDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState<AdjustmentRow[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [adjustmentError, setAdjustmentError] = useState<string | null>(null);
  const [raised, setRaised] = useState<Invoice | null>(null);
  /** The approved extras to bill, as unticked in the preview; null = every approved one (what the API does when the list is left out). */
  const [extraIds, setExtraIds] = useState<string[] | null>(null);
  // Credit and debit notes to carry onto this invoice (T-1073): none unless ticked.
  const [noteIds, setNoteIds] = useState<string[]>([]);
  /** The site to invoice, for a client billed one invoice per site (T-910); empty = none chosen. */
  const [site, setSite] = useState("");
  const preview = usePreviewStaffingInvoice();
  const raise = useRaiseStaffingInvoice();
  const saveDraft = useCreateStaffingInvoiceDraft();
  const canDraft = useCan("invoice_drafts", "create");
  const seesExtras = useCan("staffing_extras", "view");
  const sites = useStaffingSites(client?.id ?? null, month);
  const perSite = sites.data?.mode === "PER_SITE";

  /** Any input change makes a shown preview stale: hide it, so a raise is always of what was last previewed. */
  const changed = () => {
    if (preview.data || preview.error) preview.reset();
    raise.reset();
    saveDraft.reset();
    setRaised(null);
  };

  const bodyOrNull = (): StaffingInvoiceBody | null => {
    if (!client) return null;
    const adjustments: NonNullable<StaffingInvoiceBody["adjustments"]> = [];
    for (const row of rows) {
      const paise = rupeeInputToPaise(row.amount);
      if (!row.description.trim() || !paise) {
        setAdjustmentError("Give each adjustment a description and an amount in rupees above zero.");
        return null;
      }
      adjustments.push({ description: row.description.trim(), amountPaise: row.direction === "CREDIT" ? -paise : paise });
    }
    setAdjustmentError(null);
    return {
      clientId: client.id,
      month,
      invoiceDate: invoiceDate || null,
      dueDate: dueDate || null,
      notes: notes.trim() || null,
      adjustments,
      ...(perSite ? { site } : {}),
      ...(extraIds ? { extraIds } : {}),
      ...(noteIds.length > 0 ? { noteIds } : {}),
    };
  };

  const onPreview = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = bodyOrNull();
    if (body) preview.mutate(body);
  };

  const onRaise = () => {
    const body = bodyOrNull();
    if (!body) return;
    // Raise exactly the amounts the preview shows ticked: the API refuses a raise that does not name them.
    const shown = (preview.data?.availableExtras ?? []).filter((e) => e.included).map((e) => e.id);
    raise.mutate({ ...body, extraIds: shown }, {
      onSuccess: (invoice) => {
        toast.success(`${invoice.number} raised for ${invoice.client.name}.`);
        setRaised(invoice);
        preview.reset();
      },
    });
  };

  /** Keeps what the preview shows for approval (the Owner setting asks for it, T-1070): issued later from Drafts. */
  const onSaveDraft = () => {
    const body = bodyOrNull();
    if (!body) return;
    const shown = (preview.data?.availableExtras ?? []).filter((e) => e.included).map((e) => e.id);
    // A draft keeps no carried notes: they are carried only by a direct raise.
    const { noteIds: _notes, ...draftBody } = body;
    void _notes;
    saveDraft.mutate({ ...draftBody, extraIds: shown }, {
      onSuccess: (draft) => {
        toast.success(`Draft saved for ${draft.clientName}. Submit it from Drafts.`);
        preview.reset();
      },
    });
  };

  /** Ticking or unticking an amount re-previews at once, so the lines and the total always match what a raise would write. */
  const toggleExtra = (id: string, included: boolean) => {
    const current = (preview.data?.availableExtras ?? []).filter((e) => e.included).map((e) => e.id);
    const next = included ? [...current, id] : current.filter((x) => x !== id);
    setExtraIds(next);
    raise.reset();
    if (!client) return;
    const body = bodyOrNull();
    if (body) preview.mutate({ ...body, extraIds: next });
  };

  /** Ticking a note re-previews at once, like the approved amounts. */
  const toggleNote = (id: string, included: boolean) => {
    const next = included ? [...noteIds, id] : noteIds.filter((x) => x !== id);
    setNoteIds(next);
    raise.reset();
    if (!client) return;
    const body = bodyOrNull();
    if (body) {
      const { noteIds: _old, ...rest } = body;
      void _old;
      preview.mutate({ ...rest, ...(next.length > 0 ? { noteIds: next } : {}) });
    }
  };

  const result = preview.data;
  return (
    <>
      <PageHeader
        title="Staffing invoice"
        description="One month of payroll staffing for a client: people with a client-approved timesheet and a payslip, the fee terms in force that month, GST and your adjustments. Raised on the same numbered series as every invoice."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <Form error={preview.error} onSubmit={onPreview} aria-label="Staffing invoice" className="grid grid-cols-[minmax(0,1fr)] content-start gap-4 rounded-xl border bg-card p-4">
          <OptionPicker
            {...clients.props}
            id="clientId"
            label="Client"
            placeholder="Search a client"
            selected={client}
            onSelect={(option) => {
              setClient(option);
              setSite("");
              setExtraIds(null);
              changed();
            }}
            typed={search.typed}
            onType={search.setTyped}
            options={clients.items?.map((c) => ({ id: c.id, title: c.name, detail: c.approvalStatus !== "APPROVED" ? CLIENT_APPROVAL_STATUS_LABEL[c.approvalStatus] : c.status === "ACTIVE" ? "Active" : "Not active" }))}
            emptyHint="No client matches."
          />
          <div className="grid gap-1">
            <span className="text-sm font-medium">Month</span>
            <MonthSwitch
              month={month}
              onChange={(next) => {
                setParams({ month: next });
                setSite("");
                setExtraIds(null);
                changed();
              }}
            />
          </div>
          {sites.data && (
            <div className="grid gap-1">
              {perSite ? (
                <>
                  <label htmlFor="site" className="text-sm font-medium">
                    Site
                  </label>
                  <Select
                    value={site}
                    onValueChange={(v) => {
                      setSite(v);
                      setExtraIds(null);
                      changed();
                    }}
                  >
                    <SelectTrigger id="site" className="w-full">
                      <SelectValue placeholder="Choose the site to invoice" />
                    </SelectTrigger>
                    <SelectContent>
                      {sites.data.sites.map((s) => (
                        <SelectItem key={s.site} value={s.site} disabled={s.headcount === 0 || s.invoice !== null}>
                          {s.site}
                          {" · "}
                          {s.invoice ? `${s.invoice.number} raised` : s.headcount === 0 ? "nobody to bill" : `${s.headcount} ${s.headcount === 1 ? "person" : "people"}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">This client gets one invoice per site. The minimum billing, if any, is charged on the last site&apos;s invoice of the month.</p>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {sites.data.consolidatedInvoice ? `${sites.data.consolidatedInvoice.number} already covers every site this month.` : "One invoice covers every site of this client."}
                </p>
              )}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="invoiceDate" label="Invoice date" hint="Empty is today.">
              <Input
                id="invoiceDate"
                name="invoiceDate"
                type="date"
                value={invoiceDate}
                onChange={(e) => {
                  setInvoiceDate(e.target.value);
                  changed();
                }}
              />
            </Field>
            <Field id="dueDate" label="Due date" hint="Empty uses the client's credit days.">
              <Input
                id="dueDate"
                name="dueDate"
                type="date"
                value={dueDate}
                onChange={(e) => {
                  setDueDate(e.target.value);
                  changed();
                }}
              />
            </Field>
          </div>
          <Field id="notes" label="Notes">
            <Input
              id="notes"
              name="notes"
              maxLength={1000}
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
                changed();
              }}
            />
          </Field>

          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Adjustments</legend>
            <p className="text-xs text-muted-foreground">A credit takes money off before GST, a charge adds it. To carry a credit or debit note, preview the invoice and tick the note.</p>
            {rows.map((row) => (
              <div key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-lg border p-2">
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_7rem]">
                  <Input
                    aria-label="Adjustment description"
                    placeholder="What it is for"
                    maxLength={STAFFING_ADJUSTMENT_TEXT_MAX}
                    value={row.description}
                    onChange={(e) => {
                      setRows(rows.map((r) => (r.key === row.key ? { ...r, description: e.target.value } : r)));
                      changed();
                    }}
                  />
                  <Select
                    value={row.direction}
                    onValueChange={(v) => {
                      setRows(rows.map((r) => (r.key === row.key ? { ...r, direction: v as AdjustmentRow["direction"] } : r)));
                      changed();
                    }}
                  >
                    <SelectTrigger aria-label="Credit or charge" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="CREDIT">Credit</SelectItem>
                      <SelectItem value="CHARGE">Charge</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    aria-label="Adjustment amount in rupees"
                    inputMode="decimal"
                    placeholder="₹"
                    value={row.amount}
                    onChange={(e) => {
                      setRows(rows.map((r) => (r.key === row.key ? { ...r, amount: e.target.value } : r)));
                      changed();
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Remove adjustment"
                  onClick={() => {
                    setRows(rows.filter((r) => r.key !== row.key));
                    changed();
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            {adjustmentError && (
              <p role="alert" className="text-sm text-danger">
                {adjustmentError}
              </p>
            )}
            {rows.length < MAX_STAFFING_ADJUSTMENTS && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="justify-self-start"
                onClick={() => {
                  setRows([...rows, { key: nextKey, description: "", amount: "", direction: "CREDIT" }]);
                  setNextKey(nextKey + 1);
                  changed();
                }}
              >
                <Plus /> Add adjustment
              </Button>
            )}
          </fieldset>
          <FormErrorNote />
          <Button type="submit" disabled={!client || preview.isPending || (perSite && !site)}>
            {preview.isPending ? "Building…" : "Preview invoice"}
          </Button>
        </Form>

        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4">
          {seesExtras && client && <StaffingExtrasPanel clientId={client.id} month={month} />}
          {raised && (
            <div role="status" className="rounded-xl border border-success/40 bg-success/10 p-4 text-sm">
              <p className="font-medium">
                {raised.number} raised for {raised.client.name}, {formatMonth(raised.billingMonth?.slice(0, 7) ?? month)}
                {raised.site && `, ${raised.site}`}.
              </p>
              <p className="mt-1 text-muted-foreground">
                Total {formatPaise(raised.totalPaise)}, due {formatBusinessDate(raised.dueDate)}.{" "}
                <Link className="underline" href={`/invoices?q=${encodeURIComponent(raised.number)}`}>
                  Open it in Invoices
                </Link>
                .
              </p>
            </div>
          )}
          {(raise.error ?? saveDraft.error) && (
            <p role="alert" className="rounded-xl border border-danger/40 bg-danger/10 p-4 text-sm text-danger">
              {errorMessage(raise.error ?? saveDraft.error)}
            </p>
          )}
          {!result ? (
            !raised && (
              <EmptyState icon={UsersRound} title="Nothing previewed yet" hint="Choose a client and a month, then preview. Nothing is written until you raise the invoice." />
            )
          ) : (
            <section aria-label="Invoice preview" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{result.client.name}</h2>
                  <p className="text-sm text-muted-foreground">
                    {formatMonth(result.billingMonth.slice(0, 7))} · invoice {formatBusinessDate(result.invoiceDate)} · due {formatBusinessDate(result.dueDate)}
                  </p>
                </div>
                <StatusBadge>{result.basis.model.replace("_", " ").toLowerCase()}</StatusBadge>
              </div>
              {result.siteBilling && (
                <p className="text-sm">
                  Site <span className="font-medium">{result.siteBilling.site}</span>
                  {result.siteBilling.costCentre && (
                    <>
                      {" · cost centre "}
                      <span className="font-mono">{result.siteBilling.costCentre}</span>
                    </>
                  )}
                  {" · GSTIN "}
                  <span className="font-mono">{result.siteBilling.gstin}</span>
                </p>
              )}
              {result.minimumException && (
                <p role="status" className="rounded-lg border border-info/40 bg-info-soft p-3 text-sm">
                  <span className="font-medium">Minimum billing exception: {MINIMUM_EXCEPTION_KIND_LABEL[result.minimumException.kind]}.</span> {result.minimumException.reason}
                </p>
              )}
              {result.warning && (
                <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                  {result.warning}
                </p>
              )}
              {result.existingInvoice && (
                <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                  {result.siteBilling ? "This site" : "This month"} already has staffing invoice <span className="font-mono">{result.existingInvoice.number}</span>. Void it from Invoices to raise another.
                </p>
              )}
              <p className="text-sm text-muted-foreground">
                {result.basis.headcount} {result.basis.headcount === 1 ? "person" : "people"} billed
                {result.basis.excludedHeadcount > 0 && `, ${result.basis.excludedHeadcount} left out (no client-approved timesheet or no payslip)`}.
                {result.basis.excludedHeadcount > 0 && result.basis.minimum?.minHeadcount != null && " People left out count as short of the committed head count."} Gross pay {formatPaise(result.basis.grossPaise)}, employer
                contributions {formatPaise(result.basis.employerContributionsPaise)}.
                {result.basis.effectiveFrom && ` Terms in force since ${formatBusinessDate(result.basis.effectiveFrom)}.`}
              </p>
              {result.availableExtras.length > 0 && (
                <fieldset className="grid gap-1 rounded-lg border p-3">
                  <legend className="px-1 text-sm font-medium">Client-approved amounts to bill</legend>
                  {result.availableExtras.map((e) => (
                    <label key={e.id} className="flex items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-1" checked={e.included} disabled={preview.isPending} onChange={(ev) => toggleExtra(e.id, ev.target.checked)} />
                      <span className="min-w-0 break-words">
                        {STAFFING_EXTRA_KIND_LABEL[e.kind]}: {e.description}
                        {e.employeeName && ` (${e.employeeName})`} <span className="tabular text-muted-foreground">{formatPaise(e.billedPaise)}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
              {result.availableNotes.length > 0 && (
                <fieldset className="grid gap-1 rounded-lg border p-3">
                  <legend className="px-1 text-sm font-medium">Credit and debit notes to carry onto this invoice</legend>
                  {result.availableNotes.map((n) => (
                    <label key={n.id} className="flex items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-1" checked={n.included} disabled={preview.isPending} onChange={(ev) => toggleNote(n.id, ev.target.checked)} />
                      <span className="min-w-0 break-words">
                        {n.kind === "CREDIT" ? "Credit" : "Debit"} note {n.number} (invoice {n.invoiceNumber}){" "}
                        <span className="tabular text-muted-foreground">{formatPaise(n.amountPaise)}</span>
                      </span>
                    </label>
                  ))}
                  <p className="text-xs text-muted-foreground">A carried note is billed once, here, and is taxed with the rest of this invoice. Carried notes are not kept in a draft.</p>
                </fieldset>
              )}
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-overline uppercase">Line</TableHead>
                      <TableHead className="hidden text-overline uppercase sm:table-cell">What</TableHead>
                      <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.lines.map((line, i) => (
                      <TableRow key={`${line.lineKind}-${line.site ?? "all"}-${i}`}>
                        <TableCell className="min-w-32 whitespace-normal">
                          <span className="block font-medium">{line.title}</span>
                          <span className="block text-xs text-muted-foreground">{INVOICE_LINE_KIND_LABEL[line.lineKind]}</span>
                          <span className="mt-1 block text-xs text-muted-foreground sm:hidden">{line.description}</span>
                        </TableCell>
                        <TableCell className="hidden whitespace-normal sm:table-cell">{line.description}</TableCell>
                        <TableCell className="text-right whitespace-nowrap tabular">{formatPaise(line.amountPaise)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-md bg-muted px-3 py-2 text-sm">
                <dt className="text-muted-foreground">Subtotal</dt>
                <dd className="tabular text-right">{formatPaise(result.subtotalPaise)}</dd>
                {result.exemptPaise > 0 && (
                  <>
                    <dt className="text-muted-foreground">Pure-agent reimbursement, no GST</dt>
                    <dd className="tabular text-right">{formatPaise(result.exemptPaise)}</dd>
                    <dt className="text-muted-foreground">Taxable value</dt>
                    <dd className="tabular text-right">{formatPaise(result.subtotalPaise - result.exemptPaise)}</dd>
                  </>
                )}
                {result.interState ? (
                  <>
                    <dt className="text-muted-foreground">IGST {result.gstRatePercent}%</dt>
                    <dd className="tabular text-right">{formatPaise(result.igstPaise)}</dd>
                  </>
                ) : (
                  <>
                    <dt className="text-muted-foreground">CGST {result.gstRatePercent / 2}%</dt>
                    <dd className="tabular text-right">{formatPaise(result.cgstPaise)}</dd>
                    <dt className="text-muted-foreground">SGST {result.gstRatePercent / 2}%</dt>
                    <dd className="tabular text-right">{formatPaise(result.sgstPaise)}</dd>
                  </>
                )}
                <dt className="border-t pt-1 font-medium">Total</dt>
                <dd className="tabular border-t pt-1 text-right font-semibold">{formatPaise(result.totalPaise)}</dd>
              </dl>
              {result.siteBilling?.taxStatement && (
                <p role="status" className="rounded-lg border border-info/40 bg-info-soft p-3 text-sm">
                  {result.siteBilling.taxStatement}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                {canDraft && (
                  <Button type="button" variant="secondary" onClick={onSaveDraft} disabled={saveDraft.isPending || result.existingInvoice !== null}>
                    {saveDraft.isPending ? "Saving…" : "Save as draft"}
                  </Button>
                )}
                <Button type="button" onClick={onRaise} disabled={raise.isPending || result.existingInvoice !== null}>
                  {raise.isPending ? "Raising…" : "Raise invoice"}
                </Button>
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
