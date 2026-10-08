/**
 * The stored form of a user email: trimmed and lower-case (T-109, D-009).
 * Use it wherever a user email is written or looked up; a DB CHECK rejects anything else.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
