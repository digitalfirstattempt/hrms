import { randomBytes } from 'node:crypto';

/** A fresh public apply-link token: 32 random bytes, 43 base64url characters (T-1645, D-1190). */
export function newApplyToken(): string {
  return randomBytes(32).toString('base64url');
}
