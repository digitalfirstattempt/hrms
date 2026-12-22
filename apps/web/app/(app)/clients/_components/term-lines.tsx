import { feeBasisPhrase, type ClientFeeCtcBasis } from "@fa/shared";
import { feeTermsText, milestoneText, slabText } from "@/lib/fee-terms";
import { formatPaise } from "@/lib/money";
import type { ClientCommercial } from "./commercial-queries";

type Terms = Pick<ClientCommercial, "model" | "feePaise" | "feeBasisPoints" | "minFeePaise" | "feeBase" | "slabs" | "milestones">;

/**
 * The terms in words, one line per rule, shared by the current terms and a past version. `basis` is what a percentage is
 * taken of; leave it out for terms that do not keep it (a version, a revision), which then say "CTC" only.
 */
export function TermLines({ terms, basis }: { terms: Terms; basis?: ClientFeeCtcBasis | null }) {
  const min = terms.minFeePaise === null ? null : `Minimum ${formatPaise(terms.minFeePaise)}`;
  const fee = terms.model === "SLAB" ? null : feeTermsText(terms, basis === undefined ? "CTC" : feeBasisPhrase(basis));
  return (
    <ul className="grid gap-0.5 text-sm">
      {fee !== null && (
        <li>
          {fee}
          {terms.model === "COST_PLUS" && ", employer cost passed through"}
        </li>
      )}
      {terms.model === "FLAT" && fee === null && <li>No fee agreed yet</li>}
      {terms.model === "SLAB" &&
        terms.slabs.map((s, i) => (
          <li key={i} className="tabular">
            {slabText(s)}
          </li>
        ))}
      {terms.model === "MILESTONE" &&
        terms.milestones.map((m, i) => (
          <li key={i}>
            {milestoneText(m)}
          </li>
        ))}
      {min && <li className="text-muted-foreground">{min}</li>}
    </ul>
  );
}
