import type { StageRequestStatus } from "@fa/shared";
import type { Tone } from "@/components/patterns/status-badge";

export const STAGE_REQUEST_TONE: Record<StageRequestStatus, Tone> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  CANCELLED: "neutral",
  OUT_OF_DATE: "neutral",
};
