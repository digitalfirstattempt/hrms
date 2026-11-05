import { createHash, randomBytes } from 'node:crypto';
import { NotFoundException, type PipeTransform } from '@nestjs/common';

/** What every refused link answers, whatever the reason (unknown, expired, revoked): nothing to tell apart. */
export const LINK_NOT_AVAILABLE =
  'This link is not valid. Ask your First Attempt contact for a new one.';

/** A token is 32 random bytes, base64url: 43 characters. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** A fresh link token (T-830, D-324). Only its hash is stored. */
export function newOnboardingToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Lower-case hex SHA-256 of a token: the stored form and the lookup key. */
export function hashOnboardingToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** True for a string shaped like a token, so a malformed one never reaches the database. */
export function looksLikeToken(value: string): boolean {
  return TOKEN_PATTERN.test(value);
}

/** `@Param('token', ParseOnboardingTokenPipe)`: a malformed token is the same 404 as an unknown one. */
export class ParseOnboardingTokenPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!looksLikeToken(value)) throw new NotFoundException(LINK_NOT_AVAILABLE);
    return value;
  }
}
