"use client";

import {
  AGREEMENT_SERVICE_TYPE_LABEL,
  AGREEMENT_SERVICE_TYPES,
  DEFAULT_PAGE_SIZE,
  INVOICE_KIND_SERVICE_TYPE,
  INVOICE_STANDINGS,
  INVOICE_STANDING_LABEL,
  ROLE_LABEL,
  canAccess,
  canEditCompanySettings,
  canReadCompanySettings,
  canWriteInvoices,
  findNavItem,
} from "@fa/shared";
import { FileText, Landmark, Lock, Plus } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StatCard } from "@/components/patterns/stat-card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDate, formatMonth, monthRange } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useOpenCreateFromUrl } from "@/lib/quick-action";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CompanySettingsSheet } from "./company-settings-sheet";
import { InvoiceDetailSheet } from "./invoice-detail-sheet";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { LoadError } from "@/components/patterns/load-error";
import { SearchBox } from "@/components/patterns/search-box";
import { DateFilter } from "@/components/patterns/date-filter";
import { useCompanySettings, useInvoices, useInvoicesByServiceType, type Invoice } from "./queries";
import { RaiseInvoiceSheet, type RaisePrefill } from "./raise-invoice-sheet";
import { VoidInvoiceDialog } from "./void-invoice-dialog";

const ALL = "all";

/**
 * Invoices (T-501, D-038): raised from joinings past their billing period, GST split by state, voided
 * rather than deleted. The Owner and Accounts raise and void; a Manager reads their own clients'. Search,
 * standing, month and page live in the URL. The API checks every role and scope again.
 */
export function InvoicesView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <InvoiceList title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function InvoiceList({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const standing = INVOICE_STANDINGS.find((s) => s === searchParams.get("standing"));
  const costCentre = searchParams.get("costCentre") ?? "";
  const month = searchParams.get("month") ?? "";
  const range = monthRange(month);

  const canWrite = canWriteInvoices(me.role);
  const canSeeSettings = canReadCompanySettings(me.role);
  const [raising, setRaising] = useState(false);

  const [prefill, setPrefill] = useState<RaisePrefill | null>(null);
  useOpenCreateFromUrl(canWrite, () => {
    const submissionId = searchParams.get("billSubmission");
    setPrefill(submissionId ? { submissionId, candidate: searchParams.get("billCandidate") ?? "" } : null);
    setRaising(true);
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  // A link from another page (the joinings Billed badge, T-2464) opens one invoice with `?open=<id>`.
  const [openId, setOpenId] = useState<string | null>(() => searchParams.get("open"));
  const [voiding, setVoiding] = useState<Invoice | null>(null);

  const settings = useCompanySettings(canSeeSettings);
  const settingsMissing = canSeeSettings && settings.data !== undefined && (settings.data.gstin === null || settings.data.state === null);

  const { data, isPending, error, isFetching } = useInvoices({
    q: q || undefined,
    standing,
    costCentre: costCentre || undefined,
    from: range?.from,
    to: range?.to,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  const byService = useInvoicesByServiceType({ from: range?.from, to: range?.to });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const filtered = Boolean(q || standing || costCentre || range);
  // The service type totals follow the month only, so they say "All" while another filter narrows the list (T-2507).
  const narrowed = Boolean(q || standing || costCentre);

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          <>
            {canSeeSettings && (
              <Button variant="outline" onClick={() => setSettingsOpen(true)}>
                <Landmark /> Company GST
              </Button>
            )}
            {canWrite && (
              <Button onClick={() => setRaising(true)}>
                <Plus /> Raise invoice
              </Button>
            )}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {settingsMissing && (
          <div role="status" className="flex flex-col gap-2 rounded-xl border bg-warning-soft px-4 py-3 text-sm text-warning sm:flex-row sm:items-center sm:justify-between">
            <p>Your agency&apos;s GSTIN and state are not set, so no invoice can be raised yet.{canEditCompanySettings(me.role) ? "" : " Ask the Owner to set them."}</p>
            {canEditCompanySettings(me.role) && (
              <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
                Set GST details
              </Button>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <StatCard label={filtered ? "Invoiced (matching)" : "Invoiced"} value={data ? formatPaise(data.invoicedPaise) : undefined} error={Boolean(error)} />
          <StatCard label={filtered ? "Outstanding (matching)" : "Outstanding"} value={data ? formatPaise(data.outstandingPaise) : undefined} error={Boolean(error)} />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Invoiced by service type">
          {AGREEMENT_SERVICE_TYPES.map((type) => {
            const row = byService.data?.items.find((r) => r.serviceType === type);
            return (
              <StatCard
                key={type}
                label={`${narrowed ? "All " : ""}${AGREEMENT_SERVICE_TYPE_LABEL[type]} invoiced, before GST (${row?.invoiceCount ?? 0})`}
                value={byService.data ? formatPaise(row?.subtotalPaise ?? 0) : undefined}
                error={Boolean(byService.error)}
              />
            );
          })}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search invoice, client, candidate, site or cost centre" label="Search invoices" />
          <SearchBox value={costCentre} onSearch={(value) => setParams({ costCentre: value, page: null })} placeholder="Cost centre" label="Filter by cost centre" className="sm:max-w-40 sm:flex-none" />
          <Select value={standing ?? ALL} onValueChange={(v) => setParams({ standing: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {INVOICE_STANDINGS.map((s) => (
                <SelectItem key={s} value={s}>
                  {INVOICE_STANDING_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DateFilter label="Invoiced" ariaLabel="Filter by invoice month" type="month" value={month} onChange={(value) => setParams({ month: value, page: null })} />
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
            icon={FileText}
            title={filtered ? "No invoices match these filters" : "No invoices yet"}
            hint={
              filtered
                ? "Try another month, status or search."
                : canWrite
                  ? "Raise the first invoice for a candidate who has joined (or been selected, for a client billed per selection) and passed the client's billing days."
                  : "Invoices for your clients appear here once Accounts raises them."
            }
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Invoice</TableHead>
                  <TableHead className="text-overline hidden uppercase md:table-cell">Invoiced</TableHead>
                  <TableHead className="text-overline hidden uppercase md:table-cell">Due</TableHead>
                  <TableHead className="text-overline hidden text-right uppercase md:table-cell">Amount (incl. GST)</TableHead>
                  <TableHead className="text-overline hidden text-right uppercase md:table-cell">Outstanding</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((invoice) => (
                  <TableRow key={invoice.id}>
                    <TableCell className="max-w-80 md:min-w-56">
                      <button
                        type="button"
                        onClick={() => setOpenId(invoice.id)}
                        className="rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="block font-medium whitespace-normal hover:underline">{invoice.client.name}</span>
                        <span className="block text-xs whitespace-normal text-muted-foreground">
                          <span className="font-mono">{invoice.number}</span>
                          {invoice.kind === "STAFFING" && invoice.billingMonth && ` · Staffing ${formatMonth(invoice.billingMonth.slice(0, 7))}`}
                          {` · ${AGREEMENT_SERVICE_TYPE_LABEL[INVOICE_KIND_SERVICE_TYPE[invoice.kind]]}`}
                          {invoice.site && ` · ${invoice.site}`}
                          {invoice.costCentre && ` · ${invoice.costCentre}`}
                          {invoice.firstLine && invoice.kind !== "STAFFING" && (
                            <>
                              {" · "}
                              {invoice.firstLine.candidateName}, {invoice.firstLine.requirementTitle}
                              {invoice.lineCount > 1 ? ` +${invoice.lineCount - 1} more` : ""}
                            </>
                          )}
                        </span>
                        <span className="mt-1 grid gap-0.5 text-xs whitespace-normal text-muted-foreground tabular md:hidden">
                          <span>
                            Invoiced {formatBusinessDate(invoice.invoiceDate)} · Due{" "}
                            <span className={cn(invoice.standing === "OVERDUE" && "font-medium text-danger")}>{formatBusinessDate(invoice.dueDate)}</span>
                          </span>
                          <span>
                            <span className="font-medium text-foreground">{formatPaise(invoice.totalPaise)}</span> · owes {formatPaise(invoice.outstandingPaise)}
                          </span>
                        </span>
                      </button>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap md:table-cell">{formatBusinessDate(invoice.invoiceDate)}</TableCell>
                    <TableCell className={cn("hidden whitespace-nowrap md:table-cell", invoice.standing === "OVERDUE" && "font-medium text-danger")}>{formatBusinessDate(invoice.dueDate)}</TableCell>
                    <TableCell className="hidden text-right font-medium whitespace-nowrap md:table-cell">{formatPaise(invoice.totalPaise)}</TableCell>
                    <TableCell className="hidden text-right whitespace-nowrap md:table-cell">{formatPaise(invoice.outstandingPaise)}</TableCell>
                    <TableCell>
                      <InvoiceStandingBadge standing={invoice.standing} />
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
      <RaiseInvoiceSheet open={raising} onOpenChange={setRaising} prefill={prefill} settingsMissing={settingsMissing} onRaised={(invoice) => setOpenId(invoice.id)} />
      <CompanySettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} role={me.role} />
      <InvoiceDetailSheet id={openId} canWrite={canWrite} onOpenChange={(isOpen) => !isOpen && setOpenId(null)} onVoid={setVoiding} />
      <VoidInvoiceDialog invoice={voiding} onOpenChange={(isOpen) => !isOpen && setVoiding(null)} />
    </>
  );
}
