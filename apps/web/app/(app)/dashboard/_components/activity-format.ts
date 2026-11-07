import { STAGE_LABEL, type Stage } from "@fa/shared";
import { formatDateTime, formatTime, kolkataDay, todayInIndia } from "@/lib/datetime";
import type { ActivityEvent } from "./activity-queries";

/** The muted line under an event: the stage change of a move, then the requirement it is for. */
export function activityDetail(
  event: Pick<ActivityEvent, "kind" | "fromStage" | "toStage" | "requirementTitle">,
  stageLabel: (stage: Stage) => string = (stage) => STAGE_LABEL[stage],
): string {
  const parts: string[] = [];
  if (event.kind === "STAGE_MOVED" && event.fromStage && event.toStage) parts.push(`${stageLabel(event.fromStage)} to ${stageLabel(event.toStage)}`);
  if (event.kind === "SUBMISSION_CREATED" && event.toStage) parts.push(`at ${stageLabel(event.toStage)}`);
  if (event.requirementTitle) parts.push(event.requirementTitle);
  return parts.join(" · ");
}

/** "5:30 pm" for an event of today (India), "9 Oct, 5:30 pm" for an earlier one. */
export function activityTime(at: string, today = todayInIndia()): string {
  return kolkataDay(at) === today ? formatTime(at) : formatDateTime(at);
}

/** Where an event opens: the candidate's record, which is every event's subject. */
export function activityHref(event: Pick<ActivityEvent, "candidateId">): string {
  return `/candidates?candidate=${event.candidateId}`;
}
