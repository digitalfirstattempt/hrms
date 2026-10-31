import type { DataLogStatus } from "@fa/shared";
import type { Tone } from "@/components/patterns/status-badge";

/** The badge colour of each status; the label is `DATA_LOG_STATUS_LABEL`. */
export const DATA_LOG_STATUS_TONE: Record<DataLogStatus, Tone> = {
  NEW: "info",
  CONTACTED: "neutral",
  INTERESTED: "success",
  CALLBACK: "warning",
  NOT_INTERESTED: "danger",
  CLOSED: "neutral",
};
