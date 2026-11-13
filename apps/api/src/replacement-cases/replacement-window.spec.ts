import { describe, expect, it } from 'vitest';
import {
  replacementDaysLeft,
  replacementWindowEnd,
} from './replacement-window.js';

describe('replacementWindowEnd', () => {
  it('starts the same length again from the replacement joining date', () => {
    expect(replacementWindowEnd('2026-01-01', '2026-04-01', '2026-02-10')).toBe(
      '2026-05-11',
    );
  });

  it('is null when the original had no replacement period', () => {
    expect(replacementWindowEnd('2026-01-01', null, '2026-02-10')).toBeNull();
  });
});

describe('replacementDaysLeft', () => {
  it('counts to the deadline and goes negative after it', () => {
    expect(replacementDaysLeft('2026-11-20', '2026-11-17')).toBe(3);
    expect(replacementDaysLeft('2026-11-20', '2026-11-20')).toBe(0);
    expect(replacementDaysLeft('2026-11-20', '2026-11-22')).toBe(-2);
  });
});
