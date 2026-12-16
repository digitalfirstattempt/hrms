import { POST_INTERVIEW_STATUS_LABEL, type PostInterviewStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<PostInterviewStatus, Tone> = {
  INTERVIEW_DONE: "neutral",
  FIRST_ROUND_DONE: "neutral",
  SECOND_ROUND_DONE: "neutral",
  HR_SELECT: "info",
  SHORTLISTED: "info",
  SHARED_WITH_CLIENT: "warning",
  SELECTED: "success",
  REJECTED: "danger",
};

/** Where a candidate stands after an attended round (T-2469, D-22469): rounds done neutral, in play info, with the client warning, Selected success, Rejected danger. */
export function PostInterviewStatusBadge({ status }: { status: PostInterviewStatus }) {
  return <StatusBadge tone={TONE[status]}>{POST_INTERVIEW_STATUS_LABEL[status]}</StatusBadge>;
}
