import { INTERVIEW_RESULT_MOVE, interviewResultNeedsReason, type InterviewResult, type InterviewStatus, type Role, type Stage, type StageApproval } from "@fa/shared";
import { approverText, moveAsks, type ApprovalRow } from "@/lib/stage-approval";
import type { UpdateInterviewBody } from "./queries";

/** The part of an interview round the update rules read. */
export type UpdatableInterview = { status: InterviewStatus; result: InterviewResult | null; notes: string | null; submission: ApprovalRow };

/** The hint under Result: what it does to the candidate (T-2059). */
export function resultHint(stageLabel: (stage: Stage) => string): string {
  return `Moves the candidate: Selected, Rejected or Not interested (${stageLabel("DROPPED")}), Hold (${stageLabel("SELECTED")} hold).`;
}

/** The hint instead, for someone whose result only asks for the move: who approves it (T-2128, T-2516, D-22516). */
export function resultApprovalHint(asks: StageApproval, submission: ApprovalRow): string {
  return `The candidate moves after approval from ${approverText(asks, submission)}.`;
}

/** The toast after a save that asks for a move instead of making it. */
export function moveAskedToast(asks: StageApproval, submission: ApprovalRow): string {
  return `Interview updated. The move waits for approval from ${approverText(asks, submission)}.`;
}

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

/**
 * Who a result that selects or drops asks for the move, null when it moves the candidate (or moves nobody): only the
 * client's Manager and the Owner select or drop directly (T-2128, T-2516, D-22516).
 */
export function resultAsks(role: Role, interview: Pick<UpdatableInterview, "submission">, newResult: InterviewResult | undefined): StageApproval | null {
  return newResult ? moveAsks(role, interview.submission, INTERVIEW_RESULT_MOVE[newResult].stage) : null;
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
    asks: resultAsks(role, interview, newResult),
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
