import { VENDOR_ONBOARDING_STATE_LABEL, type VendorOnboardingState } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<VendorOnboardingState, Tone> = {
  DRAFT: "neutral",
  NOT_SUBMITTED: "neutral",
  SUBMITTED: "primary",
  IN_VERIFICATION: "info",
  CORRECTION: "warning",
  APPROVED: "success",
  REJECTED: "danger",
};

/** Where a vendor stands in onboarding (T-878, D-402): the tracker's state, as the API worked it out. */
export function VendorOnboardingBadge({ state }: { state: VendorOnboardingState }) {
  return <StatusBadge tone={TONE[state]}>{VENDOR_ONBOARDING_STATE_LABEL[state]}</StatusBadge>;
}
