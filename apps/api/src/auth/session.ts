import type { ConfigService } from '@nestjs/config';
import type { CookieOptions } from 'express';

/** Name of the httpOnly cookie that carries the session JWT (D-007). */
export const SESSION_COOKIE = 'fa_session';

/** `JWT_SECRET`, refused when shorter than 32 characters so a weak secret fails at startup. */
export function jwtSecret(config: ConfigService): string {
  const secret = config.getOrThrow<string>('JWT_SECRET');
  if (secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters long.');
  }
  return secret;
}

/** Session lifetime from `JWT_EXPIRES_IN`, in seconds. Used for both the JWT and the cookie. */
export function sessionTtlSeconds(config: ConfigService): number {
  const ttl = Number(config.getOrThrow<string>('JWT_EXPIRES_IN'));
  if (!Number.isInteger(ttl) || ttl <= 0) {
    throw new Error(
      'JWT_EXPIRES_IN must be a whole number of seconds, for example 43200.',
    );
  }
  return ttl;
}

/**
 * Cookie flags shared by login (set) and logout (clear), so the browser matches them.
 * `Secure` follows the `WEB_ORIGIN` scheme (T-020, D-021): an `https:` site gets it, local
 * `http://localhost` does not, whatever `NODE_ENV` is.
 */
export function sessionCookieOptions(config: ConfigService): CookieOptions {
  const webOrigin = new URL(config.getOrThrow<string>('WEB_ORIGIN'));
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: webOrigin.protocol === 'https:',
    path: '/',
  };
}
