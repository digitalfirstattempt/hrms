import type { Role } from "./roles.js";

/**
 * Multi-factor sign-in (T-866, F-133, D-315 to D-317). The second factor is a time-based one-time
 * code from an authenticator app (TOTP), with one-time recovery codes as the way back in: the
 * agency has no SMS or email provider to send a code (D-019).
 */

/** Roles that must enrol when the agency turns enforcement on: the ones that see money, pay or every record. */
export const MFA_REQUIRED_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

export function mfaRequiredForRole(role: Role): boolean {
  return (MFA_REQUIRED_ROLES as readonly Role[]).includes(role);
}

/** Digits in an authenticator code. */
export const MFA_CODE_DIGITS = 6;
/** Seconds one authenticator code lasts. */
export const MFA_STEP_SECONDS = 30;
/** Recovery codes made at enrolment and when they are made again. */
export const MFA_RECOVERY_CODE_COUNT = 10;
/** Characters of a recovery code without its dash; it is shown as `XXXXX-XXXXX`. */
export const MFA_RECOVERY_CODE_LENGTH = 10;

/** What happened to a person's second factor. Prisma enum `MfaEventKind`. */
export const MFA_EVENT_KINDS = ["ENROLLED", "DISABLED", "RESET", "RECOVERY_CODE_USED", "RECOVERY_CODES_RENEWED"] as const;
export type MfaEventKind = (typeof MFA_EVENT_KINDS)[number];

export const MFA_EVENT_LABEL: Record<MfaEventKind, string> = {
  ENROLLED: "Two-step verification turned on",
  DISABLED: "Two-step verification turned off",
  RESET: "Two-step verification reset by the Owner",
  RECOVERY_CODE_USED: "Recovery code used",
  RECOVERY_CODES_RENEWED: "New recovery codes made",
};
