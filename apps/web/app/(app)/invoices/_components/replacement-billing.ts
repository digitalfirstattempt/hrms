import type { components } from "@/lib/api/schema";

type ReplacementBilling = components["schemas"]["ReplacementBillingResponse"];
type OpenReplacementCase = components["schemas"]["OpenReplacementCaseResponse"];

/** The mark of a candidate who replaces a placement already billed (T-2506, D-22506), on a row or an invoice line. */
export function replacementBilledText({ originalCandidateName, invoiceNumber }: ReplacementBilling): string {
  return `Replacement for ${originalCandidateName}, already billed on ${invoiceNumber}`;
}

/** The warning on a joined candidate whose client has an open replacement case not linked yet (T-2525, D-22523). It blocks nothing. */
export function openReplacementCaseText({ originalCandidateName, moreCount }: OpenReplacementCase): string {
  const who = moreCount > 0 ? `${originalCandidateName} and ${moreCount} more have open replacement cases` : `${originalCandidateName} has an open replacement case`;
  return `${who} at this client. If this candidate is the replacement, link the case in Joinings before billing.`;
}
