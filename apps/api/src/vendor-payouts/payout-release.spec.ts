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

describe('releasablePaise for a percent payout (T-1729)', () => {
  const pct = { kind: 'PERCENT_OF_CTC' as const, basisPoints: 1000 };
  it('pays the percent of the amount received, not a scaled share of it', () => {
    // 50,000 of 100,000 received; 10 percent of the receipt is 5,000 (owed 8,000), not 8,000 x 50% = 4,000.
    expect(releasablePaise(8000, inv(50000), pct)).toBe(5000);
  });
  it('never exceeds what is owed', () => {
    expect(releasablePaise(3000, inv(50000), pct)).toBe(3000);
  });
  it('releases all once collected in full, and nothing before a receipt', () => {
    expect(releasablePaise(8000, inv(100000), pct)).toBe(8000);
    expect(releasablePaise(8000, inv(0), pct)).toBe(0);
  });
  it('takes credit notes out of the money collected', () => {
    expect(releasablePaise(8000, inv(60000, 20000), pct)).toBe(4000);
  });
  it('still scales a flat payout by the collected share', () => {
    expect(
      releasablePaise(8000, inv(50000), { kind: 'FLAT', basisPoints: null }),
    ).toBe(4000);
  });
});

describe('releasablePaise rounding, cap and realistic amounts (T-1729)', () => {
  const pct = { kind: 'PERCENT_OF_CTC' as const, basisPoints: 833 };
  it('rounds a percent release down on a non-divisible amount', () => {
    // 33,333 x 833 / 10,000 = 2,776.6 paise: floor, never up.
    expect(releasablePaise(100000, inv(33333), pct)).toBe(2776);
  });
  it('rounds a flat release down on a non-divisible amount', () => {
    expect(releasablePaise(10001, inv(33333))).toBe(3333);
  });
  it('never releases more than is owed, flat or percent', () => {
    expect(releasablePaise(1000, inv(99999))).toBeLessThanOrEqual(1000);
    expect(releasablePaise(1000, inv(99999), pct)).toBeLessThanOrEqual(1000);
  });
  it('pins the D-1729 basis on a CTC-based payout (open Owner question)', () => {
    // CTC 6,00,000 rupees at 10 percent owes 60,000 rupees; the client invoice is 50,000 rupees, half received.
    const invoice = inv(2_500_000, 0, 5_000_000);
    const rate = { kind: 'PERCENT_OF_CTC' as const, basisPoints: 1000 };
    // D-1729 applies the percent to the money received (25,000 rupees): 2,500 rupees.
    expect(releasablePaise(6_000_000, invoice, rate)).toBe(250_000);
    // A flat payout of the same owed amount releases half.
    expect(releasablePaise(6_000_000, invoice)).toBe(3_000_000);
  });
});

describe('receiptDueOn', () => {
  it('is the receipt date plus 7 days', () => {
    expect(receiptDueOn('2026-11-25')).toBe('2026-12-02');
  });
});
