import { VENDOR_EARNINGS_BUCKET_LABEL, VENDOR_PAYOUT_STATUS_LABEL, type VendorEarningsBucket, type VendorPayoutStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<VendorPayoutStatus, Tone> = {
  DUE: "warning",
  PAID: "success",
  CANCELLED: "neutral",
};

const BUCKET_TONE: Record<VendorEarningsBucket, Tone> = { EXPECTED: "info", DUE: "warning", OVERDUE: "danger", HELD: "warning", RECEIVED: "success" };

/**
 * The status pill of a vendor payout (T-702). With the API's `bucket`, an unpaid payout reads where it stands (T-2412,
 * T-2507): Expected, Due, Overdue or On hold, the same on the vendor's Payouts page and staff's vendor and candidate
 * sheets. Without it (the Payments page, which has its own approval pill) it is the stored Due, Paid or Cancelled.
 */
export function VendorPayoutStatusBadge({ status, bucket = null }: { status: VendorPayoutStatus; bucket?: VendorEarningsBucket | null }) {
  if (status !== "DUE" || bucket === null) return <StatusBadge tone={TONE[status]}>{VENDOR_PAYOUT_STATUS_LABEL[status]}</StatusBadge>;
  return <StatusBadge tone={BUCKET_TONE[bucket]}>{bucket === "HELD" ? "On hold" : VENDOR_EARNINGS_BUCKET_LABEL[bucket]}</StatusBadge>;
}
