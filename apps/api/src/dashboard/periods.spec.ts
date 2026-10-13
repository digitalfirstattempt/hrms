import { periodsAt, weekStartOf } from './periods.js';

describe('weekStartOf', () => {
  it('is the Monday on or before the day', () => {
    expect(weekStartOf('2026-10-12')).toBe('2026-10-12'); // Monday
    expect(weekStartOf('2026-10-14')).toBe('2026-10-12'); // Wednesday
    expect(weekStartOf('2026-10-18')).toBe('2026-10-12'); // Sunday
  });

  it('crosses month and year ends', () => {
    expect(weekStartOf('2026-01-01')).toBe('2025-12-29'); // Thursday
    expect(weekStartOf('2026-10-01')).toBe('2026-09-28');
  });
});

describe('periodsAt', () => {
  it('uses the India date, not the UTC date', () => {
    // 19:00 UTC on Sunday 11 Oct is 00:30 on Monday 12 Oct in India: a new week.
    expect(periodsAt(new Date('2026-10-11T19:00:00Z'))).toEqual({
      today: '2026-10-12',
      weekStart: '2026-10-12',
      monthStart: '2026-10-01',
    });
  });

  it('keeps Sunday evening in the old week', () => {
    // 17:00 UTC on Sunday is 22:30 Sunday in India.
    expect(periodsAt(new Date('2026-10-11T17:00:00Z')).weekStart).toBe(
      '2026-10-05',
    );
  });
});
