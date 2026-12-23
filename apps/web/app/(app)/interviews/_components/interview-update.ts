import { INTERVIEW_RESULT_MOVE, interviewResultNeedsReason, needsStageApproval, type InterviewResult, type InterviewStatus, type Role, type Stage } from "@fa/shared";
import type { UpdateInterviewBody } from "./queries";

/** The part of an interview round the update rules read. */
export type UpdatableInterview = { status: InterviewStatus; result: InterviewResult | null; notes: string | null; submission: { stage: Stage } };

/** The hint under Result: what it does to the candidate, or who approves the move for a Recruiter (T-2059, T-2128, D-2371). */
export function resultHint(stageLabel: (stage: Stage) => string): string {
  return `Moves the candidate: Selected, Rejected or Not interested (${stageLabel("DROPPED")}), Hold (${stageLabel("SELECTED")} hold).`;
}
export const RESULT_APPROVAL_HINT = "Your Team Lead or Manager approves this move before the candidate moves.";

/** The toast after a save that asks for a move instead of making it. */
export const MOVE_ASKED_TOAST = "Interview updated. The move waits for your Team Lead or Manager to approve it.";

/** Typed text against the stored value as the API compares them: trimmed, blank is none. */
export function textDiffers(typed: string, stored: string | null | undefined): boolean {
  return (typed.trim() || null) !== (stored ?? null);
}

/** A status change to an outcome (Completed, No show, Cancelled); going back to Scheduled is not one (T-1714, FLOW-034). */
export function isOutcomeChange(interview: Pick<UpdatableInterview, "status">, status: InterviewStatus): boolean {
  return status !== interview.status && status !== "SCHEDULED";
}

/**
 * The status an edited round has while nobody picked one (T-2509): a No show or Cancelled round moved to another time is
 * Scheduled again, as the API re-opens it. A Completed one stays: it must be set back to Scheduled by hand first.
 */
export function rescheduledStatus(stored: InterviewStatus, moved: boolean): InterviewStatus {
  return moved && (stored === "NO_SHOW" || stored === "CANCELLED") ? "SCHEDULED" : stored;
}

/** The result this save sets: only while the status is Completed, a chosen one, and not the one already stored (T-2059). */
export function newResultOf(interview: Pick<UpdatableInterview, "result">, status: InterviewStatus, result: InterviewResult | ""): InterviewResult | undefined {
  return status === "COMPLETED" && result !== "" && result !== interview.result ? result : undefined;
}

/** A Recruiter's result that selects or drops asks the Team Lead or Manager for the move (T-2128, D-2371). */
export function resultAsksApproval(role: Role, interview: Pick<UpdatableInterview, "submission">, newResult: InterviewResult | undefined): boolean {
  if (!newResult) return false;
  const target = INTERVIEW_RESULT_MOVE[newResult].stage;
  return target !== interview.submission.stage && needsStageApproval(role, target);
}

/**
 * Whether the save needs the free-text reason, as the API checks it: a new time, an outcome (a Selected result alone
 * needs none), a result that is not Selected, or an edit of the details (T-1714, T-1710, T-2059).
 */
export function reasonRequired(parts: { moved: boolean; outcome: boolean; newResult: InterviewResult | undefined; detailsEdited: boolean }): boolean {
  const { moved, outcome, newResult, detailsEdited } = parts;
  return moved || (outcome && newResult !== "SELECTED") || (newResult !== undefined && interviewResultNeedsReason(newResult)) || detailsEdited;
}

export type QuickEdit = { status: InterviewStatus; result: InterviewResult | ""; notes: string; note: string };

/** What a quick edit changes, and whether it needs the reason. */
export function quickEditPlan(role: Role, interview: UpdatableInterview, edit: QuickEdit) {
  const newResult = newResultOf(interview, edit.status, edit.result);
  const notesEdited = textDiffers(edit.notes, interview.notes);
  const statusChanged = edit.status !== interview.status;
  return {
    newResult,
    notesEdited,
    statusChanged,
    changed: statusChanged || newResult !== undefined || notesEdited,
    asksApproval: resultAsksApproval(role, interview, newResult),
    reasonRequired: reasonRequired({ moved: false, outcome: isOutcomeChange(interview, edit.status), newResult, detailsEdited: notesEdited }),
  };
}

/**
 * The `PATCH /interviews/:id` body of a quick edit: only what changed, plus the reason. It never carries `scheduledAt`,
 * so the reschedule rules (a reason and a side) never apply. A blank remark clears the notes.
 */
export function buildQuickEditBody(role: Role, interview: UpdatableInterview, edit: QuickEdit): UpdateInterviewBody {
  const plan = quickEditPlan(role, interview, edit);
  const note = edit.note.trim();
  return {
    ...(plan.statusChanged ? { status: edit.status } : {}),
    ...(plan.newResult ? { result: plan.newResult } : {}),
    ...(plan.notesEdited ? { notes: edit.notes.trim() || null } : {}),
    ...(note ? { note } : {}),
  };
}
