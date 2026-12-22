import {
  canManage,
  canSchedule,
  needsStatusApproval,
  REQUIREMENT_FILLED_RULE_LABEL,
  type PaymentTermsSource,
  type PositionOutcome,
  type RequirementFilledRule,
  type RequirementOverrideState,
  type RequirementStatus,
  type Role,
} from "@fa/shared";
import type { components } from "@/lib/api/schema";

type RequirementPaymentTerms = components["schemas"]["RequirementPaymentTermsResponse"];

/**
 * Who may add, edit and archive requirements: the Owner and Managers (D-015). This only hides
 * buttons; the API enforces it.
 */
export function canWriteRequirements(role: Role) {
  return canManage(role);
}

/** Who may assign team leads and recruiters to a requirement: Owner, Managers and TLs (D-015). */
export function canAssignRequirements(role: Role) {
  return canSchedule(role);
}

/** The filled rule in a sentence for the detail sheet (D-162): what it does, whether it may reopen, and whether it set the status now. */
export function filledRuleText(req: { filledRule: RequirementFilledRule; autoReopen: boolean; autoStatus: boolean }): string {
  if (req.filledRule === "OFF") return REQUIREMENT_FILLED_RULE_LABEL.OFF;
  const text = `${REQUIREMENT_FILLED_RULE_LABEL[req.filledRule]}${req.autoReopen ? ", open it again if a joiner leaves" : ""}`;
  return req.autoStatus ? `${text} (set by this rule now)` : text;
}

/**
 * A move to On hold or Closed is a request the Owner approves (T-1734, D-1734), so for anyone else the
 * form sends a request with a reason and leaves the status alone. Only hides; the API refuses a direct edit.
 */
export function statusNeedsRequest(role: Role, current: RequirementStatus, chosen: RequirementStatus) {
  return role !== "BOSS" && chosen !== current && needsStatusApproval(chosen);
}

/** The statuses a form offers: a new requirement cannot start On hold or Closed for a non-Owner (the API says 403). */
export function statusChoices<T extends RequirementStatus>(role: Role, all: readonly T[], isNew: boolean): T[] {
  return all.filter((s) => !(isNew && role !== "BOSS" && needsStatusApproval(s)));
}

/** The detail sheet's "Client name" row (spec R4, T-2374): a confidential client hides its name from vendors and the website. */
export function clientNameText(showClientName: boolean): "Shown" | "Confidential" {
  return showClientName ? "Shown" : "Confidential";
}

/** One person's load as the assign endpoints give it (T-2070, T-2454). */
export type AssigneeLoad = { openJobs: number; capacity: number };

/**
 * The person to suggest: the one with the most room (open jobs as a share of their capacity) who still has some, the first
 * of them on a tie. Reads the people already loaded, so it suggests among the rows shown (T-2070, T-2454). Undefined when
 * everyone is at or past capacity.
 */
export function suggestedAssignee<T extends { id: string } & AssigneeLoad>(people: T[]): T | undefined {
  let best: T | undefined;
  for (const person of people) {
    if (person.openJobs >= person.capacity) continue;
    if (!best || person.openJobs / person.capacity < best.openJobs / best.capacity) best = person;
  }
  return best;
}

/** "3 of 5 open jobs": a person's load in the assign picker. */
export function loadText(load: AssigneeLoad): string {
  return `${load.openJobs} of ${load.capacity} open jobs`;
}

type PositionCounts = Record<PositionOutcome, number>;

/** The list's counts cell in words, for its tooltip (T-2466, D-22466); each number is a `PositionCountLink` (T-2493). */
export function positionCountsLabel(counts: PositionCounts): string {
  return `${counts.aligned} aligned, ${counts.selected} selected, ${counts.rejected} rejected, ${counts.joined} joined`;
}

/**
 * Where a position count opens (T-2493, D-22493): the requirement's page with the candidates of that bucket. Every bucket
 * sends `outcome`, Aligned too, so the page reads the counts' own rule (live submissions only) and its total is the count.
 */
export function positionOutcomeHref(requirementId: string, outcome: PositionOutcome): string {
  return `/requirements/${encodeURIComponent(requirementId)}?outcome=${outcome}`;
}

const daysText = (days: number) => (days === 1 ? "1 day" : `${days} days`);

/**
 * Why the job's own terms are not billed, after the terms themselves ("₹10,000 waiting for approval"); null while they are
 * in force or the job has none (T-2508, D-22508f).
 */
export function heldText(state: RequirementOverrideState | null | undefined): string | null {
  switch (state) {
    case "PENDING":
      return "waiting for approval";
    case "REJECTED":
      return "rejected";
    case "JOB_NOT_APPROVED":
      return "once the job is approved";
    default:
      return null;
  }
}

/** The payment days billing uses, with whose they are when not the job's own: "30 days (client's)", "15 days (default)". */
export function paymentDaysText(terms: { days: number; source: PaymentTermsSource }): string {
  const whose: Record<PaymentTermsSource, string> = { JOB: "", CLIENT: " (client's)", DEFAULT: " (default)" };
  return `${daysText(terms.days)}${whose[terms.source]}`;
}

/** The job's own payment days that billing does not use yet, with why: "60 days waiting for approval"; null when there are none. */
export function heldPaymentDaysText(terms: RequirementPaymentTerms): string | null {
  return terms.heldDays === null ? null : `${daysText(terms.heldDays)} ${heldText(terms.heldBy) ?? ""}`.trim();
}
