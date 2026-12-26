import type { Stage } from "./stages.js";
import type { Role } from "./roles.js";
import { needsStageApproval } from "./stage-requests.js";

/**
 * A finer status within a pipeline stage (T-1904, Excel ORG-031, FLOW-030, D-2280). The stage list stays `STAGES`
 * (D-662); each status belongs to exactly one stage (`SUBMISSION_STATUS_STAGE`) and is kept on the submission only
 * while it sits in that stage. The API's Prisma enum `SubmissionStatus` uses this list.
 */
export const SUBMISSION_STATUSES = [
  "TELEPHONIC_DONE",
  "PROCEED_FOR_INTERVIEW",
  "FIRST_ROUND",
  "SECOND_ROUND",
  "SELECTED_HOLD",
  "REJECTED",
  "NOT_INTERESTED",
  "NO_SHOW",
] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const SUBMISSION_STATUS_LABEL: Record<SubmissionStatus, string> = {
  TELEPHONIC_DONE: "Telephonic done",
  PROCEED_FOR_INTERVIEW: "Proceed for interview",
  FIRST_ROUND: "1st round",
  SECOND_ROUND: "2nd round",
  SELECTED_HOLD: "Selected hold",
  REJECTED: "Rejected",
  NOT_INTERESTED: "Not interested",
  NO_SHOW: "Not attended",
};

/** The one stage each status belongs to (D-2280; the Owner has not confirmed the mapping). */
export const SUBMISSION_STATUS_STAGE: Record<SubmissionStatus, Stage> = {
  TELEPHONIC_DONE: "SCREENING",
  PROCEED_FOR_INTERVIEW: "INTERVIEW_SCHEDULED",
  FIRST_ROUND: "INTERVIEW_SCHEDULED",
  SECOND_ROUND: "INTERVIEW_SCHEDULED",
  SELECTED_HOLD: "INTERVIEW_COMPLETED",
  REJECTED: "DROPPED",
  NOT_INTERESTED: "DROPPED",
  NO_SHOW: "DROPPED",
};

/** The statuses a submission at `stage` may carry, in list order (empty for a stage with none). */
export function statusesForStage(stage: Stage): SubmissionStatus[] {
  return SUBMISSION_STATUSES.filter((s) => SUBMISSION_STATUS_STAGE[s] === stage);
}

/** The status that books an interview: a move to it needs the interview time (T-2058, D-2281). */
export const INTERVIEW_STATUS_TRIGGER: SubmissionStatus = "PROCEED_FOR_INTERVIEW";

/** The 400 `code` of a move into Interview scheduled that has no interview round behind it (T-2509, D-22509). */
export const INTERVIEW_ROUND_REQUIRED = "INTERVIEW_ROUND_REQUIRED";

/** The 400 sentence that goes with `INTERVIEW_ROUND_REQUIRED`. */
export const INTERVIEW_ROUND_REQUIRED_MESSAGE =
  "This candidate has no interview booked. Choose Proceed for interview and give the interview date.";

/**
 * Whether a move into Interview scheduled from another stage must book a round (T-2509, D-22509): the candidate has none
 * that is not cancelled. A correction, or a No show brought back, keeps the round it has. The API's move and the web's
 * move dialog both read it.
 */
export function moveMustBookRound(from: Stage, to: Stage, hasInterviewRound: boolean): boolean {
  return to === "INTERVIEW_SCHEDULED" && from !== to && !hasInterviewRound;
}

/**
 * The result of an interview round (T-2059, Excel FLOW-034, D-2282). Recording one completes the interview and moves
 * the candidate (`INTERVIEW_RESULT_MOVE`); every result but Selected needs a reason.
 */
export const INTERVIEW_RESULTS = ["SELECTED", "REJECTED", "NOT_INTERESTED", "HOLD"] as const;
export type InterviewResult = (typeof INTERVIEW_RESULTS)[number];

export const INTERVIEW_RESULT_LABEL: Record<InterviewResult, string> = {
  SELECTED: "Selected",
  REJECTED: "Rejected",
  NOT_INTERESTED: "Not interested",
  HOLD: "Hold",
};

/** Where each result puts the candidate: the stage and the status within it (null = no status). */
export const INTERVIEW_RESULT_MOVE: Record<InterviewResult, { stage: Stage; status: SubmissionStatus | null }> = {
  SELECTED: { stage: "SELECTED", status: null },
  REJECTED: { stage: "DROPPED", status: "REJECTED" },
  NOT_INTERESTED: { stage: "DROPPED", status: "NOT_INTERESTED" },
  HOLD: { stage: "INTERVIEW_COMPLETED", status: "SELECTED_HOLD" },
};

/**
 * Where a No show on an interview puts the candidate (T-2357, D-22357): Dropped / No show, through the same path as a
 * dropping result (D-2282, D-2371), with the No show reason in the stage log. A reschedule keeps the stage.
 */
export const NO_SHOW_MOVE: { stage: Stage; status: SubmissionStatus } = { stage: "DROPPED", status: "NO_SHOW" };

/**
 * The stages a No show drops the candidate from (T-2357, D-22357): the interview stages. A candidate already Selected,
 * Joined or Dropped stays where it is, so tidying up an old round never undoes a later outcome. The API's update and the
 * interview sheet's hint (T-2357a) both read it.
 */
export const NO_SHOW_DROPS_FROM: readonly Stage[] = ["INTERVIEW_SCHEDULED", "INTERVIEW_COMPLETED"];

/** Whether a No show recorded on a candidate at `stage` drops them to `NO_SHOW_MOVE` (T-2357a). */
export function noShowDrops(stage: Stage): boolean {
  return NO_SHOW_DROPS_FROM.includes(stage);
}

/** Whether recording `result` needs a reason: all but Selected do (D-2282). */
export function interviewResultNeedsReason(result: InterviewResult): boolean {
  return result !== "SELECTED";
}

/**
 * Where a submission came from (T-2339, D-22339): `VENDOR` when its candidate was sent by a partner agency
 * (`candidates.vendorId` set, T-2338), `STAFF` otherwise. Derived, no Prisma enum; `GET /submissions?origin=` takes one.
 */
export const SUBMISSION_ORIGINS = ["VENDOR", "STAFF"] as const;
export type SubmissionOrigin = (typeof SUBMISSION_ORIGINS)[number];

/** The one wording of each origin: the pipeline filter and the dashboard card ("Partner applications") read it. */
export const SUBMISSION_ORIGIN_LABEL: Record<SubmissionOrigin, string> = {
  VENDOR: "Partner applications",
  STAFF: "Staff submissions",
};

/**
 * The dropped statuses that put a candidate in the Not interested view of Candidates (T-2358, D-22358), with a
 * Not interested call outcome. Such a candidate can go forward on the same job again after the 30-day block (D-1727).
 */
export const REPROCESS_DROP_STATUSES = ["NOT_INTERESTED", "REJECTED", "NO_SHOW"] as const satisfies readonly SubmissionStatus[];
export type ReprocessDropStatus = (typeof REPROCESS_DROP_STATUSES)[number];

/**
 * Where a candidate stands after an attended interview (T-2469, D-22469, Excel Book1 INTERVIEWS / LINEUPS): kept on the
 * submission as `postInterviewStatus`, apart from the stage and `SUBMISSION_STATUSES`, so `STAGES` and the stage-bound
 * statuses do not change. Set from the interview result (`INTERVIEW_RESULT_POST_STATUS`) or a completed round with no
 * result (`completedRoundPostStatus`), and by hand (`POST /submissions/:id/post-interview-status`). The API's Prisma enum
 * `PostInterviewStatus` uses this list.
 */
export const POST_INTERVIEW_STATUSES = [
  "INTERVIEW_DONE",
  "FIRST_ROUND_DONE",
  "SECOND_ROUND_DONE",
  "HR_SELECT",
  "SHORTLISTED",
  "SHARED_WITH_CLIENT",
  "SELECTED",
  "REJECTED",
] as const;
export type PostInterviewStatus = (typeof POST_INTERVIEW_STATUSES)[number];

export const POST_INTERVIEW_STATUS_LABEL: Record<PostInterviewStatus, string> = {
  INTERVIEW_DONE: "Interview done",
  FIRST_ROUND_DONE: "1st round done",
  SECOND_ROUND_DONE: "2nd round done",
  HR_SELECT: "HR select",
  SHORTLISTED: "Shortlisted",
  SHARED_WITH_CLIENT: "Shared with client",
  SELECTED: "Selected",
  REJECTED: "Rejected",
};

/** The post-interview status a recorded result sets (D-22469): Hold is Shortlisted, Not interested is Rejected. */
export const INTERVIEW_RESULT_POST_STATUS: Record<InterviewResult, PostInterviewStatus> = {
  SELECTED: "SELECTED",
  REJECTED: "REJECTED",
  NOT_INTERESTED: "REJECTED",
  HOLD: "SHORTLISTED",
};

/**
 * The outcomes that stand for the stage move behind them (T-2479, D-22479, Book1 LINEUPS "with the assigned manager's
 * approval"): Selected and Rejected. Only the client's Manager and the Owner, who move a candidate to Selected without an
 * approval, set one by hand (T-2516, D-22516a); anyone else gets 403 `POST_INTERVIEW_NEEDS_APPROVAL` and asks for the
 * stage move instead.
 */
export const APPROVAL_POST_INTERVIEW_STATUSES = ["SELECTED", "REJECTED"] as const satisfies readonly PostInterviewStatus[];

/** Whether someone in `role` may set `status` by hand on a Lineups row; `decidesStage` = they are the client's Manager (T-2479, T-2516). */
export function canSetPostInterviewStatus(role: Role, status: PostInterviewStatus, decidesStage: boolean): boolean {
  if (!(APPROVAL_POST_INTERVIEW_STATUSES as readonly PostInterviewStatus[]).includes(status)) return true;
  return !needsStageApproval(role, "SELECTED", decidesStage);
}

/** The outcomes someone may pick in the Lineups Set outcome dialog, in list order (T-2479, T-2516). */
export function postInterviewStatusesFor(role: Role, decidesStage: boolean): PostInterviewStatus[] {
  return POST_INTERVIEW_STATUSES.filter((s) => canSetPostInterviewStatus(role, s, decidesStage));
}

/** The 403 `code` of a Selected or Rejected outcome set by someone who needs approval (T-2479). */
export const POST_INTERVIEW_NEEDS_APPROVAL = "POST_INTERVIEW_NEEDS_APPROVAL";

/** The 403 sentence that goes with `POST_INTERVIEW_NEEDS_APPROVAL`. */
export const POST_INTERVIEW_NEEDS_APPROVAL_MESSAGE =
  "Selected and Rejected need the approval of the client's Manager. Move the candidate's stage to send a request instead.";

/** The post-interview status a round completed with no result sets (D-22469): 1st or 2nd round done, else Interview done. */
export function completedRoundPostStatus(round: number): PostInterviewStatus {
  if (round === 1) return "FIRST_ROUND_DONE";
  if (round === 2) return "SECOND_ROUND_DONE";
  return "INTERVIEW_DONE";
}

/**
 * The stages that put a submission on the Lineups page (T-2471, D-22475 line 11, Book1 LINEUPS) besides a
 * post-interview outcome: the client selected, the candidate joined or dropped. A row is on Lineups when it has a
 * `postInterviewStatus` or sits at one of these, except a candidate dropped only by a No show (T-2505, D-22505): one
 * never selected or joined did not attend an interview and stays on Interviews (`LINEUP_ROW` in the API).
 */
export const LINEUP_STAGES = ["SELECTED", "JOINED", "DROPPED"] as const satisfies readonly Stage[];

/**
 * Who writes the "remark by manager" on a Lineups row and sees its client money, billed and replacement labels (T-2471,
 * D-22475 lines 6 and 11): the Owner and Managers. The "remark by reference" is the submission owner's (or the vendor's).
 */
export const LINEUP_MANAGER_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canWriteManagerRemark(role: Role): boolean {
  return LINEUP_MANAGER_ROLES.some((r) => r === role);
}

/** Whether Lineups shows this role the client fee, vendor payout, Billed and Replacement (D-22475 lines 6 and 11). */
export function canSeeLineupMoney(role: Role): boolean {
  return LINEUP_MANAGER_ROLES.some((r) => r === role);
}

/** The most characters a Lineups remark (by reference or by manager) holds (T-2471). */
export const LINEUP_REMARK_MAX = 500;

/** What a Lineups row needs to name its outcome (T-2484): the stage, the status within it and the post-interview outcome. */
export type LineupOutcomeRow = {
  stage: Stage;
  status: SubmissionStatus | null;
  postInterviewStatus: PostInterviewStatus | null;
};

/** Whether a Lineups row is a candidate who said no (T-2484, Book1 LINEUPS "NOT INTERESTED"): Dropped with status Not interested. */
export function isLineupNotInterested(row: Pick<LineupOutcomeRow, "stage" | "status">): boolean {
  return row.stage === "DROPPED" && row.status === "NOT_INTERESTED";
}

/**
 * The two Lineups labels that are neither a stage nor a post-interview outcome, as a filter (T-2505, D-22505, Book1
 * LINEUPS): Not interested (`isLineupNotInterested`) and Replacement (the original of a replacement case not cancelled).
 * Every role sees both labels (D-22496), so every role may filter by them. `GET /submissions/lineups?label=` takes one.
 */
export const LINEUP_LABEL_FILTERS = ["NOT_INTERESTED", "REPLACEMENT"] as const;
export type LineupLabelFilter = (typeof LINEUP_LABEL_FILTERS)[number];

/** The one wording of each label: the row's badge and the filter read it. */
export const LINEUP_LABEL_FILTER_LABEL: Record<LineupLabelFilter, string> = {
  NOT_INTERESTED: SUBMISSION_STATUS_LABEL.NOT_INTERESTED,
  REPLACEMENT: "Replacement",
};

/** The stages that overtake an earlier Rejected outcome (T-2507): the candidate was selected after all. */
export const REJECTION_OVERTAKEN_STAGES = ["SELECTED", "JOINED"] as const satisfies readonly Stage[];

/**
 * True when a Rejected outcome no longer holds because the candidate is at Selected or Joined (T-2507). The outcome stays
 * stored, since a move forward never clears it (D-22469), but no list shows it and the Rejected filter leaves it out. A
 * move back before Selected takes it back (`undoesOutcome`, T-2547, D-22547).
 */
export function isRejectionOvertaken(row: Pick<LineupOutcomeRow, "stage" | "postInterviewStatus">): boolean {
  return row.postInterviewStatus === "REJECTED" && REJECTION_OVERTAKEN_STAGES.some((s) => s === row.stage);
}

/**
 * The stage text of a Lineups row (T-2484): "Not interested" for a Dropped row whose status is Not interested, else
 * `stageLabel` (the caller's own stage name, which may be a custom label).
 */
export function lineupStageLabel(row: Pick<LineupOutcomeRow, "stage" | "status">, stageLabel: string): string {
  return isLineupNotInterested(row) ? SUBMISSION_STATUS_LABEL.NOT_INTERESTED : stageLabel;
}

/** The stage name, with the status inside it when there is one: "Screening · Telephonic done". */
export function stageAndStatus(stageName: string, status: SubmissionStatus | null): string {
  return status ? `${stageName} · ${SUBMISSION_STATUS_LABEL[status]}` : stageName;
}

/**
 * The stage of a row that also shows its after-interview outcome, on the Lineups and the client tracker (T-2508):
 * "Not interested" (`lineupStageLabel`), else the stage with its status, as the board shows them ("Dropped · Not attended").
 * A Rejected outcome beside it already says why, so that status is not said twice. Replacement is a label of its own:
 * someone replaced this person, whatever the reason of the drop.
 */
export function lineupStageText(row: { stage: Stage; status: SubmissionStatus | null; postInterviewStatus: PostInterviewStatus | null }, stageName: string): string {
  if (isLineupNotInterested(row)) return lineupStageLabel(row, stageName);
  const said = row.status === "REJECTED" && row.postInterviewStatus === "REJECTED";
  return stageAndStatus(stageName, said ? null : row.status);
}

/**
 * Which parts of a Lineups row's state show (T-2507, T-2515; staff and vendor Lineups): the post-interview outcome when
 * set, and the stage when there is no outcome or the stage says more: Joined, Dropped, or Selected with an earlier
 * round's outcome. A hand-set outcome never hides that the candidate was selected, joined or dropped, and a Rejected one
 * is not shown once they were selected after all (`isRejectionOvertaken`). A Dropped row with status Not interested
 * shows only its stage, named "Not interested" (`lineupStageLabel`): its Rejected outcome would hide why.
 */
export function lineupOutcomeParts(row: LineupOutcomeRow): { outcome: boolean; stage: boolean } {
  if (isLineupNotInterested(row)) return { outcome: false, stage: true };
  const outcome = row.postInterviewStatus !== null && !isRejectionOvertaken(row);
  return { outcome, stage: !outcome || row.stage === "JOINED" || row.stage === "DROPPED" || (row.stage === "SELECTED" && row.postInterviewStatus !== "SELECTED") };
}

/**
 * The state of a Lineups row in one text, for a page with no room for both parts (vendor Lineups): the part of
 * `lineupOutcomeParts` that says more. The stage wins over an outcome shown beside it (a joined candidate is Joined, not
 * Selected, T-2515), except that a drop with a Rejected outcome or status reads "Rejected", as staff Lineups shows it.
 */
export function lineupOutcomeLabel(row: LineupOutcomeRow, stageLabel: string): string {
  if (isLineupNotInterested(row)) return SUBMISSION_STATUS_LABEL.NOT_INTERESTED;
  if (row.stage === "DROPPED" && (row.status === "REJECTED" || row.postInterviewStatus === "REJECTED")) return POST_INTERVIEW_STATUS_LABEL.REJECTED;
  return lineupOutcomeParts(row).stage || row.postInterviewStatus === null ? stageLabel : POST_INTERVIEW_STATUS_LABEL[row.postInterviewStatus];
}
