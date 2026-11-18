import { INCENTIVE_STATUS_LABEL, type IncentiveStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<IncentiveStatus, Tone> = {
  PENDING: "warning",
  APPROVED: "info",
  PAID: "success",
  REJECTED: "danger",
  CANCELLED: "neutral",
  LAPSED: "neutral",
};

/** Pending, approved, paid, rejected, cancelled or lapsed pill of an incentive (T-783), with an "On hold" pill while a drop holds it (T-1748). */
export function IncentiveStatusBadge({ status, onHold = false }: { status: IncentiveStatus; onHold?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {onHold && <StatusBadge tone="warning">On hold</StatusBadge>}
      <StatusBadge tone={TONE[status]}>{INCENTIVE_STATUS_LABEL[status]}</StatusBadge>
    </span>
  );
}
