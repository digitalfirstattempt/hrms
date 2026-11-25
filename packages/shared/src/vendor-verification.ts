import type { Role } from "./roles.js";

/**
 * Which onboarding path a vendor follows (T-846, F-113, D-294): a freelancer gives their own Aadhaar and PAN, a staffing
 * agency (a company) gives its PAN and the Aadhaar and PAN of its authorized person. The API's Prisma enum `VendorType`
 * uses this list. Vendors from before the field are agencies.
 */
export const VENDOR_TYPES = ["FREELANCER", "AGENCY"] as const;
export type VendorType = (typeof VENDOR_TYPES)[number];

export const VENDOR_TYPE_LABEL: Record<VendorType, string> = {
  FREELANCER: "Freelancer",
  AGENCY: "Staffing agency / company",
};

/** How the vendor reached us (T-846, D-294). `STAFF` for a vendor staff add, `SHARED_LINK` for one that registered through a shared link (T-1905, D-1930), `PUBLIC_LINK` for one that registered on the agency's public page (T-2049, D-2141). Mirrors `VendorRegistrationSource`. */
export const VENDOR_REGISTRATION_SOURCES = ["STAFF", "PUBLIC_LINK", "SHARED_LINK"] as const;
export type VendorRegistrationSource = (typeof VENDOR_REGISTRATION_SOURCES)[number];

export const VENDOR_REGISTRATION_SOURCE_LABEL: Record<VendorRegistrationSource, string> = {
  STAFF: "Added by staff",
  PUBLIC_LINK: "Public website link",
  SHARED_LINK: "Shared registration link",
};

/**
 * Where a vendor stands in the onboarding review (T-846, D-295): submitted and waiting, being checked, approved or
 * rejected. Only an `APPROVED` vendor may be given jobs or put candidates forward. `NOT_SUBMITTED` (T-2067, D-2290) is a
 * self-registered vendor that has not yet pressed Submit for approval in the portal; staff cannot review it until it
 * does. Mirrors `VendorVerificationStatus`.
 */
export const VENDOR_VERIFICATION_STATUSES = ["PENDING_REVIEW", "IN_VERIFICATION", "APPROVED", "REJECTED", "NOT_SUBMITTED"] as const;
export type VendorVerificationStatus = (typeof VENDOR_VERIFICATION_STATUSES)[number];

export const VENDOR_VERIFICATION_STATUS_LABEL: Record<VendorVerificationStatus, string> = {
  PENDING_REVIEW: "Pending review",
  IN_VERIFICATION: "In verification",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  NOT_SUBMITTED: "Not submitted",
};

/** The three checks staff make before approving (T-846, D-295). Mirrors `VendorVerificationStepKind`. */
export const VENDOR_VERIFICATION_STEPS = ["IDENTITY", "TAX", "BANK"] as const;
export type VendorVerificationStep = (typeof VENDOR_VERIFICATION_STEPS)[number];

export const VENDOR_VERIFICATION_STEP_LABEL: Record<VendorVerificationStep, string> = {
  IDENTITY: "Identity",
  TAX: "Tax details",
  BANK: "Bank details",
};

/** Mirrors `VendorStepStatus`. A step with no decision yet is `PENDING`. */
export const VENDOR_STEP_STATUSES = ["PENDING", "VERIFIED", "FAILED"] as const;
export type VendorStepStatus = (typeof VENDOR_STEP_STATUSES)[number];

export const VENDOR_STEP_STATUS_LABEL: Record<VendorStepStatus, string> = {
  PENDING: "Not checked",
  VERIFIED: "Verified",
  FAILED: "Failed",
};

/** What a review log row records. Mirrors `VendorVerificationEventKind`. */
export const VENDOR_VERIFICATION_EVENT_KINDS = [
  "SUBMITTED",
  "STARTED",
  "STEP_VERIFIED",
  "STEP_FAILED",
  "APPROVED",
  "REJECTED",
  "REOPENED",
] as const;
export type VendorVerificationEventKind = (typeof VENDOR_VERIFICATION_EVENT_KINDS)[number];

export const VENDOR_VERIFICATION_EVENT_LABEL: Record<VendorVerificationEventKind, string> = {
  SUBMITTED: "Submitted for review",
  STARTED: "Verification started",
  STEP_VERIFIED: "Step verified",
  STEP_FAILED: "Step failed",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  REOPENED: "Review reopened",
};

/** Longest reason or note kept with a review decision. */
export const MAX_VENDOR_VERIFICATION_NOTE = 500;

/**
 * The fields of a vendor's identity and bank details (T-846, D-294). Aadhaar, PAN, company PAN, the bank account
 * number and an agency's GSTIN are secret: the API keeps them encrypted, shows them masked and logs every reveal. The rest is plain text.
 * Mirrors the Prisma enum `VendorIdentityField`.
 */
export const VENDOR_IDENTITY_FIELDS = [
  "AADHAAR",
  "PAN",
  "COMPANY_PAN",
  "BANK_ACCOUNT",
  "GSTIN",
  "BANK_NAME",
  "IFSC",
  "ACCOUNT_HOLDER_NAME",
  "AUTHORIZED_PERSON_NAME",
] as const;
export type VendorIdentityField = (typeof VENDOR_IDENTITY_FIELDS)[number];

export const VENDOR_IDENTITY_FIELD_LABEL: Record<VendorIdentityField, string> = {
  AADHAAR: "Aadhaar number",
  PAN: "PAN",
  COMPANY_PAN: "Company PAN",
  BANK_ACCOUNT: "Bank account number",
  GSTIN: "GSTIN",
  BANK_NAME: "Bank name",
  IFSC: "IFSC code",
  ACCOUNT_HOLDER_NAME: "Account holder name",
  AUTHORIZED_PERSON_NAME: "Authorized person",
};

/** The fields stored encrypted: the only ones `POST /vendors/:id/identity/reveal` accepts. */
export const VENDOR_IDENTITY_SECRET_FIELDS = [
  "AADHAAR",
  "PAN",
  "COMPANY_PAN",
  "BANK_ACCOUNT",
  "GSTIN",
] as const satisfies readonly VendorIdentityField[];
export type VendorIdentitySecretField = (typeof VENDOR_IDENTITY_SECRET_FIELDS)[number];

/**
 * What an identity log row records. Mirrors `VendorIdentityEventKind`. `REGISTERED`: the vendor typed the field on its
 * registration form (T-2340, D-22340); `CHANGED` by staff or by the vendor's main login in the portal.
 */
export const VENDOR_IDENTITY_EVENT_KINDS = ["REVEALED", "CHANGED", "REGISTERED"] as const;
export type VendorIdentityEventKind = (typeof VENDOR_IDENTITY_EVENT_KINDS)[number];

/** Roles that read (masked), reveal, verify and approve are the vendor roles of the Vendors page; only writers change anything. */
export const VENDOR_VERIFICATION_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];
export const VENDOR_VERIFICATION_WRITE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canWriteVendorVerification(role: Role): boolean {
  return VENDOR_VERIFICATION_WRITE_ROLES.some((r) => r === role);
}

/**
 * May this role reveal this secret value (D-294)? Anyone who reads a vendor's details may reveal a PAN, a company PAN or
 * a bank account; the Aadhaar number only the Owner and Managers, because Accounts is read-only on vendors and pays
 * from the bank account, not the Aadhaar.
 */
export function canRevealVendorIdentity(role: Role, field: VendorIdentitySecretField): boolean {
  return field !== "AADHAAR" || canWriteVendorVerification(role);
}

/**
 * What a step needs on file before it can be verified, by vendor type (D-294). Each entry is a field of
 * `VENDOR_IDENTITY_FIELDS`, or `GSTIN` is never required (an agency may have none). A freelancer's identity is their
 * Aadhaar and their tax id their PAN; an agency's identity is its authorized person and tax id the company PAN.
 */
export const VENDOR_STEP_FIELDS: Record<VendorType, Record<VendorVerificationStep, readonly VendorIdentityField[]>> = {
  FREELANCER: {
    IDENTITY: ["AADHAAR"],
    TAX: ["PAN"],
    BANK: ["BANK_ACCOUNT", "BANK_NAME", "IFSC", "ACCOUNT_HOLDER_NAME"],
  },
  AGENCY: {
    IDENTITY: ["AUTHORIZED_PERSON_NAME", "AADHAAR", "PAN"],
    TAX: ["COMPANY_PAN"],
    BANK: ["BANK_ACCOUNT", "BANK_NAME", "IFSC", "ACCOUNT_HOLDER_NAME"],
  },
};

/**
 * Fields a step shows and re-checks when they change but never requires (T-846e, D-923): an agency's GSTIN is part of
 * its tax step, yet an agency without GST registration has none.
 */
export const VENDOR_STEP_OPTIONAL_FIELDS: Record<VendorType, Partial<Record<VendorVerificationStep, readonly VendorIdentityField[]>>> = {
  FREELANCER: {},
  AGENCY: { TAX: ["GSTIN"] },
};

/** The fields of `step` that are not on file yet, given the fields that are. */
export function missingStepFields(
  type: VendorType,
  step: VendorVerificationStep,
  filled: ReadonlySet<VendorIdentityField>,
): VendorIdentityField[] {
  return VENDOR_STEP_FIELDS[type][step].filter((field) => !filled.has(field));
}

/** The steps a change to `field` puts back to Not checked: the ones that list it. */
export function stepsUsingField(type: VendorType, field: VendorIdentityField): VendorVerificationStep[] {
  return VENDOR_VERIFICATION_STEPS.filter(
    (step) => VENDOR_STEP_FIELDS[type][step].includes(field) || (VENDOR_STEP_OPTIONAL_FIELDS[type][step] ?? []).includes(field),
  );
}

/** Only an approved vendor may be given a job or put candidates forward (D-295). */
export function isVendorApproved(status: VendorVerificationStatus): boolean {
  return status === "APPROVED";
}

export const VENDOR_NOT_APPROVED_MESSAGE = "This vendor has not been approved yet.";
