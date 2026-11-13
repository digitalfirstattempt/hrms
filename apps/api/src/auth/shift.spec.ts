import { OUTSIDE_SHIFT } from '@fa/shared';
import {
  assertWithinShift,
  formatShiftTime,
  isWithinShift,
  kolkataMinuteOfDay,
  OutsideShiftException,
  parseShiftTime,
  SHIFT_TIME_PATTERN,
} from './shift.js';

describe('shift times', () => {
  it('reads the minute of the day in Asia/Kolkata, not UTC', () => {
    // 20:00 UTC is 01:30 the next day in India.
    expect(kolkataMinuteOfDay(new Date('2026-10-10T20:00:00Z'))).toBe(90);
    expect(kolkataMinuteOfDay(new Date('2026-10-10T04:30:00Z'))).toBe(600);
  });

  it('formats and parses HH:MM', () => {
    expect(formatShiftTime(0)).toBe('00:00');
    expect(formatShiftTime(570)).toBe('09:30');
    expect(formatShiftTime(1439)).toBe('23:59');
    expect(parseShiftTime('09:30')).toBe(570);
    expect(parseShiftTime('23:59')).toBe(1439);
  });

  it('accepts only 24-hour HH:MM', () => {
    for (const ok of ['00:00', '09:30', '23:59']) {
      expect(SHIFT_TIME_PATTERN.test(ok)).toBe(true);
    }
    for (const bad of ['24:00', '9:30', '09:60', '09:30:00', '']) {
      expect(SHIFT_TIME_PATTERN.test(bad)).toBe(false);
    }
  });
});

describe('isWithinShift', () => {
  it('includes the start and excludes the end of a day shift', () => {
    expect(isWithinShift(600, 1080, 599)).toBe(false);
    expect(isWithinShift(600, 1080, 600)).toBe(true);
    expect(isWithinShift(600, 1080, 1079)).toBe(true);
    expect(isWithinShift(600, 1080, 1080)).toBe(false);
  });

  it('wraps past midnight when the end is before the start', () => {
    // 22:00 to 06:00
    expect(isWithinShift(1320, 360, 1319)).toBe(false);
    expect(isWithinShift(1320, 360, 1320)).toBe(true);
    expect(isWithinShift(1320, 360, 0)).toBe(true);
    expect(isWithinShift(1320, 360, 359)).toBe(true);
    expect(isWithinShift(1320, 360, 360)).toBe(false);
    expect(isWithinShift(1320, 360, 720)).toBe(false);
  });
});

describe('assertWithinShift', () => {
  const tenAmIst = new Date('2026-10-10T04:30:00Z');
  const sevenPmIst = new Date('2026-10-10T13:30:00Z');
  const shift = { shiftStartMinute: 600, shiftEndMinute: 1080 };

  it('lets anyone with no shift through at any time', () => {
    expect(() =>
      assertWithinShift(
        { role: 'RECRUITER', shiftStartMinute: null, shiftEndMinute: null },
        sevenPmIst,
      ),
    ).not.toThrow();
  });

  it('lets a person through inside their shift', () => {
    expect(() =>
      assertWithinShift({ role: 'RECRUITER', ...shift }, tenAmIst),
    ).not.toThrow();
  });

  it('refuses every role but the Owner outside their shift', () => {
    for (const role of ['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const) {
      expect(() => assertWithinShift({ role, ...shift }, sevenPmIst)).toThrow(
        OutsideShiftException,
      );
    }
    expect(() =>
      assertWithinShift({ role: 'BOSS', ...shift }, sevenPmIst),
    ).not.toThrow();
  });

  it('answers 403 with the OUTSIDE_SHIFT code and a sentence with the times', () => {
    const error = new OutsideShiftException(1320, 360);
    expect(error.getStatus()).toBe(403);
    expect(error.getResponse()).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      code: OUTSIDE_SHIFT,
      message:
        'You can use the app only during your shift, 22:00 to 06:00 India time.',
    });
  });
});

{
  describe('Auth: shift windows', () => {
    it('tells whether a minute is inside a day shift or an overnight one', () => {
      expect(isWithinShift(600, 1080, 600)).toBe(true);
      expect(isWithinShift(600, 1080, 1079)).toBe(true);
      expect(isWithinShift(600, 1080, 1080)).toBe(false);
      expect(isWithinShift(600, 1080, 599)).toBe(false);
      expect(isWithinShift(1320, 360, 1380)).toBe(true);
      expect(isWithinShift(1320, 360, 300)).toBe(true);
      expect(isWithinShift(1320, 360, 720)).toBe(false);
      expect(isWithinShift(600, 1080, 600 + 1440)).toBe(true);
      expect(isWithinShift(600, 1080, -840)).toBe(true);
    });
  });
}
