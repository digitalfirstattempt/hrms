import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  MFA_CODE_DIGITS,
  MFA_RECOVERY_CODE_LENGTH,
  MFA_STEP_SECONDS,
} from '@fa/shared';

/**
 * TOTP (RFC 6238, HMAC-SHA1, 6 digits, 30 seconds) on `node:crypto`, no dependency (D-327).
 * Pure functions: the clock is an argument. Nothing here logs or throws a secret or a code.
 */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const SECRET_BYTES = 20;
/** Codes from one step before and one after the current step are accepted (clock drift). */
const DRIFT_STEPS = 1;

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text.replace(/=+$/, '').toUpperCase()) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('Not a base32 text.');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new random secret, base32 (what an authenticator app takes). */
export function generateSecret(): string {
  return base32Encode(randomBytes(SECRET_BYTES));
}

/** The time step a moment falls in. */
export function stepOf(now: Date): number {
  return Math.floor(now.getTime() / 1000 / MFA_STEP_SECONDS);
}

/** The code for one step (RFC 4226 dynamic truncation). */
export function codeForStep(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 15;
  const binary =
    (((mac[offset] ?? 0) & 0x7f) << 24) |
    (((mac[offset + 1] ?? 0) & 0xff) << 16) |
    (((mac[offset + 2] ?? 0) & 0xff) << 8) |
    ((mac[offset + 3] ?? 0) & 0xff);
  return String(binary % 10 ** MFA_CODE_DIGITS).padStart(MFA_CODE_DIGITS, '0');
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The step a code is valid for, or null. Only steps after `lastStep` count, so a code that was
 * accepted once (or an earlier one) is refused: no replay inside the drift window.
 */
export function verifyTotp(
  secret: string,
  code: string,
  now: Date,
  lastStep: number | null,
): number | null {
  if (!new RegExp(`^\\d{${MFA_CODE_DIGITS}}$`).test(code)) return null;
  const current = stepOf(now);
  let matched: number | null = null;
  for (
    let step = current - DRIFT_STEPS;
    step <= current + DRIFT_STEPS;
    step++
  ) {
    // Every step is compared, so the time taken does not tell which one matched.
    if (sameText(codeForStep(secret, step), code) && matched === null) {
      matched = step;
    }
  }
  if (matched === null) return null;
  return lastStep !== null && matched <= lastStep ? null : matched;
}

/** The `otpauth://` link an authenticator app reads from a QR code. */
export function otpauthUrl(
  issuer: string,
  account: string,
  secret: string,
): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const query = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(MFA_CODE_DIGITS),
    period: String(MFA_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/** No 0, O, 1, I or L: a code read from paper cannot be mistaken. */
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** A recovery code as shown: `XXXXX-XXXXX`. */
export function generateRecoveryCode(): string {
  const bytes = randomBytes(MFA_RECOVERY_CODE_LENGTH);
  let text = '';
  for (const byte of bytes) {
    text += RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length];
  }
  const half = MFA_RECOVERY_CODE_LENGTH / 2;
  return `${text.slice(0, half)}-${text.slice(half)}`;
}

/** What a person typed, upper-cased with the dash and spaces taken out; null when it is not a recovery code. */
export function normalizeRecoveryCode(input: string): string | null {
  const plain = input.replace(/[\s-]/g, '').toUpperCase();
  return new RegExp(
    `^[${RECOVERY_ALPHABET}]{${MFA_RECOVERY_CODE_LENGTH}}$`,
  ).test(plain)
    ? plain
    : null;
}
