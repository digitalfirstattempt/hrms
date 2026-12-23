import {
  addDays,
  daysBetween,
  fromDbDate,
  indiaDay,
  indiaDayTime,
  indiaDayRange,
  indiaDayStart,
  isRealDay,
  monthEndOf,
  monthLabel,
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from './date-only.js';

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

describe('month helpers', () => {
  it('finds the month start and the next one', () => {
    expect(monthStartOf('2026-10-31')).toBe('2026-10-01');
    expect(nextMonthStartOf('2026-10-31')).toBe('2026-11-01');
    expect(nextMonthStartOf('2026-12-15')).toBe('2027-01-01');
  });

  it('finds the last day, leap years included', () => {
    expect(monthEndOf('2026-10-01')).toBe('2026-10-31');
    expect(monthEndOf('2026-12-15')).toBe('2026-12-31');
    expect(monthEndOf('2024-02-10')).toBe('2024-02-29');
    expect(monthEndOf('2026-02-10')).toBe('2026-02-28');
    expect(monthEndOf('2026-04-30')).toBe('2026-04-30');
  });

  it('names a month in words', () => {
    expect(monthLabel('2026-10')).toBe('October 2026');
    expect(monthLabel('2027-01')).toBe('January 2027');
  });
});

describe('indiaDayStart', () => {
  it('is midnight IST as a UTC instant', () => {
    expect(indiaDayStart('2026-10-12').toISOString()).toBe(
      '2026-10-11T18:30:00.000Z',
    );
  });
});

describe('indiaDayRange', () => {
  it('spans one India day: 00:00 +05:30 to the next 00:00 +05:30', () => {
    const { gte, lt } = indiaDayRange('2026-10-11');
    expect(gte.toISOString()).toBe('2026-10-10T18:30:00.000Z');
    expect(lt.toISOString()).toBe('2026-10-11T18:30:00.000Z');
  });

  it('crosses a month end', () => {
    expect(indiaDayRange('2026-10-31').lt.toISOString()).toBe(
      '2026-10-31T18:30:00.000Z',
    );
  });
});

describe('daysBetween', () => {
  it('counts calendar days, across a month and a leap day', () => {
    expect(daysBetween('2026-10-09', '2026-10-09')).toBe(0);
    expect(daysBetween('2026-09-28', '2026-10-03')).toBe(5);
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2);
  });

  it('is negative when the end is earlier', () => {
    expect(daysBetween('2026-10-09', '2026-10-07')).toBe(-2);
  });
});

describe('isRealDay', () => {
  it.each([
    '2026-10-28',
    '2028-02-29',
    '2026-02-28',
    '2026-12-31',
    '2026-01-01',
  ])('accepts %s', (day) => expect(isRealDay(day)).toBe(true));

  it.each([
    '2026-02-31', // rolls over to 3 March
    '2026-02-29', // 2026 is not a leap year
    '2026-04-31',
    '2026-13-01', // Invalid Date
    '2026-00-10',
    '2026-10-00',
    '2026-10-32',
    '2026-00-00',
    '',
    'tomorrow',
    '2026-1-1', // not `YYYY-MM-DD`
    '20261001',
  ])('refuses %s', (day) => expect(isRealDay(day)).toBe(false));
});

describe('indiaDayTime (T-2512)', () => {
  it.each([
    ['2026-12-20T04:30:00Z', '2026-12-20 10:00'],
    ['2026-12-31T18:29:59Z', '2026-12-31 23:59'],
    ['2026-12-31T18:30:00Z', '2027-01-01 00:00'],
  ])('reads %s as %s', (at, text) => {
    expect(indiaDayTime(new Date(at))).toBe(text);
  });
});
