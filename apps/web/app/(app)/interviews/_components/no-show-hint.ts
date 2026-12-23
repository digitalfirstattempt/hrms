import { NO_SHOW_MOVE, SUBMISSION_STATUS_LABEL, noShowDrops, type Role, type Stage, type StageApproval } from "@fa/shared";
import { approverText, moveAsks, type ApprovalRow } from "@/lib/stage-approval";

/** What a No show does to a candidate: drops them, or asks the person who approves the drop first (T-2357a, D-22357, D-22516). */
export type NoShowEffect = "drops" | StageApproval;

/**
 * What recording a No show (without a new time) does to a candidate when `role` saves it, as the API does it: only a
 * candidate at an interview stage is dropped, and a drop by someone who does not decide it waits for approval (T-2516).
 * Null: no move.
 */
export function noShowEffect(role: Role, submission: ApprovalRow): NoShowEffect | null {
  if (!noShowDrops(submission.stage)) return null;
  return moveAsks(role, submission, NO_SHOW_MOVE.stage) ?? "drops";
}

/**
 * The interview sheet's hint under Status for a No show, matching the result hint's wording (T-2357a). `stageLabel` is the
 * agency's name of a stage (`useStageName`, T-2508).
 */
export function noShowHint(effect: NoShowEffect, submission: ApprovalRow, stageLabel: (stage: Stage) => string): string {
  const droppedAs = `${stageLabel(NO_SHOW_MOVE.stage)} / ${SUBMISSION_STATUS_LABEL[NO_SHOW_MOVE.status]}`;
  return effect === "drops" ? `Moves the candidate to ${droppedAs}.` : `The candidate moves to ${droppedAs} after approval from ${approverText(effect, submission)}.`;
}
