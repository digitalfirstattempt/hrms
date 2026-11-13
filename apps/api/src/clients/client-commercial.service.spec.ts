import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { CommercialTerms } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientCommercialService } from './client-commercial.service.js';
import type { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';
import type { SetClientCommercialDto } from './dto/set-client-commercial.dto.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = {
  id: id(1),
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: id(900),
};
const CLIENT = id(10);
const PAGE = { page: 1, pageSize: 10 } as never;

const terms = (over: Partial<CommercialTerms> = {}): CommercialTerms => ({
  model: 'FLAT',
  feePaise: 100,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
  ...over,
});

const row = (over: Record<string, unknown> = {}) => ({
  commercialModel: 'FLAT',
  feePaise: 100,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  feeRules: null,
  commercialSnapshots: [{ version: 3 }],
  ...over,
});

describe('ClientCommercialService', () => {
  let client: Record<string, ReturnType<typeof vi.fn>>;
  let snapshot: Record<string, ReturnType<typeof vi.fn>>;
  let deployment: { findMany: ReturnType<typeof vi.fn> };
  let payslip: { findMany: ReturnType<typeof vi.fn> };
  let revisions: Record<string, ReturnType<typeof vi.fn>>;
  let minimums: { forMonth: ReturnType<typeof vi.fn> };
  let service: ClientCommercialService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-13T06:00:00Z'));
    client = {
      findFirst: vi.fn().mockResolvedValue(row()),
      findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
    };
    snapshot = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    };
    deployment = { findMany: vi.fn().mockResolvedValue([]) };
    payslip = { findMany: vi.fn().mockResolvedValue([]) };
    revisions = {
      inForce: vi.fn().mockResolvedValue(null),
      syncToday: vi.fn().mockResolvedValue(undefined),
      setNow: vi.fn().mockResolvedValue(undefined),
      partsOf: vi.fn().mockResolvedValue(null),
    };
    minimums = {
      forMonth: vi.fn().mockResolvedValue({
        standing: { minMonthlyPaise: null, minHeadcount: null },
        effective: { minMonthlyPaise: null, minHeadcount: null },
      }),
    };
    const tx = {
      client,
      $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    };
    const prisma = {
      client,
      clientCommercialSnapshot: snapshot,
      employeeDeployment: deployment,
      payslip,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new ClientCommercialService(
      prisma as unknown as PrismaService,
      revisions as unknown as FeeRevisionsService,
      minimums as unknown as ClientBillingMinimumService,
    );
  });

  afterEach(() => vi.useRealTimers());

  describe('get', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(service.get(BOSS, CLIENT)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('answers the row terms and version when no revision is in force', async () => {
      const out = await service.get(BOSS, CLIENT);
      expect(out).toMatchObject({ model: 'FLAT', feePaise: 100, version: 3 });
    });

    it('answers the terms of the revision in force, not the row', async () => {
      revisions.inForce.mockResolvedValue({
        revisionId: id(50),
        terms: terms({ feePaise: 777 }),
      });
      expect((await service.get(BOSS, CLIENT)).feePaise).toBe(777);
    });

    it('uses the row for a client with no dated revision, version 0 with no snapshot', async () => {
      revisions.inForce.mockResolvedValue({
        revisionId: null,
        terms: terms({ feePaise: 777 }),
      });
      client.findFirst.mockResolvedValue(row({ commercialSnapshots: [] }));
      const out = await service.get(BOSS, CLIENT);
      expect(out).toMatchObject({ feePaise: 100, version: 0 });
    });
  });

  describe('set', () => {
    const body = (over: Partial<SetClientCommercialDto> = {}) =>
      ({ model: 'FLAT', feePaise: 500, ...over }) as SetClientCommercialDto;

    it('refuses invalid terms', async () => {
      await expect(
        service.set(BOSS, CLIENT, body({ feePaise: 0 })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('is a 404 outside scope, before or under the lock', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(service.set(BOSS, CLIENT, body())).rejects.toBeInstanceOf(
        NotFoundException,
      );
      client.findFirst
        .mockReset()
        .mockResolvedValueOnce({ id: CLIENT })
        .mockResolvedValueOnce(null);
      await expect(service.set(BOSS, CLIENT, body())).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('records a revision for today when the terms changed', async () => {
      client.findFirst.mockResolvedValue({ id: CLIENT, ...row() });
      await service.set(BOSS, CLIENT, body());
      expect(revisions.syncToday).toHaveBeenCalledWith(CLIENT);
      expect(revisions.setNow).toHaveBeenCalledTimes(1);
    });

    it('writes nothing when the terms equal the current ones', async () => {
      client.findFirst.mockResolvedValue({ id: CLIENT, ...row() });
      await service.set(BOSS, CLIENT, body({ feePaise: 100 }));
      expect(revisions.setNow).not.toHaveBeenCalled();
    });
  });

  describe('history', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(service.history(BOSS, CLIENT, PAGE)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('maps snapshots, with slabs read back from the stored rules', async () => {
      snapshot.findMany.mockResolvedValue([
        {
          id: id(60),
          version: 2,
          model: 'SLAB',
          feePaise: null,
          feeBasisPoints: null,
          minFeePaise: null,
          feeBase: null,
          feeRules: [{ upToCtcPaise: null, flatPaise: 5, basisPoints: null }],
          createdAt: new Date('2026-11-01T00:00:00Z'),
          changedBy: { id: id(1), name: 'Deepa' },
        },
      ]);
      snapshot.count.mockResolvedValue(1);
      const page = await service.history(BOSS, CLIENT, PAGE);
      expect(page.items[0]).toMatchObject({
        version: 2,
        createdAt: '2026-11-01T00:00:00.000Z',
      });
      expect(page.items[0]?.slabs).toHaveLength(1);
      expect(page.items[0]?.milestones).toEqual([]);
    });
  });

  describe('quote', () => {
    it('prices a placement on the terms in force', async () => {
      client.findFirst.mockResolvedValue(
        row({ commercialModel: 'FLAT', feePaise: 500000 }),
      );
      const out = await service.quote(BOSS, CLIENT, 30000000);
      expect(out.feePaise).toBe(500000);
    });

    it('is a 400 when the terms cannot price the CTC', async () => {
      client.findFirst.mockResolvedValue(row({ feePaise: null }));
      await expect(service.quote(BOSS, CLIENT, 1)).rejects.toThrow(
        /cannot price this CTC/,
      );
    });
  });

  describe('staffingQuote', () => {
    const part = (from: string, days: number, t: CommercialTerms) => ({
      from,
      days,
      terms: t,
      revisionId: id(50),
    });
    const priced = (
      parts: ReturnType<typeof part>[],
      modelChanges = false,
    ) => ({
      first: {
        revisionId: id(50),
        effectiveFrom: '2026-01-01',
        terms: parts[0]?.terms,
      },
      parts,
      modelChanges,
    });
    const perHead = terms({ model: 'PER_HEAD', feePaise: 3000000 });

    const deployments = (userStart = '2026-10-01') => {
      deployment.findMany
        .mockResolvedValueOnce([{ userId: 'u1' }])
        .mockResolvedValueOnce([
          {
            userId: 'u1',
            clientId: CLIENT,
            startsOn: new Date(`${userStart}T00:00:00Z`),
            endsOn: null,
            status: 'ACTIVE',
            updatedAt: new Date('2026-10-01T00:00:00Z'),
            changes: [
              {
                toStatus: 'ACTIVE',
                createdAt: new Date('2026-10-01T00:00:00Z'),
              },
            ],
          },
        ])
        .mockResolvedValue([]);
    };

    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(
        service.staffingQuote(BOSS, CLIENT, '2026-11'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is a 400 when no terms were in force that month', async () => {
      await expect(
        service.staffingQuote(BOSS, CLIENT, '2026-11'),
      ).rejects.toThrow(/No fee terms were in force/);
    });

    it('is a 400 when the fee model is not a staffing model', async () => {
      revisions.partsOf.mockResolvedValue(
        priced([part('2026-11-01', 30, terms())]),
      );
      await expect(
        service.staffingQuote(BOSS, CLIENT, '2026-11'),
      ).rejects.toThrow(/staffing fee model/);
    });

    it('is a 400 when a revision inside the month changes the model', async () => {
      revisions.partsOf.mockResolvedValue(
        priced([part('2026-11-01', 30, perHead)], true),
      );
      await expect(
        service.staffingQuote(BOSS, CLIENT, '2026-11'),
      ).rejects.toThrow(/fee model/);
    });

    it('prices one head for a whole month at the per head rate, with the payslip split by days', async () => {
      revisions.partsOf.mockResolvedValue(
        priced([part('2026-11-01', 30, perHead)]),
      );
      deployments();
      payslip.findMany.mockResolvedValue([
        {
          userId: 'u1',
          grossPaise: 3000000,
          earningsPaise: 0,
          unpaidLeavePaise: 0,
          employerContributionsPaise: 300000,
        },
        // a payslip of someone not at this client is ignored
        {
          userId: 'stranger',
          grossPaise: 1,
          earningsPaise: 0,
          unpaidLeavePaise: 0,
          employerContributionsPaise: 0,
        },
      ]);
      const out = await service.staffingQuote(BOSS, CLIENT, '2026-11');
      expect(out).toMatchObject({
        month: '2026-11',
        headcount: 1,
        headcountEquivalent: 1,
        payslipCount: 1,
        grossPaise: 3000000,
        employerContributionsPaise: 300000,
        feePaise: 3000000,
        totalPaise: 3000000,
        minimumTopUpPaise: 0,
        minimumWarning: null,
      });
    });

    it('pro-rates the per head rate for part of a month', async () => {
      revisions.partsOf.mockResolvedValue(
        priced([part('2026-11-01', 30, perHead)]),
      );
      deployments('2026-11-16'); // 15 of 30 days
      const out = await service.staffingQuote(BOSS, CLIENT, '2026-11');
      expect(out.headcountEquivalent).toBe(0.5);
      expect(out.feePaise).toBe(1500000);
    });

    it('prices each stretch of a month cut by a revision on its own terms', async () => {
      const second = terms({ model: 'PER_HEAD', feePaise: 6000000 });
      revisions.partsOf.mockResolvedValue(
        priced([
          part('2026-11-01', 15, perHead),
          part('2026-11-16', 15, second),
        ]),
      );
      deployments();
      const out = await service.staffingQuote(BOSS, CLIENT, '2026-11');
      // 3,000,000 for the first half and 6,000,000 for the second, weighted by days
      expect(out.feePaise).toBe(4500000);
    });

    it('prices a markup model on the heads and costs', async () => {
      const markup = terms({
        model: 'MARKUP',
        feePaise: null,
        feeBasisPoints: 800,
        feeBase: 'GROSS_PAY',
      });
      revisions.partsOf.mockResolvedValue(
        priced([part('2026-11-01', 30, markup)]),
      );
      deployments();
      payslip.findMany.mockResolvedValue([
        {
          userId: 'u1',
          grossPaise: 10000000,
          earningsPaise: 0,
          unpaidLeavePaise: 0,
          employerContributionsPaise: 0,
        },
      ]);
      const out = await service.staffingQuote(BOSS, CLIENT, '2026-11');
      expect(out.feePaise).toBe(800000);
    });

    it('refuses a model it cannot price this month', async () => {
      const unpriced = terms({ model: 'PER_HEAD', feePaise: null });
      revisions.partsOf.mockResolvedValue(
        priced([part('2026-11-01', 30, unpriced)]),
      );
      deployments();
      await expect(
        service.staffingQuote(BOSS, CLIENT, '2026-11'),
      ).rejects.toThrow(/cannot price this month/);
    });

    it('adds the minimum monthly top up to the total and warns about ignored figures', async () => {
      revisions.partsOf.mockResolvedValue(
        priced([part('2026-11-01', 30, perHead)]),
      );
      deployments();
      minimums.forMonth.mockResolvedValue({
        standing: { minMonthlyPaise: 9000000, minHeadcount: null },
        effective: { minMonthlyPaise: 9000000, minHeadcount: null },
      });
      const out = await service.staffingQuote(BOSS, CLIENT, '2026-11');
      expect(out.minimumTopUpPaise).toBe(6000000);
      expect(out.totalPaise).toBe(9000000);
    });
  });
});
