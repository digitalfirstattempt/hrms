import { GST_STATES } from "./gst-states.js";
import type { Role } from "./roles.js";
import type { VendorDocRequestKind } from "./vendor-document-requests.js";
import type { VendorIdentityField, VendorType } from "./vendor-verification.js";

/**
 * Vendor self-registration through a shareable link (T-1905, D-1930). Owner and Managers issue a link; many vendors may
 * register through it until it expires or is revoked. The vendor lands in the onboarding review (D-295) with source
 * `SHARED_LINK`. Only the link's token is public; every link, vendor and manager is bound to one agency.
 */
export const VENDOR_REGISTRATION_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

/**
 * The always-on public registration page of an agency (T-2049, D-2141): one long random token per agency in the path,
 * no expiry, closed by the Owner's `vendors.publicRegistration` setting. A vendor registered there has source `PUBLIC_LINK`.
 */
export const VENDOR_PUBLIC_REGISTRATION_PATH = "/vendor-join";

/** Days a new link is open when staff do not say, and the most they may ask for. */
export const VENDOR_REGISTRATION_LINK_DAYS = 30;
export const VENDOR_REGISTRATION_LINK_MAX_DAYS = 90;

/**
 * Most open saved registrations one shared link may hold at once (T-2150, D-2430), and one agency's public registration
 * page too (T-2150a, D-22150a). A link is shared with many vendors and the save is public, so this bounds what one link
 * or page can store; a vendor's own draft idles out like a staff draft (`VENDOR_DRAFT_IDLE_DAYS`) and its resume link
 * follows `VENDOR_DRAFT_LINK_DAYS`.
 */
export const MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK = 200;

/** Most working city and state pairs one vendor may list. */
export const VENDOR_MAX_WORKING_LOCATIONS = 20;

/** An Indian PIN code: six digits, not starting with 0. */
export const PIN_PATTERN = /^[1-9][0-9]{5}$/;
export const PIN_MESSAGE = "Enter a valid 6-digit PIN code.";

/** The state names a vendor may pick (the GST state list, one source for every state field). */
export const INDIAN_STATE_NAMES: readonly string[] = GST_STATES.map((s) => s.name);

/** The listed spelling of a state name compared without case, or null when it is not a state. */
export function canonicalStateName(value: string): string | null {
  const wanted = value.trim().toLowerCase();
  return INDIAN_STATE_NAMES.find((n) => n.toLowerCase() === wanted) ?? null;
}

/** A link's state, worked out on read and never stored. */
export const VENDOR_REGISTRATION_LINK_STATES = ["OPEN", "EXPIRED", "REVOKED"] as const;
export type VendorRegistrationLinkState = (typeof VENDOR_REGISTRATION_LINK_STATES)[number];

export const VENDOR_REGISTRATION_LINK_STATE_LABEL: Record<VendorRegistrationLinkState, string> = {
  OPEN: "Open",
  EXPIRED: "Expired",
  REVOKED: "Revoked",
};

export function canManageVendorRegistration(role: Role): boolean {
  return VENDOR_REGISTRATION_ROLES.some((r) => r === role);
}

/**
 * The KYC files a vendor uploads while registering (T-2065, D-2142), by multipart field name. The set follows the vendor
 * type and every one listed for the type is required: a freelancer sends their own Aadhaar, PAN and a bank proof; a
 * staffing company sends the company PAN, the authorised person's Aadhaar and PAN, and a bank proof. Each lands as a
 * submitted document request of `kind` with `label`, so staff review it like any other requested file.
 */
export const VENDOR_REGISTRATION_DOCUMENTS = [
  { field: "aadhaar", kind: "IDENTITY_PROOF", label: "Aadhaar card", types: ["FREELANCER"] },
  { field: "pan", kind: "PAN_CARD", label: "PAN card", types: ["FREELANCER"] },
  { field: "companyPan", kind: "OTHER", label: "Company PAN card", types: ["AGENCY"] },
  { field: "authorisedAadhaar", kind: "IDENTITY_PROOF", label: "Authorised person's Aadhaar card", types: ["AGENCY"] },
  { field: "authorisedPan", kind: "PAN_CARD", label: "Authorised person's PAN card", types: ["AGENCY"] },
  { field: "bankProof", kind: "BANK_PROOF", label: "Bank proof (cancelled cheque or statement)", types: ["FREELANCER", "AGENCY"] },
] as const satisfies readonly { field: string; kind: VendorDocRequestKind; label: string; types: readonly VendorType[] }[];

export type VendorRegistrationDocument = (typeof VENDOR_REGISTRATION_DOCUMENTS)[number];
export type VendorRegistrationDocumentField = VendorRegistrationDocument["field"];

/** Every multipart file field a registration may carry. */
export const VENDOR_REGISTRATION_DOCUMENT_FIELDS: readonly VendorRegistrationDocumentField[] = VENDOR_REGISTRATION_DOCUMENTS.map((d) => d.field);

/** The files a vendor of `type` must send, in form order. */
export function registrationDocumentsFor(type: VendorType): VendorRegistrationDocument[] {
  return VENDOR_REGISTRATION_DOCUMENTS.filter((d) => (d.types as readonly VendorType[]).includes(type));
}

/**
 * The identity, tax and bank details a vendor types itself (T-2340, D-22340): on the registration form and, while it may
 * still change them, in the portal. The set follows the vendor type and is exactly what the verification steps need
 * (`VENDOR_STEP_FIELDS`): a freelancer's own Aadhaar and PAN; a staffing company's PAN and its authorised person's name,
 * Aadhaar and PAN; both a bank account number, IFSC, account holder and bank name. `key` is the request key, `field` the
 * stored field, `secret` an encrypted number the vendor only ever sees masked. Optional while registering, every one
 * listed for the type is needed before Submit for approval. Never saved in a registration draft.
 */
export const VENDOR_REGISTRATION_IDENTITY = [
  { key: "aadhaar", field: "AADHAAR", label: "Aadhaar number", secret: true, types: ["FREELANCER"] },
  { key: "pan", field: "PAN", label: "PAN", secret: true, types: ["FREELANCER"] },
  { key: "companyPan", field: "COMPANY_PAN", label: "Company PAN", secret: true, types: ["AGENCY"] },
  { key: "authorizedPersonName", field: "AUTHORIZED_PERSON_NAME", label: "Authorised person's name", secret: false, types: ["AGENCY"] },
  { key: "aadhaar", field: "AADHAAR", label: "Authorised person's Aadhaar number", secret: true, types: ["AGENCY"] },
  { key: "pan", field: "PAN", label: "Authorised person's PAN", secret: true, types: ["AGENCY"] },
  { key: "bankAccount", field: "BANK_ACCOUNT", label: "Bank account number", secret: true, types: ["FREELANCER", "AGENCY"] },
  { key: "ifsc", field: "IFSC", label: "IFSC code", secret: false, types: ["FREELANCER", "AGENCY"] },
  { key: "accountHolderName", field: "ACCOUNT_HOLDER_NAME", label: "Account holder name", secret: false, types: ["FREELANCER", "AGENCY"] },
  { key: "bankName", field: "BANK_NAME", label: "Bank name", secret: false, types: ["FREELANCER", "AGENCY"] },
] as const satisfies readonly {
  key: string;
  field: VendorIdentityField;
  label: string;
  secret: boolean;
  types: readonly VendorType[];
}[];

export type VendorRegistrationIdentityItem = (typeof VENDOR_REGISTRATION_IDENTITY)[number];
export type VendorRegistrationIdentityKey = VendorRegistrationIdentityItem["key"];

/** Every request key a vendor may send for its identity details, whatever its type. */
export const VENDOR_REGISTRATION_IDENTITY_KEYS: readonly VendorRegistrationIdentityKey[] = [
  ...new Set(VENDOR_REGISTRATION_IDENTITY.map((i) => i.key)),
];

/** The identity details a vendor of `type` gives, in form order. */
export function registrationIdentityFor(type: VendorType): VendorRegistrationIdentityItem[] {
  return VENDOR_REGISTRATION_IDENTITY.filter((i) => (i.types as readonly VendorType[]).includes(type));
}
