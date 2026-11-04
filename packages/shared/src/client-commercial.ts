/**
 * How a client's placement fee is worked out (T-893, F-160, D-267). The API's Prisma enum
 * `ClientCommercialModel` uses this list. `clients.feePaise` stays the flat amount (D-012); the
 * model decides whether it, a share of the candidate's annual CTC, a CTC band or instalments is
 * charged. Money is paise, rates are basis points (10000 = 100%).
 */
export const CLIENT_COMMERCIAL_MODELS = ["FLAT", "PERCENT_OF_CTC", "SLAB", "MILESTONE"] as const;
export type ClientCommercialModel = (typeof CLIENT_COMMERCIAL_MODELS)[number];

export const CLIENT_COMMERCIAL_MODEL_LABEL: Record<ClientCommercialModel, string> = {
  FLAT: "Flat per placement",
  PERCENT_OF_CTC: "Percentage of annual CTC",
  SLAB: "Slab by annual CTC",
  MILESTONE: "Milestone instalments",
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

/**
 * Why the terms are not usable, or null when they are. The API rejects a request with this message;
 * the web form shows it before saving.
 */
export function commercialTermsError(terms: CommercialTerms): string | null {
  const { model, feePaise, feeBasisPoints, minFeePaise, slabs, milestones } = terms;
  // FLAT may stay unset: that is every client before a fee is agreed (D-012).
  if (model === "FLAT" && feePaise !== null && feePaise <= 0) return "Set a fee amount above zero.";
  if (model === "MILESTONE" && (feePaise === null || feePaise <= 0)) return "Set a fee amount above zero.";
  if (model === "PERCENT_OF_CTC") {
    if (feeBasisPoints === null || feeBasisPoints < 1 || feeBasisPoints > BASIS) {
      return "Set a percentage between 0.01% and 100%.";
    }
  }
  if (model === "SLAB") {
    if (slabs.length === 0) return "Add at least one slab.";
    for (const [i, s] of slabs.entries()) {
      const last = i === slabs.length - 1;
      if (last !== (s.upToCtcPaise === null)) {
        return last ? "The last slab has no upper limit." : "Only the last slab has no upper limit.";
      }
      const prev = slabs[i - 1]?.upToCtcPaise;
      if (s.upToCtcPaise !== null && prev != null && s.upToCtcPaise <= prev) {
        return "Slab limits must go up.";
      }
      if ((s.flatPaise === null) === (s.basisPoints === null)) {
        return "Each slab needs a fee amount or a percentage, not both.";
      }
    }
  }
  if (model === "MILESTONE") {
    if (milestones.length === 0) return "Add at least one instalment.";
    if (milestones.reduce((sum, m) => sum + m.shareBasisPoints, 0) !== BASIS) {
      return "Instalment shares must add up to 100%.";
    }
  }
  if (minFeePaise !== null && (model === "FLAT" || model === "MILESTONE")) {
    return "A minimum fee applies to percentage and slab models only.";
  }
  return null;
}
