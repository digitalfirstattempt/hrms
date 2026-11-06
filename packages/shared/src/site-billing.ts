import {
  isStaffingFeeModel,
  type ClientCommercialModel,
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
