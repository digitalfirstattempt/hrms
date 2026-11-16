import { isStaffingFeeModel, type ClientCommercialModel } from "./client-commercial.js";

/**
 * Minimum billing on a payroll staffing client (T-896, F-163, D-372 to D-374): a minimum monthly
 * charge and a headcount commitment. Both apply to the client as a whole, once, never per site.
 * Money is integer paise.
 */
export interface BillingMinimum {
  /** The least the client's service fee for a month may be; null = none. */
  minMonthlyPaise: number | null;
  /** PER_HEAD only: head count billed for at least this many people; null = none. */
  minHeadcount: number | null;
  /**
   * A retainer the client pays apart from the monthly invoice (T-1907, D-1907): the minimum monthly charge is billed
   * less this amount. Absent or null = none. Needs `minMonthlyPaise`.
   */
  retainerPaise?: number | null;
}

export const NO_BILLING_MINIMUM: BillingMinimum = { minMonthlyPaise: null, minHeadcount: null };

/** An exception waives the standing minimum for one month, or replaces the figures it names. */
export const MINIMUM_EXCEPTION_KINDS = ["WAIVED", "OVERRIDE"] as const;
export type MinimumExceptionKind = (typeof MINIMUM_EXCEPTION_KINDS)[number];

export const MINIMUM_EXCEPTION_KIND_LABEL: Record<MinimumExceptionKind, string> = {
  WAIVED: "Waived for the month",
  OVERRIDE: "Different figures for the month",
};

export interface MinimumException extends BillingMinimum {
  kind: MinimumExceptionKind;
}

/** Most paise or heads a minimum may name (keeps every product an exact integer). */
export const MINIMUM_PAISE_MAX = 2_000_000_000;
export const MINIMUM_HEADCOUNT_MAX = 100_000;
export const MINIMUM_REASON_MAX = 300;
const INT32_MAX = 2_147_483_647;

/** The figures that apply to one month: the exception's replace the standing ones, a waiver clears both. */
export function effectiveMinimum(standing: BillingMinimum, exception: MinimumException | null): BillingMinimum {
  if (!exception) return standing;
  if (exception.kind === "WAIVED") return NO_BILLING_MINIMUM;
  return {
    minMonthlyPaise: exception.minMonthlyPaise ?? standing.minMonthlyPaise,
    minHeadcount: exception.minHeadcount ?? standing.minHeadcount,
    ...(standing.retainerPaise ? { retainerPaise: standing.retainerPaise } : {}),
  };
}

/** Why the figures are not allowed for the model, or null. A retainer is already a fixed minimum, so it takes none. */
export function billingMinimumError(model: ClientCommercialModel | null, m: BillingMinimum): string | null {
  const { minMonthlyPaise, minHeadcount } = m;
  if (minMonthlyPaise !== null && (!Number.isInteger(minMonthlyPaise) || minMonthlyPaise < 1 || minMonthlyPaise > MINIMUM_PAISE_MAX)) {
    return "Set the minimum monthly charge above zero.";
  }
  if (minHeadcount !== null && (!Number.isInteger(minHeadcount) || minHeadcount < 1 || minHeadcount > MINIMUM_HEADCOUNT_MAX)) {
    return "Set the committed head count to a whole number above zero.";
  }
  const retainer = m.retainerPaise ?? null;
  if (retainer !== null && (!Number.isInteger(retainer) || retainer < 1 || retainer > MINIMUM_PAISE_MAX)) {
    return "Set the retainer above zero.";
  }
  if (retainer !== null && minMonthlyPaise === null) {
    return "A retainer is netted against the minimum monthly charge. Set the minimum monthly charge too.";
  }
  if (model === null) return null;
  if (minMonthlyPaise !== null && (!isStaffingFeeModel(model) || model === "RETAINER")) {
    return "A minimum monthly charge applies to per head, markup and cost-plus fees. A retainer is already a fixed monthly amount.";
  }
  if (minHeadcount !== null && model !== "PER_HEAD") {
    return "A head count commitment applies to per head fees only.";
  }
  return null;
}

/**
 * Why saved figures are not applied under `model`, as a sentence for a warning, or null when they apply (or there are
 * none). The terms may change after the minimum was saved (D-374), so the API and the sheet say so instead of hiding them.
 */
export function ignoredMinimumNote(model: ClientCommercialModel, m: BillingMinimum): string | null {
  if (m.minMonthlyPaise === null && m.minHeadcount === null) return null;
  const error = billingMinimumError(model, m);
  return error ? `The saved minimum is not applied under this fee model. ${error}` : null;
}

/** Why a quarterly commitment cannot apply under `model`, or null. Same models as the monthly minimum. */
export function quarterlyMinimumError(model: ClientCommercialModel | null): string | null {
  if (model === null) return null;
  if (!isStaffingFeeModel(model) || model === "RETAINER") {
    return "A quarterly commitment applies to per head, markup and cost-plus fees. A retainer is already a fixed monthly amount.";
  }
  return null;
}

/** The last month of a calendar quarter (March, June, September, December): the month a quarterly shortfall is billed. */
export function isQuarterEndMonth(month: string): boolean {
  const m = Number(month.slice(5, 7));
  return m % 3 === 0;
}

/** The first month (`YYYY-MM`) of the calendar quarter that `month` is in. */
export function quarterStartMonth(month: string): string {
  const m = Number(month.slice(5, 7));
  const first = m - ((m - 1) % 3);
  return `${month.slice(0, 4)}-${String(first).padStart(2, "0")}`;
}

/**
 * What a quarterly commitment adds at the quarter end: the commitment less the service fee (with any commitment and
 * monthly top-up) the quarter's invoices billed, less a true-up already billed on another invoice of the month. A surplus
 * in one month offsets a shortfall in another; a quarter that reaches the commitment bills nothing and nothing is refunded.
 */
export function quarterTrueUpPaise(
  commitmentPaise: number,
  billedFeePaise: number,
  alreadyTrueUpPaise: number,
): number {
  return Math.max(0, commitmentPaise - billedFeePaise - alreadyTrueUpPaise);
}

export interface MinimumResult {
  /** The figures that applied (after any exception). */
  minMonthlyPaise: number | null;
  minHeadcount: number | null;
  /** PER_HEAD: people short of the commitment, and what they bill at the rate. */
  commitmentHeads: number;
  commitmentPaise: number;
  /** What the fee, with the commitment and the retainer, fell short of the monthly minimum by. */
  topUpPaise: number;
  /** The retainer netted off the minimum monthly charge (T-1907); 0 when none applied. */
  retainerPaise: number;
}

/**
 * What a month's minimums add on top of `serviceFeePaise`, the service fee over every site (the
 * pass-through of COST_PLUS is not part of it). The commitment is applied first (heads short of it
 * bill at the per-head rate), then the monthly minimum tops up what is still short. Returns null
 * when the sum is not an exact integer.
 */
export function applyBillingMinimum(
  terms: { model: ClientCommercialModel; feePaise: number | null },
  minimum: BillingMinimum,
  headcount: number,
  serviceFeePaise: number,
): MinimumResult | null {
  const heads = terms.model === "PER_HEAD" ? minimum.minHeadcount : null;
  const month = terms.model === "RETAINER" || !isStaffingFeeModel(terms.model) ? null : minimum.minMonthlyPaise;
  const commitmentHeads = heads === null ? 0 : Math.max(0, heads - headcount);
  const commitmentPaise = commitmentHeads * (terms.feePaise ?? 0);
  // A retainer is paid apart from the invoice, so the minimum is billed less it; a retainer above the minimum bills no top-up (D-1907).
  const retainerPaise = month === null ? 0 : (minimum.retainerPaise ?? 0);
  const topUpPaise = month === null ? 0 : Math.max(0, month - retainerPaise - (serviceFeePaise + commitmentPaise));
  // An invoice line is a 32-bit integer of paise, so a total past that cannot be billed.
  if (!Number.isSafeInteger(commitmentPaise) || commitmentPaise > INT32_MAX) return null;
  if (topUpPaise > INT32_MAX) return null;
  return { minMonthlyPaise: month, minHeadcount: heads, commitmentHeads, commitmentPaise, topUpPaise, retainerPaise };
}

/** Steps in the audit log. Prisma enum `BillingMinimumAction`. */
export const MINIMUM_CHANGE_ACTIONS = ["TERMS_SET", "EXCEPTION_ADDED", "EXCEPTION_CANCELLED", "REQUEST_SUBMITTED", "REQUEST_REJECTED", "REQUEST_WITHDRAWN"] as const;
export type MinimumChangeAction = (typeof MINIMUM_CHANGE_ACTIONS)[number];

/** A Manager's request for a month exception (T-1152, D-1126). Prisma enum `BillingMinimumRequestStatus`. */
export const MINIMUM_REQUEST_STATUSES = ["PENDING", "APPROVED", "REJECTED", "WITHDRAWN"] as const;
export type MinimumRequestStatus = (typeof MINIMUM_REQUEST_STATUSES)[number];
export const MINIMUM_REQUEST_STATUS_LABEL: Record<MinimumRequestStatus, string> = {
  PENDING: "Waiting for the Owner",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
};
