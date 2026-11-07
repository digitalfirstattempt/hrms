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

/** Only the Owner of the platform agency reviews registrations (the API checks the agency too). */
export const AGENCY_REGISTRATION_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageAgencyRegistrations(user: { role: Role; agencyId: string }): boolean {
  return AGENCY_REGISTRATION_ROLES.some((r) => r === user.role) && user.agencyId === PLATFORM_AGENCY_ID;
}

/** Hours a verification link stays valid, and the wait before another one is sent to the same address. */
export const AGENCY_VERIFICATION_HOURS = 48;
export const AGENCY_VERIFICATION_RESEND_SECONDS = 60;

export const AGENCY_NAME_MAX = 120;
export const AGENCY_OWNER_NAME_MAX = 120;
export const AGENCY_PASSWORD_MIN = 8;
export const AGENCY_PASSWORD_MAX = 256;
export const AGENCY_REJECTION_REASON_MAX = 500;

/** The human code of a registration, `REG-0001`. */
export function agencyRegistrationCode(code: number): string {
  return `REG-${String(code).padStart(4, "0")}`;
}

/** The human code of an agency, `AGY-0001`. */
export function agencyCode(code: number): string {
  return `AGY-${String(code).padStart(4, "0")}`;
}
