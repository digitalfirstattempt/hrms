import { commercialFor, snapshotRate } from './rate-snapshot.js';

const NONE = {
  rateSnapshotAt: null,
  rateFeePaise: null,
  rateFeePercentBp: null,
  rateReplacementDays: null,
};
const LIVE = {
  approvalStatus: 'APPROVED',
  feePaise: 4_200_000,
  feePercentBp: 1000,
  replacementDays: 90,
};

describe('commercialFor', () => {
  it('reads the live approved JD while no snapshot was taken', () => {
    expect(commercialFor(NONE, LIVE)).toEqual({
      jdFeePaise: 4_200_000,
      feePercentBp: 1000,
      replacementDays: 90,
      jdApproved: true,
    });
  });

  it('an unapproved live JD stays unapproved', () => {
    expect(
      commercialFor(NONE, { ...LIVE, approvalStatus: 'PENDING' }).jdApproved,
    ).toBe(false);
  });

  it('the snapshot wins over a later JD edit', () => {
    const snap = {
      rateSnapshotAt: new Date(),
      rateFeePaise: 3_000_000,
      rateFeePercentBp: 500,
      rateReplacementDays: 30,
    };
    expect(commercialFor(snap, LIVE)).toEqual({
      jdFeePaise: 3_000_000,
      feePercentBp: 500,
      replacementDays: 30,
      jdApproved: true,
    });
  });

  it('a snapshot of an unapproved JD holds nothing, even if the JD is approved later', () => {
    const snap = { ...NONE, rateSnapshotAt: new Date() };
    expect(commercialFor(snap, LIVE)).toMatchObject({
      jdFeePaise: null,
      feePercentBp: null,
      replacementDays: null,
    });
  });
});

describe('snapshotRate', () => {
  function tx(approvalStatus: string) {
    const update = vi.fn();
    const findUnique = vi.fn().mockResolvedValue({
      id: 'j1',
      submission: {
        requirement: {
          approvalStatus,
          feePaise: 4_200_000,
          feePercentBp: 1000,
          replacementDays: 90,
        },
      },
    });
    return {
      db: { joining: { findUnique, update } } as never,
      update,
      findUnique,
    };
  }
  const now = new Date('2026-11-15T00:00:00Z');

  it('copies the approved commercial on a move to Joined', async () => {
    const t = tx('APPROVED');
    await snapshotRate(
      t.db,
      { submissionId: 's1', from: 'SELECTED', to: 'JOINED' },
      now,
    );
    expect(t.update).toHaveBeenCalledWith({
      where: { id: 'j1' },
      data: {
        rateSnapshotAt: now,
        rateFeePaise: 4_200_000,
        rateFeePercentBp: 1000,
        rateReplacementDays: 90,
      },
    });
  });

  it('copies nothing but the time for an unapproved JD', async () => {
    const t = tx('PENDING');
    await snapshotRate(
      t.db,
      { submissionId: 's1', from: 'SELECTED', to: 'JOINED' },
      now,
    );
    expect(t.update.mock.calls[0][0].data).toEqual({
      rateSnapshotAt: now,
      rateFeePaise: null,
      rateFeePercentBp: null,
      rateReplacementDays: null,
    });
  });

  it('does nothing for other moves or a repeat Joined', async () => {
    const t = tx('APPROVED');
    await snapshotRate(t.db, {
      submissionId: 's1',
      from: 'INTERVIEW_COMPLETED',
      to: 'SELECTED',
    });
    await snapshotRate(t.db, {
      submissionId: 's1',
      from: 'JOINED',
      to: 'JOINED',
    });
    expect(t.findUnique).not.toHaveBeenCalled();
    expect(t.update).not.toHaveBeenCalled();
  });

  it('does nothing when there is no joining row', async () => {
    const t = tx('APPROVED');
    t.findUnique.mockResolvedValue(null);
    await snapshotRate(t.db, {
      submissionId: 's1',
      from: 'SELECTED',
      to: 'JOINED',
    });
    expect(t.update).not.toHaveBeenCalled();
  });
});
