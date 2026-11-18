/**
 * Save and resume of the add-vendor wizard (T-875, F-142, D-384 to D-386). A draft is what a staff member typed so
 * far, kept on the server; it is not a vendor until the wizard is submitted.
 */

/** A draft with no save for this many days expires and can no longer be opened or submitted. Each save starts the count again. */
export const VENDOR_DRAFT_IDLE_DAYS = 14;

/** A resume link stops working this many days after it is made (or when its draft expires, whichever is first). */
export const VENDOR_DRAFT_LINK_DAYS = 7;

/** Most open drafts one person can hold at once. */
export const MAX_OPEN_VENDOR_DRAFTS = 10;

/** Longest text kept for one wizard input (the longest vendor field is the 160-character name; the cities list is longer). */
export const MAX_VENDOR_DRAFT_TEXT = 500;

/** The state of a draft as the list shows it. `OPEN` can be resumed. */
export const VENDOR_DRAFT_STATES = ["OPEN", "EXPIRED", "SUBMITTED", "DISCARDED"] as const;
export type VendorDraftState = (typeof VENDOR_DRAFT_STATES)[number];

export const VENDOR_DRAFT_STATE_LABEL: Record<VendorDraftState, string> = {
  OPEN: "Open",
  EXPIRED: "Expired",
  SUBMITTED: "Submitted",
  DISCARDED: "Discarded",
};

/** The text inputs the wizard keeps in a draft, by input name. The API takes exactly these keys. */
export const VENDOR_DRAFT_TEXT_FIELDS = [
  "name",
  "city",
  "contactName",
  "contactPhone",
  "contactEmail",
  "gstin",
  "preferredCities",
  "sourcingCapacity",
  "maxActiveJobs",
  "maxOpenPerJob",
  "payoutPercent",
  "payoutFlat",
  "payoutDays",
  "payoutTerms",
  "replacementDays",
  "alternatePhone",
  "registeredAddress",
  "basePin",
] as const;
export type VendorDraftTextField = (typeof VENDOR_DRAFT_TEXT_FIELDS)[number];
