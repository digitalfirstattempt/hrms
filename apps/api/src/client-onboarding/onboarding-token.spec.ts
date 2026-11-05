import { NotFoundException } from '@nestjs/common';
import {
  LINK_NOT_AVAILABLE,
  ParseOnboardingTokenPipe,
  hashOnboardingToken,
  looksLikeToken,
  newOnboardingToken,
} from './onboarding-token.js';

describe('onboarding token', () => {
  it('makes a fresh 43-character url-safe token each time', () => {
    const a = newOnboardingToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newOnboardingToken()).not.toBe(a);
    expect(looksLikeToken(a)).toBe(true);
  });

  it('hashes to lower-case hex SHA-256 and never contains the token', () => {
    const token = newOnboardingToken();
    const hash = hashOnboardingToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashOnboardingToken(token));
    expect(hash).not.toContain(token);
  });

  it('refuses a malformed token with the generic 404', () => {
    const pipe = new ParseOnboardingTokenPipe();
    const token = newOnboardingToken();
    expect(pipe.transform(token)).toBe(token);
    for (const bad of ['', 'short', `${token}x`, `${token.slice(1)}!`]) {
      expect(() => pipe.transform(bad)).toThrow(NotFoundException);
      expect(() => pipe.transform(bad)).toThrow(LINK_NOT_AVAILABLE);
    }
  });
});
