import { monthlyPaise } from './dashboard-math.js';

describe('monthlyPaise', () => {
  it('keeps a monthly price', () => {
    expect(monthlyPaise('MONTHLY', 499900)).toBe(499900);
  });

  it('spreads a yearly price over twelve months', () => {
    expect(monthlyPaise('YEARLY', 1200000)).toBe(100000);
    expect(monthlyPaise('YEARLY', 100)).toBe(8);
  });

  it('is zero for nothing', () => {
    expect(monthlyPaise('YEARLY', 0)).toBe(0);
  });
});
