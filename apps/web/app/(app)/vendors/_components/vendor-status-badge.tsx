import { VENDOR_STATUS_LABEL, type VendorStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<VendorStatus, Tone> = {
  ACTIVE: "success",
  ON_HOLD: "warning",
  INACTIVE: "neutral",
  SUSPENDED: "danger",
};

export function VendorStatusBadge({ status }: { status: VendorStatus }) {
  return <StatusBadge tone={TONE[status]}>{VENDOR_STATUS_LABEL[status]}</StatusBadge>;
}
