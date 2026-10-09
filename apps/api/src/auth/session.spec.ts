import type { ConfigService } from '@nestjs/config';
import {
  jwtSecret,
  SESSION_COOKIE,
  sessionCookieOptions,
  sessionTtlSeconds,
} from './session.js';

/** A ConfigService stand-in that reads from a plain map, like the real one reads env vars. */
function configWith(values: Record<string, string>): ConfigService {
  return {
    get: (key: string) => values[key],
    getOrThrow: (key: string) => {
      if (!(key in values)) throw new Error(`Missing ${key}`);
      return values[key];
    },
  } as unknown as ConfigService;
}

describe('session', () => {
  it('names the cookie fa_session', () => {
    expect(SESSION_COOKIE).toBe('fa_session');
  });

  describe('jwtSecret', () => {
    it('returns a secret of 32 characters or more', () => {
      const secret = 'a'.repeat(32);
      expect(jwtSecret(configWith({ JWT_SECRET: secret }))).toBe(secret);
    });

    it('refuses a secret shorter than 32 characters', () => {
      expect(() =>
        jwtSecret(configWith({ JWT_SECRET: 'a'.repeat(31) })),
      ).toThrow('JWT_SECRET must be at least 32 characters long.');
    });

    it('fails when JWT_SECRET is not set', () => {
      expect(() => jwtSecret(configWith({}))).toThrow('Missing JWT_SECRET');
    });
  });

  describe('sessionTtlSeconds', () => {
    it('returns JWT_EXPIRES_IN as a number of seconds', () => {
      expect(sessionTtlSeconds(configWith({ JWT_EXPIRES_IN: '43200' }))).toBe(
        43200,
      );
    });

    it.each(['0', '-60', '1.5', '12h', ''])(
      'refuses JWT_EXPIRES_IN=%j',
      (value) => {
        expect(() =>
          sessionTtlSeconds(configWith({ JWT_EXPIRES_IN: value })),
        ).toThrow(
          'JWT_EXPIRES_IN must be a whole number of seconds, for example 43200.',
        );
      },
    );
  });

  describe('sessionCookieOptions', () => {
    it('is httpOnly, SameSite=Lax, path / and not Secure for an http WEB_ORIGIN', () => {
      expect(
        sessionCookieOptions(
          configWith({ WEB_ORIGIN: 'http://localhost:3000' }),
        ),
      ).toEqual({ httpOnly: true, sameSite: 'lax', secure: false, path: '/' });
    });

    it('is Secure for an https WEB_ORIGIN', () => {
      expect(
        sessionCookieOptions(
          configWith({ WEB_ORIGIN: 'https://app.example.com' }),
        ),
      ).toEqual({ httpOnly: true, sameSite: 'lax', secure: true, path: '/' });
    });

    it('ignores NODE_ENV', () => {
      expect(
        sessionCookieOptions(
          configWith({
            WEB_ORIGIN: 'http://localhost:3000',
            NODE_ENV: 'production',
          }),
        ).secure,
      ).toBe(false);
      expect(
        sessionCookieOptions(
          configWith({
            WEB_ORIGIN: 'https://app.example.com',
            NODE_ENV: 'development',
          }),
        ).secure,
      ).toBe(true);
    });

    it('fails when WEB_ORIGIN is not set', () => {
      expect(() => sessionCookieOptions(configWith({}))).toThrow(
        'Missing WEB_ORIGIN',
      );
    });
  });
});
