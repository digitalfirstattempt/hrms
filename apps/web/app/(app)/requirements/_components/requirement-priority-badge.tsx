import { REQUIREMENT_PRIORITY_LABEL, type RequirementPriority } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<RequirementPriority, Tone> = {
  HIGH: "danger",
  MEDIUM: "info",
  LOW: "neutral",
};

export function RequirementPriorityBadge({ priority }: { priority: RequirementPriority }) {
  return <StatusBadge tone={TONE[priority]}>{REQUIREMENT_PRIORITY_LABEL[priority]}</StatusBadge>;
}
