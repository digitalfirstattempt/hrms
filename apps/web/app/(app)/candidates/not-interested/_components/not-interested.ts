import { SUBMISSION_STATUS_LABEL } from "@fa/shared";
import type { components } from "@/lib/api/schema";
import { formatBusinessDate } from "@/lib/datetime";

export type CandidateDrop = components["schemas"]["CandidateDropResponse"];

/** The `GET /candidates` query for the Not interested tab (T-2358): the caller's search and page, with the view flag pinned last. */
export function notInterestedQuery<P extends object>(params: P): P & { notInterested: true } {
  return { ...params, notInterested: true };
}

/** Why the candidate is here, "Rejected · Salary mismatch" or "Not interested on a call · Happy where she is"; "—" with no drop. */
export function dropReason(drop: CandidateDrop | null | undefined): string {
  if (!drop) return "—";
  const what = drop.source === "CALL" ? "Not interested on a call" : SUBMISSION_STATUS_LABEL[drop.status];
  return drop.detail ? `${what} · ${drop.detail}` : what;
}

/**
 * When the candidate can be processed again (D-1727): "Now" once India's `today` reaches `reprocessFrom`, else the day.
 * Only the same job is blocked by the API; other jobs take the candidate at once.
 */
export function reprocessLabel(drop: CandidateDrop | null | undefined, today: string): string {
  if (!drop) return "—";
  return today >= drop.reprocessFrom ? "Now" : formatBusinessDate(drop.reprocessFrom);
}

/**
 * The hint on the Re-process action until `reprocessFrom`, else nothing. A dropped submission names the blocked job
 * (other jobs are open); a Not interested call explains the contact cool-down the API enforces (D-185, T-2409).
 */
export function reprocessHint(drop: CandidateDrop | null | undefined, today: string): string | null {
  if (!drop || today >= drop.reprocessFrom) return null;
  if (drop.source === "CALL") return `Said not interested on a call; can be contacted again on ${formatBusinessDate(drop.reprocessFrom)}.`;
  if (!drop.job) return null;
  return `${drop.job.title} opens again on ${formatBusinessDate(drop.reprocessFrom)}; other jobs are open now.`;
}

/**
 * True while Re-process cannot work at all: a Not interested call before `reprocessFrom`, because re-processing needs a
 * new Interested contact and the API refuses any contact inside the cool-down with a 409 (T-2409). A dropped
 * submission blocks only its own job, so it is never blocked here.
 */
export function reprocessBlocked(drop: CandidateDrop | null | undefined, today: string): boolean {
  return drop?.source === "CALL" && today < drop.reprocessFrom;
}
