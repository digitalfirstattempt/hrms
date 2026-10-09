/**
 * The stored form of a user or candidate email: trimmed and lower-case (D-009; T-109, T-110).
 * Use it wherever a user or candidate email is written or looked up; a DB CHECK rejects anything else.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
