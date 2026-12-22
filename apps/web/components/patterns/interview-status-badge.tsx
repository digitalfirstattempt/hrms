import { INTERVIEW_DISPLAY_STATUS_LABEL, interviewDisplayStatus, type InterviewDisplayStatus, type InterviewStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<InterviewDisplayStatus, Tone> = {
  SCHEDULED: "info",
  RESCHEDULED: "info",
  COMPLETED: "success",
  NO_SHOW: "warning",
  CANCELLED: "neutral",
};

/** What a round's badge reads; pass the API's row, so no screen leaves a part out and names the same round differently (T-2508). */
export type InterviewState = { status: InterviewStatus; pending: boolean; notRecorded: boolean; rescheduleCount: number };

/** A Scheduled round that is past, for a candidate who joined or was dropped: no result was recorded and none is waited for. */
export const NOT_RECORDED_LABEL = "Not recorded";

/**
 * `pending`: a Scheduled interview whose time passed with no result recorded (T-2332); shown as Pending in the warning tone.
 * `notRecorded`: the same for a candidate who joined or was dropped (T-2508); shown as Not recorded, never Scheduled.
 * `rescheduleCount`: a Scheduled round moved at least once reads Rescheduled (T-2470); No show reads Not attended.
 */
export function InterviewStatusBadge({ interview: { status, pending, notRecorded, rescheduleCount } }: { interview: InterviewState }) {
  if (pending) return <StatusBadge tone="warning">Pending</StatusBadge>;
  if (notRecorded) return <StatusBadge>{NOT_RECORDED_LABEL}</StatusBadge>;
  const shown = interviewDisplayStatus(status, rescheduleCount);
  return <StatusBadge tone={TONE[shown]}>{INTERVIEW_DISPLAY_STATUS_LABEL[shown]}</StatusBadge>;
}
