import { createHmac, timingSafeEqual } from 'node:crypto';

/** A person needs at least this long between opening the public inquiry form and sending it (T-2116, D-2312). */
export const INQUIRY_MIN_FILL_MS = 3_000;
/** A stamp older than this is refused: the visitor reloads the page. */
export const INQUIRY_STAMP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const INQUIRY_TOO_FAST =
  'That was sent very quickly. Check the details and send the form again.';
export const INQUIRY_STAMP_STALE =
  'This form has expired. Reload the page and send it again.';

function mac(secret: string, tokenHash: string, issuedAt: number): string {
  return createHmac('sha256', secret)
    .update(`client-inquiry-form.${tokenHash}.${issuedAt}`)
    .digest('base64url');
}

/**
 * When the public form was opened, signed with the server secret so a visitor cannot backdate it: `<ms>.<mac>`,
 * bound to the agency's form token (its hash), so a stamp from another agency's form does not fit.
 */
export function inquiryFormStamp(
  secret: string,
  tokenHash: string,
  issuedAt: number,
): string {
  return `${issuedAt}.${mac(secret, tokenHash, issuedAt)}`;
}

/** `ok`, `fast` (sent under the minimum fill time) or `stale` (forged, malformed, from the future or too old). */
export function checkInquiryFormStamp(
  secret: string,
  tokenHash: string,
  stamp: string,
  now: number,
): 'ok' | 'fast' | 'stale' {
  const match = /^(\d{1,15})\.([A-Za-z0-9_-]{43})$/.exec(stamp);
  if (!match) return 'stale';
  const issuedAt = Number(match[1]);
  const given = Buffer.from(match[2]!);
  const expected = Buffer.from(mac(secret, tokenHash, issuedAt));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return 'stale';
  }
  const age = now - issuedAt;
  if (age < 0 || age > INQUIRY_STAMP_MAX_AGE_MS) return 'stale';
  return age < INQUIRY_MIN_FILL_MS ? 'fast' : 'ok';
}
