import { VENDOR_VERIFICATION_STATUS_LABEL, type VendorVerificationStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<VendorVerificationStatus, Tone> = {
  PENDING_REVIEW: "warning",
  IN_VERIFICATION: "info",
  APPROVED: "success",
  REJECTED: "danger",
  NOT_SUBMITTED: "neutral",
};

/** Where a vendor stands in the onboarding review (T-846, D-295). Shared by the list, the sheet and the vendor portal. */
export function VendorVerificationBadge({ status }: { status: VendorVerificationStatus }) {
  return <StatusBadge tone={TONE[status]}>{VENDOR_VERIFICATION_STATUS_LABEL[status]}</StatusBadge>;
}
