import { GST_STATES } from "./gst-states.js";
import type { Role } from "./roles.js";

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
