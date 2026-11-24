import { INTERVIEW_STATUS_LABEL, type InterviewStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<InterviewStatus, Tone> = {
  SCHEDULED: "info",
  COMPLETED: "success",
  NO_SHOW: "warning",
  CANCELLED: "neutral",
};

/** `pending`: a Scheduled interview whose time passed with no result recorded (T-2332); shown as Pending in the warning tone. */
export function InterviewStatusBadge({ status, pending = false }: { status: InterviewStatus; pending?: boolean }) {
  if (pending) return <StatusBadge tone="warning">Pending</StatusBadge>;
  return <StatusBadge tone={TONE[status]}>{INTERVIEW_STATUS_LABEL[status]}</StatusBadge>;
}
