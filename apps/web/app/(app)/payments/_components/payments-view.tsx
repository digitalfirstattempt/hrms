"use client";

import {
  DEFAULT_PAGE_SIZE,
  INVOICE_STANDING_LABEL,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL,
  ROLE_LABEL,
  canAccess,
  canWriteInvoices,
  canWriteVendorPayouts,
  findNavItem,
} from "@fa/shared";
import { Ban, Lock, Mail, Plus, Wallet } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { InvoiceEmailDialog } from "@/components/patterns/invoice-email-dialog";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StatCard } from "@/components/patterns/stat-card";
import { LoadError } from "@/components/patterns/load-error";
import { SearchBox } from "@/components/patterns/search-box";
import { DateFilter } from "@/components/patterns/date-filter";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { paymentCode, receiptCode } from "@/lib/codes";
import { formatBusinessDate, monthRange } from "@/lib/datetime";
import { useListParams, type SetParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { STICKY_ACTION } from "@/lib/sticky-action";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/permissions";
import { AllocateReceiptSheet } from "./allocate-receipt-sheet";
import { MarkPayoutPaidSheet } from "./mark-payout-paid-sheet";
import { useOwingInvoices, usePayableInvoice, usePayments, type OwingInvoice, type Payment, type Receipt, type VendorPayout } from "./queries";
import { RecordPaymentSheet, type PayableInvoice } from "./record-payment-sheet";
import { RecordReceiptSheet } from "./record-receipt-sheet";
import { ReceiptsTab } from "./receipts-tab";
import { VoidReceiptDialog } from "./void-receipt-dialog";
import { CancelPayoutDialog } from "./cancel-payout-dialog";
import { PayoutApprovalDialog, type ReasonStep } from "./payout-approval-dialog";
import { ReversePaymentDialog } from "./reverse-payment-dialog";
import { PayoutLedgerSheet } from "./payout-ledger-sheet";
import { PayoutLiabilitySheet } from "./payout-liability-sheet";
import { ReversePayoutDialog } from "./reverse-payout-dialog";
import { PaymentOverviewStrip } from "./payment-overview-strip";
import { PayoutForecastTab } from "./payout-forecast-tab";
import { VendorPaymentsTab } from "./vendor-payments-tab";

const ALL = "all";
/** Standings that can still owe money. */
const OWING_STANDINGS = ["OPEN", "PART_PAID", "OVERDUE"] as const;
/** The tabs in order, by their `?tab=` value (none for the first), with the module whose `view` each list needs. */
const TABS = [
  { value: "payments", label: "Payments", module: "payments" },
  { value: "receipts", label: "Receipts", module: "receipts" },
  { value: "outstanding", label: "Outstanding", module: "invoices" },
  { value: "vendors", label: "Vendor payments", module: "vendor_payouts" },
  { value: "forecast", label: "Payout forecast", module: "vendor_payouts" },
] as const;

/**
 * Payments (T-502, D-039): what clients paid, and what they still owe. Five tabs: Payments (every
 * payment, an allocation of a receipt to an invoice, with its cash and TDS totals), Receipts (what clients
 * paid, with the unallocated balance and Allocate, T-859, D-243), Outstanding (invoices that still owe money, with
 * a Record button, and Remind on an overdue one, T-517) and Vendor payments (what vendors are owed
 * and were paid per placement, with Pay (all or part), Ledger, Reverse and Cancel, T-514, T-765, T-852, D-100) and Payout forecast (estimates for selected candidates who have not joined, never payable, T-891, D-216). The Owner
 * and Accounts record, reverse, remind and cancel; a Manager reads their own clients' and vendors'. Search, filters, tab and page live in
 * the URL; `?record=<invoice id>` opens the form for that invoice.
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
  const { searchParams, setParams } = useListParams();
  const sees = {
    payments: useCan("payments", "view"),
    receipts: useCan("receipts", "view"),
    invoices: useCan("invoices", "view"),
    vendor_payouts: useCan("vendor_payouts", "view"),
  };
  const tabs = TABS.filter((t) => sees[t.module]);
  // A tab the person may not open falls back to the first one they may; undefined when none is left.
  const tab = (tabs.find((t) => t.value === searchParams.get("tab")) ?? tabs[0])?.value;
  const recordId = searchParams.get("record");
  const canWrite = canWriteInvoices(me.role);
  const canRecordReceipt = useCan("receipts", "create");
  const canApprovePayout = useCan("vendor_payouts", "approve");
  const canHoldPayout = useCan("vendor_payout_holds", "edit");
  const canRecordRecovery = useCan("vendor_recoveries", "create");
  const canDecideRecovery = useCan("vendor_recoveries", "approve");

  const [recording, setRecording] = useState<PayableInvoice | "pick" | null>(null);
  const [reversing, setReversing] = useState<Payment | null>(null);
  const [recordingReceipt, setRecordingReceipt] = useState(false);
  const [allocating, setAllocating] = useState<Receipt | null>(null);
  const [voiding, setVoiding] = useState<Receipt | null>(null);
  const [reminding, setReminding] = useState<OwingInvoice | null>(null);
  const [paying, setPaying] = useState<VendorPayout | null>(null);
  const [reversingPayout, setReversingPayout] = useState<VendorPayout | null>(null);
  const [cancellingPayout, setCancellingPayout] = useState<VendorPayout | null>(null);
  const [ledgerPayout, setLedgerPayout] = useState<VendorPayout | null>(null);
  const [liabilityPayout, setLiabilityPayout] = useState<VendorPayout | null>(null);
  const [reasonStep, setReasonStep] = useState<ReasonStep | null>(null);
  const [reversingPayment, setReversingPayment] = useState<{ id: string; amountPaise: number } | null>(null);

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
          (canWrite || canRecordReceipt) && tab !== "vendors" && tab !== "forecast" && (
            <>
              {canRecordReceipt && (
                <Button variant="outline" onClick={() => setRecordingReceipt(true)}>
                  <Plus /> Record receipt
                </Button>
              )}
              {canWrite && (
                <Button onClick={() => setRecording("pick")}>
                  <Plus /> Record payment
                </Button>
              )}
            </>
          )
        }
      />
      {sees.payments && <PaymentOverviewStrip />}
      {tab && (
        <Tabs value={tab} onValueChange={(v) => setParams({ tab: v === "payments" ? null : v, page: null, q: null, method: null, standing: null, month: null, status: null, show: null, bucket: null })} className="mb-4">
          <div className="max-w-full overflow-x-auto">
            <TabsList>
              {tabs.map((t) => (
                <TabsTrigger key={t.value} value={t.value}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </Tabs>
      )}
      {tab === "payments" ? (
        <PaymentsTab canWrite={canWrite} setParams={setParams} onReverse={setReversing} />
      ) : tab === "receipts" ? (
        <ReceiptsTab canWrite={canWrite} setParams={setParams} onAllocate={setAllocating} onVoid={setVoiding} />
      ) : tab === "outstanding" ? (
        <OutstandingTab canWrite={canWrite} setParams={setParams} onRecord={(invoice) => setRecording(invoice)} onRemind={setReminding} />
      ) : tab === "forecast" ? (
        <PayoutForecastTab setParams={setParams} />
      ) : tab === "vendors" ? (
        <VendorPaymentsTab canWrite={canWriteVendorPayouts(me.role)} canApprove={canApprovePayout} canHold={canHoldPayout} setParams={setParams} onReasonStep={setReasonStep} onPay={setPaying} onReverse={setReversingPayout} onCancel={setCancellingPayout} onLedger={setLedgerPayout} onLiability={setLiabilityPayout} canRecordLiability={canRecordRecovery} canDecideLiability={canDecideRecovery} />
      ) : (
        <EmptyState icon={Lock} title="No access" hint={`You can't open any list in ${title}. Ask your manager if you need it.`} />
      )}
      <RecordPaymentSheet open={sheetOpen} onOpenChange={(open) => !open && closeSheet()} invoice={sheetInvoice} />
      <RecordReceiptSheet
        open={recordingReceipt}
        onOpenChange={setRecordingReceipt}
        onRecorded={(receipt) => {
          setParams({ tab: "receipts", page: null, q: null, show: null });
          if (receipt.unallocatedPaise > 0) setAllocating(receipt);
        }}
      />
      <AllocateReceiptSheet receipt={allocating} onOpenChange={(open) => !open && setAllocating(null)} />
      <VoidReceiptDialog receipt={voiding} onOpenChange={(open) => !open && setVoiding(null)} />
      <ReversePaymentDialog payment={reversing} onOpenChange={(open) => !open && setReversing(null)} />
      <InvoiceEmailDialog invoice={reminding} kind="REMINDER" onOpenChange={(open) => !open && setReminding(null)} />
      <MarkPayoutPaidSheet payout={paying} onOpenChange={(open) => !open && setPaying(null)} />
      <PayoutLiabilitySheet payout={liabilityPayout} canRecord={canRecordRecovery} canDecide={canDecideRecovery} onOpenChange={(open) => !open && setLiabilityPayout(null)} />
      <PayoutLedgerSheet
        payout={ledgerPayout}
        canWrite={canWriteVendorPayouts(me.role)}
        onOpenChange={(open) => !open && setLedgerPayout(null)}
        onReversePayment={(payout, payment) => {
          setReversingPayment(payment);
          setReversingPayout(payout);
        }}
      />
      <ReversePayoutDialog
        payout={reversingPayout}
        payment={reversingPayment}
        onOpenChange={(open) => {
          if (open) return;
          setReversingPayout(null);
          setReversingPayment(null);
        }}
      />
      <PayoutApprovalDialog target={reasonStep} onOpenChange={(open) => !open && setReasonStep(null)} />
      <CancelPayoutDialog payout={cancellingPayout} onOpenChange={(open) => !open && setCancellingPayout(null)} />
    </>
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
  const { searchParams, page } = useListParams();
  const q = searchParams.get("q") ?? "";
  const method = PAYMENT_METHODS.find((m) => m === searchParams.get("method"));
  const month = searchParams.get("month") ?? "";
  const range = monthRange(month);
  const { data, isPending, error, isFetching } = usePayments({ q: q || undefined, method, from: range?.from, to: range?.to, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || method || range);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-2 gap-3">
        <StatCard label={filtered ? "Received against invoices (matching)" : "Received against invoices"} value={data ? formatPaise(data.totalAmountPaise) : undefined} error={Boolean(error)} />
        <StatCard label={filtered ? "TDS withheld (matching)" : "TDS withheld"} value={data ? formatPaise(data.totalTdsPaise) : undefined} error={Boolean(error)} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search reference, client or invoice" label="Search payments" />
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
        <DateFilter label="Received" ariaLabel="Filter by month received" type="month" value={month} onChange={(value) => setParams({ month: value, page: null })} />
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
                      <span className="font-mono">{paymentCode(payment.code)}</span> · <span className="font-mono">{payment.invoice.number}</span> · from <span className="font-mono">{receiptCode(payment.receipt.code)}</span>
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

function OutstandingTab({
  canWrite,
  setParams,
  onRecord,
  onRemind,
}: {
  canWrite: boolean;
  setParams: SetParams;
  onRecord: (invoice: PayableInvoice) => void;
  onRemind: (invoice: OwingInvoice) => void;
}) {
  const { searchParams, page } = useListParams();
  const q = searchParams.get("q") ?? "";
  const standing = OWING_STANDINGS.find((s) => s === searchParams.get("standing"));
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
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search invoice, client or candidate" label="Search outstanding invoices" />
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
                  <TableHead className={cn("w-0", STICKY_ACTION)}>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((invoice) => (
                <TableRow key={invoice.id} className="group">
                  <TableCell className="min-w-48 max-w-72">
                    <span className="block font-medium whitespace-normal">{invoice.client.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      <span className="font-mono">{invoice.number}</span>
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
                    <TableCell className={cn("text-right whitespace-nowrap", STICKY_ACTION)}>
                      {invoice.standing === "OVERDUE" && (
                        <Button variant="ghost" size="sm" onClick={() => onRemind(invoice)} aria-label={`Send a reminder for ${invoice.number}, ${invoice.client.name}`}>
                          <Mail /> Remind
                        </Button>
                      )}
                      <Button variant="outline" size="sm" className="ml-1" onClick={() => onRecord(invoice)} aria-label={`Record a payment for ${invoice.number}, ${invoice.client.name}`}>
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
