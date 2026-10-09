import { REQUIREMENT_STATUS_LABEL, type RequirementStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<RequirementStatus, Tone> = {
  OPEN: "success",
  ON_HOLD: "warning",
  CLOSED: "neutral",
};

export function RequirementStatusBadge({ status }: { status: RequirementStatus }) {
  return <StatusBadge tone={TONE[status]}>{REQUIREMENT_STATUS_LABEL[status]}</StatusBadge>;
}
