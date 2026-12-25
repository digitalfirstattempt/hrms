import { ContactOutcomeBadge } from "@/components/patterns/contact-outcome-badge";
import type { VendorSubmission } from "./queries";
import { vendorCallStatus } from "./submission-timeline";

/** The call status of one candidate as its vendor sees it (T-2528, D-22523): the pill or "Not called", never who called. */
export function SubmissionCallStatus({ submission }: { submission: Pick<VendorSubmission, "stage" | "status" | "callStatus"> }) {
  const call = vendorCallStatus(submission);
  if (call === null) return <span className="text-muted-foreground">—</span>;
  if (call === "NOT_CALLED") return <span className="text-muted-foreground">Not called</span>;
  return <ContactOutcomeBadge outcome={call} />;
}
