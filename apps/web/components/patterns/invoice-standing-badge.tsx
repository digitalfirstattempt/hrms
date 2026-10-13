import { INVOICE_STANDING_LABEL, type InvoiceStanding } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<InvoiceStanding, Tone> = {
  OPEN: "info",
  PART_PAID: "primary",
  PAID: "success",
  OVERDUE: "danger",
  VOID: "neutral",
};

export function InvoiceStandingBadge({ standing }: { standing: InvoiceStanding }) {
  return <StatusBadge tone={TONE[standing]}>{INVOICE_STANDING_LABEL[standing]}</StatusBadge>;
}
