import { CLIENT_ONBOARDING_STATUS_LABEL, type ClientOnboardingStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<ClientOnboardingStatus, Tone> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
};

export function OnboardingStatusBadge({ status }: { status: ClientOnboardingStatus }) {
  return <StatusBadge tone={TONE[status]}>{CLIENT_ONBOARDING_STATUS_LABEL[status]}</StatusBadge>;
}
