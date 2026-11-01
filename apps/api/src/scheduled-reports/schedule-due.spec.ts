import { describe, expect, it } from 'vitest';
import {
  followingDue,
  latestDue,
  reportDates,
  type Cadence,
} from './schedule-due.js';

// 2026-11-02 is a Monday. India is UTC+5:30, so 09:00 IST is 03:30 UTC.
const weekly: Cadence = {
  frequency: 'WEEKLY',
  weekday: 1,
  dayOfMonth: null,
  sendMinute: 9 * 60,
};
const monthly: Cadence = {
  frequency: 'MONTHLY',
  weekday: null,
  dayOfMonth: 5,
  sendMinute: 9 * 60,
};

const iso = (d: Date) => d.toISOString();

describe('latestDue', () => {
  it('weekly: is today once the time has passed on the weekday', () => {
    expect(iso(latestDue(weekly, new Date('2026-11-02T03:30:00Z')))).toBe(
      '2026-11-02T03:30:00.000Z',
    );
  });

  it('weekly: is last week until the time has come on the weekday', () => {
    expect(iso(latestDue(weekly, new Date('2026-11-02T03:29:00Z')))).toBe(
      '2026-10-26T03:30:00.000Z',
    );
  });

  it('weekly: counts back from a later weekday', () => {
    expect(iso(latestDue(weekly, new Date('2026-11-05T10:00:00Z')))).toBe(
      '2026-11-02T03:30:00.000Z',
    );
  });

  it('weekly: uses the India day, not the UTC day (Sunday 20:00 UTC is Monday 01:30 IST)', () => {
    const sunday = { ...weekly, weekday: 7 };
    // Mon 2 Nov 01:30 IST is before 09:00, so the latest Sunday run is 1 Nov 09:00 IST.
    expect(iso(latestDue(sunday, new Date('2026-11-01T20:00:00Z')))).toBe(
      '2026-11-01T03:30:00.000Z',
    );
    expect(iso(latestDue(weekly, new Date('2026-11-01T20:00:00Z')))).toBe(
      '2026-10-26T03:30:00.000Z',
    );
  });

  it('monthly: is this month once the day and time have come', () => {
    expect(iso(latestDue(monthly, new Date('2026-11-05T03:30:00Z')))).toBe(
      '2026-11-05T03:30:00.000Z',
    );
  });

  it('monthly: is last month before the day, across a year end', () => {
    expect(iso(latestDue(monthly, new Date('2026-11-05T03:29:00Z')))).toBe(
      '2026-10-05T03:30:00.000Z',
    );
    expect(iso(latestDue(monthly, new Date('2027-01-03T10:00:00Z')))).toBe(
      '2026-12-05T03:30:00.000Z',
    );
  });
});

describe('followingDue', () => {
  it('adds a week or a month on the same day', () => {
    expect(iso(followingDue(weekly, new Date('2026-11-02T03:30:00Z')))).toBe(
      '2026-11-09T03:30:00.000Z',
    );
    expect(iso(followingDue(monthly, new Date('2026-12-05T03:30:00Z')))).toBe(
      '2027-01-05T03:30:00.000Z',
    );
  });
});

describe('reportDates', () => {
  it('weekly covers the seven days before the due day', () => {
    expect(reportDates('WEEKLY', new Date('2026-11-02T03:30:00Z'))).toEqual({
      from: '2026-10-26',
      to: '2026-11-01',
    });
  });

  it('monthly covers the whole month before, across a year end', () => {
    expect(reportDates('MONTHLY', new Date('2026-11-05T03:30:00Z'))).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    });
    expect(reportDates('MONTHLY', new Date('2027-01-05T03:30:00Z'))).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });
});
