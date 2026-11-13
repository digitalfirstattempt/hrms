import { describe, expect, it } from 'vitest';
import { releasablePaise, receiptDueOn } from './payout-release.js';

const inv = (settledPaise: number, offsetPaise = 0, totalPaise = 100000) => ({
  totalPaise,
  settledPaise,
  offsetPaise,
});

describe('releasablePaise', () => {
  it('releases nothing before any receipt', () => {
    expect(releasablePaise(50000, inv(0))).toBe(0);
  });
  it('releases the collected share, rounded down', () => {
    expect(releasablePaise(50000, inv(25000))).toBe(12500);
    expect(releasablePaise(10001, inv(33333))).toBe(3333);
  });
  it('releases all once collected in full', () => {
    expect(releasablePaise(50000, inv(100000))).toBe(50000);
  });
  it('takes credit notes out of both sides', () => {
    // 20,000 credited; 40,000 cash of the 80,000 still owed is half.
    expect(releasablePaise(50000, inv(60000, 20000))).toBe(25000);
  });
  it('releases nothing when nothing is owed or the invoice is fully credited', () => {
    expect(releasablePaise(0, inv(50000))).toBe(0);
    expect(releasablePaise(50000, inv(100000, 100000))).toBe(0);
  });
});

describe('receiptDueOn', () => {
  it('is the receipt date plus 7 days', () => {
    expect(receiptDueOn('2026-11-25')).toBe('2026-12-02');
  });
});
