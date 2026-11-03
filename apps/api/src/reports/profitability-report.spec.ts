import { describe, expect, it } from 'vitest';
import { marginBasisPoints } from './profitability-report.js';
import { percentText } from './report-csv.js';

describe('marginBasisPoints', () => {
  it('rounds half up in basis points', () => {
    expect(marginBasisPoints(1_400_000, 900_000)).toBe(6429);
    expect(marginBasisPoints(3, 1)).toBe(3333);
    expect(marginBasisPoints(8, 1)).toBe(1250);
    expect(marginBasisPoints(16, 1)).toBe(625);
  });
  it('is negative for a loss, rounded away from zero, and null with no revenue', () => {
    expect(marginBasisPoints(100, -60)).toBe(-6000);
    expect(marginBasisPoints(3, -1)).toBe(-3333);
    expect(marginBasisPoints(0, -100)).toBeNull();
  });
});

describe('percentText', () => {
  it('writes basis points as a two-decimal percent', () => {
    expect(percentText(6429)).toBe('64.29');
    expect(percentText(5)).toBe('0.05');
    expect(percentText(-5)).toBe('-0.05');
    expect(percentText(0)).toBe('0.00');
  });
});
