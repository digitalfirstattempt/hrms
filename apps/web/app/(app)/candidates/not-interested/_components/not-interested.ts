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

/** The hint under the Re-process action: names the blocked job until `reprocessFrom`, else nothing. */
export function reprocessHint(drop: CandidateDrop | null | undefined, today: string): string | null {
  if (!drop?.job || today >= drop.reprocessFrom) return null;
  return `${drop.job.title} opens again on ${formatBusinessDate(drop.reprocessFrom)}; other jobs are open now.`;
}
