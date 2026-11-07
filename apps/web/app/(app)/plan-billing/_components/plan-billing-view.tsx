"use client";

import { useState } from "react";
import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Download, History as HistoryIcon, Lock, Pencil, Receipt, Wallet } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { PlatformInvoiceTable, PlatformPaymentTable, PlatformTransactionTable } from "@/components/patterns/platform-billing-tables";
import { StatCard } from "@/components/patterns/stat-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import {
  useBillingDetails,
  useBillingInvoices,
  useBillingPayments,
  useBillingSummary,
  useBillingTransactions,
  useDownloadPlanInvoice,
  useUpdateBillingDetails,
  type BillingDetails,
} from "./queries";

const TABS = ["invoices", "payments", "history"] as const;

/**
 * The agency's platform bills (T-825, F-092, D-740): what it owes, who it is billed as, its invoices with GST, the payments the
 * platform recorded and the transaction history. Owner only; the API decides what shows and every amount is as it sends it.
 */
export function PlanBillingView() {
  const me = useCurrentUser();
  const item = findNavItem("plan-billing", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}.`} />;
  }
  return <Body title={item.title} description={item.purpose} />;
}

function Body({ title, description }: { title: string; description: string }) {
  const { get, setParams } = useListParams();
  const tab = TABS.find((t) => t === get("tab")) ?? "invoices";
  const summary = useBillingSummary();
  return (
    <>
      <PageHeader title={title} description={description} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="You owe" value={summary.data && formatPaise(summary.data.outstandingPaise)} error={Boolean(summary.error)} />
          <StatCard label="Overdue" value={summary.data && formatPaise(summary.data.overduePaise)} error={Boolean(summary.error)} />
          <StatCard label="Paid so far" value={summary.data && formatPaise(summary.data.paidPaise)} error={Boolean(summary.error)} />
        </div>
        <Details />
        <Tabs value={tab} onValueChange={(value) => setParams({ tab: value === "invoices" ? null : value, page: null })}>
          <TabsList>
            <TabsTrigger value="invoices">Invoices</TabsTrigger>
            <TabsTrigger value="payments">Payments</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <TabsContent value="invoices">
            <Invoices />
          </TabsContent>
          <TabsContent value="payments">
            <Payments />
          </TabsContent>
          <TabsContent value="history">
            <History />
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

function Details() {
  const { data, error, refetch } = useBillingDetails();
  const [editing, setEditing] = useState(false);
  if (error) return <LoadError error={error} compact onRetry={refetch} />;
  if (!data) return <Skeleton className="h-24" />;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Billed to</CardTitle>
        <CardDescription>The name and GSTIN printed on your invoices. Invoices already issued keep what they had.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <p className="font-medium">{data.name}</p>
          <p className="text-muted-foreground">
            {data.gstin ? `GSTIN ${data.gstin}${data.placeOfSupply ? ` · ${data.placeOfSupply}` : ""}` : "No GSTIN: billed within the platform's state."}
          </p>
          {data.address && <p className="text-muted-foreground">{data.address}</p>}
        </div>
        <Button variant="outline" onClick={() => setEditing(true)}>
          <Pencil /> Edit
        </Button>
      </CardContent>
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>{editing && <DetailsForm details={data} onDone={() => setEditing(false)} />}</DialogContent>
      </Dialog>
    </Card>
  );
}

function DetailsForm({ details, onDone }: { details: BillingDetails; onDone: () => void }) {
  const update = useUpdateBillingDetails();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim() || null;
    update.mutate(
      { name: text("name"), gstin: text("gstin"), address: text("address") },
      {
        onSuccess: () => {
          toast.success("Billing details saved.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={update.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Billing details</DialogTitle>
        <DialogDescription>Leave the GSTIN empty if the agency is not registered for GST.</DialogDescription>
      </DialogHeader>
      <Field id="name" label="Name on invoices">
        <Input id="name" name="name" defaultValue={details.name} maxLength={120} />
      </Field>
      <Field id="gstin" label="GSTIN">
        <Input id="gstin" name="gstin" defaultValue={details.gstin ?? ""} maxLength={15} className="font-mono" />
      </Field>
      <Field id="address" label="Address">
        <Textarea id="address" name="address" defaultValue={details.address ?? ""} maxLength={300} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}

function Invoices() {
  const [page, setPage] = useState(1);
  const { data, error, refetch } = useBillingInvoices(page);
  const download = useDownloadPlanInvoice();
  useClampPage(data, setPage);
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!data) return <Skeleton className="h-40" />;
  if (data.total === 0) return <EmptyState icon={Receipt} compact title="No invoices yet" hint="Invoices appear here once the platform bills a plan period." />;
  return (
    <div className="grid gap-3">
      <PlatformInvoiceTable
        items={data.items}
        showAgency={false}
        actions={(inv) => (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Download ${inv.number}`}
            disabled={download.isPending}
            onClick={() => download.mutate(inv, { onError: (err) => toast.error(errorMessage(err)) })}
          >
            <Download /> PDF
          </Button>
        )}
      />
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
    </div>
  );
}

function Payments() {
  const [page, setPage] = useState(1);
  const { data, error, refetch } = useBillingPayments(page);
  useClampPage(data, setPage);
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!data) return <Skeleton className="h-40" />;
  if (data.total === 0) return <EmptyState icon={Wallet} compact title="No payments yet" hint="Payments the platform records against your invoices show here." />;
  return (
    <div className="grid gap-3">
      <PlatformPaymentTable items={data.items} showAgency={false} />
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
    </div>
  );
}

function History() {
  const [page, setPage] = useState(1);
  const { data, error, refetch } = useBillingTransactions(page);
  useClampPage(data, setPage);
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!data) return <Skeleton className="h-40" />;
  if (data.total === 0) return <EmptyState icon={HistoryIcon} compact title="Nothing yet" hint="Every invoice and payment is listed here, newest first." />;
  return (
    <div className="grid gap-3">
      <PlatformTransactionTable items={data.items} showAgency={false} />
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
    </div>
  );
}
