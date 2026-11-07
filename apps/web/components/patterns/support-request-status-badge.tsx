import { SUPPORT_REQUEST_STATUS_LABEL, type SupportRequestStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "./status-badge";

const TONE: Record<SupportRequestStatus, Tone> = {
  OPEN: "info",
  IN_PROGRESS: "warning",
  RESOLVED: "success",
  CLOSED: "neutral",
};

/** A support request's status (T-828). */
export function SupportRequestStatusBadge({ status }: { status: SupportRequestStatus }) {
  return <StatusBadge tone={TONE[status]}>{SUPPORT_REQUEST_STATUS_LABEL[status]}</StatusBadge>;
}
