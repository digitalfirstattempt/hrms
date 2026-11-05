import { describe, expect, it } from 'vitest';
import { deploymentDaysIn, summarize } from './timesheet-days.js';

describe('deploymentDaysIn', () => {
  it('gives the whole month for a deployment that spans it', () => {
    const days = deploymentDaysIn('2026-02', '2026-01-10', null);
    expect(days).toHaveLength(28);
    expect(days[0]).toBe('2026-02-01');
    expect(days[27]).toBe('2026-02-28');
  });

  it('cuts the month to the start and end dates', () => {
    expect(deploymentDaysIn('2026-11', '2026-11-28', '2026-12-10')).toEqual([
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
    ]);
    expect(deploymentDaysIn('2026-11', '2026-10-01', '2026-11-02')).toEqual([
      '2026-11-01',
      '2026-11-02',
    ]);
  });

  it('is empty when the deployment does not touch the month', () => {
    expect(deploymentDaysIn('2026-11', '2026-12-01', null)).toEqual([]);
    expect(deploymentDaysIn('2026-11', '2026-01-01', '2026-10-31')).toEqual([]);
  });
});

describe('summarize', () => {
  it('counts each status, sums minutes and finds the missing days', () => {
    expect(
      summarize(
        [
          { status: 'PRESENT', count: 20, workedMinutes: 9600 },
          { status: 'HALF_DAY', count: 1, workedMinutes: 240 },
          { status: 'WEEK_OFF', count: 4, workedMinutes: 0 },
        ],
        30,
      ),
    ).toEqual({
      present: 20,
      halfDays: 1,
      absent: 0,
      leave: 0,
      holiday: 0,
      weekOff: 4,
      workedMinutes: 9840,
      missing: 5,
    });
  });
});
