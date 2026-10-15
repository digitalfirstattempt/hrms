"use client";

import {
  DEFAULT_PAGE_SIZE,
  INVOICE_STANDINGS,
  INVOICE_STANDING_LABEL,
  ROLE_LABEL,
  canAccess,
  canEditCompanySettings,
  canReadCompanySettings,
  canWriteInvoices,
  findNavItem,
} from "@fa/shared";
import { FileText, Landmark, Lock, Plus, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StatCard } from "@/components/patterns/stat-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDate, monthRange } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CompanySettingsSheet } from "./company-settings-sheet";
import { invoiceCode } from "@/lib/codes";
import { InvoiceDetailSheet } from "./invoice-detail-sheet";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { LoadError } from "@/components/patterns/load-error";
import { useCompanySettings, useInvoices, type Invoice } from "./queries";
import { RaiseInvoiceSheet } from "./raise-invoice-sheet";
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
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const standing = INVOICE_STANDINGS.find((s) => s === searchParams.get("standing"));
  const month = searchParams.get("month") ?? "";
  const range = monthRange(month);
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  const canWrite = canWriteInvoices(me.role);
  const canSeeSettings = canReadCompanySettings(me.role);
  const [raising, setRaising] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<Invoice | null>(null);

  const settings = useCompanySettings(canSeeSettings);
  const settingsMissing = canSeeSettings && settings.data !== undefined && (settings.data.gstin === null || settings.data.state === null);

  const { data, isPending, error, isFetching } = useInvoices({
    q: q || undefined,
    standing,
    from: range?.from,
    to: range?.to,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  /** Updates the URL query; an empty value removes the key. Any filter change returns to page 1. */
  const setParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setParams({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), page: null });
  };

  const filtered = Boolean(q || standing || range);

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
            <p>First Attempt&apos;s GSTIN and state are not set, so no invoice can be raised yet.{canEditCompanySettings(me.role) ? "" : " Ask the Owner to set them."}</p>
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

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input key={q} name="q" defaultValue={q} placeholder="Search invoice, client or candidate" aria-label="Search invoices" className="pl-8" />
          </form>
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
          <Input
            type="month"
            value={month}
            onChange={(event) => setParams({ month: event.target.value, page: null })}
            aria-label="Filter by invoice month"
            className="w-full sm:w-44"
          />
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
                  <TableHead className="text-overline uppercase">Invoiced</TableHead>
                  <TableHead className="text-overline uppercase">Due</TableHead>
                  <TableHead className="text-overline text-right uppercase">Amount (incl. GST)</TableHead>
                  <TableHead className="text-overline text-right uppercase">Outstanding</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((invoice) => (
                  <TableRow key={invoice.id}>
                    <TableCell className="min-w-56 max-w-80">
                      <button
                        type="button"
                        onClick={() => setOpenId(invoice.id)}
                        className="rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="block font-medium whitespace-normal hover:underline">{invoice.client.name}</span>
                        <span className="block text-xs whitespace-normal text-muted-foreground">
                          <span className="font-mono">{invoiceCode(invoice.code)}</span>
                          {invoice.firstLine && (
                            <>
                              {" · "}
                              {invoice.firstLine.candidateName}, {invoice.firstLine.requirementTitle}
                              {invoice.lineCount > 1 ? ` +${invoice.lineCount - 1} more` : ""}
                            </>
                          )}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatBusinessDate(invoice.invoiceDate)}</TableCell>
                    <TableCell className={cn("whitespace-nowrap", invoice.standing === "OVERDUE" && "font-medium text-danger")}>{formatBusinessDate(invoice.dueDate)}</TableCell>
                    <TableCell className="text-right font-medium whitespace-nowrap">{formatPaise(invoice.totalPaise)}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">{formatPaise(invoice.outstandingPaise)}</TableCell>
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
      <RaiseInvoiceSheet open={raising} onOpenChange={setRaising} settingsMissing={settingsMissing} onRaised={(invoice) => setOpenId(invoice.id)} />
      <CompanySettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} role={me.role} />
      <InvoiceDetailSheet id={openId} canWrite={canWrite} onOpenChange={(isOpen) => !isOpen && setOpenId(null)} onVoid={setVoiding} />
      <VoidInvoiceDialog invoice={voiding} onOpenChange={(isOpen) => !isOpen && setVoiding(null)} />
    </>
  );
}
