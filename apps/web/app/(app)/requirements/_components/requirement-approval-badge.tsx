import { REQUIREMENT_APPROVAL_LABEL, type RequirementApprovalStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<RequirementApprovalStatus, Tone> = {
  NOT_SUBMITTED: "neutral",
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
};

export function RequirementApprovalBadge({ status }: { status: RequirementApprovalStatus }) {
  return <StatusBadge tone={TONE[status]}>{REQUIREMENT_APPROVAL_LABEL[status]}</StatusBadge>;
}
