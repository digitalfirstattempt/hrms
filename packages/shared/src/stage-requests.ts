import { isOwner, isRecruiter, type Role } from "./roles.js";
import type { Stage } from "./stages.js";

/** Where a stage-change request is (T-800, D-133). The API's Prisma enum `StageRequestStatus` uses this list. */
export const STAGE_REQUEST_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED", "OUT_OF_DATE"] as const;
export type StageRequestStatus = (typeof STAGE_REQUEST_STATUSES)[number];

export const STAGE_REQUEST_STATUS_LABEL: Record<StageRequestStatus, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  OUT_OF_DATE: "Out of date",
};

/** The stages a Recruiter cannot move a candidate to alone: the big outcomes need an approver's yes (T-800, D-133). */
export const APPROVAL_STAGES = ["SELECTED", "JOINED", "DROPPED"] as const satisfies readonly Stage[];

/** The longest note a request or a decision may carry. */
export const STAGE_REQUEST_NOTE_MAX = 500;

/**
 * Whether a move to `to` by someone in `role` has to be asked for first from their line: a Recruiter's move to Selected or
 * Dropped. Everyone above moves directly. Joined follows `joinedNeedsConfirmation` instead (T-2363, D-22363).
 */
export function needsStageApproval(role: Role, to: Stage): boolean {
  return isRecruiter(role) && to !== "JOINED" && (APPROVAL_STAGES as readonly Stage[]).includes(to);
}

/**
 * Whether a move to Joined by someone in `role` has to be sent to the client's onboarding owner first (T-2363, D-22363):
 * everyone but the Owner and that onboarding owner (`isJoiningConfirmer`, from the API's `confirmsJoined`) asks.
 */
export function joinedNeedsConfirmation(role: Role, isJoiningConfirmer: boolean): boolean {
  return !isOwner(role) && !isJoiningConfirmer;
}

/** The stages a candidate leaves only as a drop after joining, or has already dropped from: never "Not joined". */
export const NOT_JOINED_NEVER_FROM = ["JOINED", "DROPPED"] as const satisfies readonly Stage[];

/**
 * Whether a move records that a candidate did not join (T-2513, D-22240): to Dropped, from any stage but Joined and
 * Dropped, for a candidate who has a joining date. The client's onboarding owner, its Manager and the Owner decide it.
 */
export function isNotJoinedMove(from: Stage, to: Stage, hasJoining: boolean): boolean {
  return hasJoining && to === "DROPPED" && !(NOT_JOINED_NEVER_FROM as readonly Stage[]).includes(from);
}

/** The error code of a direct move to Joined by someone who does not confirm it (T-2363, D-22363). */
export const NOT_JOINING_CONFIRMER = "NOT_JOINING_CONFIRMER";

/** The 403 sentence that goes with `NOT_JOINING_CONFIRMER`. */
export const NOT_JOINING_CONFIRMER_MESSAGE =
  "Only the client's onboarding owner or the Owner confirms Joined. Send a request to the onboarding owner instead.";

/** What a person who asked for Joined is told: who confirms it (T-2363). */
export function sentForConfirmationMessage(confirmer: string): string {
  return `Sent to ${confirmer} for confirmation.`;
}

/** The sentence that sends a Recruiter to the request instead of the move; `stageLabel` is the agency's name of the stage (T-2508). */
export function needsApprovalMessage(stageLabel: string): string {
  return `Moving a candidate to ${stageLabel} needs approval. Send a request instead.`;
}
