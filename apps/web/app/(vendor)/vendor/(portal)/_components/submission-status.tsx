"use client";

import { VENDOR_CANDIDATE_STATUS_LABEL, type VendorCandidateStatus } from "@fa/shared";
import { useState } from "react";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/datetime";
import { useStatusHistory, type VendorSubmission } from "./queries";

const TONE: Record<VendorCandidateStatus, Tone> = {
  SCHEDULED: "info",
  DONE: "info",
  SELECTED: "success",
  JOINING: "success",
  REJECTED: "danger",
  NOT_INTERESTED: "warning",
  DROPPED: "danger",
};

/**
 * The read-only status of one candidate and its history (T-1903, D-1736). The vendor cannot change it or schedule
 * an interview: First Attempt does both. The status and every step are the API's; nothing is worked out here.
 */
export function SubmissionStatus({ submission }: { submission: VendorSubmission }) {
  const [open, setOpen] = useState(false);
  const history = useStatusHistory(submission.id, open);
  if (!submission.status) return null;
  return (
    <div className="grid justify-items-start gap-1">
      <StatusBadge tone={TONE[submission.status]}>{submission.statusLabel ?? VENDOR_CANDIDATE_STATUS_LABEL[submission.status]}</StatusBadge>
      <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {open ? "Hide history" : "Status history"}
      </Button>
      {open && (
        <ul className="grid gap-0.5 text-xs text-muted-foreground" aria-label={`Status history of ${submission.name}`}>
          {history.isPending && <li>Loading…</li>}
          {history.isError && <li>Could not load the history.</li>}
          {history.data?.items.map((step) => (
            <li key={`${step.status}-${step.at}`}>
              <span className="font-medium text-foreground">{step.label}</span> · {formatDateTime(step.at)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
