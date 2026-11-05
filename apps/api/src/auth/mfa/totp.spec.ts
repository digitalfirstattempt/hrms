import { MFA_RECOVERY_CODE_LENGTH } from '@fa/shared';
import {
  base32Decode,
  base32Encode,
  codeForStep,
  generateRecoveryCode,
  generateSecret,
  normalizeRecoveryCode,
  otpauthUrl,
  stepOf,
  verifyTotp,
} from './totp.js';

/** RFC 6238 appendix B secret "12345678901234567890" in base32 (SHA-1 vectors). */
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('totp', () => {
  it('matches the RFC 6238 SHA-1 vectors (last six digits)', () => {
    const at = (seconds: number) =>
      codeForStep(RFC_SECRET, Math.floor(seconds / 30));
    expect(at(59)).toBe('287082');
    expect(at(1111111109)).toBe('081804');
    expect(at(1111111111)).toBe('050471');
    expect(at(1234567890)).toBe('005924');
    expect(at(2000000000)).toBe('279037');
  });

  it('round-trips base32 and refuses other characters', () => {
    const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 253]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    expect(base32Decode('mzxw6===')).toEqual(Buffer.from('foo'));
    expect(() => base32Decode('1!')).toThrow();
  });

  it('makes a 32-character base32 secret each time', () => {
    const a = generateSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateSecret()).not.toBe(a);
  });

  it('accepts the current step and one step of drift, nothing more', () => {
    const now = new Date(1_700_000_000_000);
    const step = stepOf(now);
    expect(
      verifyTotp(RFC_SECRET, codeForStep(RFC_SECRET, step), now, null),
    ).toBe(step);
    expect(
      verifyTotp(RFC_SECRET, codeForStep(RFC_SECRET, step - 1), now, null),
    ).toBe(step - 1);
    expect(
      verifyTotp(RFC_SECRET, codeForStep(RFC_SECRET, step + 1), now, null),
    ).toBe(step + 1);
    expect(
      verifyTotp(RFC_SECRET, codeForStep(RFC_SECRET, step + 2), now, null),
    ).toBeNull();
    expect(
      verifyTotp(RFC_SECRET, codeForStep(RFC_SECRET, step - 2), now, null),
    ).toBeNull();
  });

  it('refuses a step already used, or an earlier one', () => {
    const now = new Date(1_700_000_000_000);
    const step = stepOf(now);
    const code = codeForStep(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, code, now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, now, step + 1)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, now, step - 1)).toBe(step);
  });

  it('refuses text that is not six digits', () => {
    const now = new Date(1_700_000_000_000);
    expect(verifyTotp(RFC_SECRET, '12345', now, null)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '1234567', now, null)).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', now, null)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '', now, null)).toBeNull();
  });

  it('builds the authenticator link', () => {
    const url = new URL(
      otpauthUrl('First Attempt', 'deepa@example.com', 'ABC234'),
    );
    expect(url.protocol).toBe('otpauth:');
    expect(url.host).toBe('totp');
    expect(decodeURIComponent(url.pathname)).toBe(
      '/First Attempt:deepa@example.com',
    );
    expect(url.searchParams.get('secret')).toBe('ABC234');
    expect(url.searchParams.get('issuer')).toBe('First Attempt');
    expect(url.searchParams.get('digits')).toBe('6');
    expect(url.searchParams.get('period')).toBe('30');
  });

  it('makes readable recovery codes and normalises what is typed', () => {
    const code = generateRecoveryCode();
    expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(code.replace('-', '')).toHaveLength(MFA_RECOVERY_CODE_LENGTH);
    expect(normalizeRecoveryCode(code.toLowerCase())).toBe(
      code.replace('-', ''),
    );
    expect(normalizeRecoveryCode(` ${code.replace('-', ' ')} `)).toBe(
      code.replace('-', ''),
    );
    expect(normalizeRecoveryCode('123456')).toBeNull();
    expect(normalizeRecoveryCode('AAAAA-0OIL1')).toBeNull();
  });
});
