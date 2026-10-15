import { INTERVIEW_STATUS_LABEL, type InterviewStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<InterviewStatus, Tone> = {
  SCHEDULED: "info",
  COMPLETED: "success",
  NO_SHOW: "warning",
  CANCELLED: "neutral",
};

export function InterviewStatusBadge({ status }: { status: InterviewStatus }) {
  return <StatusBadge tone={TONE[status]}>{INTERVIEW_STATUS_LABEL[status]}</StatusBadge>;
}
