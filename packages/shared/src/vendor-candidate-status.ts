import type { Stage } from "./stages.js";
import type { SubmissionStatus } from "./submission-statuses.js";

/**
 * What a vendor sees as a candidate's status (T-1903, D-1736). Read-only: derived from the pipeline stage,
 * never set by a vendor. The API's Prisma enum `RejectionVendorStatus` uses `REJECTION_VENDOR_STATUSES`.
 */
export const VENDOR_CANDIDATE_STATUSES = [
  "SCHEDULED",
  "DONE",
  "SELECTED",
  "REJECTED",
  "NOT_INTERESTED",
  "JOINING",
  "DROPPED",
] as const;
export type VendorCandidateStatus = (typeof VENDOR_CANDIDATE_STATUSES)[number];

export const VENDOR_CANDIDATE_STATUS_LABEL: Record<VendorCandidateStatus, string> = {
  SCHEDULED: "Scheduled",
  DONE: "Done",
  SELECTED: "Selected",
  REJECTED: "Rejected",
  NOT_INTERESTED: "Not interested",
  JOINING: "Joining",
  DROPPED: "Dropped",
};

/** The three statuses a rejection reason may map a drop to. */
export const REJECTION_VENDOR_STATUSES = ["REJECTED", "NOT_INTERESTED", "DROPPED"] as const satisfies readonly VendorCandidateStatus[];
export type RejectionVendorStatus = (typeof REJECTION_VENDOR_STATUSES)[number];

/**
 * The vendor-visible status of a pipeline stage, or null while there is none (Interested, CV submitted and Screening
 * are the agency's own work). Dropped is Rejected, Not interested or Dropped by the reason the agency gave it; with no
 * reason (an interview result carries none) by the status within Dropped, Rejected or Not interested, else plain
 * Dropped (T-2507). My submissions, its history and the vendor's Lineups all read it. Joined shows as Joining.
 */
export function vendorCandidateStatus(
  stage: Stage,
  reasonStatus: RejectionVendorStatus | null,
  submissionStatus: SubmissionStatus | null,
): VendorCandidateStatus | null {
  switch (stage) {
    case "INTERVIEW_SCHEDULED":
      return "SCHEDULED";
    case "INTERVIEW_COMPLETED":
      return "DONE";
    case "SELECTED":
      return "SELECTED";
    case "JOINED":
      return "JOINING";
    case "DROPPED":
      return reasonStatus ?? (submissionStatus === "REJECTED" || submissionStatus === "NOT_INTERESTED" ? submissionStatus : "DROPPED");
    case "INTERESTED":
    case "CV_SUBMITTED":
    case "SCREENING":
      return null;
  }
}
