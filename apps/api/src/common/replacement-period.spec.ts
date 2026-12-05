import { indiaDay, toDbDate } from './date-only.js';
import {
  REPLACEMENT_LAST_DAY_INSIDE,
  isInsideReplacementPeriod,
  lastDayInsideReplacementPeriod,
  replacementOpenWhere,
  replacementOverWhere,
  replacementPeriodEnd,
  replacementPeriodOver,
  replacementPeriodOverFrom,
} from './replacement-period.js';

// Joined 10 Jan 2026 with 60 replacement days: the stored end is 11 Mar 2026.
const JOINED = '2026-01-10';
const ENDS = '2026-03-11';

describe('REPLACEMENT_LAST_DAY_INSIDE (D-22439)', () => {
  it('defaults to the end day inside the period', () => {
    expect(REPLACEMENT_LAST_DAY_INSIDE).toBe(true);
  });
});

describe('replacementPeriodEnd', () => {
  it('adds the days to the joining day, across a month end and a leap day', () => {
    expect(replacementPeriodEnd(JOINED, 60)).toBe(ENDS);
    expect(replacementPeriodEnd('2026-01-31', 30)).toBe('2026-03-02');
    expect(replacementPeriodEnd('2028-02-01', 28)).toBe('2028-02-29');
  });

  it('0 days ends on the joining day', () => {
    expect(replacementPeriodEnd(JOINED, 0)).toBe(JOINED);
  });
});

describe('isInsideReplacementPeriod', () => {
  it('inclusive (default): the day before the end and the end day are inside, the day after is not', () => {
    expect(isInsideReplacementPeriod('2026-03-10', JOINED, ENDS)).toBe(true);
    expect(isInsideReplacementPeriod('2026-03-11', JOINED, ENDS)).toBe(true);
    expect(isInsideReplacementPeriod('2026-03-12', JOINED, ENDS)).toBe(false);
  });

  it('the joining day is inside, the day before it is not', () => {
    expect(isInsideReplacementPeriod(JOINED, JOINED, ENDS)).toBe(true);
    expect(isInsideReplacementPeriod('2026-01-09', JOINED, ENDS)).toBe(false);
  });

  it('a 0-day period holds only the joining day (inclusive)', () => {
    expect(isInsideReplacementPeriod(JOINED, JOINED, JOINED)).toBe(true);
    expect(isInsideReplacementPeriod(JOINED, JOINED, JOINED, false)).toBe(
      false,
    );
  });

  it('flipped to exclusive: the end day is outside', () => {
    expect(isInsideReplacementPeriod('2026-03-10', JOINED, ENDS, false)).toBe(
      true,
    );
    expect(isInsideReplacementPeriod('2026-03-11', JOINED, ENDS, false)).toBe(
      false,
    );
  });

  it('reads the India day: 18:30 UTC on 10 Mar is already the end day, 11 Mar, in India', () => {
    const day = indiaDay(new Date('2026-03-10T18:30:00Z'));
    expect(day).toBe('2026-03-11');
    expect(isInsideReplacementPeriod(day, JOINED, ENDS)).toBe(true);
    // 18:30 UTC on the end day is the day after in India: outside.
    const after = indiaDay(new Date('2026-03-11T18:30:00Z'));
    expect(after).toBe('2026-03-12');
    expect(isInsideReplacementPeriod(after, JOINED, ENDS)).toBe(false);
  });
});

describe('replacementPeriodOver', () => {
  it('inclusive (default): not over on the day before or the end day, over the day after', () => {
    expect(replacementPeriodOver(ENDS, '2026-03-10')).toBe(false);
    expect(replacementPeriodOver(ENDS, '2026-03-11')).toBe(false);
    expect(replacementPeriodOver(ENDS, '2026-03-12')).toBe(true);
  });

  it('flipped to exclusive: over on the end day', () => {
    expect(replacementPeriodOver(ENDS, '2026-03-10', false)).toBe(false);
    expect(replacementPeriodOver(ENDS, '2026-03-11', false)).toBe(true);
  });

  it('18:30 UTC on the day before the end is the end day in India: not over yet', () => {
    expect(
      replacementPeriodOver(ENDS, indiaDay(new Date('2026-03-10T18:30:00Z'))),
    ).toBe(false);
    expect(
      replacementPeriodOver(ENDS, indiaDay(new Date('2026-03-11T18:30:00Z'))),
    ).toBe(true);
  });
});

describe('lastDayInsideReplacementPeriod and replacementPeriodOverFrom', () => {
  it('inclusive (default): the end day is the last day, over from the next day (across a month end)', () => {
    expect(lastDayInsideReplacementPeriod('2026-03-31')).toBe('2026-03-31');
    expect(replacementPeriodOverFrom('2026-03-31')).toBe('2026-04-01');
  });

  it('flipped to exclusive: the day before the end is the last day, over from the end day', () => {
    expect(lastDayInsideReplacementPeriod('2026-04-01', false)).toBe(
      '2026-03-31',
    );
    expect(replacementPeriodOverFrom('2026-04-01', false)).toBe('2026-04-01');
  });
});

describe('Prisma filters', () => {
  const today = toDbDate('2026-03-11');

  it('inclusive (default): open is gte today, over is lt today', () => {
    expect(replacementOpenWhere(today)).toEqual({ gte: today });
    expect(replacementOverWhere(today)).toEqual({ lt: today });
  });

  it('flipped to exclusive: open is gt today, over is lte today', () => {
    expect(replacementOpenWhere(today, false)).toEqual({ gt: today });
    expect(replacementOverWhere(today, false)).toEqual({ lte: today });
  });
});
