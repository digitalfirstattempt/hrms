import { Prisma } from '../generated/prisma/client.js';
import {
  commercialFor,
  feeBaseFor,
  overrideFor,
  overrideHeldBy,
  snapshotRate,
} from './rate-snapshot.js';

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

describe('the JD fee override (T-2151, D-2451)', () => {
  const jd = {
    approvalStatus: 'APPROVED',
    commercialStatus: 'APPROVED',
    feeCtcBasis: null,
    feeSlabs: [{ upToCtcPaise: null, flatPaise: 50_000, basisPoints: null }],
    paymentTermsDays: 15,
  };
  const none = {
    rateSnapshotAt: null,
    rateFeeSlabs: null,
    ratePaymentTermsDays: null,
  };

  it('commercialFor drops the live fee and percent while the override waits', () => {
    expect(
      commercialFor(NONE, { ...LIVE, commercialStatus: 'PENDING' }),
    ).toEqual({
      jdFeePaise: null,
      feePercentBp: null,
      replacementDays: 90,
      jdApproved: true,
    });
  });

  it('overrideFor reads the live approved slabs and terms, and none while waiting or rejected', () => {
    expect(overrideFor(none, jd)).toEqual({
      jdSlabs: jd.feeSlabs,
      paymentTermsDays: 15,
    });
    for (const commercialStatus of ['PENDING', 'REJECTED']) {
      expect(overrideFor(none, { ...jd, commercialStatus })).toEqual({
        jdSlabs: null,
        paymentTermsDays: null,
      });
    }
  });

  it('overrideFor reads the copy taken at Joined over a later JD edit', () => {
    expect(
      overrideFor(
        {
          rateSnapshotAt: new Date(),
          rateFeeSlabs: null,
          ratePaymentTermsDays: 30,
        },
        jd,
      ),
    ).toEqual({ jdSlabs: null, paymentTermsDays: 30 });
  });
});

describe('snapshotRate', () => {
  const SLABS = [
    { upToCtcPaise: 50_000_000, flatPaise: 100_000, basisPoints: null },
    { upToCtcPaise: null, flatPaise: null, basisPoints: 800 },
  ];
  function tx(
    approvalStatus: string,
    over: Record<string, unknown> = {},
    commercialStatus = 'APPROVED',
  ) {
    const update = vi.fn();
    const findUnique = vi.fn().mockResolvedValue({
      id: 'j1',
      monthlyTakeHomePaise: 5_000_000,
      submission: {
        requirement: {
          approvalStatus,
          commercialStatus,
          feePaise: 4_200_000,
          feePercentBp: 1000,
          replacementDays: 90,
          feeCtcBasis: null,
          feeSlabs: null,
          paymentTermsDays: null,
          client: { feeCtcBasis: 'TAKE_HOME' },
          ...over,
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
        rateFeeCtcBasis: 'TAKE_HOME',
        rateMonthlyTakeHomePaise: 5_000_000,
        rateFeeSlabs: Prisma.DbNull,
        ratePaymentTermsDays: null,
      },
    });
  });

  it('copies nothing of the JD but the time for an unapproved JD; the fee base is still copied', async () => {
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
      rateFeeCtcBasis: 'TAKE_HOME',
      rateMonthlyTakeHomePaise: 5_000_000,
      rateFeeSlabs: Prisma.DbNull,
      ratePaymentTermsDays: null,
    });
  });

  it("copies the approved override's slabs, payment terms and own basis (T-2151, D-2453)", async () => {
    const t = tx('APPROVED', {
      feeCtcBasis: 'MONTHLY_CTC',
      feeSlabs: SLABS,
      paymentTermsDays: 45,
    });
    await snapshotRate(
      t.db,
      { submissionId: 's1', from: 'SELECTED', to: 'JOINED' },
      now,
    );
    expect(t.update.mock.calls[0][0].data).toMatchObject({
      rateFeePaise: 4_200_000,
      rateFeeCtcBasis: 'MONTHLY_CTC',
      rateFeeSlabs: SLABS,
      ratePaymentTermsDays: 45,
    });
  });

  it('an override waiting for approval copies only the replacement days and the client basis (T-2151, D-2453)', async () => {
    const t = tx(
      'APPROVED',
      { feeCtcBasis: 'MONTHLY_CTC', feeSlabs: SLABS, paymentTermsDays: 45 },
      'PENDING',
    );
    await snapshotRate(
      t.db,
      { submissionId: 's1', from: 'SELECTED', to: 'JOINED' },
      now,
    );
    expect(t.update.mock.calls[0][0].data).toEqual({
      rateSnapshotAt: now,
      rateFeePaise: null,
      rateFeePercentBp: null,
      rateReplacementDays: 90,
      rateFeeCtcBasis: 'TAKE_HOME',
      rateMonthlyTakeHomePaise: 5_000_000,
      rateFeeSlabs: Prisma.DbNull,
      ratePaymentTermsDays: null,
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

describe('feeBaseFor (T-2111, D-2380)', () => {
  const live = { feeCtcBasis: 'MONTHLY_CTC' as const, monthlyTakeHomePaise: 7 };
  const at = new Date('2026-11-01T00:00:00Z');

  it('reads the live client basis and take-home before Joined', () => {
    expect(
      feeBaseFor(
        {
          rateSnapshotAt: null,
          rateFeeCtcBasis: 'TAKE_HOME',
          rateMonthlyTakeHomePaise: 5,
        },
        live,
      ),
    ).toEqual(live);
  });

  it('reads the copy once taken, a null basis meaning the annual CTC', () => {
    expect(
      feeBaseFor(
        {
          rateSnapshotAt: at,
          rateFeeCtcBasis: null,
          rateMonthlyTakeHomePaise: 5,
        },
        live,
      ),
    ).toEqual({ feeCtcBasis: null, monthlyTakeHomePaise: 5 });
  });

  it('reads the live take-home when none was entered by Joined', () => {
    expect(
      feeBaseFor(
        {
          rateSnapshotAt: at,
          rateFeeCtcBasis: 'TAKE_HOME',
          rateMonthlyTakeHomePaise: null,
        },
        live,
      ),
    ).toEqual({ feeCtcBasis: 'TAKE_HOME', monthlyTakeHomePaise: 7 });
  });
});

describe('overrideHeldBy (T-2508, D-22508f)', () => {
  it.each([
    ['APPROVED', 'APPROVED', null],
    ['APPROVED', 'PENDING', 'PENDING'],
    ['NOT_SUBMITTED', 'PENDING', 'PENDING'],
    ['NOT_SUBMITTED', 'REJECTED', 'REJECTED'],
    ['PENDING', 'APPROVED', 'JOB_NOT_APPROVED'],
  ] as const)(
    'job %s, fee %s: %s',
    (approvalStatus, commercialStatus, held) => {
      expect(overrideHeldBy({ approvalStatus, commercialStatus })).toBe(held);
    },
  );
});
