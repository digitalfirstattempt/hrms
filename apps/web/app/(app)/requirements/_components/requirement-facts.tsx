import {
  canSeeRequirementFee,
  canSeeRequirementTerms,
  countsOwnCandidates,
  OWN_CANDIDATES_LABEL,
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
import { cn } from "@/lib/utils";
import { clientNameText, filledRuleText, heldText } from "./format";
import { FeePercentText } from "./fee-percent-text";
import { RequirementPaymentDays } from "./requirement-payment-days";
import { PositionCountLink } from "./position-count-link";
import { yearsRange } from "./jd-fields";
import type { Requirement } from "./queries";
import { RequirementPriorityBadge } from "./requirement-priority-badge";
import { replacementDaysText } from "./requirement-replacement-days";

type Fact = { label: string; value: React.ReactNode };
export type FactSection = { title: string; facts: Fact[] };

/** What the fee line says when the job has no fee of its own: the client's terms apply (T-2448, CH-22). */
export const CLIENT_FEE_TEXT = "Client's fee";

/** The job's own fee whatever its approval: its percent with the CTC basis, else its slabs, with the flat fee after; null when it names none. */
function ownFee(req: Requirement): React.ReactNode | null {
  const percent = req.feePercentBp != null && req.feePercentBp > 0 ? req.feePercentBp : null;
  const amount = req.feePaise ?? null;
  const orElse = amount !== null && <span className="tabular">, else {formatPaise(amount)}</span>;
  if (percent !== null) {
    return (
      <span>
        <FeePercentText feePercentBp={percent} feeCtcBasis={req.feeCtcBasis} clientFeeCtcBasis={req.client.feeCtcBasis} />
        {orElse}
      </span>
    );
  }
  // The job's own slabs price before its flat fee, as on the invoice.
  if (req.feeSlabs && req.feeSlabs.length > 0) return <span>Slabs by annual CTC{orElse}</span>;
  return amount === null ? null : <span className="tabular">{formatPaise(amount)}</span>;
}

/** The fee billing charges the client (its active agreement first), on the job's own basis when that is in force (T-2507). */
function ClientFeeLine({ requirement: req, jobBasis }: { requirement: Requirement; jobBasis: Requirement["feeCtcBasis"] }) {
  if (req.client.billingTerms) {
    return (
      <span>
        {CLIENT_FEE_TEXT}
        <span className="text-muted-foreground"> · {billingFeeText(req.client.billingTerms, jobBasis) ?? "no fee agreed yet"}</span>
      </span>
    );
  }
  // The job's own basis when set, else the client's ("Same as client (monthly CTC)"); a bare "Same as client" adds nothing.
  const basis = jobBasis ? REQUIREMENT_SALARY_BASIS_LABEL[jobBasis] : requirementFeeBasisOptionLabel(req.client.feeCtcBasis);
  return (
    <span>
      {CLIENT_FEE_TEXT}
      {basis !== REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT && <span className="text-muted-foreground"> · {basis}</span>}
    </span>
  );
}

/**
 * The one Fee line (T-2448, CH-22): the fee in force, as billing charges it. The job's own fee only while the API says its
 * terms are in force (`overrideState`, T-2508, D-22508f), else the client's fee with the job's own beside it and why it does
 * not apply ("₹10,000 waiting for approval"). The fee keys are absent for roles that may not see them (D-022), so callers
 * check the role first. The list's Fee column and the pipeline summary use it too, so there is one fee wording.
 */
export function RequirementFeeLine({ requirement: req }: { requirement: Requirement }) {
  const own = ownFee(req);
  const held = heldText(req.overrideState);
  if (held === null) return own ?? <ClientFeeLine requirement={req} jobBasis={req.feeCtcBasis} />;
  return (
    <span>
      <ClientFeeLine requirement={req} jobBasis={null} />
      {(own ?? req.feeCtcBasis) && (
        <span className={cn("block text-xs", req.overrideState === "REJECTED" ? "text-muted-foreground" : "text-warning")}>
          {own ?? "New fee basis"} {held}
        </span>
      )}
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
  // The requirement's terms (T-2477, D-22475): the payment days billing uses (T-2508), and the replacement days, for every role that reads the requirement. The fee above stays with fee roles.
  if (canSeeRequirementTerms(role)) {
    pay.push({ label: "Payment terms", value: req.paymentTerms ? <RequirementPaymentDays requirement={req} /> : null });
  }
  if (canSeeRequirementTerms(role) && req.replacementDays != null) {
    pay.push({ label: "Replacement", value: <span className="tabular">{replacementDaysText(req.replacementDays)}</span> });
  }
  // The counts are in the caller's own scope, the openings are not, so a Team Lead's and a Recruiter's say whose they are
  // (T-2508). An archived job counts no one: its history is on its page.
  const counts: Fact[] =
    req.counts && !req.archivedAt
      ? POSITION_OUTCOMES.map((outcome) => ({
          label: POSITION_OUTCOME_LABEL[outcome],
          value: <PositionCountLink requirementId={req.id} outcome={outcome} count={req.counts?.[outcome] ?? 0} />,
        }))
      : [];
  const ownCounts = countsOwnCandidates(role);
  const sections: FactSection[] = [
    {
      title: "Role",
      facts: [
        { label: "Openings", value: <span className="tabular">{req.joinedCount} joined of {req.openings}</span> },
        // Candidates on this job by outcome (T-2466, D-22466); each count opens them (T-2493, D-22493).
        ...(ownCounts ? [] : counts),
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
    { title: OWN_CANDIDATES_LABEL, facts: ownCounts ? counts : [] },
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
