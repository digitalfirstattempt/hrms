import { describe, expect, it } from 'vitest';
import {
  INQUIRY_MIN_FILL_MS,
  INQUIRY_STAMP_MAX_AGE_MS,
  checkInquiryFormStamp,
  inquiryFormStamp,
} from './inquiry-form-stamp.js';

const SECRET = 'a'.repeat(48);
const HASH = 'form-token-hash';
const T = 1_800_000_000_000;

describe('public inquiry form stamp (T-2116)', () => {
  const stamp = inquiryFormStamp(SECRET, HASH, T);

  it('accepts a stamp after the minimum fill time and within a day', () => {
    expect(
      checkInquiryFormStamp(SECRET, HASH, stamp, T + INQUIRY_MIN_FILL_MS),
    ).toBe('ok');
    expect(
      checkInquiryFormStamp(SECRET, HASH, stamp, T + INQUIRY_STAMP_MAX_AGE_MS),
    ).toBe('ok');
  });

  it('calls a send under the minimum fill time fast', () => {
    expect(
      checkInquiryFormStamp(SECRET, HASH, stamp, T + INQUIRY_MIN_FILL_MS - 1),
    ).toBe('fast');
  });

  it('refuses an old, future, backdated, foreign or malformed stamp', () => {
    expect(
      checkInquiryFormStamp(
        SECRET,
        HASH,
        stamp,
        T + INQUIRY_STAMP_MAX_AGE_MS + 1,
      ),
    ).toBe('stale');
    expect(checkInquiryFormStamp(SECRET, HASH, stamp, T - 1)).toBe('stale');
    const backdated = `${T - 10_000}.${stamp.split('.')[1]}`;
    expect(checkInquiryFormStamp(SECRET, HASH, backdated, T)).toBe('stale');
    expect(checkInquiryFormStamp(SECRET, 'other-hash', stamp, T + 5_000)).toBe(
      'stale',
    );
    expect(checkInquiryFormStamp('b'.repeat(48), HASH, stamp, T + 5_000)).toBe(
      'stale',
    );
    expect(checkInquiryFormStamp(SECRET, HASH, 'nonsense', T)).toBe('stale');
  });
});
