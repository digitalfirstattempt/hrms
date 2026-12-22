/**
 * How a client's placement fee is worked out (T-893, F-160, D-267). The API's Prisma enum
 * `ClientCommercialModel` uses this list. `clients.feePaise` stays the flat amount (D-012); the
 * model decides whether it, a share of the candidate's annual CTC, a CTC band or instalments is
 * charged. Money is paise, rates are basis points (10000 = 100%).
 */
export const CLIENT_COMMERCIAL_MODELS = [
  "FLAT",
  "PERCENT_OF_CTC",
  "SLAB",
  "MILESTONE",
  "PER_HEAD",
  "RETAINER",
  "MARKUP",
  "COST_PLUS",
] as const;
export type ClientCommercialModel = (typeof CLIENT_COMMERCIAL_MODELS)[number];

/**
 * The payroll staffing models (T-894, F-161, D-306): they price a month of deployed people, not one
 * placement. `quoteFee` never prices them; `staffingFee` does.
 */
export const STAFFING_FEE_MODELS = ["PER_HEAD", "RETAINER", "MARKUP", "COST_PLUS"] as const;
export type StaffingFeeModel = (typeof STAFFING_FEE_MODELS)[number];

export const isStaffingFeeModel = (model: ClientCommercialModel): model is StaffingFeeModel =>
  (STAFFING_FEE_MODELS as readonly string[]).includes(model);

/** What a MARKUP or COST_PLUS percentage is taken of. The API's Prisma enum `StaffingFeeBase` uses this list. */
export const STAFFING_FEE_BASES = ["GROSS_PAY", "EMPLOYER_COST"] as const;
export type StaffingFeeBase = (typeof STAFFING_FEE_BASES)[number];

export const STAFFING_FEE_BASE_LABEL: Record<StaffingFeeBase, string> = {
  GROSS_PAY: "Gross pay",
  EMPLOYER_COST: "Gross pay plus employer contributions",
};

export const CLIENT_COMMERCIAL_MODEL_LABEL: Record<ClientCommercialModel, string> = {
  FLAT: "Flat per placement",
  PERCENT_OF_CTC: "Percentage of CTC",
  SLAB: "Slab by annual CTC",
  MILESTONE: "Milestone instalments",
  PER_HEAD: "Per head, per month",
  RETAINER: "Fixed monthly retainer",
  MARKUP: "Percentage markup",
  COST_PLUS: "Cost plus margin",
};

/** Most bands or instalments one client may have. */
export const CLIENT_COMMERCIAL_RULES_MAX = 20;
export const CLIENT_COMMERCIAL_LABEL_MAX = 60;
/** Longest wait for an instalment, in days after joining (ten years, like `payoutDays`). */
export const CLIENT_COMMERCIAL_DAYS_MAX = 3650;

/**
 * A CTC band. The band whose `upToCtcPaise` is the first one at or above the CTC applies; the last
 * band has `upToCtcPaise` null (no upper limit). Exactly one of `flatPaise` and `basisPoints` is set:
 * the fee is that amount, or that share of the whole CTC.
 */
export interface FeeSlab {
  upToCtcPaise: number | null;
  flatPaise: number | null;
  basisPoints: number | null;
}

/** One instalment of a flat fee: `shareBasisPoints` of it falls due `afterDays` after joining. */
export interface FeeMilestone {
  label: string;
  afterDays: number;
  shareBasisPoints: number;
}

/** The terms the fee is computed from. Fields a model does not use are null (milestones: empty). */
export interface CommercialTerms {
  model: ClientCommercialModel;
  feePaise: number | null;
  feeBasisPoints: number | null;
  minFeePaise: number | null;
  /** MARKUP and COST_PLUS only: what the percentage is taken of. */
  feeBase: StaffingFeeBase | null;
  slabs: FeeSlab[];
  milestones: FeeMilestone[];
}

export interface FeeInstalment {
  label: string;
  afterDays: number;
  amountPaise: number;
}

/** `instalments` is one row due on joining (`afterDays` 0) unless the model is MILESTONE. */
export interface FeeQuote {
  feePaise: number;
  instalments: FeeInstalment[];
}

const BASIS = 10000;

/** Share of an amount, rounded to the nearest paisa. */
function share(paise: number, basisPoints: number): number {
  return Math.round((paise * basisPoints) / BASIS);
}

/**
 * The fee for one placement at `ctcPaise`, or null when the terms cannot price it: no fee agreed,
 * or a CTC above the last band of a SLAB without an open end. The minimum fee lifts a computed
 * percentage (PERCENT_OF_CTC, or a percentage band) but never a flat amount. Milestone instalments
 * add up to the fee exactly: the last one takes the rounding remainder.
 */
export function quoteFee(terms: CommercialTerms, ctcPaise: number): FeeQuote | null {
  if (isStaffingFeeModel(terms.model)) return null;
  const fee = baseFee(terms, ctcPaise);
  if (fee === null) return null;
  if (terms.model !== "MILESTONE") {
    return { feePaise: fee, instalments: [{ label: "On joining", afterDays: 0, amountPaise: fee }] };
  }
  let left = fee;
  const instalments = terms.milestones.map((m, i) => {
    const amountPaise = i === terms.milestones.length - 1 ? left : share(fee, m.shareBasisPoints);
    left -= amountPaise;
    return { label: m.label, afterDays: m.afterDays, amountPaise };
  });
  return { feePaise: fee, instalments };
}

function baseFee(terms: CommercialTerms, ctcPaise: number): number | null {
  const min = terms.minFeePaise ?? 0;
  switch (terms.model) {
    case "PER_HEAD":
    case "RETAINER":
    case "MARKUP":
    case "COST_PLUS":
      return null;
    case "FLAT":
    case "MILESTONE":
      return terms.feePaise;
    case "PERCENT_OF_CTC":
      return terms.feeBasisPoints === null ? null : Math.max(share(ctcPaise, terms.feeBasisPoints), min);
    case "SLAB": {
      const slab = terms.slabs.find((s) => s.upToCtcPaise === null || ctcPaise <= s.upToCtcPaise);
      if (!slab) return null;
      return slab.flatPaise !== null
        ? slab.flatPaise
        : Math.max(share(ctcPaise, slab.basisPoints ?? 0), min);
    }
  }
}

/** The amount a client percentage is taken of when it follows the monthly CTC: the annual CTC over 12, to the nearest paisa (D-2230). */
export function monthlyCtcPaise(annualCtcPaise: number): number {
  return Math.round(annualCtcPaise / 12);
}

/**
 * `quoteFee` on the client's fee basis, so a try-it figure is what the invoice charges (T-2507, D-2230). Only a
 * percentage follows the basis: `amountPaise` is the annual CTC, or the monthly take-home when the basis is TAKE_HOME.
 * Slabs always read the annual CTC.
 */
export function quoteFeeOnBasis(terms: CommercialTerms, basis: "MONTHLY_CTC" | "TAKE_HOME" | null, amountPaise: number): FeeQuote | null {
  const monthly = terms.model === "PERCENT_OF_CTC" && basis === "MONTHLY_CTC";
  return quoteFee(terms, monthly ? monthlyCtcPaise(amountPaise) : amountPaise);
}

/** What one client's deployed people cost for a month, all in paise. */
export interface StaffingCosts {
  /** Gross pay: salary and earnings less unpaid leave. */
  grossPaise: number;
  /** The agency's own statutory share on top of gross pay. */
  employerContributionsPaise: number;
}

export interface StaffingFeeQuote {
  /** The base the percentage was taken of; 0 for PER_HEAD and RETAINER. */
  basePaise: number;
  /** The service fee: head count times the rate, the retainer, the markup or the margin. */
  feePaise: number;
  /** COST_PLUS only: the employer cost passed through at cost; 0 for the others. */
  passThroughPaise: number;
  /** What the client is charged: `feePaise + passThroughPaise`. */
  totalPaise: number;
}

/**
 * The monthly fee for `headcount` deployed people (T-894, F-161, D-306), or null when the terms are
 * not a staffing model or lack their rate or base. PER_HEAD is the rate times head count and
 * RETAINER the rate whatever the head count. MARKUP is a share of the chosen base and leaves the
 * costs to the payroll invoice. COST_PLUS is the same share as the margin and also passes the whole
 * employer cost through. Shares round to the nearest paisa. A head count that is not a whole number
 * of at least zero, a negative cost or a product too large for an exact integer gives null. Minimum billing and effective dates are
 * separate (T-895, T-896).
 */
export function staffingFee(terms: CommercialTerms, headcount: number, costs: StaffingCosts): StaffingFeeQuote | null {
  const { model, feePaise, feeBasisPoints, feeBase } = terms;
  const employerCost = costs.grossPaise + costs.employerContributionsPaise;
  if (!Number.isSafeInteger(headcount) || headcount < 0) return null;
  if (!Number.isSafeInteger(employerCost) || costs.grossPaise < 0 || costs.employerContributionsPaise < 0) return null;
  if (model === "PER_HEAD" || model === "RETAINER") {
    if (feePaise === null) return null;
    const fee = model === "PER_HEAD" ? feePaise * headcount : feePaise;
    if (!Number.isSafeInteger(fee)) return null;
    return { basePaise: 0, feePaise: fee, passThroughPaise: 0, totalPaise: fee };
  }
  if (model !== "MARKUP" && model !== "COST_PLUS") return null;
  if (feeBasisPoints === null || feeBase === null) return null;
  const basePaise = feeBase === "GROSS_PAY" ? costs.grossPaise : employerCost;
  if (!Number.isSafeInteger(basePaise * feeBasisPoints)) return null;
  const fee = share(basePaise, feeBasisPoints);
  const passThroughPaise = model === "COST_PLUS" ? employerCost : 0;
  return { basePaise, feePaise: fee, passThroughPaise, totalPaise: fee + passThroughPaise };
}

/** One stretch of a month priced on one set of terms (T-1017, D-1141): `days` calendar days from `from`. */
export interface StaffingFeePart {
  terms: CommercialTerms;
  days: number;
  /** First day of the stretch, `YYYY-MM-DD`; only used to word the line. */
  from: string;
}

/**
 * The fee for a month that a rate revision splits (T-1017, D-1141). Each part is priced as a whole month on its own
 * terms with `staffingFee`; the month's figure is the day-weighted sum, rounded once, so the parts add up to the month
 * with no paisa lost. One part is the plain `staffingFee`. Null when any part cannot be priced or the days do not fill the month.
 */
export function staffingFeeParts(
  parts: StaffingFeePart[],
  monthDays: number,
  headcount: number,
  costs: StaffingCosts,
): StaffingFeeQuote | null {
  const only = parts[0];
  if (!only) return null;
  if (parts.length === 1) return staffingFee(only.terms, headcount, costs);
  if (parts.reduce((n, p) => n + p.days, 0) !== monthDays) return null;
  let base = 0;
  let fee = 0;
  let pass = 0;
  for (const p of parts) {
    const q = staffingFee(p.terms, headcount, costs);
    if (!q) return null;
    base += q.basePaise * p.days;
    fee += q.feePaise * p.days;
    pass += q.passThroughPaise * p.days;
    if (!Number.isSafeInteger(base) || !Number.isSafeInteger(fee) || !Number.isSafeInteger(pass)) return null;
  }
  const feePaise = Math.round(fee / monthDays);
  const passThroughPaise = Math.round(pass / monthDays);
  return { basePaise: Math.round(base / monthDays), feePaise, passThroughPaise, totalPaise: feePaise + passThroughPaise };
}

/** A problem with the terms and the property it belongs to, so a form shows it by that field (T-1120). */
export interface CommercialTermsFieldError {
  field: "feePaise" | "feeBasisPoints" | "feeBase" | "minFeePaise" | "slabs" | "milestones";
  message: string;
}

/** Why the terms are not usable and which property it is about, or null when they are. */
export function commercialTermsFieldError(terms: CommercialTerms): CommercialTermsFieldError | null {
  const { model, feePaise, feeBasisPoints, minFeePaise, feeBase, slabs, milestones } = terms;
  // FLAT may stay unset: that is every client before a fee is agreed (D-012).
  if (model === "FLAT" && feePaise !== null && feePaise <= 0) return { field: "feePaise", message: "Set a fee amount above zero." };
  if (model === "MILESTONE" && (feePaise === null || feePaise <= 0)) return { field: "feePaise", message: "Set a fee amount above zero." };
  if ((model === "PER_HEAD" || model === "RETAINER") && (feePaise === null || feePaise <= 0)) {
    return { field: "feePaise", message: model === "PER_HEAD" ? "Set the monthly fee per head above zero." : "Set the monthly retainer above zero." };
  }
  if (model === "MARKUP" || model === "COST_PLUS") {
    if (feeBasisPoints === null || feeBasisPoints < 1 || feeBasisPoints > BASIS) {
      return { field: "feeBasisPoints", message: "Set a percentage between 0.01% and 100%." };
    }
    if (feeBase === null) return { field: "feeBase", message: "Choose what the percentage is taken of." };
  }
  if (feeBase !== null && model !== "MARKUP" && model !== "COST_PLUS") {
    return { field: "feeBase", message: "A calculation base applies to markup and cost-plus only." };
  }
  if (model === "PERCENT_OF_CTC") {
    if (feeBasisPoints === null || feeBasisPoints < 1 || feeBasisPoints > BASIS) {
      return { field: "feeBasisPoints", message: "Set a percentage between 0.01% and 100%." };
    }
  }
  if (model === "SLAB") {
    if (slabs.length === 0) return { field: "slabs", message: "Add at least one slab." };
    for (const [i, s] of slabs.entries()) {
      const last = i === slabs.length - 1;
      if (last !== (s.upToCtcPaise === null)) {
        return { field: "slabs", message: last ? "The last slab has no upper limit." : "Only the last slab has no upper limit." };
      }
      const prev = slabs[i - 1]?.upToCtcPaise;
      if (s.upToCtcPaise !== null && prev != null && s.upToCtcPaise <= prev) {
        return { field: "slabs", message: "Slab limits must go up." };
      }
      // `== null` also catches a left-out field, so a slab with only a percentage is not read as having both (T-2410).
      const hasFlat = s.flatPaise != null;
      const hasPercent = s.basisPoints != null;
      if (!hasFlat && !hasPercent) return { field: "slabs", message: "Each slab needs a fee amount or a percentage." };
      if (hasFlat && hasPercent) return { field: "slabs", message: "A slab takes a fee amount or a percentage, not both." };
    }
  }
  if (model === "MILESTONE") {
    if (milestones.length === 0) return { field: "milestones", message: "Add at least one instalment." };
    if (milestones.reduce((sum, m) => sum + m.shareBasisPoints, 0) !== BASIS) {
      return { field: "milestones", message: "Instalment shares must add up to 100%." };
    }
  }
  if (minFeePaise !== null && model !== "PERCENT_OF_CTC" && model !== "SLAB") {
    return { field: "minFeePaise", message: "A minimum fee applies to percentage and slab models only." };
  }
  return null;
}

/**
 * Why the terms are not usable, or null when they are. The API rejects a request with this message;
 * the web form shows it before saving.
 */
export function commercialTermsError(terms: CommercialTerms): string | null {
  return commercialTermsFieldError(terms)?.message ?? null;
}
