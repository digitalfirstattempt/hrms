import { currentMonth } from './performance.service.js';

describe('currentMonth', () => {
  it('is the India month, not the UTC one', () => {
    // 19:00 UTC on 31 Oct is 00:30 on 1 Nov in India.
    expect(currentMonth(new Date('2026-10-31T19:00:00Z'))).toBe('2026-11');
    expect(currentMonth(new Date('2026-10-31T18:00:00Z'))).toBe('2026-10');
  });
});
