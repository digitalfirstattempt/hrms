import { INTERVIEW_DISPLAY_STATUS_LABEL, interviewDisplayStatus, type InterviewDisplayStatus, type InterviewStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<InterviewDisplayStatus, Tone> = {
  SCHEDULED: "info",
  RESCHEDULED: "info",
  COMPLETED: "success",
  NO_SHOW: "warning",
  CANCELLED: "neutral",
};

/**
 * `pending`: a Scheduled interview whose time passed with no result recorded (T-2332); shown as Pending in the warning tone.
 * `rescheduleCount`: a Scheduled round moved at least once reads Rescheduled (T-2470); No show reads Not attended.
 */
export function InterviewStatusBadge({ status, pending = false, rescheduleCount = 0 }: { status: InterviewStatus; pending?: boolean; rescheduleCount?: number }) {
  if (pending) return <StatusBadge tone="warning">Pending</StatusBadge>;
  const shown = interviewDisplayStatus(status, rescheduleCount);
  return <StatusBadge tone={TONE[shown]}>{INTERVIEW_DISPLAY_STATUS_LABEL[shown]}</StatusBadge>;
}
