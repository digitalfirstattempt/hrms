import { VENDOR_AGREEMENT_STATE_LABEL, type VendorAgreementState } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<VendorAgreementState, Tone> = {
  ACTIVE: "success",
  ACCEPTANCE_PENDING: "warning",
  REACCEPTANCE_PENDING: "warning",
};

/** Where a vendor stands on the agreement in force (T-1742): Active, Acceptance pending or Re-acceptance pending. */
export function VendorAgreementBadge({ state }: { state: VendorAgreementState }) {
  return <StatusBadge tone={TONE[state]}>{VENDOR_AGREEMENT_STATE_LABEL[state]}</StatusBadge>;
}
