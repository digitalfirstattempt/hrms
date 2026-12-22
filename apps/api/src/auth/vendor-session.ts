import type { VendorVerificationStatus } from '@fa/shared';
import type { Request } from 'express';

/**
 * Name of the httpOnly cookie that carries the vendor portal session JWT (T-701, D-040). It is
 * not the staff cookie (`fa_session`): a vendor session is never read as a staff one. Set and read
 * under `sessionCookieName(config, VENDOR_SESSION_COOKIE)`, like the staff cookie (D-065).
 */
export const VENDOR_SESSION_COOKIE = 'fa_vendor_session';

/**
 * The `typ` claim of a vendor session token. A staff token has no `typ`; `AuthService` refuses
 * any token that has one, and `VendorAuthService` accepts only this value.
 */
export const VENDOR_TOKEN_TYPE = 'vendor';

// The review status is read with the vendor on every request, so an approval or a reopen applies at once (T-846, D-295).

/** The signed-in vendor, loaded from the database on every portal request. */
export type VendorSession = {
  /** The vendor's id: the only value a portal query is scoped by. */
  id: string;
  /** The vendor's agency (tenant, T-822, D-600): a portal read of staff-side data is bound to it. */
  agencyId: string;
  /** That agency's own name, printed wherever the portal names it (T-2508). */
  agencyName: string;
  code: number;
  name: string;
  contactName: string;
  /** The portal login's email. */
  email: string;
  /** The signed-in login's own id (`vendor_users.id`): a seat is scoped by it (T-886, D-369). */
  userId: string;
  /** The vendor's main login; false = a restricted recruiter seat that sees only what it submitted. */
  isMain: boolean;
  /** The staff member who manages the vendor; owns the candidates it submits. Never sent to the vendor. */
  ownerId: string;
  /** The onboarding review (T-846, D-295): only `APPROVED` sees jobs or puts candidates forward. */
  verificationStatus: VendorVerificationStatus;
};

export type VendorRequest = Request & { vendor: VendorSession };
