import type { components } from "@/lib/api/schema";

type ReplacementBilling = components["schemas"]["ReplacementBillingResponse"];

/** The mark of a candidate who replaces a placement already billed (T-2506, D-22506), on a row or an invoice line. */
export function replacementBilledText({ originalCandidateName, invoiceNumber }: ReplacementBilling): string {
  return `Replacement for ${originalCandidateName}, already billed on ${invoiceNumber}`;
}
