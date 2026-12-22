import { NO_SHOW_MOVE, SUBMISSION_STATUS_LABEL, needsStageApproval, noShowDrops, type Role, type Stage } from "@fa/shared";

/** What a No show does to a candidate: drops them, or asks the Recruiter's Team Lead or Manager first (T-2357a, D-22357). */
export type NoShowEffect = "drops" | "asks";

/**
 * What recording a No show (without a new time) does to a candidate at `stage` when `role` saves it, as the API does it:
 * only a candidate at an interview stage is dropped, and a Recruiter's drop waits for approval (D-2371). Null: no move.
 */
export function noShowEffect(role: Role, stage: Stage): NoShowEffect | null {
  if (!noShowDrops(stage)) return null;
  return needsStageApproval(role, NO_SHOW_MOVE.stage) ? "asks" : "drops";
}

/**
 * The interview sheet's hint under Status for a No show, matching the result hint's wording (T-2357a). `stageLabel` is the
 * agency's name of a stage (`useStageName`, T-2508).
 */
export function noShowHint(effect: NoShowEffect, stageLabel: (stage: Stage) => string): string {
  const droppedAs = `${stageLabel(NO_SHOW_MOVE.stage)} / ${SUBMISSION_STATUS_LABEL[NO_SHOW_MOVE.status]}`;
  return effect === "drops" ? `Moves the candidate to ${droppedAs}.` : `Your Team Lead or Manager approves this move (${droppedAs}) before the candidate moves.`;
}
