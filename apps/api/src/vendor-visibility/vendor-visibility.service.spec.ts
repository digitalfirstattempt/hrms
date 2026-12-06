import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { requirementScope, vendorScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorPerformanceService } from '../vendors/vendor-performance.service.js';
import { vendorScores } from '../vendors/vendor-performance.service.js';
import {
  type SetVisibilityOverrideDto,
  VendorRankingQuery,
  VisibilityOverridesQuery,
} from './dto/vendor-visibility.dto.js';
import { cutoffFor, tierOf } from './vendor-tier.js';
import { VendorVisibilityService } from './vendor-visibility.service.js';
import { sharedAndOpen, visibleTo } from './visible-to.js';

vi.mock('../vendors/vendor-performance.service.js', async (importActual) => ({
  ...(await importActual<
    typeof import('../vendors/vendor-performance.service.js')
  >()),
  vendorScores: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const AGENCY_B = '00000000-0000-4000-8000-000000000002';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const JOB = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const VENDOR = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const VENDOR_2 = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';

const as = (role: Role, agencyId = AGENCY) => ({
  id: ME,
  role,
  reportsToId: null,
  agencyId,
});

type Settings = {
  enabled: boolean;
  headStartHours: number;
  minSuccessPercent: number;
  minSupplied: number;
};
const RULE_ON: Settings = {
  enabled: true,
  headStartHours: 24,
  minSuccessPercent: 50,
  minSupplied: 5,
};
const RULE_OFF: Settings = { ...RULE_ON, enabled: false };

const scoresMock = vi.mocked(vendorScores);

function setup(rule: Settings = RULE_ON) {
  const tx = {
    requirement: { findFirst: vi.fn(), findMany: vi.fn() },
    vendor: { findFirst: vi.fn() },
    vendorVisibilityOverride: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    vendorVisibilityChange: { create: vi.fn() },
    $queryRaw: vi.fn(),
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn((fn: (db: typeof tx) => unknown) => fn(tx)),
  };
  const settings = {
    get: vi.fn((key: string, _agencyId: string) => {
      const field = key.replace('vendorVisibility.', '') as keyof Settings;
      return Promise.resolve(rule[field]);
    }),
  };
  const performance = { list: vi.fn() };
  const service = new VendorVisibilityService(
    prisma as unknown as PrismaService,
    settings as unknown as AppSettingsService,
    performance as unknown as VendorPerformanceService,
  );
  return { service, prisma, tx, settings, performance };
}

const vendorOf = (id = VENDOR, agencyId = AGENCY) => ({
  id,
  agencyId,
  verificationStatus: 'APPROVED' as const,
});

const overrideRow = (over: Record<string, unknown> = {}) => ({
  vendorId: null,
  mode: 'HOLD',
  reason: 'Wait',
  createdAt: new Date('2026-12-01T10:00:00Z'),
  vendor: null,
  createdBy: { name: 'Deepa' },
  ...over,
});

beforeEach(() => {
  scoresMock.mockReset();
});

describe('VendorVisibilityService.rule', () => {
  it('reads the four settings for the agency', async () => {
    const { service, settings } = setup(RULE_ON);
    expect(await service.rule(AGENCY)).toEqual(RULE_ON);
    expect(settings.get.mock.calls).toEqual([
      ['vendorVisibility.enabled', AGENCY],
      ['vendorVisibility.headStartHours', AGENCY],
      ['vendorVisibility.minSuccessPercent', AGENCY],
      ['vendorVisibility.minSupplied', AGENCY],
    ]);
  });

  it('asks for the caller agency each time, never another one', async () => {
    const { service, settings } = setup();
    await service.rule(AGENCY);
    await service.rule(AGENCY_B);
    const agencies = settings.get.mock.calls.map((c) => c[1]);
    expect(agencies.slice(0, 4)).toEqual(Array(4).fill(AGENCY));
    expect(agencies.slice(4)).toEqual(Array(4).fill(AGENCY_B));
  });
});

describe('VendorVisibilityService.accessFor', () => {
  it('returns no cutoff and reads no score while the rule is off', async () => {
    const { service } = setup(RULE_OFF);
    expect(await service.accessFor(vendorOf())).toEqual({ cutoff: null });
    expect(scoresMock).not.toHaveBeenCalled();
  });

  it('gives a standard vendor the head-start cutoff', async () => {
    const { service } = setup(RULE_ON);
    const now = new Date('2026-12-06T12:00:00Z');
    scoresMock.mockResolvedValue(
      new Map([[VENDOR, { supplied: 10, placed: 1 }]]),
    );
    const out = await service.accessFor(vendorOf(), now);
    expect(out.cutoff).toEqual(
      cutoffFor(RULE_ON, tierOf(RULE_ON, { supplied: 10, placed: 1 }), now),
    );
    expect(out.cutoff?.toISOString()).toBe('2026-12-05T12:00:00.000Z');
    expect(scoresMock).toHaveBeenCalledWith(expect.anything(), [VENDOR]);
  });

  it('gives a priority vendor no window', async () => {
    const { service } = setup(RULE_ON);
    scoresMock.mockResolvedValue(
      new Map([[VENDOR, { supplied: 10, placed: 8 }]]),
    );
    expect(await service.accessFor(vendorOf())).toEqual({ cutoff: null });
  });

  it('treats a vendor without a score as standard', async () => {
    const { service } = setup(RULE_ON);
    const now = new Date('2026-12-06T12:00:00Z');
    scoresMock.mockResolvedValue(new Map());
    const out = await service.accessFor(vendorOf(), now);
    expect(out.cutoff?.toISOString()).toBe('2026-12-05T12:00:00.000Z');
  });
});

describe('VendorVisibilityService.visibleWhere', () => {
  it.each(['APPROVED', 'PENDING_REVIEW'] as const)(
    'returns visibleTo with the access for a %s vendor',
    async (verificationStatus) => {
      const { service } = setup(RULE_OFF);
      const vendor = { ...vendorOf(), verificationStatus };
      expect(await service.visibleWhere(vendor)).toEqual(
        visibleTo(vendor, { cutoff: null }),
      );
    },
  );

  it('shows nothing to a vendor whose review is not approved', async () => {
    const { service } = setup(RULE_OFF);
    const out = await service.visibleWhere({
      ...vendorOf(),
      verificationStatus: 'PENDING_REVIEW',
    });
    expect(out).toEqual({ id: { in: [] } });
  });
});

describe('VendorVisibilityService.cannotSee', () => {
  it('returns an empty set with no vendors and touches nothing', async () => {
    const { service, prisma, settings } = setup();
    expect(await service.cannotSee(JOB, [])).toEqual(new Set());
    expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
    expect(settings.get).not.toHaveBeenCalled();
  });

  it('with the rule off hides the vendors whose lookup finds nothing', async () => {
    const { service, prisma, settings } = setup(RULE_OFF);
    const a = vendorOf(VENDOR);
    const b = vendorOf(VENDOR_2);
    prisma.requirement.findFirst
      .mockResolvedValueOnce({ id: JOB })
      .mockResolvedValueOnce(null);
    const hidden = await service.cannotSee(JOB, [a, b]);
    expect(hidden).toEqual(new Set([VENDOR_2]));
    expect(scoresMock).not.toHaveBeenCalled();
    expect(settings.get.mock.calls[0]?.[1]).toBe(AGENCY);
    expect(prisma.requirement.findFirst.mock.calls).toEqual([
      [
        {
          where: { AND: [{ id: JOB }, visibleTo(a, { cutoff: null })] },
          select: { id: true },
        },
      ],
      [
        {
          where: { AND: [{ id: JOB }, visibleTo(b, { cutoff: null })] },
          select: { id: true },
        },
      ],
    ]);
  });

  it('with the rule on uses the tier cutoff of each vendor', async () => {
    const { service, prisma } = setup(RULE_ON);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'));
    try {
      const a = vendorOf(VENDOR);
      const b = vendorOf(VENDOR_2);
      scoresMock.mockResolvedValue(
        new Map([
          [VENDOR, { supplied: 10, placed: 9 }],
          [VENDOR_2, { supplied: 10, placed: 1 }],
        ]),
      );
      prisma.requirement.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: JOB });
      const hidden = await service.cannotSee(JOB, [a, b]);
      expect(hidden).toEqual(new Set([VENDOR]));
      expect(scoresMock).toHaveBeenCalledWith(expect.anything(), [
        VENDOR,
        VENDOR_2,
      ]);
      const cutoff = new Date('2026-12-05T12:00:00Z');
      expect(prisma.requirement.findFirst.mock.calls[0]?.[0]).toEqual({
        where: { AND: [{ id: JOB }, visibleTo(a, { cutoff: null })] },
        select: { id: true },
      });
      expect(prisma.requirement.findFirst.mock.calls[1]?.[0]).toEqual({
        where: { AND: [{ id: JOB }, visibleTo(b, { cutoff })] },
        select: { id: true },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('hides nobody when every vendor finds the job', async () => {
    const { service, prisma } = setup(RULE_OFF);
    prisma.requirement.findFirst.mockResolvedValue({ id: JOB });
    expect(await service.cannotSee(JOB, [vendorOf()])).toEqual(new Set());
  });
});

describe('VendorVisibilityService.heldJobIds', () => {
  it('returns an empty set for no job ids without a query', async () => {
    const { service, prisma } = setup();
    expect(await service.heldJobIds(vendorOf(), [])).toEqual(new Set());
    expect(prisma.requirement.findMany).not.toHaveBeenCalled();
  });

  it('lists shared and open jobs that the rule hides', async () => {
    const { service, prisma } = setup(RULE_OFF);
    const vendor = vendorOf();
    prisma.requirement.findMany
      .mockResolvedValueOnce([{ id: 'j1' }, { id: 'j2' }])
      .mockResolvedValueOnce([{ id: 'j2' }]);
    const held = await service.heldJobIds(vendor, ['j1', 'j2']);
    expect(held).toEqual(new Set(['j1']));
    expect(prisma.requirement.findMany.mock.calls[0]?.[0]).toEqual({
      where: { AND: [{ id: { in: ['j1', 'j2'] } }, sharedAndOpen(vendor)] },
      select: { id: true },
    });
    expect(prisma.requirement.findMany.mock.calls[1]?.[0]).toEqual({
      where: {
        AND: [
          { id: { in: ['j1', 'j2'] } },
          visibleTo(vendor, { cutoff: null }),
        ],
      },
      select: { id: true },
    });
  });

  it('returns an empty set when every shared job is visible', async () => {
    const { service, prisma } = setup(RULE_OFF);
    prisma.requirement.findMany
      .mockResolvedValueOnce([{ id: 'j1' }])
      .mockResolvedValueOnce([{ id: 'j1' }]);
    expect(await service.heldJobIds(vendorOf(), ['j1'])).toEqual(new Set());
  });
});

describe('VendorVisibilityService.ranking', () => {
  const query = (page: number, pageSize: number) =>
    Object.assign(new VendorRankingQuery(), { page, pageSize, q: 'ab' });

  it('ranks by position including the page offset', async () => {
    const { service, performance } = setup(RULE_ON);
    performance.list.mockResolvedValue({
      items: [
        {
          id: VENDOR,
          code: 'V-1',
          name: 'Deepa Staffing',
          supplied: 10,
          placed: 9,
          successPercent: 90,
        },
        {
          id: VENDOR_2,
          code: 'V-2',
          name: 'Deepa Talent',
          supplied: 2,
          placed: 2,
          successPercent: 100,
        },
      ],
      total: 50,
      page: 3,
      pageSize: 20,
    });
    const caller = as('MANAGER');
    const out = await service.ranking(caller, query(3, 20));
    expect(out.items.map((i) => [i.rank, i.tier])).toEqual([
      [41, 'PRIORITY'],
      [42, 'STANDARD'],
    ]);
    expect(out.rule).toEqual(RULE_ON);
    expect(out.total).toBe(50);
    expect(out.page).toBe(3);
    expect(out.pageSize).toBe(20);
    const [passedCaller, perf] = performance.list.mock.calls[0] as [
      unknown,
      { sort: string; page: number; pageSize: number; q: string },
    ];
    expect(passedCaller).toBe(caller);
    expect(perf).toMatchObject({
      sort: '-successPercent',
      page: 3,
      pageSize: 20,
      q: 'ab',
    });
  });

  it('passes an empty page through', async () => {
    const { service, performance } = setup(RULE_OFF);
    performance.list.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
    const out = await service.ranking(as('BOSS'), query(1, 20));
    expect(out.items).toEqual([]);
    expect(out.total).toBe(0);
  });

  it('shows the tier even while the rule is off', async () => {
    const { service, performance } = setup(RULE_OFF);
    performance.list.mockResolvedValue({
      items: [
        {
          id: VENDOR,
          code: 'V-1',
          name: 'Deepa',
          supplied: 10,
          placed: 10,
          successPercent: 100,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    const out = await service.ranking(as('BOSS'), query(1, 20));
    expect(out.items[0]?.tier).toBe('PRIORITY');
  });
});

describe('VendorVisibilityService.forJob', () => {
  const paging = () =>
    Object.assign(new VisibilityOverridesQuery(), { page: 2, pageSize: 5 });

  function jobReads(
    tx: ReturnType<typeof setup>['tx'],
    job: unknown,
    rows: unknown[] = [],
    jobWide: unknown = null,
  ) {
    tx.requirement.findFirst.mockResolvedValue(job);
    tx.vendorVisibilityOverride.findFirst.mockResolvedValue(jobWide);
    tx.vendorVisibilityOverride.findMany.mockResolvedValue(rows);
    tx.vendorVisibilityOverride.count.mockResolvedValue(rows.length);
  }

  it.each<Role>(['RECRUITER', 'MANAGER'])(
    'throws 404 for a job outside the %s scope',
    async (role) => {
      const { service, tx } = setup();
      jobReads(tx, null);
      const caller = as(role);
      await expect(service.forJob(caller, JOB, paging())).rejects.toThrow(
        new NotFoundException('This requirement was not found.'),
      );
      expect(tx.requirement.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: JOB }, requirementScope(caller)] },
        select: { id: true, publishedToVendors: true, publishedAt: true },
      });
    },
  );

  it('reads in a repeatable-read transaction', async () => {
    const { service, tx, prisma } = setup();
    jobReads(tx, {
      id: JOB,
      publishedToVendors: true,
      publishedAt: new Date('2026-12-01T00:00:00Z'),
    });
    await service.forJob(as('BOSS'), JOB, paging());
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
  });

  it('adds the head start to the publication time', async () => {
    const { service, tx } = setup(RULE_ON);
    jobReads(tx, {
      id: JOB,
      publishedToVendors: true,
      publishedAt: new Date('2026-12-01T00:00:00Z'),
    });
    const out = await service.forJob(as('BOSS'), JOB, paging());
    expect(out.standardFromAt).toBe('2026-12-02T00:00:00.000Z');
    expect(out.publishedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(out.published).toBe(true);
    expect(out.rule).toEqual(RULE_ON);
  });

  it('a zero head start equals the publication time', async () => {
    const { service, tx } = setup({ ...RULE_ON, headStartHours: 0 });
    jobReads(tx, {
      id: JOB,
      publishedToVendors: true,
      publishedAt: new Date('2026-12-01T00:00:00Z'),
    });
    const out = await service.forJob(as('BOSS'), JOB, paging());
    expect(out.standardFromAt).toBe('2026-12-01T00:00:00.000Z');
  });

  it.each([
    [
      'rule off',
      RULE_OFF,
      { publishedToVendors: true, publishedAt: new Date('2026-12-01') },
      '2026-12-01T00:00:00.000Z',
    ],
    [
      'job not published',
      RULE_ON,
      { publishedToVendors: false, publishedAt: new Date('2026-12-01') },
      '2026-12-01T00:00:00.000Z',
    ],
    [
      'no publication time',
      RULE_ON,
      { publishedToVendors: true, publishedAt: null },
      null,
    ],
  ])(
    'has no standard-from time when %s',
    async (_name, rule, job, publishedAt) => {
      const { service, tx } = setup(rule);
      jobReads(tx, { id: JOB, ...job });
      const out = await service.forJob(as('BOSS'), JOB, paging());
      expect(out.standardFromAt).toBeNull();
      expect(out.publishedAt).toBe(publishedAt);
    },
  );

  it('returns the job-wide override and the vendor rows with paging', async () => {
    const { service, tx } = setup();
    jobReads(
      tx,
      { id: JOB, publishedToVendors: true, publishedAt: null },
      [
        overrideRow({
          vendorId: VENDOR,
          mode: 'FORCE_VISIBLE',
          reason: 'Good fit',
          vendor: { code: 'V-1', name: 'Deepa Staffing' },
          createdBy: { name: 'Deepa Owner' },
        }),
        overrideRow({ vendorId: VENDOR_2, vendor: null }),
      ],
      overrideRow(),
    );
    tx.vendorVisibilityOverride.count.mockResolvedValue(7);
    const out = await service.forJob(as('BOSS'), JOB, paging());
    expect(out.jobOverride).toEqual({
      vendorId: null,
      vendorCode: null,
      vendorName: null,
      mode: 'HOLD',
      reason: 'Wait',
      setByName: 'Deepa',
      setAt: '2026-12-01T10:00:00.000Z',
    });
    expect(out.items[0]).toMatchObject({
      vendorId: VENDOR,
      vendorCode: 'V-1',
      vendorName: 'Deepa Staffing',
      mode: 'FORCE_VISIBLE',
      setByName: 'Deepa Owner',
    });
    expect(out.items[1]).toMatchObject({ vendorCode: null, vendorName: null });
    expect(out.total).toBe(7);
    expect(out.page).toBe(2);
    expect(out.pageSize).toBe(5);
    expect(tx.vendorVisibilityOverride.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { requirementId: JOB, vendorId: null },
      }),
    );
    const vendorRows = { requirementId: JOB, vendorId: { not: null } };
    expect(tx.vendorVisibilityOverride.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: vendorRows, skip: 5, take: 5 }),
    );
    expect(tx.vendorVisibilityOverride.count).toHaveBeenCalledWith({
      where: vendorRows,
    });
  });

  it('returns no job-wide override and an empty page when there are none', async () => {
    const { service, tx } = setup();
    jobReads(tx, { id: JOB, publishedToVendors: true, publishedAt: null });
    const out = await service.forJob(as('BOSS'), JOB, paging());
    expect(out.jobOverride).toBeNull();
    expect(out.items).toEqual([]);
    expect(out.total).toBe(0);
  });
});

describe('VendorVisibilityService.set', () => {
  const dto = (over: Partial<SetVisibilityOverrideDto> = {}) =>
    Object.assign(
      { mode: 'HOLD', reason: 'Wait' },
      over,
    ) as SetVisibilityOverrideDto;

  /** A job found in scope, published, and the final forJob read. */
  function happyJob(tx: ReturnType<typeof setup>['tx']) {
    tx.requirement.findFirst.mockResolvedValue({
      id: JOB,
      publishedToVendors: true,
      publishedAt: null,
    });
    tx.vendor.findFirst.mockResolvedValue({ id: VENDOR });
    tx.vendorVisibilityOverride.findMany.mockResolvedValue([]);
    tx.vendorVisibilityOverride.count.mockResolvedValue(0);
  }

  it('throws 404 for an archived or out-of-scope job and writes nothing', async () => {
    const { service, tx } = setup();
    tx.requirement.findFirst.mockResolvedValue(null);
    const caller = as('MANAGER');
    await expect(service.set(caller, JOB, dto())).rejects.toThrow(
      NotFoundException,
    );
    expect(tx.requirement.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: JOB }, requirementScope(caller), { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(tx.vendorVisibilityOverride.create).not.toHaveBeenCalled();
    expect(tx.vendorVisibilityOverride.update).not.toHaveBeenCalled();
    expect(tx.vendorVisibilityChange.create).not.toHaveBeenCalled();
  });

  it('throws 409 when the job is not published', async () => {
    const { service, tx } = setup();
    tx.requirement.findFirst
      .mockResolvedValueOnce({ id: JOB })
      .mockResolvedValueOnce(null);
    await expect(service.set(as('BOSS'), JOB, dto())).rejects.toThrow(
      new ConflictException(
        'Overrides apply to a job published to every vendor. Publish it first.',
      ),
    );
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.requirement.findFirst).toHaveBeenLastCalledWith({
      where: { id: JOB, publishedToVendors: true },
      select: { id: true },
    });
    expect(tx.vendorVisibilityOverride.create).not.toHaveBeenCalled();
  });

  it('throws 404 for a vendor outside the scope or archived', async () => {
    const { service, tx } = setup();
    tx.requirement.findFirst.mockResolvedValue({ id: JOB });
    tx.vendor.findFirst.mockResolvedValue(null);
    const caller = as('MANAGER');
    await expect(
      service.set(caller, JOB, dto({ vendorId: VENDOR })),
    ).rejects.toThrow(new NotFoundException('This vendor was not found.'));
    expect(tx.vendor.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: VENDOR }, vendorScope(caller), { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(tx.vendorVisibilityOverride.create).not.toHaveBeenCalled();
  });

  it('creates a job-wide override and logs it with no from-mode', async () => {
    const { service, tx } = setup();
    happyJob(tx);
    tx.vendorVisibilityOverride.findFirst.mockResolvedValue(null);
    await service.set(as('BOSS'), JOB, dto());
    expect(tx.vendor.findFirst).not.toHaveBeenCalled();
    expect(tx.vendorVisibilityOverride.findFirst).toHaveBeenCalledWith({
      where: { requirementId: JOB, vendorId: null },
      select: { id: true, mode: true },
    });
    expect(tx.vendorVisibilityOverride.create).toHaveBeenCalledWith({
      data: {
        requirementId: JOB,
        vendorId: null,
        mode: 'HOLD',
        reason: 'Wait',
        createdById: ME,
      },
    });
    expect(tx.vendorVisibilityChange.create).toHaveBeenCalledWith({
      data: {
        requirementId: JOB,
        vendorId: null,
        fromMode: null,
        toMode: 'HOLD',
        reason: 'Wait',
        changedById: ME,
      },
    });
  });

  it('updates an existing override and logs the old mode', async () => {
    const { service, tx } = setup();
    happyJob(tx);
    tx.vendorVisibilityOverride.findFirst.mockResolvedValueOnce({
      id: 'o1',
      mode: 'HOLD',
    });
    await service.set(
      as('BOSS'),
      JOB,
      dto({ mode: 'FORCE_VISIBLE', reason: 'Ready', vendorId: VENDOR }),
    );
    expect(tx.vendorVisibilityOverride.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: { mode: 'FORCE_VISIBLE', reason: 'Ready', createdById: ME },
    });
    expect(tx.vendorVisibilityOverride.create).not.toHaveBeenCalled();
    expect(tx.vendorVisibilityChange.create).toHaveBeenCalledWith({
      data: {
        requirementId: JOB,
        vendorId: VENDOR,
        fromMode: 'HOLD',
        toMode: 'FORCE_VISIBLE',
        reason: 'Ready',
        changedById: ME,
      },
    });
  });

  it('refuses a no-op with 409', async () => {
    const { service, tx } = setup();
    happyJob(tx);
    tx.vendorVisibilityOverride.findFirst.mockResolvedValueOnce({
      id: 'o1',
      mode: 'HOLD',
    });
    await expect(service.set(as('BOSS'), JOB, dto())).rejects.toThrow(
      new ConflictException('This override is already in place.'),
    );
    expect(tx.vendorVisibilityOverride.update).not.toHaveBeenCalled();
    expect(tx.vendorVisibilityOverride.create).not.toHaveBeenCalled();
    expect(tx.vendorVisibilityChange.create).not.toHaveBeenCalled();
  });
});

describe('VendorVisibilityService.clear', () => {
  function happyJob(tx: ReturnType<typeof setup>['tx']) {
    tx.requirement.findFirst.mockResolvedValue({
      id: JOB,
      publishedToVendors: true,
      publishedAt: null,
    });
    tx.vendor.findFirst.mockResolvedValue({ id: VENDOR });
    tx.vendorVisibilityOverride.findMany.mockResolvedValue([]);
    tx.vendorVisibilityOverride.count.mockResolvedValue(0);
  }

  it('throws 409 when there is nothing to clear', async () => {
    const { service, tx } = setup();
    happyJob(tx);
    tx.vendorVisibilityOverride.findFirst.mockResolvedValue(null);
    await expect(
      service.clear(as('BOSS'), JOB, { reason: 'Done' }),
    ).rejects.toThrow(new ConflictException('There is no override to clear.'));
    expect(tx.vendorVisibilityOverride.delete).not.toHaveBeenCalled();
    expect(tx.vendorVisibilityChange.create).not.toHaveBeenCalled();
  });

  it('deletes a vendor override and logs it with no to-mode', async () => {
    const { service, tx } = setup();
    happyJob(tx);
    tx.vendorVisibilityOverride.findFirst.mockResolvedValueOnce({
      id: 'o1',
      mode: 'HOLD',
    });
    await service.clear(as('BOSS'), JOB, { vendorId: VENDOR, reason: 'Done' });
    expect(tx.vendorVisibilityOverride.findFirst).toHaveBeenCalledWith({
      where: { requirementId: JOB, vendorId: VENDOR },
      select: { id: true, mode: true },
    });
    expect(tx.vendorVisibilityOverride.delete).toHaveBeenCalledWith({
      where: { id: 'o1' },
    });
    expect(tx.vendorVisibilityChange.create).toHaveBeenCalledWith({
      data: {
        requirementId: JOB,
        vendorId: VENDOR,
        fromMode: 'HOLD',
        toMode: null,
        reason: 'Done',
        changedById: ME,
      },
    });
  });

  it('clears the job-wide override without a vendor lookup', async () => {
    const { service, tx } = setup();
    happyJob(tx);
    tx.vendorVisibilityOverride.findFirst.mockResolvedValueOnce({
      id: 'o2',
      mode: 'FORCE_VISIBLE',
    });
    await service.clear(as('BOSS'), JOB, { reason: 'Done' });
    expect(tx.vendor.findFirst).not.toHaveBeenCalled();
    expect(tx.vendorVisibilityChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        vendorId: null,
        fromMode: 'FORCE_VISIBLE',
      }),
    });
  });

  it('throws 404 for a job outside the scope', async () => {
    const { service, tx } = setup();
    tx.requirement.findFirst.mockResolvedValue(null);
    await expect(
      service.clear(as('MANAGER'), JOB, { reason: 'Done' }),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorVisibilityOverride.delete).not.toHaveBeenCalled();
  });
});
