import type { Role } from "./roles.js";

/**
 * Agency registration (T-821, F-088, D-670): a staffing agency signs up on a public page, proves its
 * email, and the platform Owner approves it. Approval creates the agency (the tenant, D-600) and its
 * first Owner. The API's Prisma enum `AgencyRegistrationStatus` uses `AGENCY_REGISTRATION_STATUSES`.
 */
export const AGENCY_REGISTRATION_STATUSES = ["PENDING_VERIFICATION", "PENDING_APPROVAL", "APPROVED", "REJECTED"] as const;
export type AgencyRegistrationStatus = (typeof AGENCY_REGISTRATION_STATUSES)[number];

export const AGENCY_REGISTRATION_STATUS_LABEL: Record<AgencyRegistrationStatus, string> = {
  PENDING_VERIFICATION: "Email not verified",
  PENDING_APPROVAL: "Waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

/**
 * The agency that runs the platform: the one the first migration created (D-600). Its Owner reviews
 * registrations; no other agency's Owner does. There is no separate Super Admin role yet (D-670).
 */
export const PLATFORM_AGENCY_ID = "00000000-0000-4000-8000-000000000001";

/** Only a platform admin reviews registrations (the API checks again). */
export const AGENCY_REGISTRATION_ROLES = ["BOSS"] as const satisfies readonly Role[];

/**
 * Platform admin (T-1510, D-770): the one rule for "may run the product across agencies". The flag `users.platformAdmin`
 * is read from the database on every request and is never set through an agency API; it only counts on an Owner of the
 * platform agency (the Owner role keeps the `@Roles` gates and the MFA rule of D-327). Every platform check calls this.
 */
export function isPlatformAdmin(user: { role: string; agencyId: string; platformAdmin?: boolean }): boolean {
  return user.platformAdmin === true && user.role === "BOSS" && user.agencyId === PLATFORM_AGENCY_ID;
}

export function canManageAgencyRegistrations(user: { role: Role; agencyId: string; platformAdmin?: boolean }): boolean {
  return isPlatformAdmin(user);
}

/** Hours a verification link stays valid, and the wait before another one is sent to the same address. */
export const AGENCY_VERIFICATION_HOURS = 48;
export const AGENCY_VERIFICATION_RESEND_SECONDS = 60;
/** Days after its link expired that a registration still waiting for its email check is deleted (T-1511, D-860). */
export const AGENCY_UNCONFIRMED_KEEP_DAYS = 30;

export const AGENCY_NAME_MAX = 120;
export const AGENCY_OWNER_NAME_MAX = 120;
export const AGENCY_PASSWORD_MIN = 8;
export const AGENCY_PASSWORD_MAX = 256;
export const AGENCY_REJECTION_REASON_MAX = 500;

/** The human code of a registration, `REG-0001`. */
export function agencyRegistrationCode(code: number): string {
  return `REG-${String(code).padStart(4, "0")}`;
}

/**
 * `code` in the sign-in's 409 body when the email and password match a person in more than one
 * agency and no agency code was sent (T-1502, D-800). The form then asks for the agency code.
 */
export const AGENCY_REQUIRED = "AGENCY_REQUIRED";

/** What a person types to pick their agency at sign-in: `AGY-0001`, any case, or the bare number. */
export const AGENCY_CODE_PATTERN = /^(?:AGY-)?\d{1,9}$/i;

/** The agency number in what a person typed (`agy-0002` or `2`), or null when it is not one. */
export function parseAgencyCode(text: string): number | null {
  const trimmed = text.trim();
  if (!AGENCY_CODE_PATTERN.test(trimmed)) return null;
  const value = Number(trimmed.replace(/^AGY-/i, ""));
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** The human code of an agency, `AGY-0001`. */
export function agencyCode(code: number): string {
  return `AGY-${String(code).padStart(4, "0")}`;
}
