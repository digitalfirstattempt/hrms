import type { ConfigService } from '@nestjs/config';
import type { CookieOptions } from 'express';

/**
 * Name of the httpOnly cookie that carries the session JWT (D-007). Set and read under
 * `sessionCookieName(config, SESSION_COOKIE)`, which adds the web port on a local stack (D-065).
 */
export const SESSION_COOKIE = 'fa_session';

/**
 * The name a session cookie goes by on this deployment (T-520, D-065): `base` when `WEB_ORIGIN`
 * has no port (production, `https://app.<domain>`), else `base_<port>`, e.g. `fa_session_3248`.
 * Browsers keep cookies per host, not per port, so two local stacks on `localhost` would
 * otherwise overwrite each other's session.
 */
export function sessionCookieName(config: ConfigService, base: string): string {
  const { port } = new URL(config.getOrThrow<string>('WEB_ORIGIN'));
  return port ? `${base}_${port}` : base;
}

/** The `JWT_SECRET` value `.env.example` ships with. Anything starting with it is a placeholder. */
const PLACEHOLDER_SECRET_PREFIX = 'change-me';

/**
 * `JWT_SECRET`, refused at startup when it is shorter than 32 characters or still the
 * `change-me...` placeholder from `.env.example`, which is public and would let anyone forge a
 * session. The error names the fix: `openssl rand -base64 48`.
 */
export function jwtSecret(config: ConfigService): string {
  const secret = config.getOrThrow<string>('JWT_SECRET');
  if (secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters long.');
  }
  if (secret.toLowerCase().startsWith(PLACEHOLDER_SECRET_PREFIX)) {
    throw new Error(
      'JWT_SECRET is still the placeholder from .env.example. Generate a real one with `openssl rand -base64 48` and set it in your .env.',
    );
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
