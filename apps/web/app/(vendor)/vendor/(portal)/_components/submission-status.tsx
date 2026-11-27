import { VENDOR_CANDIDATE_STATUS_LABEL } from "@fa/shared";
import { StatusBadge } from "@/components/patterns/status-badge";
import { VENDOR_STATUS_TONE } from "./submission-timeline";
import type { VendorSubmission } from "./queries";

/**
 * The read-only status pill of one candidate (T-1903, D-1736): the API's status in its words. Nothing while the agency
 * has not reached one. The steps and their dates are in the timeline sheet (T-2375).
 */
export function SubmissionStatus({ submission }: { submission: Pick<VendorSubmission, "status" | "statusLabel"> }) {
  if (!submission.status) return null;
  return <StatusBadge tone={VENDOR_STATUS_TONE[submission.status]}>{submission.statusLabel ?? VENDOR_CANDIDATE_STATUS_LABEL[submission.status]}</StatusBadge>;
}
