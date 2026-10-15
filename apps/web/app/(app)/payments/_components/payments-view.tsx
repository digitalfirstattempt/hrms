"use client";

import {
  DEFAULT_PAGE_SIZE,
  INVOICE_STANDING_LABEL,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL,
  ROLE_LABEL,
  canAccess,
  canWriteInvoices,
  findNavItem,
} from "@fa/shared";
import { Ban, Lock, Plus, Search, Wallet } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StatCard } from "@/components/patterns/stat-card";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { invoiceCode, paymentCode } from "@/lib/codes";
import { formatBusinessDate, monthRange } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { useOwingInvoices, usePayableInvoice, usePayments, type Payment } from "./queries";
import { RecordPaymentSheet, type PayableInvoice } from "./record-payment-sheet";
import { ReversePaymentDialog } from "./reverse-payment-dialog";

const ALL = "all";
/** Standings that can still owe money. */
const OWING_STANDINGS = ["OPEN", "PART_PAID", "OVERDUE"] as const;

type SetParams = (changes: Record<string, string | null>) => void;

/**
 * Payments (T-502, D-039): what clients paid, and what they still owe. Two tabs: Payments (every
 * payment received, with its cash and TDS totals) and Outstanding (invoices that still owe money, with
 * a Record button). The Owner and Accounts record and reverse; a Manager reads their own clients'.
 * Search, filters, tab and page live in the URL; `?record=<invoice id>` opens the form for that invoice.
 */
export function PaymentsView() {
  const me = useCurrentUser();
  const item = findNavItem("payments", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <PaymentsBody title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function PaymentsBody({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab = searchParams.get("tab") === "outstanding" ? "outstanding" : "payments";
  const recordId = searchParams.get("record");
  const canWrite = canWriteInvoices(me.role);

  const [recording, setRecording] = useState<PayableInvoice | "pick" | null>(null);
  const [reversing, setReversing] = useState<Payment | null>(null);

  /** Updates the URL query; an empty value removes the key. Any filter change returns to page 1. */
  const setParams: SetParams = (changes) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  // A link from an invoice (`?record=<id>`) opens the form for it once the invoice has loaded.
  const linked = usePayableInvoice(canWrite ? recordId : null);
  const fromLink: PayableInvoice | null = linked.data && linked.data.outstandingPaise > 0 ? linked.data : null;
  const sheetInvoice = recording && recording !== "pick" ? recording : fromLink;
  const sheetOpen = recording !== null || fromLink !== null;
  const closeSheet = () => {
    setRecording(null);
    if (recordId) setParams({ record: null });
  };

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          canWrite && (
            <Button onClick={() => setRecording("pick")}>
              <Plus /> Record payment
            </Button>
          )
        }
      />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v === "payments" ? null : v, page: null, q: null, method: null, standing: null, month: null })} className="mb-4">
        <TabsList>
          <TabsTrigger value="payments">Payments</TabsTrigger>
          <TabsTrigger value="outstanding">Outstanding</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === "payments" ? (
        <PaymentsTab canWrite={canWrite} setParams={setParams} onReverse={setReversing} />
      ) : (
        <OutstandingTab canWrite={canWrite} setParams={setParams} onRecord={(invoice) => setRecording(invoice)} />
      )}
      <RecordPaymentSheet open={sheetOpen} onOpenChange={(open) => !open && closeSheet()} invoice={sheetInvoice} />
      <ReversePaymentDialog payment={reversing} onOpenChange={(open) => !open && setReversing(null)} />
    </>
  );
}

function SearchBox({ q, label, placeholder, setParams }: { q: string; label: string; placeholder: string; setParams: SetParams }) {
  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        setParams({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), page: null });
      }}
      className="relative sm:max-w-xs sm:flex-1"
    >
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input key={q} name="q" defaultValue={q} placeholder={placeholder} aria-label={label} className="pl-8" />
    </form>
  );
}

function ListSkeleton() {
  return (
    <div className="grid gap-2 rounded-xl border bg-card p-4">
      {[0, 1, 2, 3, 4].map((i) => (
        <Skeleton key={i} className="h-10" />
      ))}
    </div>
  );
}

function PaymentsTab({ canWrite, setParams, onReverse }: { canWrite: boolean; setParams: SetParams; onReverse: (payment: Payment) => void }) {
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const method = PAYMENT_METHODS.find((m) => m === searchParams.get("method"));
  const month = searchParams.get("month") ?? "";
  const range = monthRange(month);
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const { data, isPending, error, isFetching } = usePayments({ q: q || undefined, method, from: range?.from, to: range?.to, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || method || range);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-2 gap-3">
        <StatCard label={filtered ? "Received (matching)" : "Received"} value={data ? formatPaise(data.totalAmountPaise) : undefined} error={Boolean(error)} />
        <StatCard label={filtered ? "TDS withheld (matching)" : "TDS withheld"} value={data ? formatPaise(data.totalTdsPaise) : undefined} error={Boolean(error)} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox q={q} label="Search payments" placeholder="Search reference, client or invoice" setParams={setParams} />
        <Select value={method ?? ALL} onValueChange={(v) => setParams({ method: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by payment method">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All methods</SelectItem>
            {PAYMENT_METHODS.map((m) => (
              <SelectItem key={m} value={m}>
                {PAYMENT_METHOD_LABEL[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input type="month" value={month} onChange={(event) => setParams({ month: event.target.value, page: null })} aria-label="Filter by month received" className="w-full sm:w-44" />
      </div>

      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <ListSkeleton />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title={filtered ? "No payments match these filters" : "No payments yet"}
          hint={filtered ? "Try another month, method or search." : canWrite ? "Record the first payment a client makes against an invoice." : "Payments for your clients appear here once Accounts records them."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Payment</TableHead>
                <TableHead className="text-overline uppercase">Received on</TableHead>
                <TableHead className="text-overline uppercase">Paid by</TableHead>
                <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                <TableHead className="text-overline text-right uppercase">TDS</TableHead>
                {canWrite && (
                  <TableHead className="w-28">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((payment) => (
                <TableRow key={payment.id}>
                  <TableCell className="min-w-48 max-w-72">
                    <span className="block font-medium whitespace-normal">{payment.invoice.client.name}</span>
                    <span className="block text-xs whitespace-normal text-muted-foreground">
                      <span className="font-mono">{paymentCode(payment.code)}</span> · <span className="font-mono">{invoiceCode(payment.invoice.code)}</span>
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatBusinessDate(payment.receivedOn)}</TableCell>
                  <TableCell className="min-w-32">
                    <span className="block">{PAYMENT_METHOD_LABEL[payment.method]}</span>
                    {payment.reference && <span className="block text-xs text-muted-foreground">{payment.reference}</span>}
                  </TableCell>
                  <TableCell className="text-right font-medium whitespace-nowrap">{formatPaise(payment.amountPaise)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">{payment.tdsPaise > 0 ? formatPaise(payment.tdsPaise) : "—"}</TableCell>
                  {canWrite && (
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => onReverse(payment)} aria-label={`Reverse payment ${paymentCode(payment.code)} from ${payment.invoice.client.name}`}>
                        <Ban /> Reverse
                      </Button>
                    </TableCell>
                  )}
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
  );
}

function OutstandingTab({ canWrite, setParams, onRecord }: { canWrite: boolean; setParams: SetParams; onRecord: (invoice: PayableInvoice) => void }) {
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const standing = OWING_STANDINGS.find((s) => s === searchParams.get("standing"));
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const { data, isPending, error, isFetching } = useOwingInvoices({ q: q || undefined, standing, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || standing);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-2 gap-3">
        <StatCard label={filtered ? "Outstanding (matching)" : "Outstanding"} value={data ? formatPaise(data.outstandingPaise) : undefined} error={Boolean(error)} />
        <StatCard label={filtered ? "Invoices owing (matching)" : "Invoices owing"} value={data ? String(data.total) : undefined} error={Boolean(error)} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox q={q} label="Search outstanding invoices" placeholder="Search invoice, client or candidate" setParams={setParams} />
        <Select value={standing ?? ALL} onValueChange={(v) => setParams({ standing: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {OWING_STANDINGS.map((s) => (
              <SelectItem key={s} value={s}>
                {INVOICE_STANDING_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <ListSkeleton />
      ) : data.items.length === 0 ? (
        <EmptyState icon={Wallet} title={filtered ? "No invoices match these filters" : "Nothing outstanding"} hint={filtered ? "Try another status or search." : "Every invoice is paid in full."} />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Invoice</TableHead>
                <TableHead className="text-overline uppercase">Due</TableHead>
                <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                <TableHead className="text-overline text-right uppercase">Settled</TableHead>
                <TableHead className="text-overline text-right uppercase">Outstanding</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                {canWrite && (
                  <TableHead className="w-28">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((invoice) => (
                <TableRow key={invoice.id}>
                  <TableCell className="min-w-48 max-w-72">
                    <span className="block font-medium whitespace-normal">{invoice.client.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      <span className="font-mono">{invoiceCode(invoice.code)}</span>
                    </span>
                  </TableCell>
                  <TableCell className={cn("whitespace-nowrap", invoice.standing === "OVERDUE" && "font-medium text-danger")}>{formatBusinessDate(invoice.dueDate)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">{formatPaise(invoice.totalPaise)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">{formatPaise(invoice.settledPaise)}</TableCell>
                  <TableCell className="text-right font-medium whitespace-nowrap">{formatPaise(invoice.outstandingPaise)}</TableCell>
                  <TableCell>
                    <InvoiceStandingBadge standing={invoice.standing} />
                  </TableCell>
                  {canWrite && (
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" onClick={() => onRecord(invoice)} aria-label={`Record a payment for ${invoiceCode(invoice.code)}, ${invoice.client.name}`}>
                        Record
                      </Button>
                    </TableCell>
                  )}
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
  );
}
