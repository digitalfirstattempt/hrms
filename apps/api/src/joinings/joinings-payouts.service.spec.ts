import { NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import {
  billableJoiningScope,
  incentiveScope,
  peopleScope,
  vendorPayoutScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  expectedAmount,
  joiningFeeInput,
  type JoiningFeeRow,
} from '../invoices/expected-invoice.js';
import { expectedIncentivesOf } from '../incentives/incentive-expected.js';
import { slabJoiningIds } from '../incentives/slab-membership.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { JOINING_INCENTIVES_MAX } from './joining-payouts.js';
import {
  JoiningsService,
  payoutIncentiveScope,
  payoutJoiningReach,
  payoutVendorScope,
  PAYOUT_FEE_SELECT,
  PAYOUT_INCENTIVE_SELECT,
  PAYOUT_VENDOR_SELECT,
} from './joinings.service.js';
import { joiningsReach } from './joinings-reach.js';

vi.mock('../incentives/incentive-expected.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../incentives/incentive-expected.js')
  >()),
  expectedIncentivesOf: vi.fn(),
}));
vi.mock('../incentives/slab-membership.js', () => ({
  slabJoiningIds: vi.fn(),
}));
beforeEach(() => {
  vi.mocked(expectedIncentivesOf).mockReset().mockResolvedValue(new Map());
  vi.mocked(slabJoiningIds).mockReset().mockResolvedValue(new Set());
});

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const JOINING = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const caller = (role: Role) => ({
  agencyId: AGENCY,
  id: ME,
  role,
  reportsToId: null,
});

/** A joining priced by its approved JD's flat fee, no rate snapshot yet. */
const feeRow = (over: { rateSnapshotAt?: Date | null } = {}) => ({
  annualCtcPaise: 120_000_000 as number | null,
  monthlyTakeHomePaise: null,
  rateSnapshotAt: over.rateSnapshotAt ?? null,
  rateFeePaise: null,
  rateFeePercentBp: null,
  rateReplacementDays: null,
  rateFeeCtcBasis: null,
  rateMonthlyTakeHomePaise: null,
  rateFeeSlabs: null,
  ratePaymentTermsDays: null,
  invoiceLines: [] as { feePaise: number }[],
  submission: {
    invoiceLines: [] as { feePaise: number }[],
    requirement: {
      approvalStatus: 'APPROVED',
      commercialStatus: 'APPROVED',
      feePaise: 5_000_000 as number | null,
      feePercentBp: null as number | null,
      replacementDays: 90,
      feeCtcBasis: null,
      feeSlabs: null,
      paymentTermsDays: null,
      client: {
        id: 'cl',
        feePaise: null,
        serviceType: 'RECRUITMENT',
        sourcingFeePaise: null,
        sourcingFeeBasisPoints: null,
        sourcingFeeCtcBasis: null,
        feeCtcBasis: null,
      },
    },
  },
});

const INCENTIVE = {
  id: 'inc-1',
  status: 'PENDING',
  amountPaise: 500_000,
  dueOn: new Date('2026-12-02T00:00:00.000Z'),
  ruleName: 'Per joining',
  recipient: { id: ME, name: 'Deepa' },
  heldAt: null,
};

const PAYOUT = {
  id: 'vp-1',
  status: 'DUE',
  amountPaise: 1_000_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  dueOn: new Date('2026-12-31T00:00:00.000Z'),
  vendor: { id: 'v', name: 'Deepa Vendors' },
};

function mock(
  over: {
    visible?: boolean;
    incentives?: object[];
    payout?: object | null;
    fee?: ReturnType<typeof feeRow>;
  } = {},
) {
  const prisma = {
    joining: {
      findFirst: vi
        .fn()
        .mockResolvedValue(over.visible === false ? null : { id: JOINING }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(over.fee ?? feeRow()),
    },
    incentive: {
      findMany: vi.fn().mockResolvedValue(over.incentives ?? [INCENTIVE]),
    },
    vendorPayout: {
      findFirst: vi
        .fn()
        .mockResolvedValue(over.payout === undefined ? PAYOUT : over.payout),
    },
  };
  const revisions = {
    applyInForce: vi.fn().mockResolvedValue(new Map([['cl', null]])),
  };
  const service = new JoiningsService(
    prisma as unknown as PrismaService,
    revisions as unknown as FeeRevisionsService,
    { get: vi.fn().mockResolvedValue(30) } as never,
  );
  return { prisma, revisions, service };
}

/** The where each all-payouts role is read through: the joining reach, the incentives and the vendor payout. */
const ALL_SCOPES: Record<
  'BOSS' | 'MANAGER' | 'ACCOUNTS',
  { reach: object; incentive: object; vendor: object }
> = {
  BOSS: {
    reach: { submission: { requirement: { client: { agencyId: AGENCY } } } },
    incentive: { recipient: { agencyId: AGENCY } },
    vendor: { vendor: { agencyId: AGENCY } },
  },
  // The client's Manager: every incentive and the vendor payout on the joining, whoever owns the vendor or the recruiter.
  MANAGER: {
    reach: { submission: { requirement: { client: { managerId: ME } } } },
    incentive: { recipient: { agencyId: AGENCY } },
    vendor: { vendor: { agencyId: AGENCY } },
  },
  // Accounts: the finance view of joinings, approved and paid incentives, every payout of the agency.
  ACCOUNTS: {
    reach: billableJoiningScope(caller('ACCOUNTS')),
    incentive: {
      recipient: { agencyId: AGENCY },
      status: { in: ['APPROVED', 'PAID'] },
    },
    vendor: { vendor: { agencyId: AGENCY } },
  },
};

describe('payout scopes (T-2366, D-22366)', () => {
  it('Accounts reach joinings through the finance view, never joiningScope (which gives them none)', () => {
    const accounts = caller('ACCOUNTS');
    expect(payoutJoiningReach(accounts)).toEqual(
      billableJoiningScope(accounts),
    );
    expect(payoutJoiningReach(accounts)).not.toEqual(joiningsReach(accounts));
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'a %s reaches the joinings of the joinings page',
    (role) => {
      expect(payoutJoiningReach(caller(role))).toEqual(
        joiningsReach(caller(role)),
      );
    },
  );

  it('the Manager reads every incentive and vendor payout of the agency on the joining, not only their people or vendors', () => {
    const manager = caller('MANAGER');
    expect(payoutIncentiveScope(manager)).toEqual({
      recipient: { agencyId: AGENCY },
    });
    expect(payoutIncentiveScope(manager)).not.toEqual({
      recipient: peopleScope(manager),
    });
    expect(payoutVendorScope(manager)).toEqual({
      vendor: { agencyId: AGENCY },
    });
    expect(payoutVendorScope(manager)).not.toEqual(vendorPayoutScope(manager));
  });

  it.each<Role>(['BOSS', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'a %s keeps their incentive and vendor payout scopes',
    (role) => {
      expect(payoutIncentiveScope(caller(role))).toEqual(
        incentiveScope(caller(role)),
      );
      expect(payoutVendorScope(caller(role))).toEqual(
        vendorPayoutScope(caller(role)),
      );
    },
  );
});

describe('JoiningsService.payouts (T-2366)', () => {
  it.each([
    [{ feePaise: 4_000_000 }, 4_000_000, 'JD_FLAT'],
    [{ feePaise: 4_000_000, commercialStatus: 'PENDING' }, 3_000_000, 'CLIENT'],
    [{ feePercentBp: 1_000 }, 3_000_000, 'CLIENT'],
    [{ client: { feePaise: null } }, null, null],
  ])(
    'prices a client billed per selection as its invoice does: %o (T-2505a, T-2507)',
    async (over: object, amountPaise, basis) => {
      const fee = feeRow();
      const { requirement } = fee.submission;
      const client = {
        ...requirement.client,
        feePaise: 3_000_000,
        ...('client' in over ? (over.client as object) : {}),
        feeModel: 'PER_SELECTION',
      };
      const { service } = mock({
        fee: {
          ...fee,
          submission: {
            invoiceLines: [],
            requirement: {
              ...requirement,
              feePaise: null,
              commercialStatus: 'APPROVED',
              ...over,
              client,
            },
          },
        } as unknown as ReturnType<typeof feeRow>,
      });
      const result = await service.payouts(caller('BOSS'), JOINING);
      expect(result.clientFee).toEqual({
        amountPaise,
        basis,
        missing: null,
        fromSnapshot: false,
      });
    },
  );

  it.each(['BOSS', 'MANAGER', 'ACCOUNTS'] as const)(
    'a %s gets the client fee, the incentives and the vendor payout',
    async (role) => {
      const scopes = ALL_SCOPES[role];
      const { prisma, revisions, service } = mock();
      const result = await service.payouts(caller(role), JOINING);
      // The joining is checked in the caller's reach first: 404 outside it.
      expect(prisma.joining.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: JOINING }, scopes.reach, { submission: LIVE_SUBMISSION }],
        },
        select: { id: true },
      });
      expect(prisma.joining.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: JOINING },
        select: PAYOUT_FEE_SELECT,
      });
      expect(revisions.applyInForce).toHaveBeenCalledWith(
        [feeRow().submission.requirement.client],
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      );
      expect(prisma.incentive.findMany).toHaveBeenCalledWith({
        where: { AND: [{ joiningId: JOINING }, scopes.incentive] },
        select: PAYOUT_INCENTIVE_SELECT,
        orderBy: [{ dueOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        take: JOINING_INCENTIVES_MAX,
      });
      expect(prisma.vendorPayout.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ joiningId: JOINING }, scopes.vendor],
        },
        select: PAYOUT_VENDOR_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const expected = expectedAmount(
        joiningFeeInput(feeRow() as unknown as JoiningFeeRow, null),
      );
      expect(result.clientFee).toEqual({ ...expected, fromSnapshot: false });
      expect(result.clientFee?.amountPaise).toBe(5_000_000);
      expect(result.incentiveState).toBe('RAISED');
      expect(result.incentives).toEqual([
        {
          id: 'inc-1',
          status: 'PENDING',
          amountPaise: 500_000,
          dueOn: '2026-12-02',
          ruleName: 'Per joining',
          recipient: { id: ME, name: 'Deepa' },
          held: false,
        },
      ]);
      expect(result.vendorPayout).toEqual({
        id: 'vp-1',
        status: 'DUE',
        amountPaise: 1_000_000,
        outstandingPaise: 1_000_000,
        dueOn: '2026-12-31',
        vendor: { id: 'v', name: 'Deepa Vendors' },
      });
    },
  );

  it('gives the invoiced fee once billed, not the rate in force or the snapshot (T-2522)', async () => {
    const billed = {
      amountPaise: 4_000_000,
      basis: 'INVOICE',
      missing: null,
      fromSnapshot: false,
    };
    const perJoining = {
      ...feeRow(),
      rateSnapshotAt: new Date('2026-12-01T00:00:00.000Z'),
      invoiceLines: [{ feePaise: 4_000_000 }],
    } as unknown as ReturnType<typeof feeRow>;
    const a = await mock({ fee: perJoining }).service.payouts(
      caller('ACCOUNTS'),
      JOINING,
    );
    expect(a.clientFee).toEqual(billed);

    const perSelection = feeRow();
    perSelection.submission.invoiceLines = [{ feePaise: 4_000_000 }];
    const b = await mock({ fee: perSelection }).service.payouts(
      caller('ACCOUNTS'),
      JOINING,
    );
    expect(b.clientFee).toEqual(billed);
  });

  it('a Recruiter reads only their own incentives, never the fee or the vendor payout', async () => {
    const { prisma, revisions, service } = mock();
    const result = await service.payouts(caller('RECRUITER'), JOINING);
    // incentiveScope gives a Recruiter `recipientId = self`.
    expect(incentiveScope(caller('RECRUITER'))).toEqual({ recipientId: ME });
    expect(prisma.incentive.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [{ joiningId: JOINING }, { recipientId: ME }],
    });
    expect(prisma.joining.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(revisions.applyInForce).not.toHaveBeenCalled();
    expect(prisma.vendorPayout.findFirst).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty('clientFee');
    expect(result).not.toHaveProperty('vendorPayout');
    expect(result.incentives).toHaveLength(1);
  });

  it('a TL reads their team incentives only, with no fee or vendor payout keys', async () => {
    const { prisma, service } = mock();
    const result = await service.payouts(caller('TL'), JOINING);
    expect(prisma.incentive.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [{ joiningId: JOINING }, incentiveScope(caller('TL'))],
    });
    expect(prisma.vendorPayout.findFirst).not.toHaveBeenCalled();
    expect(prisma.joining.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty('clientFee');
    expect(result).not.toHaveProperty('vendorPayout');
  });

  it('a joining with no vendor payout gives a null vendor payout', async () => {
    const { service } = mock({ payout: null });
    const result = await service.payouts(caller('BOSS'), JOINING);
    expect(result).toHaveProperty('vendorPayout', null);
  });

  it('an incentive not raised yet says NOT_RAISED with an empty list', async () => {
    const { service } = mock({ incentives: [] });
    const result = await service.payouts(caller('MANAGER'), JOINING);
    expect(result.incentiveState).toBe('NOT_RAISED');
    expect(result.incentives).toEqual([]);
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'gives a %s the expected incentives and slab label of this joining, read as that caller (T-2514a)',
    async (role) => {
      const line = {
        recipient: { id: ME, name: 'Deepa', role: 'RECRUITER' as const },
        ruleName: 'Per joining',
        state: 'EXPECTED' as const,
        amountPaise: 100_000,
        dueOn: '2027-01-05',
        dueInDays: 20,
      };
      vi.mocked(expectedIncentivesOf).mockResolvedValue(
        new Map([[JOINING, [line]]]),
      );
      vi.mocked(slabJoiningIds).mockResolvedValue(new Set([JOINING]));
      const { prisma, revisions, service } = mock({ incentives: [] });
      const result = await service.payouts(caller(role), JOINING);
      expect(result).toMatchObject({
        incentiveState: 'NOT_RAISED',
        incentives: [],
        expected: [line],
        inMonthlySlab: true,
      });
      expect(expectedIncentivesOf).toHaveBeenCalledWith(
        prisma,
        revisions,
        caller(role),
        [JOINING],
      );
      expect(slabJoiningIds).toHaveBeenCalledWith(prisma, caller(role), [
        JOINING,
      ]);
    },
  );

  it('expects nothing when the joining has no line and is in no slab', async () => {
    const result = await mock().service.payouts(caller('BOSS'), JOINING);
    expect(result).toMatchObject({ expected: [], inMonthlySlab: false });
  });

  it('a fee waiting for the offered CTC has no amount and names it', async () => {
    const row = feeRow();
    row.annualCtcPaise = null;
    row.submission.requirement.feePaise = null;
    row.submission.requirement.feePercentBp = 875;
    const { service } = mock({ fee: row });
    const result = await service.payouts(caller('BOSS'), JOINING);
    expect(result.clientFee).toMatchObject({
      amountPaise: null,
      missing: 'OFFERED_CTC',
    });
  });

  it('marks the fee as from the rate snapshot once taken at Joined', async () => {
    const { service } = mock({
      fee: feeRow({ rateSnapshotAt: new Date('2026-11-02T06:30:00.000Z') }),
    });
    const result = await service.payouts(caller('BOSS'), JOINING);
    expect(result.clientFee?.fromSnapshot).toBe(true);
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'a joining outside the %s reach is a 404 and nothing more is read',
    async (role) => {
      const { prisma, revisions, service } = mock({ visible: false });
      const error: unknown = await service
        .payouts(caller(role), JOINING)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).getStatus()).toBe(404);
      expect((error as NotFoundException).message).toBe(
        'This joining was not found.',
      );
      // The reach is the role's own: the finance view for Accounts, the joinings page reach for the rest.
      expect(prisma.joining.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: JOINING },
            role === 'ACCOUNTS'
              ? billableJoiningScope(caller(role))
              : joiningsReach(caller(role)),
            { submission: LIVE_SUBMISSION },
          ],
        },
        select: { id: true },
      });
      expect(prisma.incentive.findMany).not.toHaveBeenCalled();
      expect(expectedIncentivesOf).not.toHaveBeenCalled();
      expect(prisma.vendorPayout.findFirst).not.toHaveBeenCalled();
      expect(prisma.joining.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(revisions.applyInForce).not.toHaveBeenCalled();
    },
  );

  it('is read only: it writes nothing and raises no incentive', async () => {
    const { prisma, service } = mock();
    await service.payouts(caller('BOSS'), JOINING);
    // The mock has no write method: any create or update call would throw.
    expect(Object.keys(prisma.incentive)).toEqual(['findMany']);
    expect(Object.keys(prisma.vendorPayout)).toEqual(['findFirst']);
  });
});
