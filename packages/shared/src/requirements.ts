import { feeBasisPhrase, type ClientFeeCtcBasis } from "./clients.js";
import type { Role } from "./roles.js";

/** Requirement (job opening) status. The API's Prisma enum `RequirementStatus` uses this list. */
export const REQUIREMENT_STATUSES = ["OPEN", "ON_HOLD", "CLOSED"] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];

export const REQUIREMENT_STATUS_LABEL: Record<RequirementStatus, string> = {
  OPEN: "Open",
  ON_HOLD: "On hold",
  CLOSED: "Closed",
};

/**
 * What a vacancy (one opening of a requirement) is in the inventory (T-838, D-195): filled by a candidate who Joined,
 * or still unfilled and then open, on hold or cancelled by the requirement's status (closed with the opening unfilled).
 */
export const VACANCY_STATES = ["OPEN", "FILLED", "ON_HOLD", "CANCELLED"] as const;
export type VacancyState = (typeof VACANCY_STATES)[number];

export const VACANCY_STATE_LABEL: Record<VacancyState, string> = {
  OPEN: "Open",
  FILLED: "Filled",
  ON_HOLD: "On hold",
  CANCELLED: "Cancelled",
};

/** The vacancy state of a requirement's unfilled openings, from its status (D-195). */
export const UNFILLED_VACANCY_STATE: Record<RequirementStatus, Exclude<VacancyState, "FILLED">> = {
  OPEN: "OPEN",
  ON_HOLD: "ON_HOLD",
  CLOSED: "CANCELLED",
};

/**
 * What a requirement does when its openings are filled, that is when as many candidates have Joined as it has
 * openings (T-887, D-162). The API's Prisma enum `RequirementFilledRule` uses this list.
 */
export const REQUIREMENT_FILLED_RULES = ["OFF", "HOLD", "CLOSE"] as const;
export type RequirementFilledRule = (typeof REQUIREMENT_FILLED_RULES)[number];

export const REQUIREMENT_FILLED_RULE_LABEL: Record<RequirementFilledRule, string> = {
  OFF: "Leave it as it is",
  HOLD: "Put it on hold",
  CLOSE: "Close it",
};

/**
 * Where a requirement stands in the approval before release (T-837, F-104, D-234). Only an `APPROVED` requirement
 * can be published to every vendor or take a submission. The API's Prisma enum `RequirementApprovalStatus` uses this list.
 */
export const REQUIREMENT_APPROVAL_STATUSES = ["NOT_SUBMITTED", "PENDING", "APPROVED", "REJECTED"] as const;
export type RequirementApprovalStatus = (typeof REQUIREMENT_APPROVAL_STATUSES)[number];

export const REQUIREMENT_APPROVAL_LABEL: Record<RequirementApprovalStatus, string> = {
  NOT_SUBMITTED: "Not submitted",
  PENDING: "Waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

/** Who may approve or reject a requirement (D-235); the API narrows it to the client's Manager and to someone other than the submitter. */
export const REQUIREMENT_APPROVE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canApproveRequirement(role: Role): boolean {
  return REQUIREMENT_APPROVE_ROLES.some((r) => r === role);
}

/**
 * A Manager asks to put a requirement On hold or Close it; the Owner decides before the status moves (T-1734, D-1734,
 * Excel FLOW-017). The API's Prisma enum `RequirementStatusRequestStatus` uses this list.
 */
export const REQUIREMENT_STATUS_REQUEST_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type RequirementStatusRequestStatus = (typeof REQUIREMENT_STATUS_REQUEST_STATUSES)[number];

export const REQUIREMENT_STATUS_REQUEST_LABEL: Record<RequirementStatusRequestStatus, string> = {
  PENDING: "Waiting for the Owner",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

/** The statuses that need the Owner's approval when anyone else asks for them. Reopening needs none. */
export const REQUIREMENT_STATUSES_NEEDING_APPROVAL = ["ON_HOLD", "CLOSED"] as const satisfies readonly RequirementStatus[];
export type RequirementStatusNeedingApproval = (typeof REQUIREMENT_STATUSES_NEEDING_APPROVAL)[number];

export function needsStatusApproval(status: RequirementStatus): status is RequirementStatusNeedingApproval {
  return REQUIREMENT_STATUSES_NEEDING_APPROVAL.some((s) => s === status);
}

/** How urgent a requirement is (T-206). The API's Prisma enum `RequirementPriority` uses this list. */
export const REQUIREMENT_PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type RequirementPriority = (typeof REQUIREMENT_PRIORITIES)[number];

export const REQUIREMENT_PRIORITY_LABEL: Record<RequirementPriority, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
};

/** Gender a requirement asks for (T-1643). ANY = no preference. The API's Prisma enum `RequirementGender` uses this list. */
export const REQUIREMENT_GENDERS = ["ANY", "MALE", "FEMALE"] as const;
export type RequirementGender = (typeof REQUIREMENT_GENDERS)[number];

export const REQUIREMENT_GENDER_LABEL: Record<RequirementGender, string> = {
  ANY: "Any",
  MALE: "Male",
  FEMALE: "Female",
};

/**
 * What a requirement's salary range means (T-2054, FLOW-012: "salary ranges (monthly/annual CTC, take-home)").
 * The API's Prisma enum `RequirementSalaryBasis` uses this list. Defaults to monthly CTC, what the range meant before.
 */
export const REQUIREMENT_SALARY_BASES = ["MONTHLY_CTC", "ANNUAL_CTC", "MONTHLY_TAKE_HOME"] as const;
export type RequirementSalaryBasis = (typeof REQUIREMENT_SALARY_BASES)[number];

export const REQUIREMENT_SALARY_BASIS_LABEL: Record<RequirementSalaryBasis, string> = {
  MONTHLY_CTC: "Monthly CTC",
  ANNUAL_CTC: "Annual CTC",
  MONTHLY_TAKE_HOME: "Monthly take-home",
};

/**
 * What a job's percent fee is a share of, in a sentence ("monthly take-home"): the job's own basis when set, else the
 * client's fee basis (`feeBasisPhrase`, null = annual CTC). The one resolution the fee row and the fee terms share (T-2323).
 */
export function requirementFeeBasisPhrase(
  override: RequirementSalaryBasis | null | undefined,
  clientBasis: ClientFeeCtcBasis | null | undefined,
): string {
  if (override === "MONTHLY_CTC") return "monthly CTC";
  if (override === "ANNUAL_CTC") return "annual CTC";
  if (override === "MONTHLY_TAKE_HOME") return "monthly take-home";
  return feeBasisPhrase(clientBasis);
}

/** The one label and hints of `requirements.feePaise` on the requirement form (T-2437, CH-25). Empty = the client's fee applies. */
export const REQUIREMENT_FEE_FIELD = {
  label: "Fee (₹)",
  hint: "Leave empty to use the client's fee.",
  note: "A non-Owner edit needs Owner approval. With no fee on the job or the client, invoicing is refused.",
} as const;

/** The job's fee basis choice that follows the client (`feeCtcBasis` null), before the client's own basis is added (T-2437). */
export const REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT = "Same as client";

/**
 * The label of the "follow the client" fee basis choice: "Same as client (monthly CTC)", built from the client's fee
 * basis (`feeBasisPhrase`, so no basis name is typed here). A client with no basis, or one the caller may not read
 * (null or undefined), gives the plain "Same as client" (T-2437, CH-25).
 */
export function requirementFeeBasisOptionLabel(clientBasis: ClientFeeCtcBasis | null | undefined): string {
  return clientBasis ? `${REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT} (${feeBasisPhrase(clientBasis)})` : REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT;
}

/**
 * What an assignment-trail row records (T-208, D-062). The API's Prisma enum
 * `RequirementAssignmentAction` uses this list.
 */
export const REQUIREMENT_ASSIGNMENT_ACTIONS = ["ASSIGNED", "REMOVED"] as const;
export type RequirementAssignmentAction = (typeof REQUIREMENT_ASSIGNMENT_ACTIONS)[number];

export const REQUIREMENT_ASSIGNMENT_ACTION_LABEL: Record<RequirementAssignmentAction, string> = {
  ASSIGNED: "Assigned",
  REMOVED: "Removed",
};

/** Where a temporary cover stands (T-1644). The API's Prisma enum `RequirementCoverStatus` uses this list. */
export const REQUIREMENT_COVER_STATUSES = ["PENDING", "ACTIVE", "ENDED", "CANCELLED"] as const;
export type RequirementCoverStatus = (typeof REQUIREMENT_COVER_STATUSES)[number];

export const REQUIREMENT_COVER_STATUS_LABEL: Record<RequirementCoverStatus, string> = {
  PENDING: "Starts later",
  ACTIVE: "Covering now",
  ENDED: "Ended",
  CANCELLED: "Cancelled",
};

/**
 * Roles that see a requirement's own fee, `feePaise`, and its JD commercials (T-206, D-022; T-1730,
 * Excel FLOW-016: client revenue is for Manager and finance only). The API leaves the keys out of
 * every requirement response for any other role (Team Lead, Recruiter). Who may set it follows the
 * requirement write routes (Owner, Manager). Accounts read it only on a route their permission opens.
 */
export const REQUIREMENT_FEE_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

export function canSeeRequirementFee(role: Role): boolean {
  return REQUIREMENT_FEE_ROLES.some((r) => r === role);
}

/**
 * JD replacement days override (T-1746, D-2360, Excel FLOW-043). Owner and Manager set `replacementDays` directly; a
 * Team Lead asks, and the client's Manager or the Owner approves. So a Team Lead also reads the days (not a fee).
 */
export const REPLACEMENT_DAYS_ASK_ROLES = ["TL"] as const satisfies readonly Role[];

export function canAskReplacementDays(role: Role): boolean {
  return REPLACEMENT_DAYS_ASK_ROLES.some((r) => r === role);
}

export function canSeeReplacementDays(role: Role): boolean {
  return canSeeRequirementFee(role) || canAskReplacementDays(role);
}

/**
 * Roles that read a requirement's terms: its payment days (`paymentTermsDays`, else the client's `creditDays`) and its
 * replacement days (T-2477, D-22475 line 8). Every staff role that can read the requirement sees them, so a Team Lead
 * or Recruiter can tell a candidate's partner the terms. The fee stays with `REQUIREMENT_FEE_ROLES`, and so do writes.
 * Joining responses and replacement days requests still follow `canSeeReplacementDays`.
 */
export const REQUIREMENT_TERMS_ROLES = ["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const satisfies readonly Role[];

export function canSeeRequirementTerms(role: Role): boolean {
  return REQUIREMENT_TERMS_ROLES.some((r) => r === role);
}

/** Who decides a Team Lead's replacement days request;the API narrows a Manager to the client's Manager. */
export const REPLACEMENT_DAYS_DECIDE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canDecideReplacementDays(role: Role): boolean {
  return REPLACEMENT_DAYS_DECIDE_ROLES.some((r) => r === role);
}

export const REPLACEMENT_DAYS_REQUEST_LABEL: Record<RequirementStatusRequestStatus, string> = {
  PENDING: "Waiting for the Manager",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Withdrawn",
};

/**
 * Where a JD's commercial override stands (T-2151, D-2451, Excel FLOW-013): the JD's fee, percent, fee basis, salary
 * slabs and payment terms. An Owner's edit is approved at once; anyone else's waits for the Owner or the client's
 * Manager (never the person who made it, unless the Owner). Invoices and the rate copied at Joined use the override only
 * while it is `APPROVED`; otherwise the client's terms apply. The API's Prisma enum `RequirementCommercialStatus` uses
 * this list.
 */
export const REQUIREMENT_COMMERCIAL_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type RequirementCommercialStatus = (typeof REQUIREMENT_COMMERCIAL_STATUSES)[number];

export const REQUIREMENT_COMMERCIAL_LABEL: Record<RequirementCommercialStatus, string> = {
  PENDING: "Fee override waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Fee override rejected",
};

/**
 * Where a job's own fee terms stand for billing (T-2508, D-22508f). Only `IN_FORCE` prices anything; in every other state
 * the client's terms apply. `JOB_NOT_APPROVED`: the terms are approved, the job itself is not released yet.
 */
export const REQUIREMENT_OVERRIDE_STATES = ["NONE", "IN_FORCE", "PENDING", "REJECTED", "JOB_NOT_APPROVED"] as const;
export type RequirementOverrideState = (typeof REQUIREMENT_OVERRIDE_STATES)[number];

export const REQUIREMENT_OVERRIDE_STATE_LABEL: Record<RequirementOverrideState, string> = {
  NONE: "Uses the client's terms",
  IN_FORCE: "Approved",
  PENDING: "Fee override waiting for approval",
  REJECTED: "Fee override rejected",
  JOB_NOT_APPROVED: "Job not approved yet",
};

/** Whose payment days an invoice falls due by: the job's approved ones, else the client's, else the agency default (T-2508). */
export const PAYMENT_TERMS_SOURCES = ["JOB", "CLIENT", "DEFAULT"] as const;
export type PaymentTermsSource = (typeof PAYMENT_TERMS_SOURCES)[number];

/** Who may approve or reject a JD's fee override (D-2451); the API narrows a Manager to the client's Manager and to someone other than the proposer. */
export const REQUIREMENT_COMMERCIAL_DECIDE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canDecideRequirementCommercial(role: Role): boolean {
  return REQUIREMENT_COMMERCIAL_DECIDE_ROLES.some((r) => r === role);
}

/** Longest payment terms a JD may set, in days after the invoice date: the bound of a client's credit days (T-833). */
export const REQUIREMENT_PAYMENT_TERMS_MAX_DAYS = 180;

/** Roles that assign a requirement and read who was put on it (T-1730: was tied to the fee roles). */
export const REQUIREMENT_ASSIGN_ROLES = ["BOSS", "MANAGER", "TL"] as const satisfies readonly Role[];

/** Roles that read a requirement's field change history (`GET :id/changes`); it carries fee values, so a Team Lead does not (T-1730). */
export const REQUIREMENT_HISTORY_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canSeeRequirementHistory(role: Role): boolean {
  return REQUIREMENT_HISTORY_ROLES.some((r) => r === role);
}

/**
 * Roles that see the invoice billing a candidate on a requirement's pipeline (T-794): the invoice
 * readers who also have submissions in scope. The API leaves `billing` out of the pipeline for any
 * other role. Accounts read invoices but have no submissions (`submissionScope`).
 */
export const REQUIREMENT_BILLING_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canSeeRequirementBilling(role: Role): boolean {
  return REQUIREMENT_BILLING_ROLES.some((r) => r === role);
}

/**
 * How one recruiter or vendor is paid on one requirement (T-1733, Excel FLOW-014, FLOW-015): a flat amount per joining, a
 * closure-count slab (from N joinings in a month every joining pays that tier's amount) or a percent of the client revenue
 * received. The API's Prisma enum `PayoutTermKind` uses this list.
 */
export const PAYOUT_TERM_KINDS = ["FLAT_PER_JOINING", "CLOSURE_SLAB", "PERCENT_OF_REVENUE"] as const;
export type PayoutTermKind = (typeof PAYOUT_TERM_KINDS)[number];

export const PAYOUT_TERM_KIND_LABEL: Record<PayoutTermKind, string> = {
  FLAT_PER_JOINING: "Flat per joining",
  CLOSURE_SLAB: "Closure-count slab",
  PERCENT_OF_REVENUE: "Percent of revenue received",
};

export const MAX_PAYOUT_SLABS = 10;
const MAX_PAYOUT_PAISE = 2 ** 31 - 1;
const MAX_PAYOUT_BASIS_POINTS = 10_000;

export type PayoutSlabTier = { fromJoinings: number; amountPaise: number };
export type PayoutTermValues = {
  kind: PayoutTermKind;
  amountPaise: number | null;
  basisPoints: number | null;
  slabs: readonly PayoutSlabTier[] | null;
};

function isPositiveInt(n: unknown, max: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n <= max;
}

/** The largest payout amount in words (`MAX_PAYOUT_PAISE`, the Int column's limit). */
const MAX_PAYOUT_TEXT = "₹2,14,74,836.47";
export const PAYOUT_AMOUNT_TOO_LARGE = `An amount per joining can be at most ${MAX_PAYOUT_TEXT}.`;

function isOverMaxAmount(n: unknown): boolean {
  return typeof n === "number" && Number.isInteger(n) && n > MAX_PAYOUT_PAISE;
}

/** The one rule for a payout term: only the field of its kind is set. `null` = fine, else a sentence. */
export function payoutTermError(t: PayoutTermValues): string | null {
  const slabs = t.slabs ?? [];
  if (t.kind === "FLAT_PER_JOINING") {
    if (isOverMaxAmount(t.amountPaise)) return PAYOUT_AMOUNT_TOO_LARGE;
    if (!isPositiveInt(t.amountPaise, MAX_PAYOUT_PAISE)) return "Enter the amount per joining.";
    if (t.basisPoints !== null || slabs.length > 0) return "A flat payout takes only an amount.";
    return null;
  }
  if (t.kind === "PERCENT_OF_REVENUE") {
    if (!isPositiveInt(t.basisPoints, MAX_PAYOUT_BASIS_POINTS)) return "Enter a percent between 0.01 and 100.";
    if (t.amountPaise !== null || slabs.length > 0) return "A percent payout takes only a percent.";
    return null;
  }
  if (t.amountPaise !== null || t.basisPoints !== null) return "A slab payout takes only slab tiers.";
  if (slabs.length === 0) return "Add at least one slab tier.";
  if (slabs.length > MAX_PAYOUT_SLABS) return `A slab can have at most ${MAX_PAYOUT_SLABS} tiers.`;
  const seen = new Set<number>();
  for (const s of slabs) {
    if (isOverMaxAmount(s.amountPaise)) return PAYOUT_AMOUNT_TOO_LARGE;
    if (!isPositiveInt(s.fromJoinings, 10_000) || !isPositiveInt(s.amountPaise, MAX_PAYOUT_PAISE)) {
      return "Each slab tier needs a joining count and an amount above zero.";
    }
    if (seen.has(s.fromJoinings)) return "Two slab tiers start at the same joining count.";
    seen.add(s.fromJoinings);
  }
  return null;
}

/** What a term pays for one stretch of work. */
export type PayoutBasis = {
  /** Joinings in the period (a month for a slab). */
  joinings: number;
  /** Client revenue actually received for those joinings, in paise. Only a percent term reads it. */
  revenueReceivedPaise: number;
};

/**
 * The amount in paise a term pays for `basis`, whole paise rounded down; 0 for an invalid term or an empty
 * period. Flat: amount per joining. Slab: the highest tier whose `fromJoinings` is reached pays its amount for
 * every joining (below the first tier pays 0). Percent: basis points of revenue received, never of the invoiced
 * amount, so nothing is owed before the client pays.
 */
export function payoutAmountPaise(t: PayoutTermValues, basis: PayoutBasis): number {
  if (payoutTermError(t) !== null) return 0;
  const joinings = Math.max(0, Math.floor(basis.joinings));
  if (t.kind === "FLAT_PER_JOINING") return (t.amountPaise ?? 0) * joinings;
  if (t.kind === "PERCENT_OF_REVENUE") {
    const revenue = Math.max(0, Math.floor(basis.revenueReceivedPaise));
    return Math.floor((revenue * (t.basisPoints ?? 0)) / 10_000);
  }
  let rate = 0;
  let from = 0;
  for (const s of t.slabs ?? []) {
    if (joinings >= s.fromJoinings && s.fromJoinings >= from) {
      from = s.fromJoinings;
      rate = s.amountPaise;
    }
  }
  return rate * joinings;
}

/** What one joining at most pays against the client's fee for it (T-2431, CH-04), whole paise. */
export type PayoutMargin = {
  /** The most the term pays for one joining. */
  maxPayoutPaise: number;
  /** The client fee minus `maxPayoutPaise`; below zero when the payout can exceed the fee. */
  marginPaise: number;
  /** True when the payout can exceed the client fee (`marginPaise` below zero). */
  negativeMargin: boolean;
};

/**
 * Compares a payout term with the client fee for one joining (T-2431, CH-04), integer paise, no floats; null for an
 * invalid term or a fee that is not whole paise at zero or more. Flat pays its amount. A slab is read at its richest
 * tier (each tier through `payoutAmountPaise` at the tier's count of joinings, divided back to one joining). A percent
 * pays its share of one joining's fee, so it never passes the fee (`PERCENT_OF_REVENUE` is capped at 100%).
 */
export function payoutMarginPaise(t: PayoutTermValues, clientFeePaise: number): PayoutMargin | null {
  if (payoutTermError(t) !== null) return null;
  if (!Number.isInteger(clientFeePaise) || clientFeePaise < 0) return null;
  let maxPayoutPaise = 0;
  if (t.kind === "PERCENT_OF_REVENUE") {
    maxPayoutPaise = payoutAmountPaise(t, { joinings: 1, revenueReceivedPaise: clientFeePaise });
  } else {
    const tiers = t.kind === "FLAT_PER_JOINING" ? [{ fromJoinings: 1 }] : (t.slabs ?? []);
    for (const tier of tiers) {
      const perJoining = Math.floor(
        payoutAmountPaise(t, { joinings: tier.fromJoinings, revenueReceivedPaise: 0 }) / tier.fromJoinings,
      );
      maxPayoutPaise = Math.max(maxPayoutPaise, perJoining);
    }
  }
  const marginPaise = clientFeePaise - maxPayoutPaise;
  return { maxPayoutPaise, marginPaise, negativeMargin: marginPaise < 0 };
}

/**
 * What vendors and the public job page show when staff keep the client confidential (`showClientName` false; spec R4,
 * T-2374). Title case, as the spec writes it (T-2375, D-22375): it stands where a client's name would.
 */
export const CONFIDENTIAL_CLIENT_LABEL = "Confidential Client";

/** The client name an outside reader sees: the name when staff chose to show it, else "Confidential Client". */
export function clientDisplayName(clientName: string | null | undefined): string {
  return clientName?.trim() ? clientName : CONFIDENTIAL_CLIENT_LABEL;
}

/**
 * The candidate buckets counted on each position (T-2466, T-2482) and opened from a count (T-2493, D-22493): every live
 * submission is aligned; joined, rejected and selected follow the API's `positionOutcome` rule.
 */
export const POSITION_OUTCOMES = ["aligned", "selected", "rejected", "joined"] as const;
export type PositionOutcome = (typeof POSITION_OUTCOMES)[number];

/** Whether a role's position counts are only the candidates it may see, not everyone on the job (T-2508, D-22508f). */
export function countsOwnCandidates(role: Role): boolean {
  return role === "TL" || role === "RECRUITER";
}

/** What such counts are called next to a job-wide number ("4 joined of 20"). */
export const OWN_CANDIDATES_LABEL = "Your candidates";

export const POSITION_OUTCOME_LABEL: Record<PositionOutcome, string> = {
  aligned: "Aligned",
  selected: "Selected",
  rejected: "Rejected",
  joined: "Joined",
};
