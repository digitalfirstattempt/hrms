import type { Request } from 'express';

/**
 * Name of the httpOnly cookie that carries the vendor portal session JWT (T-701, D-040). It is
 * not the staff cookie (`fa_session`): a vendor session is never read as a staff one. Set and read
 * under `sessionCookieName(config, VENDOR_SESSION_COOKIE)`, like the staff cookie (D-981).
 */
export const VENDOR_SESSION_COOKIE = 'fa_vendor_session';

/**
 * The `typ` claim of a vendor session token. A staff token has no `typ`; `AuthService` refuses
 * any token that has one, and `VendorAuthService` accepts only this value.
 */
export const VENDOR_TOKEN_TYPE = 'vendor';

/** The signed-in vendor, loaded from the database on every portal request. */
export type VendorSession = {
  /** The vendor's id: the only value a portal query is scoped by. */
  id: string;
  code: number;
  name: string;
  contactName: string;
  /** The portal login's email. */
  email: string;
  /** The staff member who manages the vendor; owns the candidates it submits. Never sent to the vendor. */
  ownerId: string;
};

export type VendorRequest = Request & { vendor: VendorSession };
