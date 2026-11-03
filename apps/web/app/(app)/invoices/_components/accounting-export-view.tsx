"use client";

import { useState } from "react";
import {
  ACCOUNTING_EXPORT_KINDS,
  ACCOUNTING_EXPORT_KIND_LABEL,
  ACCOUNTING_EXPORT_MAX_DAYS,
  ACCOUNTING_EXPORT_MAX_ROWS,
  ACCOUNTING_EXPORT_TARGETS,
  ACCOUNTING_EXPORT_TARGET_LABEL,
  ROLE_LABEL,
  canExportAccounting,
  type AccountingExportKind,
  type AccountingExportTarget,
} from "@fa/shared";
import { Download, Lock } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/api/errors";
import { currentMonthInIndia, monthRange } from "@/lib/datetime";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentUser } from "@/lib/session";
import { useAccountingExport } from "./queries";
import { InvoicesViewSwitch } from "./view-switch";

/**
 * Accounting export (T-863, F-130, D-165): the invoices or the payments of a date range as a CSV laid out for
 * Tally or Zoho Books. Owner and Accounts only; the API enforces it and refuses a range that is too long or
 * holds too many rows.
 */
export function AccountingExportView() {
  const me = useCurrentUser();
  if (!canExportAccounting(me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't export for the books. Ask the Owner or Accounts.`} />;
  }
  return <ExportForm />;
}

function ExportForm() {
  const month = monthRange(currentMonthInIndia());
  const [kind, setKind] = useState<AccountingExportKind>("SALES");
  const [target, setTarget] = useState<AccountingExportTarget>("TALLY");
  const [from, setFrom] = useState(month?.from ?? "");
  const [to, setTo] = useState(month?.to ?? "");
  const exportFile = useAccountingExport();
  const ready = Boolean(from && to && from <= to);

  const onExport = () =>
    exportFile.mutate(
      { kind, target, from, to },
      {
        onSuccess: (blob) => saveBlob(blob, `${kind === "SALES" ? "sales" : "receipts"}-${target.toLowerCase()}-${from}-to-${to}.csv`),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <>
      <PageHeader
        title="Accounting export"
        description="Download invoices or payments as a CSV your accountant can import into Tally or Zoho Books."
        actions={<InvoicesViewSwitch current="export" />}
      />
      <div className="grid max-w-xl gap-4 rounded-xl border bg-card p-4">
        <Field id="export-kind" label="What to export" hint={kind === "SALES" ? "One row per invoice, dated by invoice date. Void invoices are marked cancelled with every amount 0.00." : "One row per payment that still counts, with TDS. Dated by date received."}>
          <Select value={kind} onValueChange={(v) => setKind(v as AccountingExportKind)}>
            <SelectTrigger id="export-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACCOUNTING_EXPORT_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {ACCOUNTING_EXPORT_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="export-target" label="Accounting package" hint="Sets the column names and the date style.">
          <Select value={target} onValueChange={(v) => setTarget(v as AccountingExportTarget)}>
            <SelectTrigger id="export-target" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACCOUNTING_EXPORT_TARGETS.map((t) => (
                <SelectItem key={t} value={t}>
                  {ACCOUNTING_EXPORT_TARGET_LABEL[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="export-from" label="From">
            <Input id="export-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field id="export-to" label="To">
            <Input id="export-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">
          One file holds up to {ACCOUNTING_EXPORT_MAX_DAYS} days and {ACCOUNTING_EXPORT_MAX_ROWS} rows. Amounts are in rupees.
        </p>
        <div>
          <Button onClick={onExport} disabled={!ready || exportFile.isPending}>
            <Download /> {exportFile.isPending ? "Exporting…" : "Export CSV"}
          </Button>
        </div>
      </div>
    </>
  );
}
