import { stillLocks, type JoinedRow } from './joined-lock.js';

const jd = {
  approvalStatus: 'APPROVED',
  feePaise: null,
  feePercentBp: null,
  replacementDays: 90,
};

function joinedOn(day: string, snapshot: Partial<JoinedRow['joining']> = {}) {
  return {
    joiningDate: new Date(`${day}T00:00:00Z`),
    rateSnapshotAt: null,
    rateFeePaise: null,
    rateFeePercentBp: null,
    rateReplacementDays: null,
    ...snapshot,
  };
}

describe('stillLocks (T-2055)', () => {
  it('locks through the last replacement day and releases the day after', () => {
    const row = { joining: joinedOn('2026-01-01'), requirement: jd };
    expect(stillLocks(row, '2026-03-31')).toBe(true);
    expect(stillLocks(row, '2026-04-01')).toBe(true); // 1 Jan + 90 days
    expect(stillLocks(row, '2026-04-02')).toBe(false);
  });

  it('a 0-day period locks on the joining day only (T-2439, D-22439)', () => {
    const row = {
      joining: joinedOn('2026-01-01'),
      requirement: { ...jd, replacementDays: 0 },
    };
    expect(stillLocks(row, '2026-01-01')).toBe(true);
    expect(stillLocks(row, '2026-01-02')).toBe(false);
  });

  it('reads the days copied at Joined before the live JD', () => {
    const row = {
      joining: joinedOn('2026-01-01', {
        rateSnapshotAt: new Date('2026-01-01T06:00:00Z'),
        rateReplacementDays: 30,
      }),
      requirement: jd,
    };
    expect(stillLocks(row, '2026-02-01')).toBe(false);
    expect(stillLocks(row, '2026-01-31')).toBe(true);
  });

  it('keeps the lock with no joining, no replacement days or an unapproved JD', () => {
    expect(stillLocks({ joining: null, requirement: jd }, '2030-01-01')).toBe(
      true,
    );
    expect(
      stillLocks(
        {
          joining: joinedOn('2020-01-01'),
          requirement: { ...jd, replacementDays: null },
        },
        '2030-01-01',
      ),
    ).toBe(true);
    expect(
      stillLocks(
        {
          joining: joinedOn('2020-01-01'),
          requirement: { ...jd, approvalStatus: 'PENDING' },
        },
        '2030-01-01',
      ),
    ).toBe(true);
    // A snapshot taken while the JD had no approved commercial holds no days.
    expect(
      stillLocks(
        {
          joining: joinedOn('2020-01-01', {
            rateSnapshotAt: new Date('2020-01-01T06:00:00Z'),
          }),
          requirement: jd,
        },
        '2030-01-01',
      ),
    ).toBe(true);
  });
});
