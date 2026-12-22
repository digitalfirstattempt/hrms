import { heldPaymentDaysText, paymentDaysText } from "./format";
import type { Requirement } from "./queries";

/**
 * The payment days an invoice for the job uses, with the job's own days beside them while billing does not use those
 * (T-2508, D-22508f). The key is absent for a role that may not read the terms; then a dash.
 */
export function RequirementPaymentDays({ requirement }: { requirement: Requirement }) {
  const terms = requirement.paymentTerms;
  if (!terms) return <span className="text-muted-foreground">—</span>;
  const held = heldPaymentDaysText(terms);
  return (
    <span className="tabular">
      {paymentDaysText(terms)}
      {held && <span className="block text-xs text-muted-foreground">{held}</span>}
    </span>
  );
}
