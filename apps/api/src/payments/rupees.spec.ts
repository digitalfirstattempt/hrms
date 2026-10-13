import { formatRupees } from './rupees.js';

describe('formatRupees', () => {
  it('groups in the Indian way and drops zero paise', () => {
    expect(formatRupees(9_204_000)).toBe('₹92,040');
    expect(formatRupees(1_000_000_000)).toBe('₹1,00,00,000');
    expect(formatRupees(0)).toBe('₹0');
  });

  it('keeps two digits when there are paise', () => {
    expect(formatRupees(3_500_050)).toBe('₹35,000.50');
    expect(formatRupees(5)).toBe('₹0.05');
  });
});
