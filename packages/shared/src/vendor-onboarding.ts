import type { Role } from "./roles.js";
import { VENDOR_STATUS_LABEL, type VendorStatus } from "./vendors.js";

/**
 * The onboarding progress tracker (T-878, F-145, D-402 to D-404). A vendor's onboarding state is worked out on read
 * from records that already exist; nothing stores it. In order of the journey:
 *
 * - `DRAFT`: a saved add-vendor wizard that is still open (T-875). It is not a vendor yet.
 * - `NOT_SUBMITTED`: a vendor that registered itself and has not pressed Submit for approval yet (T-2067, D-2290).
 * - `SUBMITTED`: the vendor exists and its review has not started.
 * - `IN_VERIFICATION`: staff are checking the vendor (T-846), with no correction asked.
 * - `CORRECTION`: a document request of the vendor is waiting for a corrected file (T-877). Only while the review is open.
 * - `APPROVED` / `REJECTED`: the review is decided.
 */
export const VENDOR_ONBOARDING_STATES = ["DRAFT", "NOT_SUBMITTED", "SUBMITTED", "IN_VERIFICATION", "CORRECTION", "APPROVED", "REJECTED"] as const;
export type VendorOnboardingState = (typeof VENDOR_ONBOARDING_STATES)[number];

/** The states a vendor can be in: all but `DRAFT`, which has no vendor yet. The vendor's own portal shows one of these (T-1260, D-652). */
export const VENDOR_PORTAL_ONBOARDING_STATES = VENDOR_ONBOARDING_STATES.filter((state) => state !== "DRAFT");
export type VendorPortalOnboardingState = Exclude<VendorOnboardingState, "DRAFT">;

export const VENDOR_ONBOARDING_STATE_LABEL: Record<VendorOnboardingState, string> = {
  DRAFT: "Draft",
  NOT_SUBMITTED: "Not submitted",
  SUBMITTED: "Submitted",
  IN_VERIFICATION: "In verification",
  CORRECTION: "Correction asked",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

/** One sentence per state: what it means and who acts next. The tracker prints it as sent. */
export const VENDOR_ONBOARDING_STATE_HINT: Record<VendorOnboardingState, string> = {
  DRAFT: "Saved in the add-vendor wizard and not submitted. No vendor exists yet.",
  NOT_SUBMITTED: "Registered itself; waiting for the vendor to submit for approval in the portal.",
  SUBMITTED: "Waiting for staff to start the review.",
  IN_VERIFICATION: "Staff are checking identity, tax and bank details.",
  CORRECTION: "Waiting for the vendor to send a corrected document.",
  APPROVED: "Review finished. The vendor can be given jobs.",
  REJECTED: "Review finished with a rejection. Reopen it to ask again.",
};

/**
 * The hint for a state, given the vendor's own status. An approved review does not mean the vendor can be given jobs when
 * staff have put it on hold, made it inactive or suspended it, so that hint says so. `vendorStatus` is null for a draft.
 */
export function vendorOnboardingHint(state: VendorOnboardingState, vendorStatus: VendorStatus | null): string {
  if (state === "APPROVED" && vendorStatus !== null && vendorStatus !== "ACTIVE") {
    return `Review finished, but the vendor is ${VENDOR_STATUS_LABEL[vendorStatus].toLowerCase()}, not active. Check its status before giving it jobs.`;
  }
  return VENDOR_ONBOARDING_STATE_HINT[state];
}

/** The rule that sets the state, shown on the tracker so nobody has to guess. */
export const VENDOR_ONBOARDING_RULE =
  "State is worked out from the vendor's review status and its document requests. Not submitted while a self-registered vendor has not submitted for approval; Approved and Rejected come from the review; Correction asked while a document is waiting for a corrected file; otherwise In verification once the review has started (a reopened review counts as started), else Submitted. Documents asked for and not yet sent are counted beside the state. Open drafts come from the add-vendor wizard.";

/** What one timeline row is about. The API maps each source event onto one of these. */
export const VENDOR_ONBOARDING_EVENT_KINDS = [
  "DRAFT_STARTED",
  "SUBMITTED",
  "VERIFICATION_STARTED",
  "STEP_VERIFIED",
  "STEP_FAILED",
  "DOCUMENT_REQUESTED",
  "DOCUMENT_SENT",
  "DOCUMENT_COMMENTED",
  "CORRECTION_ASKED",
  "DOCUMENT_ACCEPTED",
  "DOCUMENT_CANCELLED",
  "APPROVED",
  "REJECTED",
  "REOPENED",
  "SUSPENDED",
  "REINSTATED",
] as const;
export type VendorOnboardingEventKind = (typeof VENDOR_ONBOARDING_EVENT_KINDS)[number];

export const VENDOR_ONBOARDING_EVENT_LABEL: Record<VendorOnboardingEventKind, string> = {
  DRAFT_STARTED: "Draft started",
  SUBMITTED: "Submitted for review",
  VERIFICATION_STARTED: "Verification started",
  STEP_VERIFIED: "Step verified",
  STEP_FAILED: "Step failed",
  DOCUMENT_REQUESTED: "Document requested",
  DOCUMENT_SENT: "Document sent",
  DOCUMENT_COMMENTED: "Comment on a document",
  CORRECTION_ASKED: "Correction asked",
  DOCUMENT_ACCEPTED: "Document accepted",
  DOCUMENT_CANCELLED: "Document request cancelled",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  REOPENED: "Review reopened",
  SUSPENDED: "Suspended",
  REINSTATED: "Reinstated",
};

/** Which record a timeline row came from. */
export const VENDOR_ONBOARDING_EVENT_SOURCES = ["DRAFT", "REVIEW", "DOCUMENT", "STATUS"] as const;
export type VendorOnboardingEventSource = (typeof VENDOR_ONBOARDING_EVENT_SOURCES)[number];

/** Who may open the tracker: the roles that add and review vendors. Accounts and the rest get 403. */
export const VENDOR_ONBOARDING_READ_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canViewVendorOnboarding(role: Role): boolean {
  return VENDOR_ONBOARDING_READ_ROLES.some((r) => r === role);
}
