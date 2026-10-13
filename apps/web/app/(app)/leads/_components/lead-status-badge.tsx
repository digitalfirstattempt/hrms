import { LEAD_STATUS_LABEL } from "@fa/shared";
import { StatusBadge } from "@/components/patterns/status-badge";
import { candidateCode } from "@/lib/codes";
import type { Lead } from "./queries";

/** "Open", or "Candidate · CAND-0012" once converted. */
export function LeadStatusBadge({ lead }: { lead: Lead }) {
  if (!lead.candidate) return <StatusBadge tone="info">{LEAD_STATUS_LABEL.OPEN}</StatusBadge>;
  return (
    <StatusBadge tone="success">
      {LEAD_STATUS_LABEL.CONVERTED}
      <span className="ml-1 font-mono">{candidateCode(lead.candidate.code)}</span>
    </StatusBadge>
  );
}
