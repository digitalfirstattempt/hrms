import { isOwner, type Role } from "./roles.js";
import { STAGES, type Stage } from "./stages.js";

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

/** The big outcomes: only the people who decide them move a candidate there, everyone else asks (T-800, D-133, D-22516). */
export const APPROVAL_STAGES = ["SELECTED", "JOINED", "DROPPED"] as const satisfies readonly Stage[];

/** The longest note a request or a decision may carry. */
export const STAGE_REQUEST_NOTE_MAX = 500;

/**
 * Whether a move to `to` by someone in `role` has to be asked for first from the client's Manager (T-2516, D-22516): a move
 * to Selected or Dropped by anyone but the Owner and that Manager (`decidesStage`, from the API). Joined follows
 * `joinedNeedsConfirmation` (T-2363, D-22363) and a drop that records Not joined `stageApprovalFrom`.
 */
export function needsStageApproval(role: Role, to: Stage, decidesStage: boolean): boolean {
  return !isOwner(role) && !decidesStage && to !== "JOINED" && (APPROVAL_STAGES as readonly Stage[]).includes(to);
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

/**
 * Whether a move corrects a drop after joining (T-2541, D-22541): Dropped back to Joined for a candidate who had joined
 * (`hasJoined`: a move to Joined is in the stage log). It releases held payouts and incentives, so the people who decide
 * the joining make it. From Not joined the same move confirms Joined and is the onboarding owner's (D-22363).
 */
export function isRejoinMove(from: Stage, to: Stage, hasJoined: boolean): boolean {
  return hasJoined && from === "DROPPED" && to === "JOINED";
}

/** The stages a candidate always leaves backwards with approval (T-2526, D-22523); Dropped is one only after joining (`isStepBackMove`). */
export const STEP_BACK_FROM = ["SELECTED", "JOINED"] as const satisfies readonly Stage[];

/** The stages before Selected: a move to one of them from an outcome stage takes the outcome back (`undoesOutcome`). */
export const STEP_BACK_TO: readonly Stage[] = STAGES.slice(0, STAGES.indexOf("SELECTED"));

/**
 * Whether a move leaves an outcome stage (Selected, Joined or Dropped) for a stage before Selected (T-2547, D-22547): the
 * candidate is in play again, so an after-interview outcome of Selected or Rejected no longer holds.
 */
export function undoesOutcome(from: Stage, to: Stage): boolean {
  return (APPROVAL_STAGES as readonly Stage[]).includes(from) && STEP_BACK_TO.includes(to);
}

/**
 * Whether a move is a step back the client's Manager or the Owner decides: from Selected or Joined to a stage before
 * Selected (T-2526, D-22523), and from Dropped for a candidate who had joined (`hasJoined`, T-2547, D-22547). It cancels
 * unpaid money or clears the drop day behind the fee. Someone dropped who never joined moves freely.
 */
export function isStepBackMove(from: Stage, to: Stage, hasJoined: boolean): boolean {
  return undoesOutcome(from, to) && (hasJoined || (STEP_BACK_FROM as readonly Stage[]).includes(from));
}

/**
 * Who has to be asked for a move: the client's onboarding owner (Joined, D-22363), that owner or the client's Manager (Not
 * joined, D-22513, and Dropped back to Joined after joining, D-22541), or the client's Manager (any other Selected or Dropped, D-22516, and a step back, D-22523). The Owner may always decide too.
 */
export type StageApproval = "ONBOARDING_OWNER" | "JOINING_DECIDERS" | "CLIENT_MANAGER";

/**
 * The one rule of who asks and whom (T-2516): null when the person moves the candidate directly. `confirmsJoined` = they are
 * the client's onboarding owner, `decidesStage` = they are its Manager (both true for the Owner). The API's move, interview
 * results and stage requests and the web's dialogs all read it.
 */
export function stageApprovalFrom(
  role: Role,
  move: { from: Stage; to: Stage; hasJoining: boolean; hasJoined: boolean },
  person: { confirmsJoined: boolean; decidesStage: boolean },
): StageApproval | null {
  if (move.from === move.to) return null;
  if (isRejoinMove(move.from, move.to, move.hasJoined)) {
    return isOwner(role) || person.confirmsJoined || person.decidesStage ? null : "JOINING_DECIDERS";
  }
  if (move.to === "JOINED") return joinedNeedsConfirmation(role, person.confirmsJoined) ? "ONBOARDING_OWNER" : null;
  if (isStepBackMove(move.from, move.to, move.hasJoined)) return isOwner(role) || person.decidesStage ? null : "CLIENT_MANAGER";
  if (!needsStageApproval(role, move.to, person.decidesStage)) return null;
  if (!isNotJoinedMove(move.from, move.to, move.hasJoining)) return "CLIENT_MANAGER";
  return person.confirmsJoined ? null : "JOINING_DECIDERS";
}

/** The error code of a direct move to Joined by someone who does not confirm it (T-2363, D-22363). */
export const NOT_JOINING_CONFIRMER = "NOT_JOINING_CONFIRMER";

/** The 403 sentence that goes with `NOT_JOINING_CONFIRMER`. */
export const NOT_JOINING_CONFIRMER_MESSAGE =
  "Only the client's onboarding owner or the Owner confirms Joined. Send a request to the onboarding owner instead.";

/** The error code of a direct Not joined (`isNotJoinedMove`) or return to Joined (`isRejoinMove`) by someone who does not decide the joining (T-2240, T-2516, T-2541). */
export const NOT_OUTCOME_DECIDER = "NOT_OUTCOME_DECIDER";

/** The 403 sentence that goes with `NOT_OUTCOME_DECIDER` for Not joined. */
export const NOT_OUTCOME_DECIDER_MESSAGE =
  "Only the onboarding owner, the client's Manager or the Owner can confirm Not joined. Send a request instead.";

/** The 403 sentence that goes with `NOT_OUTCOME_DECIDER` for a return to Joined after a drop (`isRejoinMove`, T-2541). */
export const NOT_REJOIN_DECIDER_MESSAGE =
  "Only the onboarding owner, the client's Manager or the Owner moves a dropped candidate back to Joined. Send a request instead.";

/** The error code of a direct move to Selected or Dropped, or a step back, by someone who does not decide it (T-2516, T-2526). */
export const NOT_STAGE_DECIDER = "NOT_STAGE_DECIDER";

/** What a person who asked for Joined is told: who confirms it (T-2363). */
export function sentForConfirmationMessage(confirmer: string): string {
  return `Sent to ${confirmer} for confirmation.`;
}

/** The 403 sentence that goes with `NOT_STAGE_DECIDER`; `stageLabel` is the agency's name of the stage (T-2508), `stepBack` a move `isStepBackMove` is true for. */
export function needsApprovalMessage(stageLabel: string, stepBack = false): string {
  return `Only the client's Manager or the Owner moves a candidate ${stepBack ? "back to" : "to"} ${stageLabel}. Send a request instead.`;
}
