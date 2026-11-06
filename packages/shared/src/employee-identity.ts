import { isOwner, type Role } from "./roles.js";

/**
 * The fields of an employee's identity and bank details (T-407, D-096). The first three, UAN and ESIC number are secret:
 * the API keeps them encrypted, shows them masked and logs every reveal. The other three are plain
 * text. Mirrors the Prisma enum `EmployeeIdentityField`.
 */
export const IDENTITY_FIELDS = ["AADHAAR", "PAN", "BANK_ACCOUNT", "BANK_NAME", "IFSC", "ACCOUNT_HOLDER_NAME", "UAN", "ESIC_NUMBER"] as const;
export type IdentityField = (typeof IDENTITY_FIELDS)[number];

export const IDENTITY_FIELD_LABEL: Record<IdentityField, string> = {
  AADHAAR: "Aadhaar number",
  PAN: "PAN",
  BANK_ACCOUNT: "Bank account number",
  BANK_NAME: "Bank name",
  IFSC: "IFSC code",
  ACCOUNT_HOLDER_NAME: "Account holder name",
  UAN: "UAN (PF)",
  ESIC_NUMBER: "ESIC number",
};

/** The fields stored encrypted: shown masked, and the only ones `POST /employees/:id/identity/reveal` accepts. */
export const IDENTITY_SECRET_FIELDS = ["AADHAAR", "PAN", "BANK_ACCOUNT", "UAN", "ESIC_NUMBER"] as const satisfies readonly IdentityField[];
export type IdentitySecretField = (typeof IDENTITY_SECRET_FIELDS)[number];

/** What an identity log row records. Mirrors the Prisma enum `EmployeeIdentityEventKind`. */
export const IDENTITY_EVENT_KINDS = ["REVEALED", "CHANGED"] as const;
export type IdentityEventKind = (typeof IDENTITY_EVENT_KINDS)[number];

/**
 * Roles that read (masked), reveal and write any employee's identity and bank details. Everyone
 * else may only read and reveal their own; a Manager, Team Lead or Recruiter has no access to
 * anyone else's. The API enforces it; the web app only hides the section.
 */
export const IDENTITY_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

export function canManageEmployeeIdentity(role: Role): boolean {
  return IDENTITY_ROLES.some((r) => r === role);
}

/** May this user read (masked) and reveal the identity of employee `employeeId`? Those two roles anyone's, everyone their own. */
export function canReadEmployeeIdentity(user: { id: string; role: Role }, employeeId: string): boolean {
  return canManageEmployeeIdentity(user.role) || user.id === employeeId;
}

/** May this user write it? The Owner anyone's; Accounts anyone's but their own (a payee changing their own bank account is the fraud case, D-096). */
export function canWriteEmployeeIdentity(user: { id: string; role: Role }, employeeId: string): boolean {
  return isOwner(user.role) || (canManageEmployeeIdentity(user.role) && user.id !== employeeId);
}
