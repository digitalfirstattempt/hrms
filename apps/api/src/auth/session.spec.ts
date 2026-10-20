import type { ConfigService } from '@nestjs/config';
import {
  jwtSecret,
  SESSION_COOKIE,
  sessionCookieName,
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

  describe('sessionCookieName (D-065)', () => {
    it('keeps the base name when WEB_ORIGIN has no port, as in production', () => {
      expect(
        sessionCookieName(
          configWith({ WEB_ORIGIN: 'https://app.example.com' }),
          SESSION_COOKIE,
        ),
      ).toBe('fa_session');
    });

    it('adds the web port on a local stack, so lanes on one host never clash', () => {
      const name = (origin: string) =>
        sessionCookieName(configWith({ WEB_ORIGIN: origin }), SESSION_COOKIE);
      expect(name('http://localhost:3248')).toBe('fa_session_3248');
      expect(name('http://localhost:3249')).toBe('fa_session_3249');
      expect(
        sessionCookieName(
          configWith({ WEB_ORIGIN: 'http://localhost:3248' }),
          'fa_vendor_session',
        ),
      ).toBe('fa_vendor_session_3248');
    });

    it('treats the scheme default port as no port', () => {
      expect(
        sessionCookieName(
          configWith({ WEB_ORIGIN: 'https://app.example.com:443' }),
          SESSION_COOKIE,
        ),
      ).toBe('fa_session');
    });

    it('fails when WEB_ORIGIN is not set', () => {
      expect(() => sessionCookieName(configWith({}), SESSION_COOKIE)).toThrow(
        'Missing WEB_ORIGIN',
      );
    });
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

    it.each([
      'change-me-to-a-long-random-string',
      'CHANGE-ME-to-a-long-random-string',
      'Change-Me-' + 'x'.repeat(30),
    ])(
      'refuses the .env.example placeholder %j and says how to fix it',
      (value) => {
        expect(() => jwtSecret(configWith({ JWT_SECRET: value }))).toThrow(
          'JWT_SECRET is still the placeholder from .env.example. Generate a real one with `openssl rand -base64 48` and set it in your .env.',
        );
      },
    );

    it('accepts a random secret that merely contains change-me', () => {
      const secret = 'x'.repeat(20) + 'change-me' + 'y'.repeat(20);
      expect(jwtSecret(configWith({ JWT_SECRET: secret }))).toBe(secret);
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
