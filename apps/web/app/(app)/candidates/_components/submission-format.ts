import { SUBMISSION_STATUS_LABEL, isLineupNotInterested, lineupStageLabel, type PostInterviewStatus, type Stage, type SubmissionStatus } from "@fa/shared";
import { vendorCode } from "@/lib/codes";
import { formatBusinessDate, kolkataDay } from "@/lib/datetime";

/** The vendor who sent the candidate, "Deepa Staffing (VEN-0004)", or "—" for a staff-sourced row (T-2359). */
export function vendorLabel(vendor: { code: number; name: string } | null): string {
  return vendor ? `${vendor.name} (${vendorCode(vendor.code)})` : "—";
}

/** The India day the vendor put the candidate forward, "27 Nov 2026": an instant after 18:30 UTC is the next India day. */
export function submittedOn(createdAt: string): string {
  return formatBusinessDate(kolkataDay(createdAt));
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

/** Where a stage request asks to move the candidate: the stage by the agency's name, then the status within it (T-2142). */
export function moveTargetText(move: { toStage: Stage; toStatus: SubmissionStatus | null }, stageLabel: (stage: Stage) => string): string {
  return move.toStatus ? `${stageLabel(move.toStage)} (${SUBMISSION_STATUS_LABEL[move.toStatus]})` : stageLabel(move.toStage);
}
