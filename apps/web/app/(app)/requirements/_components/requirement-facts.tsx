import {
  canSeeRequirementFee,
  canSeeRequirementTerms,
  POSITION_OUTCOME_LABEL,
  POSITION_OUTCOMES,
  REQUIREMENT_GENDER_LABEL,
  REQUIREMENT_SALARY_BASIS_LABEL,
  requirementFeeBasisOptionLabel,
  REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT,
  type Role,
} from "@fa/shared";
import { DetailList } from "@/components/patterns/detail-list";
import { billingFeeText } from "@/lib/fee-terms";
import { ageInDays, formatAge, formatDateTime } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { salaryRangeText } from "@/lib/salary";
import { clientNameText, filledRuleText, paymentTermsText } from "./format";
import { FeePercentText } from "./fee-percent-text";
import { PositionCountLink } from "./position-count-link";
import { yearsRange } from "./jd-fields";
import type { Requirement } from "./queries";
import { RequirementPriorityBadge } from "./requirement-priority-badge";
import { replacementDaysText } from "./requirement-replacement-days";

type Fact = { label: string; value: React.ReactNode };
export type FactSection = { title: string; facts: Fact[] };

/** What the fee line says when the job has no fee of its own: the client's terms apply (T-2448, CH-22). */
export const CLIENT_FEE_TEXT = "Client's fee";

/**
 * The one Fee line (T-2448, CH-22): the job's percent with its CTC basis (the percent wins on the invoice, so it comes
 * first, with the flat fee after it when both are set), else its flat amount, else the client's fee with the basis it
 * follows. The fee keys are absent for roles that may not see them (D-022), so callers check the role first. The list's
 * Fee column and the pipeline summary use it too, so there is one fee wording.
 */
export function RequirementFeeLine({ requirement: req }: { requirement: Requirement }) {
  const percent = req.feePercentBp != null && req.feePercentBp > 0 ? req.feePercentBp : null;
  const amount = req.feePaise ?? null;
  if (percent !== null) {
    return (
      <span>
        <FeePercentText feePercentBp={percent} feeCtcBasis={req.feeCtcBasis} clientFeeCtcBasis={req.client.feeCtcBasis} />
        {amount !== null && <span className="tabular">, else {formatPaise(amount)}</span>}
      </span>
    );
  }
  // The job's own slabs price before its flat fee, as on the invoice.
  if (req.feeSlabs && req.feeSlabs.length > 0) {
    return (
      <span>
        Slabs by annual CTC
        {amount !== null && <span className="tabular">, else {formatPaise(amount)}</span>}
      </span>
    );
  }
  if (amount !== null) return <span className="tabular">{formatPaise(amount)}</span>;
  // The fee billing charges the client (its active agreement first), on the job's own basis when set (T-2507).
  if (req.client.billingTerms) {
    return (
      <span>
        {CLIENT_FEE_TEXT}
        <span className="text-muted-foreground"> · {billingFeeText(req.client.billingTerms, req.feeCtcBasis) ?? "no fee agreed yet"}</span>
      </span>
    );
  }
  // The job's own basis when set, else the client's ("Same as client (monthly CTC)"); a bare "Same as client" adds nothing.
  const basis = req.feeCtcBasis ? REQUIREMENT_SALARY_BASIS_LABEL[req.feeCtcBasis] : requirementFeeBasisOptionLabel(req.client.feeCtcBasis);
  return (
    <span>
      {CLIENT_FEE_TEXT}
      {basis !== REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT && <span className="text-muted-foreground"> · {basis}</span>}
    </span>
  );
}

/**
 * The requirement's facts in short titled sections (T-2448, CH-22). A fact with no value is left out, and so is a
 * section left with no facts, so the sheet never shows a column of dashes. "Any" gender is no preference, so it is
 * left out too. The fee row is for fee roles only (D-022); payment terms and replacement days are for every role that
 * reads the requirement (T-2477, D-22475 line 8).
 */
export function requirementFactSections(req: Requirement, role: Role): FactSection[] {
  const pay: Fact[] = [{ label: "Salary", value: salaryRangeText(req) }];
  if (canSeeRequirementFee(role)) {
    pay.push({ label: "Fee", value: <RequirementFeeLine requirement={req} /> });
  }
  // The requirement's terms (T-2477, D-22475): the job's payment days, else the client's credit days (T-2466), and the
  // replacement days, for every role that reads the requirement. The fee above stays with fee roles.
  if (canSeeRequirementTerms(role)) {
    pay.push({ label: "Payment terms", value: paymentTermsText(req) });
  }
  if (canSeeRequirementTerms(role) && req.replacementDays != null) {
    pay.push({ label: "Replacement", value: <span className="tabular">{replacementDaysText(req.replacementDays)}</span> });
  }
  const sections: FactSection[] = [
    {
      title: "Role",
      facts: [
        { label: "Openings", value: <span className="tabular">{req.joinedCount} joined of {req.openings}</span> },
        // Candidates you can see on this job by outcome (T-2466, D-22466); each count opens them (T-2493, D-22493).
        ...(req.counts
          ? POSITION_OUTCOMES.map((outcome) => ({
              label: POSITION_OUTCOME_LABEL[outcome],
              value: <PositionCountLink requirementId={req.id} outcome={outcome} count={req.counts?.[outcome] ?? 0} />,
            }))
          : []),
        { label: "Priority", value: <RequirementPriorityBadge priority={req.priority} /> },
        { label: "Location", value: req.location },
        { label: "Experience", value: yearsRange(req.experienceMinYears, req.experienceMaxYears) },
        { label: "Qualification", value: req.qualification },
        { label: "Age", value: yearsRange(req.ageMin, req.ageMax) },
        { label: "Gender", value: req.gender === "ANY" ? null : REQUIREMENT_GENDER_LABEL[req.gender] },
        { label: "Industry", value: req.industry },
        { label: "When filled", value: filledRuleText(req) },
      ],
    },
    {
      title: "Client",
      facts: [
        { label: "Client", value: req.client.name },
        { label: "Client name", value: clientNameText(req.showClientName) },
      ],
    },
    { title: "Pay and fee", facts: pay },
    {
      title: "Dates",
      facts: [{ label: "Added", value: `${formatDateTime(req.createdAt)} (${formatAge(ageInDays(req.createdAt)).toLowerCase()})` }],
    },
  ];
  return sections
    .map((s) => ({ ...s, facts: s.facts.filter((f) => f.value != null && f.value !== "") }))
    .filter((s) => s.facts.length > 0);
}

/** The requirement's facts as titled sections of label / value rows (T-2448, CH-22). */
export function RequirementFacts({ requirement, role }: { requirement: Requirement; role: Role }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 rounded-lg border p-4">
      {requirementFactSections(requirement, role).map((section) => (
        <DetailList key={section.title} title={section.title} items={section.facts} />
      ))}
    </div>
  );
}
