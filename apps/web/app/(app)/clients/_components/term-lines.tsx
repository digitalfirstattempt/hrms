import { STAFFING_FEE_BASE_LABEL } from "@fa/shared";
import { basisPointsToPercentInput, formatPaise } from "@/lib/money";
import type { ClientCommercial } from "./commercial-queries";

type Terms = Pick<ClientCommercial, "model" | "feePaise" | "feeBasisPoints" | "minFeePaise" | "feeBase" | "slabs" | "milestones">;

const percent = (bps: number) => `${basisPointsToPercentInput(bps)}%`;

/** The terms in words, one line per rule, shared by the current terms and a past version. */
export function TermLines({ terms }: { terms: Terms }) {
  const min = terms.minFeePaise === null ? null : `Minimum ${formatPaise(terms.minFeePaise)}`;
  return (
    <ul className="grid gap-0.5 text-sm">
      {terms.model === "FLAT" && <li>{terms.feePaise === null ? "No fee agreed yet" : `${formatPaise(terms.feePaise)} per placement`}</li>}
      {terms.model === "PER_HEAD" && terms.feePaise !== null && <li>{formatPaise(terms.feePaise)} per head, per month</li>}
      {terms.model === "RETAINER" && terms.feePaise !== null && <li>{formatPaise(terms.feePaise)} a month, whatever the head count</li>}
      {(terms.model === "MARKUP" || terms.model === "COST_PLUS") && terms.feeBasisPoints !== null && terms.feeBase !== null && (
        <li>
          {percent(terms.feeBasisPoints)} {terms.model === "MARKUP" ? "markup" : "margin"} on {STAFFING_FEE_BASE_LABEL[terms.feeBase].toLowerCase()}
          {terms.model === "COST_PLUS" && ", employer cost passed through"}
        </li>
      )}
      {terms.model === "PERCENT_OF_CTC" && terms.feeBasisPoints !== null && <li>{percent(terms.feeBasisPoints)} of annual CTC</li>}
      {terms.model === "SLAB" &&
        terms.slabs.map((s, i) => (
          <li key={i} className="tabular">
            {s.upToCtcPaise === null ? "Above that" : `Up to ${formatPaise(s.upToCtcPaise)}`}: {s.flatPaise !== null ? formatPaise(s.flatPaise) : `${percent(s.basisPoints ?? 0)} of CTC`}
          </li>
        ))}
      {terms.model === "MILESTONE" && (
        <>
          {terms.feePaise !== null && <li>{formatPaise(terms.feePaise)} in instalments</li>}
          {terms.milestones.map((m, i) => (
            <li key={i}>
              {m.label}: {percent(m.shareBasisPoints)}, {m.afterDays === 0 ? "on joining" : `${m.afterDays} days after joining`}
            </li>
          ))}
        </>
      )}
      {min && <li className="text-muted-foreground">{min}</li>}
    </ul>
  );
}
