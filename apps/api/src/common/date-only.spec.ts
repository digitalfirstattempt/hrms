import { addDays, fromDbDate, indiaDay, toDbDate } from './date-only.js';

describe('toDbDate and fromDbDate', () => {
  it('round-trip a business date through UTC midnight', () => {
    expect(toDbDate('2026-10-09').toISOString()).toBe(
      '2026-10-09T00:00:00.000Z',
    );
    expect(fromDbDate(toDbDate('2026-10-09'))).toBe('2026-10-09');
  });

  it('pass null and undefined through', () => {
    expect(toDbDate(null)).toBeNull();
    expect(toDbDate(undefined)).toBeUndefined();
    expect(fromDbDate(null)).toBeNull();
  });
});

describe('indiaDay', () => {
  it('is the date in India, not in UTC', () => {
    // 19:00 UTC on 8 Oct is 00:30 IST on 9 Oct.
    expect(indiaDay(new Date('2026-10-08T19:00:00Z'))).toBe('2026-10-09');
    // 18:00 UTC on 8 Oct is 23:30 IST, still 8 Oct.
    expect(indiaDay(new Date('2026-10-08T18:00:00Z'))).toBe('2026-10-08');
  });

  it('carries over a month end', () => {
    // 31 Oct 2026, 20:00 UTC is already 1 Nov in India.
    expect(indiaDay(new Date('2026-10-31T20:00:00Z'))).toBe('2026-11-01');
  });

  it('gives the @db.Date value tasks compare against', () => {
    expect(
      toDbDate(indiaDay(new Date('2026-10-09T20:00:00Z'))).toISOString(),
    ).toBe('2026-10-10T00:00:00.000Z');
  });
});

describe('addDays', () => {
  it('moves across month and year ends, forward and back', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
  });
});
