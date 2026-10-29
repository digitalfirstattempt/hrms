import { VENDOR_PAYOUT_STATUS_LABEL, type VendorPayoutStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<VendorPayoutStatus, Tone> = {
  DUE: "warning",
  PAID: "success",
  CANCELLED: "neutral",
};

/** Due, paid or cancelled pill of a vendor payout (T-702): staff's Vendors page and the vendor portal. */
export function VendorPayoutStatusBadge({ status }: { status: VendorPayoutStatus }) {
  return <StatusBadge tone={TONE[status]}>{VENDOR_PAYOUT_STATUS_LABEL[status]}</StatusBadge>;
}
