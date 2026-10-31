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

/** Pending, approved, paid, rejected, cancelled or lapsed pill of an incentive (T-783). */
export function IncentiveStatusBadge({ status }: { status: IncentiveStatus }) {
  return <StatusBadge tone={TONE[status]}>{INCENTIVE_STATUS_LABEL[status]}</StatusBadge>;
}
