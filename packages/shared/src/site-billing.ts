import {
  isStaffingFeeModel,
  type ClientCommercialModel,
  type CommercialTerms,
} from "./client-commercial.js";

/**
 * Multi-site payroll billing (T-910, F-177, D-405 to D-407). A client is billed for a month either on one invoice for every
 * site (CONSOLIDATED, today's behaviour) or on one invoice per site (PER_SITE). A site is the free-text `site` of a
 * deployment (D-270); this module is the one place that says when two spellings are one site.
 */
export const SITE_BILLING_MODES = ["CONSOLIDATED", "PER_SITE"] as const;
export type SiteBillingMode = (typeof SITE_BILLING_MODES)[number];

export const SITE_BILLING_MODE_LABEL: Record<SiteBillingMode, string> = {
  CONSOLIDATED: "One invoice for every site",
  PER_SITE: "One invoice per site",
};

/** Steps in the audit log. Prisma enum `SiteBillingAction`. */
export const SITE_BILLING_ACTIONS = [
  "MODE_SET",
  "SITE_SET",
  "SITE_REMOVED",
] as const;
export type SiteBillingAction = (typeof SITE_BILLING_ACTIONS)[number];

/** What the cost sheet and the staffing invoice call a deployment with no site written. */
export const NO_SITE_LABEL = "No site";

/** Sites a client may have details for, and the longest cost centre, site name and address. */
export const MAX_BILLING_SITES = 50;
export const COST_CENTRE_MAX = 40;
export const SITE_NAME_MAX = 120;
export const SITE_ADDRESS_MAX = 500;

/** The key two spellings of one site share: trimmed, inner spaces collapsed, lower case ("Pune  Plant" = "pune plant"). */
export function siteKeyOf(site: string): string {
  const key = site.trim().replace(/\s+/g, " ").toLowerCase();
  return key === "" ? NO_SITE_LABEL.toLowerCase() : key;
}

/** The sentence when a site-by-site mode does not fit the fee model, else null. A retainer is one charge for the client. */
export function siteBillingError(
  model: ClientCommercialModel | null,
  mode: SiteBillingMode,
): string | null {
  if (mode === "PER_SITE" && model !== null && model === "RETAINER") {
    return "A retainer is one charge for the whole client, so it can not be split into one invoice per site.";
  }
  if (mode === "PER_SITE" && model !== null && !isStaffingFeeModel(model)) {
    return "Billing by site is for payroll staffing fee models.";
  }
  return null;
}

/** A site's own rate (T-2074, D-2231): an amount per head in paise or a share in basis points; null = the contract's. */
export interface SiteRate {
  ratePaise: number | null;
  rateBasisPoints: number | null;
}

/** What a site rate is for the fee model: an amount per head (PER_HEAD), a percentage (MARKUP, COST_PLUS), else none. */
export function siteRateKind(model: ClientCommercialModel | null): "PAISE" | "BASIS_POINTS" | null {
  if (model === "PER_HEAD") return "PAISE";
  if (model === "MARKUP" || model === "COST_PLUS") return "BASIS_POINTS";
  return null;
}

/** Why a site's rate does not fit the fee model in force, naming the site, or null. No rate always fits. */
export function siteRateError(model: ClientCommercialModel | null, site: string, rate: SiteRate): string | null {
  if (rate.ratePaise === null && rate.rateBasisPoints === null) return null;
  if (rate.ratePaise !== null && rate.rateBasisPoints !== null) {
    return `${site}: set the site rate as an amount per head or a percentage, not both.`;
  }
  const kind = siteRateKind(model);
  if (kind === null) return `${site}: a site rate applies to per-head, markup and cost-plus fees only.`;
  if (kind === "PAISE" && rate.ratePaise === null) {
    return `${site}: this client is billed per head, so set the site rate as an amount per head.`;
  }
  if (kind === "BASIS_POINTS" && rate.rateBasisPoints === null) {
    return `${site}: this client is billed on a percentage, so set the site rate as a percentage.`;
  }
  return null;
}

/**
 * The terms a site's people are priced on (T-2074, D-2231): the contract's, with the per-head fee or the percentage
 * replaced by the site's own rate when it has one that fits the model. Everything else (model, base, minimum) stays
 * the contract's.
 */
export function siteTerms(terms: CommercialTerms, rate: SiteRate | null): CommercialTerms {
  if (!rate || siteRateError(terms.model, "", rate) !== null) return terms;
  if (rate.ratePaise !== null) return { ...terms, feePaise: rate.ratePaise };
  if (rate.rateBasisPoints !== null) return { ...terms, feeBasisPoints: rate.rateBasisPoints };
  return terms;
}

/**
 * Whether the invoice being raised for `siteKey` completes a split month (D-406): every other site that has people
 * deployed this month (`deployedKeys`, billable or not) already has a live invoice (`billedKeys`). A site whose people
 * have no approved timesheet or payslip yet is still deployed, so it keeps the month open until it is invoiced.
 */
export function monthSettledBy(
  siteKey: string,
  deployedKeys: readonly string[],
  billedKeys: readonly string[],
): { settles: boolean; sitesLeft: number } {
  const billed = new Set(billedKeys);
  const left = new Set(deployedKeys.filter((k) => k !== siteKey && !billed.has(k))).size;
  return { settles: left === 0, sitesLeft: left };
}

/**
 * How a site's invoice is taxed (T-1270, D-1115). STANDARD takes the Owner's one GST rate; every other treatment charges no
 * GST on the invoice and prints the statutory wording that says why. Prisma enum `SiteTaxTreatment`.
 */
export const SITE_TAX_TREATMENTS = [
  "STANDARD",
  "EXEMPT",
  "ZERO_RATED",
  "SEZ",
  "REVERSE_CHARGE",
] as const;
export type SiteTaxTreatment = (typeof SITE_TAX_TREATMENTS)[number];

export const SITE_TAX_TREATMENT_LABEL: Record<SiteTaxTreatment, string> = {
  STANDARD: "Taxable at the standard rate",
  EXEMPT: "Exempt supply",
  ZERO_RATED: "Zero-rated supply",
  SEZ: "SEZ unit (under LUT)",
  REVERSE_CHARGE: "Reverse charge",
};

const TAX_STATEMENT: Record<Exclude<SiteTaxTreatment, "STANDARD">, string> = {
  EXEMPT: "Exempt supply: no GST is charged on this invoice.",
  ZERO_RATED: "Zero-rated supply: GST is charged at 0% on this invoice.",
  SEZ: "Supply to a Special Economic Zone unit under a Letter of Undertaking: zero-rated, no GST is charged on this invoice.",
  REVERSE_CHARGE:
    "Tax is payable by the recipient on reverse charge (Section 9(3), CGST Act): no GST is charged on this invoice.",
};

/** The wording printed on the invoice for a treatment; null for STANDARD (nothing to explain). */
export function taxStatementOf(treatment: SiteTaxTreatment): string | null {
  return treatment === "STANDARD" ? null : TAX_STATEMENT[treatment];
}

/** The GST rate an invoice takes: the Owner's `standardRate` for STANDARD, else 0. */
export function taxRateFor(
  treatment: SiteTaxTreatment,
  standardRate: number,
): number {
  return treatment === "STANDARD" ? standardRate : 0;
}
