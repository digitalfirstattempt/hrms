import { CLIENT_APPROVAL_STATUS_LABEL, type ClientApprovalStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<ClientApprovalStatus, Tone> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
};

export function ClientApprovalBadge({ status }: { status: ClientApprovalStatus }) {
  return <StatusBadge tone={TONE[status]}>{CLIENT_APPROVAL_STATUS_LABEL[status]}</StatusBadge>;
}
