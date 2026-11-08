/**
 * Overtime, incentives and reimbursements billed to a payroll staffing client (T-906, F-173, D-387 to D-389). Each is one
 * recorded amount for one client and work month, approved by the client, then billed on that month's staffing invoice either
 * at cost (pass-through) or at cost plus a markup in basis points. The treatment is chosen when the amount is recorded and
 * is copied onto the invoice line, so a raised invoice never changes. Money is integer paise.
 */
export const STAFFING_EXTRA_KINDS = ["OVERTIME", "INCENTIVE", "REIMBURSEMENT"] as const;
export type StaffingExtraKind = (typeof STAFFING_EXTRA_KINDS)[number];

export const STAFFING_EXTRA_KIND_LABEL: Record<StaffingExtraKind, string> = {
  OVERTIME: "Overtime",
  INCENTIVE: "Incentive",
  REIMBURSEMENT: "Reimbursement",
};

export const STAFFING_EXTRA_TREATMENTS = ["PASS_THROUGH", "MARKUP"] as const;
export type StaffingExtraTreatment = (typeof STAFFING_EXTRA_TREATMENTS)[number];

export const STAFFING_EXTRA_TREATMENT_LABEL: Record<StaffingExtraTreatment, string> = {
  PASS_THROUGH: "At cost",
  MARKUP: "Cost plus markup",
};

/** What the form starts with for a kind: overtime carries the client's markup, the other two pass through. */
export const STAFFING_EXTRA_DEFAULT_TREATMENT: Record<StaffingExtraKind, StaffingExtraTreatment> = {
  OVERTIME: "MARKUP",
  INCENTIVE: "PASS_THROUGH",
  REIMBURSEMENT: "PASS_THROUGH",
};

export const STAFFING_EXTRA_STATUSES = ["PENDING", "CLIENT_APPROVED", "CANCELLED"] as const;
export type StaffingExtraStatus = (typeof STAFFING_EXTRA_STATUSES)[number];

export const STAFFING_EXTRA_STATUS_LABEL: Record<StaffingExtraStatus, string> = {
  PENDING: "Waiting for the client",
  CLIENT_APPROVED: "Client approved",
  CANCELLED: "Cancelled",
};

/** Steps in the audit log. Prisma enum `StaffingExtraAction`. */
export const STAFFING_EXTRA_ACTIONS = ["RECORDED", "CLIENT_APPROVED", "CANCELLED", "BILLED", "RELEASED"] as const;
export type StaffingExtraAction = (typeof STAFFING_EXTRA_ACTIONS)[number];

/** Limits: an amount is a 32-bit paise integer with room for the markup, a markup is 1 to 100% in basis points. */
export const STAFFING_EXTRA_PAISE_MAX = 1_000_000_000;
export const STAFFING_EXTRA_MARKUP_MAX_BASIS_POINTS = 10_000;
export const STAFFING_EXTRA_TEXT_MAX = 120;
export const STAFFING_EXTRA_NOTE_MAX = 300;

export interface StaffingExtraTreatmentInput {
  treatment: StaffingExtraTreatment;
  markupBasisPoints: number | null;
}

/** Why the treatment is not allowed, or null: a markup needs basis points, a pass-through takes none. */
export function staffingExtraTreatmentError(t: StaffingExtraTreatmentInput): string | null {
  if (t.treatment === "PASS_THROUGH") {
    return t.markupBasisPoints === null ? null : "A pass-through at cost takes no markup.";
  }
  const bp = t.markupBasisPoints;
  if (bp === null || !Number.isInteger(bp) || bp < 1 || bp > STAFFING_EXTRA_MARKUP_MAX_BASIS_POINTS) {
    return "Enter the markup between 0.01% and 100%.";
  }
  return null;
}

/** The markup on `costPaise`, rounded to the nearest paisa; 0 for a pass-through. */
export function staffingExtraMarkup(costPaise: number, t: StaffingExtraTreatmentInput): number {
  return t.treatment === "MARKUP" && t.markupBasisPoints !== null
    ? Math.round((costPaise * t.markupBasisPoints) / 10_000)
    : 0;
}

export interface StaffingExtraDefaultRow extends StaffingExtraTreatmentInput {
  kind: StaffingExtraKind;
}

/**
 * What the record form starts with for `kind` (T-1201, D-964): the client's standing default when it has one, else the
 * shipped start (`STAFFING_EXTRA_DEFAULT_TREATMENT`, no markup typed). A start only; the amount keeps what is submitted.
 */
export function staffingExtraStart(
  kind: StaffingExtraKind,
  defaults: readonly StaffingExtraDefaultRow[],
): StaffingExtraTreatmentInput {
  const own = defaults.find((d) => d.kind === kind);
  return own
    ? { treatment: own.treatment, markupBasisPoints: own.markupBasisPoints }
    : { treatment: STAFFING_EXTRA_DEFAULT_TREATMENT[kind], markupBasisPoints: null };
}
