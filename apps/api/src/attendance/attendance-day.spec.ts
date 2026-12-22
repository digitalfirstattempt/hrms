import type { Prisma } from '../generated/prisma/client.js';
import {
  attendanceDay,
  attendanceStatus,
  breakExcessMinutes,
  breakMinutes,
  breaksUntil,
  canCheckInNow,
  idleBreakStart,
  isHalfOn,
  lateMinutes,
  onFullLeave,
  onOpenDay,
  openDays,
  shiftEndAt,
  workedMinutes,
} from './attendance-day.js';

const NO_SHIFT = { shiftStartMinute: null, shiftEndMinute: null };
const DAY_SHIFT = {
  shiftStartMinute: 9 * 60 + 30,
  shiftEndMinute: 18 * 60 + 30,
};
const NIGHT_SHIFT = { shiftStartMinute: 22 * 60, shiftEndMinute: 6 * 60 };

/** India is UTC+05:30: 04:00 UTC is 09:30 India time. */
const at = (iso: string) => new Date(iso);

describe('onOpenDay (T-2507)', () => {
  const END = Symbol('shiftEndMinute');
  const fields = {
    shiftEndMinute: END,
  } as unknown as Prisma.UserFieldRefs;
  type Shift = {
    shiftStartMinute: number | null;
    shiftEndMinute: number | null;
  };
  type Test = Partial<Record<'gte' | 'gt' | 'lt' | 'lte', unknown>> | null;
  type UserWhere = Partial<Record<keyof Shift, Test>> & { OR?: UserWhere[] };

  /** What Postgres answers for the filter: a comparison with null never matches. */
  const matches = (where: UserWhere, shift: Shift): boolean =>
    (where.OR ? where.OR.some((w) => matches(w, shift)) : true) &&
    (['shiftStartMinute', 'shiftEndMinute'] as const).every((key) => {
      const test = where[key];
      if (test === undefined) return true;
      const value = shift[key];
      if (test === null) return value === null;
      return Object.entries(test).every(([op, raw]) => {
        const other = raw === END ? shift.shiftEndMinute : (raw as number);
        if (value === null || other === null) return false;
        if (op === 'gte') return value >= other;
        if (op === 'gt') return value > other;
        if (op === 'lt') return value < other;
        return value <= other;
      });
    });

  it.each([
    ['no shift', NO_SHIFT],
    ['a day shift', DAY_SHIFT],
    ['an overnight shift', NIGHT_SHIFT],
    [
      'a shift from noon to midnight',
      { shiftStartMinute: 720, shiftEndMinute: 0 },
    ],
    ['a round-the-clock shift', { shiftStartMinute: 360, shiftEndMinute: 360 }],
    ['a start only', { shiftStartMinute: 360, shiftEndMinute: null }],
  ])('picks the one day attendanceDay gives for %s', (_, shift) => {
    for (const now of [
      '2026-10-09T18:30:00Z', // 00:00 in India on the 10th
      '2026-10-09T20:30:00Z', // 02:00
      '2026-10-10T00:29:00Z', // 05:59
      '2026-10-10T00:30:00Z', // 06:00
      '2026-10-10T17:30:00Z', // 23:00
    ].map(at)) {
      const where = onOpenDay(now, fields) as {
        OR: { day: Date; user: UserWhere }[];
      };
      const days = where.OR.filter((w) => matches(w.user, shift)).map((w) =>
        w.day.toISOString().slice(0, 10),
      );
      expect(days).toEqual([attendanceDay(shift, now)]);
      expect(openDays(now).map(Number)).toContain(Date.parse(days[0]));
    }
  });
});

describe('attendanceDay', () => {
  it('is the India date, not the UTC date', () => {
    // 20:00 UTC on the 9th is 01:30 on the 10th in India.
    expect(attendanceDay(NO_SHIFT, at('2026-10-09T20:00:00Z'))).toBe(
      '2026-10-10',
    );
    expect(attendanceDay(DAY_SHIFT, at('2026-10-09T20:00:00Z'))).toBe(
      '2026-10-10',
    );
  });

  it('gives the after-midnight part of an overnight shift to the day it started', () => {
    // 02:00 India on the 10th, inside a 22:00 to 06:00 shift that began on the 9th.
    expect(attendanceDay(NIGHT_SHIFT, at('2026-10-09T20:30:00Z'))).toBe(
      '2026-10-09',
    );
    // 23:00 India on the 9th is the same shift's own day.
    expect(attendanceDay(NIGHT_SHIFT, at('2026-10-09T17:30:00Z'))).toBe(
      '2026-10-09',
    );
  });

  it('starts a new day at the end of an overnight shift', () => {
    // 06:00 India on the 10th: the night shift is over.
    expect(attendanceDay(NIGHT_SHIFT, at('2026-10-10T00:30:00Z'))).toBe(
      '2026-10-10',
    );
  });
});

describe('canCheckInNow', () => {
  it('is open inside the shift, overnight shifts included', () => {
    // 10:00 India on a 09:30 to 18:30 shift; 23:00 and 02:00 India on a 22:00 to 06:00 one.
    expect(
      canCheckInNow(
        { ...DAY_SHIFT, role: 'RECRUITER' },
        at('2026-10-10T04:30:00Z'),
      ),
    ).toBe(true);
    expect(
      canCheckInNow(
        { ...NIGHT_SHIFT, role: 'RECRUITER' },
        at('2026-10-09T17:30:00Z'),
      ),
    ).toBe(true);
    expect(
      canCheckInNow(
        { ...NIGHT_SHIFT, role: 'RECRUITER' },
        at('2026-10-09T20:30:00Z'),
      ),
    ).toBe(true);
  });

  it('is closed outside the shift, the morning after a night shift included', () => {
    // 07:00 India on the 10th, an hour after a 22:00 to 06:00 shift ended.
    expect(
      canCheckInNow(
        { ...NIGHT_SHIFT, role: 'RECRUITER' },
        at('2026-10-10T01:30:00Z'),
      ),
    ).toBe(false);
    // 08:00 India before a 09:30 start.
    expect(
      canCheckInNow({ ...DAY_SHIFT, role: 'TL' }, at('2026-10-10T02:30:00Z')),
    ).toBe(false);
  });

  it('is always open for the Owner and for anyone with no shift', () => {
    const outside = at('2026-10-10T02:30:00Z');
    expect(canCheckInNow({ ...DAY_SHIFT, role: 'BOSS' }, outside)).toBe(true);
    expect(canCheckInNow({ ...NO_SHIFT, role: 'RECRUITER' }, outside)).toBe(
      true,
    );
  });
});

describe('lateMinutes', () => {
  it('is 0 at the shift start and counts minutes after it', () => {
    expect(
      lateMinutes(
        { ...DAY_SHIFT, role: 'RECRUITER' },
        at('2026-10-10T04:00:00Z'),
      ),
    ).toBe(0);
    // 10:15 India is 45 minutes after 09:30.
    expect(
      lateMinutes(
        { ...DAY_SHIFT, role: 'RECRUITER' },
        at('2026-10-10T04:45:00Z'),
      ),
    ).toBe(45);
  });

  it('counts across midnight for an overnight shift', () => {
    // 01:00 India is 3 hours after 22:00.
    expect(
      lateMinutes({ ...NIGHT_SHIFT, role: 'TL' }, at('2026-10-09T19:30:00Z')),
    ).toBe(180);
  });

  it('is null with no shift, for the Owner, and outside the shift', () => {
    const now = at('2026-10-10T04:45:00Z');
    expect(lateMinutes({ ...NO_SHIFT, role: 'RECRUITER' }, now)).toBeNull();
    expect(lateMinutes({ ...DAY_SHIFT, role: 'BOSS' }, now)).toBeNull();
    // 08:00 India, before a 09:30 start.
    expect(
      lateMinutes(
        { ...DAY_SHIFT, role: 'MANAGER' },
        at('2026-10-10T02:30:00Z'),
      ),
    ).toBeNull();
  });
});

describe('workedMinutes', () => {
  it('is whole minutes from check-in to check-out, or null while checked in', () => {
    const checkIn = at('2026-10-10T04:00:00Z');
    expect(workedMinutes(checkIn, null)).toBeNull();
    expect(workedMinutes(checkIn, at('2026-10-10T12:30:59Z'))).toBe(510);
  });
});

describe('attendanceStatus', () => {
  it('follows the row, then leave', () => {
    expect(attendanceStatus(null, false)).toBe('NOT_CHECKED_IN');
    expect(attendanceStatus(null, true)).toBe('ON_LEAVE');
    expect(attendanceStatus({ checkOutAt: null }, true)).toBe('CHECKED_IN');
    expect(attendanceStatus({ checkOutAt: new Date() }, false)).toBe(
      'CHECKED_OUT',
    );
  });
});

describe('half-day leave (T-760, D-078)', () => {
  const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
  const leave = {
    startDate: d('2026-10-20'),
    endDate: d('2026-10-22'),
    startHalf: true,
    endHalf: false,
  };

  it('is half only on a half first or last day', () => {
    expect(isHalfOn(leave, d('2026-10-20'))).toBe(true);
    expect(isHalfOn(leave, d('2026-10-21'))).toBe(false);
    expect(isHalfOn(leave, d('2026-10-22'))).toBe(false);
    expect(isHalfOn({ ...leave, endHalf: true }, d('2026-10-22'))).toBe(true);
  });

  it('takes the whole day only when the day is not half', () => {
    expect(onFullLeave(null, d('2026-10-20'))).toBe(false);
    expect(onFullLeave(leave, d('2026-10-20'))).toBe(false);
    expect(onFullLeave(leave, d('2026-10-21'))).toBe(true);
  });
});

describe('breaks in the hours (T-818, D-156)', () => {
  const at = (hhmm: string) => new Date(`2026-10-13T${hhmm}:00Z`);

  it('counts closed breaks, and an open one up to the given moment', () => {
    const breaks = [
      { startedAt: at('06:00'), endedAt: at('06:30') },
      { startedAt: at('08:00'), endedAt: null },
    ];
    expect(breakMinutes(breaks, at('08:20'))).toBe(50);
    expect(breakMinutes([], at('08:20'))).toBe(0);
  });

  it('takes breaks out of the worked minutes, never below zero, null while checked in', () => {
    const breaks = [{ startedAt: at('06:00'), endedAt: at('07:00') }];
    expect(workedMinutes(at('04:00'), at('10:00'), breaks)).toBe(300);
    expect(workedMinutes(at('04:00'), at('10:00'))).toBe(360);
    expect(workedMinutes(at('06:00'), at('06:30'), breaks)).toBe(0);
    expect(workedMinutes(at('04:00'), null, breaks)).toBeNull();
  });

  it('holds the idle start between the latest floor (or 12 hours ago) and now', () => {
    const now = at('12:00');
    expect(idleBreakStart(at('11:00'), [at('04:00')], now)).toEqual(
      at('11:00'),
    );
    expect(
      idleBreakStart(at('03:00'), [at('04:00'), at('09:00')], now),
    ).toEqual(at('09:00'));
    expect(idleBreakStart(at('13:00'), [at('04:00')], now)).toEqual(now);
    expect(
      idleBreakStart(
        new Date('2026-10-01T00:00:00Z'),
        [new Date('2026-10-01T00:00:00Z')],
        now,
      ),
    ).toEqual(new Date('2026-10-13T00:00:00Z'));
  });
});

describe('break allowances (T-2041)', () => {
  const at = (hhmm: string) => new Date(`2026-10-13T${hhmm}:00Z`);
  const allowances = { LUNCH: 30, TEA: 10 };

  it('a 40-minute lunch is 10 minutes over; tea adds its own excess; plain breaks have none', () => {
    const lunch = {
      startedAt: at('07:00'),
      endedAt: at('07:40'),
      category: 'LUNCH' as const,
    };
    expect(breakExcessMinutes([lunch], at('12:00'), allowances)).toBe(10);
    const breaks = [
      lunch,
      {
        startedAt: at('09:00'),
        endedAt: at('09:08'),
        category: 'TEA' as const,
      },
      {
        startedAt: at('10:00'),
        endedAt: at('10:07'),
        category: 'TEA' as const,
      },
      {
        startedAt: at('11:00'),
        endedAt: at('12:00'),
        category: 'BREAK' as const,
      },
    ];
    expect(breakExcessMinutes(breaks, at('12:00'), allowances)).toBe(15);
  });

  it('counts an open break to the given moment, and 0 means no allowance', () => {
    const open = [
      { startedAt: at('07:00'), endedAt: null, category: 'LUNCH' as const },
    ];
    expect(breakExcessMinutes(open, at('07:20'), allowances)).toBe(0);
    expect(breakExcessMinutes(open, at('07:45'), allowances)).toBe(15);
    expect(breakExcessMinutes(open, at('09:00'), { LUNCH: 0, TEA: 10 })).toBe(
      0,
    );
  });
});

describe('shift end for the shortfall sweep (T-2042)', () => {
  const shift = (start: number | null, end: number | null) => ({
    shiftStartMinute: start,
    shiftEndMinute: end,
  });

  it('is the shift end that India day, the next day for an overnight shift, midnight with no shift', () => {
    // 09:00 to 18:00 IST on 13 Oct ends at 12:30 UTC.
    expect(shiftEndAt('2026-10-13', shift(540, 1080)).toISOString()).toBe(
      '2026-10-13T12:30:00.000Z',
    );
    // 22:00 to 06:00 ends at 06:00 IST on 14 Oct.
    expect(shiftEndAt('2026-10-13', shift(1320, 360)).toISOString()).toBe(
      '2026-10-14T00:30:00.000Z',
    );
    expect(shiftEndAt('2026-10-13', shift(null, null)).toISOString()).toBe(
      '2026-10-13T18:30:00.000Z',
    );
  });

  it('cuts breaks at the given moment, an open one too', () => {
    const at = (hhmm: string) => new Date(`2026-10-13T${hhmm}:00Z`);
    const cut = breaksUntil(
      [
        { startedAt: at('10:00'), endedAt: at('10:30') },
        { startedAt: at('12:00'), endedAt: null },
        { startedAt: at('13:00'), endedAt: at('13:10') },
      ],
      at('12:30'),
    );
    expect(breakMinutes(cut, at('12:30'))).toBe(60);
  });
});
