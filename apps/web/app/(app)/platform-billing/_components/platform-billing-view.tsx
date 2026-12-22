"use client";

import { useState } from "react";
import { PLATFORM_AGENCY_ID, PAYMENT_METHODS, PAYMENT_METHOD_LABEL, ROLE_LABEL, SUBSCRIPTION_STATUS_LABEL, canManagePlatformBilling, findNavItem, type PaymentMethod } from "@fa/shared";
import { Download, History as HistoryIcon, Landmark, Lock, Receipt, Wallet } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import {
  PlatformInvoiceTable,
  PlatformPaymentTable,
  PlatformTransactionTable,
  type PlatformInvoice,
  type PlatformPayment,
} from "@/components/patterns/platform-billing-tables";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, kolkataDay, todayInIndia } from "@/lib/datetime";
import { AccessSettings } from "./access-settings";
import { SellerProfile } from "./seller-profile";
import { useListParams } from "@/lib/list-params";
import { formatPaise, paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import {
  useDownloadPlatformInvoice,
  useIssuePlatformInvoice,
  usePlatformAgencies,
  usePlatformInvoices,
  usePlatformPayments,
  usePlatformTransactions,
  useRecordPlatformPayment,
  useReversePlatformPayment,
  useVoidPlatformInvoice,
} from "./queries";

const TABS = ["agencies", "invoices", "payments", "history", "seller"] as const;

/**
 * Platform billing (T-825, F-092, D-740) for the Owner of the platform agency: bill an agency's subscription period, void an
 * invoice, record and reverse payments by hand (there is no payment gateway) and read any agency's history. Tab, search, page
 * and the agency filter live in the URL. The API checks who may act and works out every amount and tax; this only hides things.
 */
export function PlatformBillingView() {
  const me = useCurrentUser();
  const item = findNavItem("platform-billing", me.role);
  if (!item) return null;
  if (!canManagePlatformBilling(me)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Only the platform owner can.`} />;
  }
  return <Body title={item.title} description={item.purpose} />;
}

type Dialogs =
  | { kind: "issue"; agencyId: string; name: string; price: number | null }
  | { kind: "void"; invoice: PlatformInvoice }
  | { kind: "pay"; invoice: PlatformInvoice }
  | { kind: "reverse"; payment: PlatformPayment };

function Body({ title, description }: { title: string; description: string }) {
  const { get, page, setParams } = useListParams();
  const tab = TABS.find((t) => t === get("tab")) ?? "agencies";
  const agencyId = get("agency") || undefined;
  const q = get("q");
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const download = useDownloadPlatformInvoice();
  const close = () => setDialog(null);

  return (
    <>
      <PageHeader title={title} description={description} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Tabs value={tab} onValueChange={(value) => setParams({ tab: value === "agencies" ? null : value, page: null, q: null })}>
          <TabsList>
            <TabsTrigger value="agencies">Agencies</TabsTrigger>
            <TabsTrigger value="invoices">Invoices</TabsTrigger>
            <TabsTrigger value="payments">Payments</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
            <TabsTrigger value="seller">Seller</TabsTrigger>
          </TabsList>
          {tab !== "agencies" && agencyId && (
            <div className="flex items-center gap-2 pt-2 text-sm">
              <StatusBadge tone="info">One agency</StatusBadge>
              <Button variant="ghost" size="sm" onClick={() => setParams({ agency: null, page: null })}>
                Show every agency
              </Button>
            </div>
          )}
          <TabsContent value="agencies">
            <Agencies
              q={q}
              page={page}
              setParams={setParams}
              onIssue={(row) => setDialog({ kind: "issue", agencyId: row.id, name: row.name, price: row.pricePaise })}
            />
          </TabsContent>
          <TabsContent value="invoices">
            <Invoices
              q={q}
              page={page}
              agencyId={agencyId}
              setParams={setParams}
              onPdf={(inv) => download.mutate(inv, { onError: (err) => toast.error(errorMessage(err)) })}
              onVoid={(invoice) => setDialog({ kind: "void", invoice })}
              onPay={(invoice) => setDialog({ kind: "pay", invoice })}
            />
          </TabsContent>
          <TabsContent value="payments">
            <Payments page={page} agencyId={agencyId} setParams={setParams} onReverse={(payment) => setDialog({ kind: "reverse", payment })} />
          </TabsContent>
          <TabsContent value="seller">
            <SellerProfile />
            <AccessSettings />
          </TabsContent>
          <TabsContent value="history">
            <History page={page} agencyId={agencyId} setParams={setParams} />
          </TabsContent>
        </Tabs>
      </div>
      <Dialog open={dialog !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          {dialog?.kind === "issue" && <IssueForm dialog={dialog} onDone={close} />}
          {dialog?.kind === "void" && <VoidForm invoice={dialog.invoice} onDone={close} />}
          {dialog?.kind === "pay" && <PayForm invoice={dialog.invoice} onDone={close} />}
          {dialog?.kind === "reverse" && <ReverseForm payment={dialog.payment} onDone={close} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

type SetParams = ReturnType<typeof useListParams>["setParams"];

function Agencies({
  q,
  page,
  setParams,
  onIssue,
}: {
  q: string;
  page: number;
  setParams: SetParams;
  onIssue: (row: { id: string; name: string; pricePaise: number | null }) => void;
}) {
  const { data, error, refetch } = usePlatformAgencies({ page, q: q || undefined });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  return (
    <div className="grid gap-3 pt-2">
      <SearchBox value={q} onSearch={(value) => setParams({ q: value || null, page: null })} placeholder="Search agencies" label="Search agencies" />
      {error ? (
        <LoadError error={error} onRetry={refetch} />
      ) : !data ? (
        <Skeleton className="h-40" />
      ) : data.total === 0 ? (
        <EmptyState icon={Landmark} compact title="No agencies found" />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Agency</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Period ends</TableHead>
                <TableHead className="text-right">Period price</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead>This period</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-medium">
                    {row.name}
                    {row.id === PLATFORM_AGENCY_ID && <p className="text-xs font-normal text-muted-foreground">The platform&apos;s own agency</p>}
                  </TableCell>
                  <TableCell>
                    {row.planName ?? "No plan"}
                    {row.subscriptionStatus && <p className="text-xs text-muted-foreground">{SUBSCRIPTION_STATUS_LABEL[row.subscriptionStatus]}</p>}
                  </TableCell>
                  <TableCell>{row.currentPeriodEnd ? formatBusinessDate(kolkataDay(row.currentPeriodEnd)) : "—"}</TableCell>
                  <TableCell className="tabular text-right">{row.pricePaise !== null ? formatPaise(row.pricePaise) : "—"}</TableCell>
                  <TableCell className="tabular text-right">{formatPaise(row.outstandingPaise)}</TableCell>
                  <TableCell>{row.currentPeriodInvoiced ? <StatusBadge tone="success">Invoiced</StatusBadge> : <StatusBadge tone="warning">Not invoiced</StatusBadge>}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => setParams({ tab: "invoices", agency: row.id, page: null, q: null })}>
                        Invoices
                      </Button>
                      {row.subscriptionStatus === "ACTIVE" && !row.currentPeriodInvoiced && (
                        <Button size="sm" onClick={() => onIssue(row)}>
                          Issue invoice
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
        </>
      )}
    </div>
  );
}

function Invoices({
  q,
  page,
  agencyId,
  setParams,
  onPdf,
  onVoid,
  onPay,
}: {
  q: string;
  page: number;
  agencyId: string | undefined;
  setParams: SetParams;
  onPdf: (invoice: PlatformInvoice) => void;
  onVoid: (invoice: PlatformInvoice) => void;
  onPay: (invoice: PlatformInvoice) => void;
}) {
  const { data, error, refetch } = usePlatformInvoices({ page, q: q || undefined, agencyId });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  return (
    <div className="grid gap-3 pt-2">
      <SearchBox value={q} onSearch={(value) => setParams({ q: value || null, page: null })} placeholder="Search by number or agency" label="Search invoices" />
      {error ? (
        <LoadError error={error} onRetry={refetch} />
      ) : !data ? (
        <Skeleton className="h-40" />
      ) : data.total === 0 ? (
        <EmptyState icon={Receipt} compact title="No invoices" hint="Issue one from the Agencies tab." />
      ) : (
        <>
          <PlatformInvoiceTable
            items={data.items}
            showAgency
            actions={(inv) => (
              <>
                <Button variant="outline" size="sm" aria-label={`Download ${inv.number}`} onClick={() => onPdf(inv)}>
                  <Download /> PDF
                </Button>
                {inv.status === "ISSUED" && inv.outstandingPaise > 0 && (
                  <Button size="sm" onClick={() => onPay(inv)}>
                    Record payment
                  </Button>
                )}
                {inv.status === "ISSUED" && inv.paidPaise === 0 && (
                  <Button variant="outline" size="sm" onClick={() => onVoid(inv)}>
                    Void
                  </Button>
                )}
              </>
            )}
          />
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
        </>
      )}
    </div>
  );
}

function Payments({ page, agencyId, setParams, onReverse }: { page: number; agencyId: string | undefined; setParams: SetParams; onReverse: (p: PlatformPayment) => void }) {
  const { data, error, refetch } = usePlatformPayments({ page, agencyId });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!data) return <Skeleton className="h-40" />;
  if (data.total === 0) return <EmptyState icon={Wallet} compact title="No payments recorded" />;
  return (
    <div className="grid gap-3 pt-2">
      <PlatformPaymentTable
        items={data.items}
        showAgency
        actions={(p) =>
          p.reversedAt ? null : (
            <Button variant="outline" size="sm" onClick={() => onReverse(p)}>
              Reverse
            </Button>
          )
        }
      />
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
    </div>
  );
}

function History({ page, agencyId, setParams }: { page: number; agencyId: string | undefined; setParams: SetParams }) {
  const { data, error, refetch } = usePlatformTransactions({ page, agencyId });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!data) return <Skeleton className="h-40" />;
  if (data.total === 0) return <EmptyState icon={HistoryIcon} compact title="No transactions yet" />;
  return (
    <div className="grid gap-3 pt-2">
      <PlatformTransactionTable items={data.items} showAgency />
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
    </div>
  );
}

function Footer({ onDone, pending, label, pendingLabel, destructive }: { onDone: () => void; pending: boolean; label: string; pendingLabel: string; destructive?: boolean }) {
  return (
    <DialogFooter>
      <Button type="button" variant="outline" onClick={onDone}>
        Cancel
      </Button>
      <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={pending}>
        {pending ? pendingLabel : label}
      </Button>
    </DialogFooter>
  );
}

function IssueForm({ dialog, onDone }: { dialog: Extract<Dialogs, { kind: "issue" }>; onDone: () => void }) {
  const issue = useIssuePlatformInvoice();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    issue.mutate(dialog.agencyId, {
      onSuccess: (data) => {
        toast.success(data.created ? `${data.invoice.number} issued.` : `${data.invoice.number} was already issued for this period.`);
        onDone();
      },
    });
  };
  return (
    <Form error={issue.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Issue invoice to {dialog.name}?</DialogTitle>
        <DialogDescription>
          Bills the agency&apos;s current plan period{dialog.price !== null ? ` (${formatPaise(dialog.price)} before GST)` : ""}. GST is added by the system. A period is billed once.
        </DialogDescription>
      </DialogHeader>
      <FormErrorNote />
      <Footer onDone={onDone} pending={issue.isPending} label="Issue invoice" pendingLabel="Issuing…" />
    </Form>
  );
}

function ReasonForm({
  title,
  description,
  action,
  pending,
  error,
  onSubmit,
  onDone,
  destructive,
}: {
  title: string;
  description: string;
  action: string;
  pending: boolean;
  error: unknown;
  onSubmit: (reason: string) => void;
  onDone: () => void;
  destructive?: boolean;
}) {
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  return (
    <Form
      error={error}
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!reason.trim()) return setReasonError("Give a reason.");
        setReasonError(null);
        onSubmit(reason.trim());
      }}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <Field id="reason" label="Reason" required error={reasonError}>
        <Textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} {...invalidProps("reason", reasonError)} />
      </Field>
      <FormErrorNote />
      <Footer onDone={onDone} pending={pending} label={action} pendingLabel="Saving…" destructive={destructive} />
    </Form>
  );
}

function VoidForm({ invoice, onDone }: { invoice: PlatformInvoice; onDone: () => void }) {
  const voidInvoice = useVoidPlatformInvoice();
  return (
    <ReasonForm
      title={`Void ${invoice.number}?`}
      description="The invoice is marked void and its period can be billed again. This can't be undone."
      action="Void invoice"
      destructive
      pending={voidInvoice.isPending}
      error={voidInvoice.error}
      onDone={onDone}
      onSubmit={(reason) =>
        voidInvoice.mutate(
          { id: invoice.id, reason },
          {
            onSuccess: () => {
              toast.success(`${invoice.number} voided.`);
              onDone();
            },
          },
        )
      }
    />
  );
}

function ReverseForm({ payment, onDone }: { payment: PlatformPayment; onDone: () => void }) {
  const reverse = useReversePlatformPayment();
  return (
    <ReasonForm
      title={`Reverse payment of ${formatPaise(payment.amountPaise)}?`}
      description={`It no longer counts against ${payment.invoiceNumber}, which owes that amount again.`}
      action="Reverse payment"
      destructive
      pending={reverse.isPending}
      error={reverse.error}
      onDone={onDone}
      onSubmit={(reason) =>
        reverse.mutate(
          { id: payment.id, reason },
          {
            onSuccess: () => {
              toast.success("Payment reversed.");
              onDone();
            },
          },
        )
      }
    />
  );
}

function PayForm({ invoice, onDone }: { invoice: PlatformInvoice; onDone: () => void }) {
  const record = useRecordPlatformPayment();
  const [method, setMethod] = useState<PaymentMethod>("BANK_TRANSFER");
  const [amount, setAmount] = useState(paiseToRupeeInput(invoice.outstandingPaise));
  const [amountError, setAmountError] = useState<string | null>(null);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const paise = rupeeInputToPaise(amount);
    if (!paise) return setAmountError("Enter the amount in rupees.");
    setAmountError(null);
    record.mutate(
      {
        id: invoice.id,
        body: {
          amountPaise: paise,
          receivedOn: String(form.get("receivedOn")),
          method,
          reference: String(form.get("reference") ?? "").trim() || null,
        },
      },
      {
        onSuccess: () => {
          toast.success("Payment recorded.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={record.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Record payment for {invoice.number}</DialogTitle>
        <DialogDescription>
          {invoice.agencyName} still owes {formatPaise(invoice.outstandingPaise)}. Record the money once you have received it.
        </DialogDescription>
      </DialogHeader>
      <Field id="amountPaise" label="Amount (INR)" required error={amountError}>
        <Input id="amountPaise" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} {...invalidProps("amountPaise", amountError)} />
      </Field>
      <Field id="receivedOn" label="Received on" required>
        <Input id="receivedOn" name="receivedOn" type="date" defaultValue={todayInIndia()} max={todayInIndia()} required />
      </Field>
      <Field id="method" label="How it was paid" required>
        <Select value={method} onValueChange={(v) => setMethod(v as PaymentMethod)}>
          <SelectTrigger id="method" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAYMENT_METHODS.map((m) => (
              <SelectItem key={m} value={m}>
                {PAYMENT_METHOD_LABEL[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="reference" label="Reference">
        <Input id="reference" name="reference" maxLength={100} placeholder="UTR or cheque number" />
      </Field>
      <FormErrorNote />
      <Footer onDone={onDone} pending={record.isPending} label="Record payment" pendingLabel="Saving…" />
    </Form>
  );
}
