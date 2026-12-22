import {
  BILLING_INTERVAL_LABEL,
  PAYMENT_METHOD_LABEL,
  PLATFORM_TRANSACTION_KIND_LABEL,
  platformInvoiceCode,
  platformPaymentCode,
  platformTransactionOwes,
} from "@fa/shared";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { components } from "@/lib/api/schema";
import { formatBusinessDate, formatDateTimeWithYear, kolkataDay } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";

export type PlatformInvoice = components["schemas"]["PlatformInvoiceResponse"];
export type PlatformPayment = components["schemas"]["PlatformPaymentResponse"];
export type PlatformTransaction = components["schemas"]["PlatformTransactionResponse"];

const day = (iso: string) => formatBusinessDate(kolkataDay(iso));

/**
 * The platform's invoices to agencies (T-825, F-092, D-740), as the API sends them: standing, amounts and the tax are never
 * worked out here. `actions` renders the buttons of one row; the Agency column shows for the platform's list.
 */
export function PlatformInvoiceTable({
  items,
  showAgency,
  actions,
}: {
  items: PlatformInvoice[];
  showAgency: boolean;
  actions: (invoice: PlatformInvoice) => React.ReactNode;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Invoice</TableHead>
          {showAgency && <TableHead>Agency</TableHead>}
          <TableHead>Plan and period</TableHead>
          <TableHead className="text-right">Total</TableHead>
          <TableHead className="text-right">Tax</TableHead>
          <TableHead className="text-right">Outstanding</TableHead>
          <TableHead>Due</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((inv) => (
          <TableRow key={inv.id}>
            <TableCell>
              <p className="font-mono text-xs">{inv.number}</p>
              <p className="text-xs text-muted-foreground">{platformInvoiceCode(inv.code)}</p>
            </TableCell>
            {showAgency && <TableCell>{inv.agencyName}</TableCell>}
            <TableCell>
              {inv.planName}, {BILLING_INTERVAL_LABEL[inv.interval].toLowerCase()}
              <p className="text-xs text-muted-foreground">
                {day(inv.periodStart)} to {day(inv.periodEnd)}
              </p>
            </TableCell>
            <TableCell className="tabular text-right">{formatPaise(inv.totalPaise)}</TableCell>
            <TableCell className="tabular text-right">{formatPaise(inv.cgstPaise + inv.sgstPaise + inv.igstPaise)}</TableCell>
            <TableCell className="tabular text-right">{formatPaise(inv.outstandingPaise)}</TableCell>
            <TableCell>{formatBusinessDate(inv.dueDate)}</TableCell>
            <TableCell>
              <InvoiceStandingBadge standing={inv.standing} />
            </TableCell>
            <TableCell className="text-right">
              <div className="flex justify-end gap-2">{actions(inv)}</div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function PlatformPaymentTable({
  items,
  showAgency,
  actions,
}: {
  items: PlatformPayment[];
  showAgency: boolean;
  actions?: (payment: PlatformPayment) => React.ReactNode;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Payment</TableHead>
          {showAgency && <TableHead>Agency</TableHead>}
          <TableHead>Invoice</TableHead>
          <TableHead className="text-right">Amount</TableHead>
          <TableHead>Received</TableHead>
          <TableHead>How</TableHead>
          <TableHead>Recorded by</TableHead>
          {actions && (
            <TableHead className="text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((p) => (
          <TableRow key={p.id}>
            <TableCell>
              <p className="font-mono text-xs">{platformPaymentCode(p.code)}</p>
              {p.reversedAt && <StatusBadge tone="neutral">Reversed</StatusBadge>}
            </TableCell>
            {showAgency && <TableCell>{p.agencyName}</TableCell>}
            <TableCell className="font-mono text-xs">{p.invoiceNumber}</TableCell>
            <TableCell className="tabular text-right">{formatPaise(p.amountPaise)}</TableCell>
            <TableCell>{formatBusinessDate(p.receivedOn)}</TableCell>
            <TableCell>
              {PAYMENT_METHOD_LABEL[p.method]}
              {p.reference && <p className="text-xs text-muted-foreground">{p.reference}</p>}
            </TableCell>
            <TableCell>{p.recordedByName}</TableCell>
            {actions && (
              <TableCell className="text-right">
                <div className="flex justify-end gap-2">{actions(p)}</div>
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function PlatformTransactionTable({ items, showAgency }: { items: PlatformTransaction[]; showAgency: boolean }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>When</TableHead>
          {showAgency && <TableHead>Agency</TableHead>}
          <TableHead>What</TableHead>
          <TableHead>Invoice</TableHead>
          <TableHead className="text-right">Amount</TableHead>
          <TableHead>By</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((t) => (
          <TableRow key={t.id}>
            <TableCell className="whitespace-nowrap">{formatDateTimeWithYear(t.createdAt)}</TableCell>
            {showAgency && <TableCell>{t.agencyName}</TableCell>}
            <TableCell>
              {PLATFORM_TRANSACTION_KIND_LABEL[t.kind]}
              {t.paymentCode !== null && <span className="text-xs text-muted-foreground"> · {platformPaymentCode(t.paymentCode)}</span>}
              {t.note && <p className="text-xs text-muted-foreground">{t.note}</p>}
            </TableCell>
            <TableCell className="font-mono text-xs">{t.invoiceNumber}</TableCell>
            <TableCell className="tabular text-right">
              {platformTransactionOwes(t.kind) === "UP" ? "+" : "−"}
              {formatPaise(t.amountPaise)}
            </TableCell>
            <TableCell>{t.actorName ?? "Automatic"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
