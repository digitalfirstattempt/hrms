import { AGENCY_REGISTRATION_STATUS_LABEL, type AgencyRegistrationStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<AgencyRegistrationStatus, Tone> = {
  PENDING_VERIFICATION: "neutral",
  PENDING_APPROVAL: "warning",
  APPROVED: "success",
  REJECTED: "danger",
};

export function AgencyRegistrationStatusBadge({ status }: { status: AgencyRegistrationStatus }) {
  return <StatusBadge tone={TONE[status]}>{AGENCY_REGISTRATION_STATUS_LABEL[status]}</StatusBadge>;
}
