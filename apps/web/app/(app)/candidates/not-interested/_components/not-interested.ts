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
 * The re-process day inside a sentence ("Re-process now", "Re-process 27 Dec 2026") on the 375px card: only "Now"
 * is lowercased, the day keeps the shared `formatBusinessDate` form the desktop column shows (T-2416).
 */
export function reprocessInline(drop: CandidateDrop | null | undefined, today: string): string {
  const label = reprocessLabel(drop, today);
  return label === "Now" ? "now" : label;
}

/**
 * True while Re-process cannot work at all: the newest call was Not interested and India's `today` is before
 * `contactBlockedUntil`. Re-processing needs a new Interested contact and the API refuses any contact inside the
 * cool-down with a 409 (T-2409). This holds even when a submission dropped after that call is the source (T-2405). A
 * dropped submission alone blocks only its own job, so it is never blocked here.
 */
export function reprocessBlocked(drop: CandidateDrop | null | undefined, today: string): boolean {
  return !!drop?.contactBlockedUntil && today < drop.contactBlockedUntil;
}

/**
 * The hint on the Re-process action until `reprocessFrom`, else nothing. While a Not interested call blocks contact it
 * explains the cool-down the API enforces (D-185, T-2409, T-2405); otherwise a dropped submission names the blocked
 * job (other jobs are open).
 */
export function reprocessHint(drop: CandidateDrop | null | undefined, today: string): string | null {
  if (!drop || today >= drop.reprocessFrom) return null;
  if (drop.contactBlockedUntil && reprocessBlocked(drop, today)) {
    return `Said not interested on a call; can be contacted again on ${formatBusinessDate(drop.contactBlockedUntil)}.`;
  }
  if (!drop.job) return null;
  return `${drop.job.title} opens again on ${formatBusinessDate(drop.reprocessFrom)}; other jobs are open now.`;
}

/** True while a dropped submission blocks only its own job: "Other jobs: now" (never while contact is blocked, T-2405). */
export function otherJobsOpen(drop: CandidateDrop | null | undefined, today: string): boolean {
  return !!drop?.job && today < drop.reprocessFrom && !reprocessBlocked(drop, today);
}
