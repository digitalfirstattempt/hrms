import { replacementDaysOf, replacementForOf } from './replacement-terms.js';

const JD = { approvalStatus: 'APPROVED', replacementDays: 60 };
const SNAPSHOT = {
  rateSnapshotAt: new Date('2026-12-01T00:00:00Z'),
  rateReplacementDays: 90 as number | null,
};

describe('replacementDaysOf (T-2361, T-2515)', () => {
  it('takes the snapshot of Joined over the live job, 0 and none included', () => {
    expect(replacementDaysOf(SNAPSHOT, JD)).toBe(90);
    expect(replacementDaysOf({ ...SNAPSHOT, rateReplacementDays: 0 }, JD)).toBe(
      0,
    );
    expect(
      replacementDaysOf({ ...SNAPSHOT, rateReplacementDays: null }, JD),
    ).toBeNull();
  });

  it('takes the approved job before Joined, or with no joining', () => {
    const before = { rateSnapshotAt: null, rateReplacementDays: null };
    expect(replacementDaysOf(before, JD)).toBe(60);
    expect(replacementDaysOf(null, JD)).toBe(60);
    expect(
      replacementDaysOf(null, { ...JD, replacementDays: null }),
    ).toBeNull();
    expect(
      replacementDaysOf(null, { ...JD, approvalStatus: 'PENDING' }),
    ).toBeNull();
  });
});

describe('replacementForOf (T-2464, T-2515)', () => {
  it('names the dropped placement, or null', () => {
    expect(replacementForOf(null)).toBeNull();
    expect(
      replacementForOf({
        originalJoining: {
          id: 'j0',
          submission: { candidate: { name: 'Deepa' } },
        },
      }),
    ).toEqual({ joiningId: 'j0', candidateName: 'Deepa' });
  });
});
