import { billingFeeText, type BillingTerms } from "@/lib/fee-terms";

/** The fee billing charges a client, with the agreement it comes from (T-2507). `terms` is null for a role that may not see fees. */
export function ClientFee({ terms }: { terms: BillingTerms | null }) {
  const fee = terms && billingFeeText(terms);
  if (!terms || fee === null) return <span className="text-muted-foreground">—</span>;
  return (
    <>
      <span className="tabular font-medium">{fee}</span>
      {terms.agreement && <span className="block text-xs text-muted-foreground">Agreement: {terms.agreement.title}</span>}
    </>
  );
}
