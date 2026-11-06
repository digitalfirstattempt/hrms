import { commercialTermsError, type CommercialTerms } from "./client-commercial.js";
import type { Role } from "./roles.js";

/**
 * Contract renewal and scheduled rate escalation (T-908, F-175, D-363 to D-365). Two separate
 * things on a client: an agreement's renewal status (D-364) and a schedule that proposes dated fee
 * revisions ahead of time (D-363). The API's Prisma enums use these lists.
 */

/** Where an agreement's renewal stands. No value yet means nobody has decided. */
export const AGREEMENT_RENEWAL_STATUSES = ["RENEWED", "NOT_RENEWING", "LAPSED"] as const;
export type AgreementRenewalStatus = (typeof AGREEMENT_RENEWAL_STATUSES)[number];

export const AGREEMENT_RENEWAL_STATUS_LABEL: Record<AgreementRenewalStatus, string> = {
  RENEWED: "Renewed",
  NOT_RENEWING: "Not renewing",
  LAPSED: "Lapsed",
};

/** The renewal worklist's filter: agreements still to decide (`OPEN`) or one decided status. */
export const AGREEMENT_RENEWAL_VIEWS = ["OPEN", ...AGREEMENT_RENEWAL_STATUSES] as const;
export type AgreementRenewalView = (typeof AGREEMENT_RENEWAL_VIEWS)[number];

/** Longest note on a renewal decision or an escalation step. */
export const RENEWAL_NOTE_MAX = 1000;

/** PERCENT raises the terms in force by a percentage; FIXED_TERMS proposes new terms as written. */
export const RATE_ESCALATION_KINDS = ["PERCENT", "FIXED_TERMS"] as const;
export type RateEscalationKind = (typeof RATE_ESCALATION_KINDS)[number];

export const RATE_ESCALATION_KIND_LABEL: Record<RateEscalationKind, string> = {
  PERCENT: "Percentage rise",
  FIXED_TERMS: "Fixed new terms",
};

export const RATE_ESCALATION_STATUSES = ["ACTIVE", "ENDED"] as const;
export type RateEscalationStatus = (typeof RATE_ESCALATION_STATUSES)[number];

export const RATE_ESCALATION_ACTIONS = ["CREATED", "PROPOSED", "SKIPPED", "ENDED"] as const;
export type RateEscalationAction = (typeof RATE_ESCALATION_ACTIONS)[number];

export const RATE_ESCALATION_ACTION_LABEL: Record<RateEscalationAction, string> = {
  CREATED: "Scheduled",
  PROPOSED: "Revision proposed",
  SKIPPED: "Skipped",
  ENDED: "Ended",
};

/** Where a schedule stands against its next day: `SCHEDULED` (not yet in the lead window), `DUE` (a revision may be proposed), `OVERDUE` (the day has passed without one). */
export const RATE_ESCALATION_DUE_STATES = ["SCHEDULED", "DUE", "OVERDUE"] as const;
export type RateEscalationDueState = (typeof RATE_ESCALATION_DUE_STATES)[number];

/** The largest rise one occurrence may apply, in basis points (100% = 10,000). */
export const RATE_ESCALATION_MAX_BASIS_POINTS = 10_000;
export const RATE_ESCALATION_MAX_REPEAT_MONTHS = 60;
export const RATE_ESCALATION_MAX_LEAD_DAYS = 365;
export const RATE_ESCALATION_DEFAULT_LEAD_DAYS = 30;

/** Roles that read the renewal worklist and schedules: the clients' read roles. */
export const RENEWAL_READ_ROLES = ["BOSS", "MANAGER", "TL", "ACCOUNTS"] as const satisfies readonly Role[];

/** Roles that renew, mark, schedule and propose: the Owner and a Manager within their clients. Accounts reads (D-365). */
export const RENEWAL_WRITE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canManageRenewals(role: Role): boolean {
  return RENEWAL_WRITE_ROLES.some((r) => r === role);
}

function rise(value: number, basisPoints: number): number {
  return Math.round((value * (10_000 + basisPoints)) / 10_000);
}

/**
 * The terms after a rise of `basisPoints`: every money amount and every rate goes up by that share,
 * rounded to the nearest paise or basis point. CTC thresholds and milestone shares stay. Null stays null.
 */
export function escalateTerms(terms: CommercialTerms, basisPoints: number): CommercialTerms {
  const up = (v: number | null) => (v === null ? null : rise(v, basisPoints));
  return {
    ...terms,
    feePaise: up(terms.feePaise),
    feeBasisPoints: up(terms.feeBasisPoints),
    minFeePaise: up(terms.minFeePaise),
    slabs: terms.slabs.map((s) => ({ ...s, flatPaise: up(s.flatPaise), basisPoints: up(s.basisPoints) })),
  };
}

/** Why a percentage rise cannot apply to `terms`, or null: the result must still be valid terms and must change something. */
export function escalationError(terms: CommercialTerms, basisPoints: number): string | null {
  const next = escalateTerms(terms, basisPoints);
  if (JSON.stringify(next) === JSON.stringify(terms)) return "A rise of this size does not change the current terms.";
  return commercialTermsError(next);
}
