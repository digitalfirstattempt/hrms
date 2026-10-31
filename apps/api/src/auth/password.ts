import argon2 from 'argon2';

/** argon2id hash of a plain password. Store only the result; never store or log the input. */
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export function verifyPassword(
  hash: string,
  password: string,
): Promise<boolean> {
  return argon2.verify(hash, password);
}

/** Sentences shared by the staff and the vendor "change password" (T-787, T-706). */
export const WRONG_CURRENT_PASSWORD = 'Your current password is incorrect.';
export const SAME_PASSWORD =
  'Choose a password different from your current one.';
export const PASSWORD_CHANGED_ELSEWHERE =
  'Your password was just changed. Please sign in again.';
