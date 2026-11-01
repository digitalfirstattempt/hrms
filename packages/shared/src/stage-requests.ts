import { isRecruiter, type Role } from "./roles.js";
import { STAGE_LABEL, type Stage } from "./stages.js";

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

/** Whether a move to `to` by someone in `role` has to be asked for first: a Recruiter's move to an approval stage. Everyone above moves directly. */
export function needsStageApproval(role: Role, to: Stage): boolean {
  return isRecruiter(role) && (APPROVAL_STAGES as readonly Stage[]).includes(to);
}

/** The sentence that sends a Recruiter to the request instead of the move. */
export function needsApprovalMessage(to: Stage): string {
  return `Moving a candidate to ${STAGE_LABEL[to]} needs approval. Send a request instead.`;
}
