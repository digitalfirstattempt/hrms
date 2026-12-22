/**
 * The agreement a vendor accepts when staff add it (T-1652, D-1701). The wording is versioned; until a platform admin
 * publishes one, version 1 below is in force. A vendor can only be added with the version in force accepted.
 */

/** The version in force before any is published. */
export const VENDOR_AGREEMENT_DEFAULT_VERSION = 1;

export const VENDOR_AGREEMENT_DEFAULT_BODY =
  "By adding this vendor you confirm that the vendor has agreed to First Attempt's vendor terms: candidates are submitted only with their consent, candidate data is used only for the roles shared with the vendor, and commission is paid under the agreed payout terms.";

/** Longest agreement text a platform admin can publish. */
export const MAX_VENDOR_AGREEMENT_BODY = 20000;

/** Sentence a vendor or reviewer reads when the vendor has not accepted the version in force (T-1717, D-1710). */
export const VENDOR_AGREEMENT_REQUIRED =
  'The current vendor agreement is not accepted yet. The vendor accepts it after signing in to the vendor portal.';

/** Sentence shown when the version in force changed after the person opened the review step. */
export const VENDOR_AGREEMENT_CHANGED =
  "The vendor agreement changed. Read the new version and accept it again.";

/**
 * Where a vendor stands on the agreement in force (T-1742, Vendor Agreement step 9). Worked out on read from the
 * accepted and current versions; there is no stored column to drift.
 */
export const VENDOR_AGREEMENT_STATES = [
  "ACTIVE",
  "ACCEPTANCE_PENDING",
  "REACCEPTANCE_PENDING",
] as const;
export type VendorAgreementState = (typeof VENDOR_AGREEMENT_STATES)[number];

export const VENDOR_AGREEMENT_STATE_LABEL: Record<VendorAgreementState, string> = {
  ACTIVE: "Active",
  ACCEPTANCE_PENDING: "Acceptance pending",
  REACCEPTANCE_PENDING: "Re-acceptance pending",
};

/** How an acceptance was recorded (T-1718 round 2, D-1744): the vendor's own portal checkbox, or staff (old rows). */
export const VENDOR_AGREEMENT_ACCEPTANCE_METHODS = ["VENDOR_PORTAL", "STAFF_RECORDED"] as const;
export type VendorAgreementAcceptanceMethod = (typeof VENDOR_AGREEMENT_ACCEPTANCE_METHODS)[number];
