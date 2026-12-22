import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  ADOPTION_MODULES,
  PLATFORM_AGENCY_ID,
  USAGE_ADOPTION_DAYS,
  USAGE_HISTORY_MONTHS,
  USAGE_TREND_MONTHS,
} from '@fa/shared';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { UsageAnalyticsService } from './usage-analytics.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const OTHER_AGENCY = '00000000-0000-4000-8000-0000000000bb';
/** 06 Dec 2026. */
const NOW = new Date('2026-12-06T10:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

const operator = {
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};

const snapshot = {
  planCode: 'GROWTH',
  planName: 'Growth',
  limits: { seats: 20 },
  usage: { seats: 9 },
};

type Call = { sql: string; values: unknown[] };

describe('UsageAnalyticsService', () => {
  let prisma: {
    agency: {
      findUnique: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
    agencyUsage: { findMany: ReturnType<typeof vi.fn> };
    $queryRaw: ReturnType<typeof vi.fn>;
  } & Record<string, unknown>;
  let counts: Record<string, ReturnType<typeof vi.fn>>;
  let limits: { snapshot: ReturnType<typeof vi.fn> };
  let raw: Call[];
  let seatRows: { n: bigint }[];
  let createdRows: { module: string; month: string; n: bigint }[];
  let activeRows: { n: bigint }[];
  let service: UsageAnalyticsService;

  beforeEach(() => {
    raw = [];
    seatRows = [];
    createdRows = [];
    activeRows = [{ n: 3n }];
    const mkCount = () => vi.fn().mockResolvedValue(0);
    counts = {
      client: mkCount(),
      requirement: mkCount(),
      candidate: mkCount(),
      submission: mkCount(),
      interview: mkCount(),
      joining: mkCount(),
      invoice: mkCount(),
      attendanceDay: mkCount(),
      payslip: mkCount(),
      task: mkCount(),
      lead: mkCount(),
      expense: mkCount(),
      vendor: mkCount(),
      supportRequest: mkCount(),
    };
    prisma = {
      agency: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ id: AGENCY, code: 7, name: 'Deepa Staffing' }),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      agencyUsage: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi
        .fn()
        .mockImplementation((strings: TemplateStringsArray, ...values) => {
          const sql = strings.join('?');
          raw.push({ sql, values });
          if (sql.includes('unnest')) return Promise.resolve(seatRows);
          if (sql.includes('UNION ALL')) return Promise.resolve(createdRows);
          return Promise.resolve(activeRows);
        }),
      ...Object.fromEntries(
        Object.entries(counts).map(([k, v]) => [k, { count: v }]),
      ),
    };
    limits = { snapshot: vi.fn().mockResolvedValue(snapshot) };
    service = new UsageAnalyticsService(
      prisma as unknown as PrismaService,
      limits as unknown as LimitsService,
    );
  });

  describe('forAgency', () => {
    it('404s for an unknown agency before any analytics query', async () => {
      prisma.agency.findUnique.mockResolvedValue(null);
      await expect(service.forAgency(AGENCY, NOW)).rejects.toThrow(
        new NotFoundException('Agency not found.'),
      );
      expect(limits.snapshot).not.toHaveBeenCalled();
      expect(prisma.agencyUsage.findMany).not.toHaveBeenCalled();
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('sums only the matching kind and month into the history and bounds the read by agency and start month', async () => {
      prisma.agencyUsage.findMany.mockResolvedValue([
        {
          kind: 'AI_CALLS',
          periodStart: new Date('2026-12-01T00:00:00Z'),
          count: 5,
        },
        {
          kind: 'AI_CALLS',
          periodStart: new Date('2026-12-01T00:00:00Z'),
          count: 7,
        },
        {
          kind: 'API_CALLS',
          periodStart: new Date('2026-12-01T00:00:00Z'),
          count: 3,
        },
        {
          kind: 'AI_CALLS',
          periodStart: new Date('2026-11-01T00:00:00Z'),
          count: 2,
        },
      ]);
      const res = await service.forAgency(AGENCY, NOW);
      expect(prisma.agencyUsage.findMany).toHaveBeenCalledWith({
        where: {
          agencyId: AGENCY,
          periodStart: { gte: new Date('2026-07-01T00:00:00Z') },
        },
        select: { kind: true, periodStart: true, count: true },
      });
      expect(res.history).toHaveLength(USAGE_HISTORY_MONTHS);
      expect(res.history[res.history.length - 1]).toEqual({
        month: '2026-12',
        aiCalls: 12,
        apiCalls: 3,
      });
      expect(res.history[res.history.length - 2]).toEqual({
        month: '2026-11',
        aiCalls: 2,
        apiCalls: 0,
      });
      expect(res.history[0]).toEqual({
        month: '2026-07',
        aiCalls: 0,
        apiCalls: 0,
      });
    });

    it('gives zero calls for every month when the agency has no usage rows', async () => {
      const res = await service.forAgency(AGENCY, NOW);
      expect(res.history).toHaveLength(USAGE_HISTORY_MONTHS);
      expect(
        res.history.every((h) => h.aiCalls === 0 && h.apiCalls === 0),
      ).toBe(true);
      const months = res.history.map((h) => h.month);
      expect(months).toEqual(months.toSorted());
    });

    it('lets a plan snapshot failure through unchanged', async () => {
      const boom = new Error('boom');
      limits.snapshot.mockRejectedValue(boom);
      await expect(service.forAgency(AGENCY, NOW)).rejects.toBe(boom);
    });

    it('copies the agency header and the plan snapshot, seats included', async () => {
      const res = await service.forAgency(AGENCY, NOW);
      expect(prisma.agency.findUnique).toHaveBeenCalledWith({
        where: { id: AGENCY },
        select: { id: true, code: true, name: true },
      });
      expect(limits.snapshot).toHaveBeenCalledWith(AGENCY, NOW);
      expect(res).toMatchObject({
        agencyId: AGENCY,
        agencyName: 'Deepa Staffing',
        agencyCode: 'AGY-0007',
        planCode: 'GROWTH',
        planName: 'Growth',
        limits: snapshot.limits,
        usage: snapshot.usage,
        people: { seats: 9, activeInWindow: 3 },
      });
    });

    it('active people come from the raw query as a number and fall back to 0 with no row', async () => {
      activeRows = [];
      const res = await service.forAgency(AGENCY, NOW);
      expect(res.people.activeInWindow).toBe(0);
    });

    it('counts modules, falling back to zero, and reports how many are in use', async () => {
      counts.client!.mockResolvedValue(4);
      const res = await service.forAgency(AGENCY, NOW);
      expect(res.adoption.days).toBe(USAGE_ADOPTION_DAYS);
      expect(res.adoption.modules).toHaveLength(ADOPTION_MODULES.length);
      expect(res.adoption.modulesTotal).toBe(ADOPTION_MODULES.length);
      expect(res.adoption.modulesInUse).toBe(1);
      expect(res.adoption.modules[0]).toEqual({ module: 'CLIENTS', count: 4 });
      expect(res.adoption.modules.slice(1).every((m) => m.count === 0)).toBe(
        true,
      );
      expect(res.adoption.modules.map((m) => m.module)).toEqual([
        ...ADOPTION_MODULES,
      ]);
    });

    it('scopes every module count to the agency root and the 30-day window', async () => {
      await service.forAgency(AGENCY, NOW);
      const created = {
        createdAt: {
          gte: new Date(NOW.getTime() - USAGE_ADOPTION_DAYS * DAY_MS),
        },
      };
      const where = (k: string) => counts[k]!.mock.calls[0]![0].where;
      expect(where('client')).toEqual({ agencyId: AGENCY, ...created });
      expect(where('requirement')).toEqual({
        client: { agencyId: AGENCY },
        ...created,
      });
      expect(where('candidate')).toEqual({ agencyId: AGENCY, ...created });
      expect(where('submission')).toEqual({
        candidate: { agencyId: AGENCY },
        ...created,
      });
      expect(where('interview')).toEqual({
        submission: { candidate: { agencyId: AGENCY } },
        ...created,
      });
      expect(where('joining')).toEqual({
        submission: { candidate: { agencyId: AGENCY } },
        ...created,
      });
      expect(where('invoice')).toEqual({
        client: { agencyId: AGENCY },
        ...created,
      });
      expect(where('attendanceDay')).toEqual({
        user: { agencyId: AGENCY },
        ...created,
      });
      expect(where('payslip')).toEqual({
        user: { agencyId: AGENCY },
        ...created,
      });
      expect(where('task')).toEqual({
        assignee: { agencyId: AGENCY },
        ...created,
      });
      expect(where('lead')).toEqual({
        owner: { agencyId: AGENCY },
        ...created,
      });
      expect(where('expense')).toEqual({
        submittedBy: { agencyId: AGENCY },
        ...created,
      });
      expect(where('vendor')).toEqual({ agencyId: AGENCY, ...created });
      expect(where('supportRequest')).toEqual({ agencyId: AGENCY, ...created });
    });

    it('binds agency and window as parameters in the active-people query and leaves out archived people', async () => {
      await service.forAgency(AGENCY, NOW);
      const active = raw.find((c) => c.sql.includes('user_sessions'))!;
      expect(active.sql).toContain('u."archivedAt" IS NULL');
      expect(active.sql).toContain('s."lastSeenAt" >=');
      expect(active.values).toEqual([
        AGENCY,
        new Date(NOW.getTime() - USAGE_ADOPTION_DAYS * DAY_MS),
      ]);
    });

    describe('trends', () => {
      it('returns twelve months oldest first with seats aligned by index', async () => {
        seatRows = Array.from({ length: USAGE_TREND_MONTHS }, (_, i) => ({
          n: BigInt(i + 2),
        }));
        const { trends } = await service.forAgency(AGENCY, NOW);
        expect(trends).toHaveLength(USAGE_TREND_MONTHS);
        expect(trends[0]!.month).toBe('2026-01');
        expect(trends[11]!.month).toBe('2026-12');
        expect(trends.map((t) => t.seats)).toEqual([
          2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
        ]);
      });

      it('ends each past month one millisecond before the next and the current month at now', async () => {
        await service.forAgency(AGENCY, NOW);
        const seat = raw.find((c) => c.sql.includes('unnest'))!;
        const ends = seat.values[0] as string[];
        expect(ends).toHaveLength(USAGE_TREND_MONTHS);
        expect(ends[0]).toBe('2026-01-31T23:59:59.999Z');
        expect(ends[1]).toBe('2026-02-28T23:59:59.999Z');
        expect(ends[10]).toBe('2026-11-30T23:59:59.999Z');
        expect(ends[11]).toBe(NOW.toISOString());
        expect(seat.values[1]).toBe(AGENCY);
        expect(seat.sql).toContain(
          'u."archivedAt" IS NULL OR u."archivedAt" >',
        );
      });

      it('rolls the month end over the year boundary', async () => {
        await service.forAgency(AGENCY, new Date('2027-02-10T00:00:00Z'));
        const seat = raw.find((c) => c.sql.includes('unnest'))!;
        const ends = seat.values[0] as string[];
        // months run 2026-03 .. 2027-02; 2026-12 ends on 31 Dec.
        expect(ends[9]).toBe('2026-12-31T23:59:59.999Z');
        expect(ends[10]).toBe('2027-01-31T23:59:59.999Z');
      });

      it('defaults seats to 0 when the raw query returns fewer rows', async () => {
        seatRows = [{ n: 5n }];
        const { trends } = await service.forAgency(AGENCY, NOW);
        expect(trends[0]!.seats).toBe(5);
        expect(trends.slice(1).every((t) => t.seats === 0)).toBe(true);
      });

      it('puts created rows in their month and module, zero elsewhere, and counts modules in use', async () => {
        createdRows = [
          { module: 'CLIENTS', month: '2026-12', n: 4n },
          { module: 'TASKS', month: '2026-11', n: 1n },
          { module: 'TASKS', month: '2026-12', n: 2n },
        ];
        const { trends } = await service.forAgency(AGENCY, NOW);
        const dec = trends[11]!;
        const nov = trends[10]!;
        expect(dec.modules.find((m) => m.module === 'CLIENTS')!.count).toBe(4);
        expect(dec.modules.find((m) => m.module === 'TASKS')!.count).toBe(2);
        expect(dec.modulesInUse).toBe(2);
        expect(nov.modules.find((m) => m.module === 'CLIENTS')!.count).toBe(0);
        expect(nov.modules.find((m) => m.module === 'TASKS')!.count).toBe(1);
        expect(nov.modulesInUse).toBe(1);
        expect(trends[0]!.modulesInUse).toBe(0);
        expect(dec.modules.map((m) => m.module)).toEqual([...ADOPTION_MODULES]);
      });

      it('names every adoption module in the raw SQL so none silently reads zero', async () => {
        await service.forAgency(AGENCY, NOW);
        const sql = raw.find((c) => c.sql.includes('UNION ALL'))!.sql;
        for (const module of ADOPTION_MODULES) {
          expect(sql).toContain(`'${module}'`);
        }
        const literals = [
          ...sql.matchAll(/(?:SELECT|UNION ALL SELECT) '([A-Z]+)'/g),
        ].map((m) => m[1]);
        expect(literals.sort()).toEqual([...ADOPTION_MODULES].sort());
      });

      it('binds the agency in every branch of the module query', async () => {
        await service.forAgency(AGENCY, NOW);
        const created = raw.find((c) => c.sql.includes('UNION ALL'))!;
        const agencyBinds = created.values.filter((v) => v === AGENCY);
        expect(agencyBinds).toHaveLength(ADOPTION_MODULES.length);
        expect(created.values[created.values.length - 1]).toEqual(
          new Date('2026-01-01T00:00:00Z'),
        );
      });
    });
  });

  describe('platformOne', () => {
    it.each([
      [
        'a Manager of a customer agency',
        {
          role: 'MANAGER' as const,
          agencyId: OTHER_AGENCY,
          platformAdmin: false,
        },
      ],
      [
        'the Owner of a customer agency',
        { role: 'BOSS' as const, agencyId: OTHER_AGENCY, platformAdmin: true },
      ],
      [
        'the platform Owner without the flag',
        {
          role: 'BOSS' as const,
          agencyId: PLATFORM_AGENCY_ID,
          platformAdmin: false,
        },
      ],
      [
        'a platform Manager with the flag',
        {
          role: 'MANAGER' as const,
          agencyId: PLATFORM_AGENCY_ID,
          platformAdmin: true,
        },
      ],
    ])('403s %s before any query', async (_n, caller) => {
      const spy = vi.spyOn(service, 'forAgency');
      await expect(service.platformOne(caller, AGENCY)).rejects.toThrow(
        new ForbiddenException(
          'Only the Owner of the platform agency sees every agency.',
        ),
      );
      expect(spy).not.toHaveBeenCalled();
      expect(prisma.agency.findUnique).not.toHaveBeenCalled();
    });

    it('delegates to forAgency for the target agency when the caller is the platform operator', async () => {
      const spy = vi
        .spyOn(service, 'forAgency')
        .mockResolvedValue({ agencyId: OTHER_AGENCY } as never);
      const res = await service.platformOne(operator, OTHER_AGENCY);
      expect(spy).toHaveBeenCalledWith(OTHER_AGENCY);
      expect(res.agencyId).toBe(OTHER_AGENCY);
    });
  });

  describe('platformList', () => {
    const q = (over: Partial<PaginationQuery> = {}) =>
      ({ page: 1, pageSize: 10, ...over }) as PaginationQuery;

    it('403s a non-operator before any query', async () => {
      await expect(
        service.platformList({ ...operator, platformAdmin: false }, q(), NOW),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.agency.findMany).not.toHaveBeenCalled();
      expect(prisma.agency.count).not.toHaveBeenCalled();
    });

    it('lists customer agencies only, never the platform agency or archived ones', async () => {
      await service.platformList(operator, q({ page: 2, pageSize: 10 }), NOW);
      const where = {
        id: { not: PLATFORM_AGENCY_ID },
        archivedAt: null,
      };
      expect(prisma.agency.findMany).toHaveBeenCalledWith({
        where,
        select: { id: true, code: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 10,
        take: 10,
      });
      expect(prisma.agency.count).toHaveBeenCalledWith({ where });
    });

    it('adds a case-insensitive name search only for non-empty q', async () => {
      await service.platformList(operator, q({ q: 'Acme' }), NOW);
      expect(prisma.agency.count).toHaveBeenLastCalledWith({
        where: {
          id: { not: PLATFORM_AGENCY_ID },
          archivedAt: null,
          name: { contains: 'Acme', mode: 'insensitive' },
        },
      });
      await service.platformList(operator, q({ q: '' }), NOW);
      expect(prisma.agency.count).toHaveBeenLastCalledWith({
        where: { id: { not: PLATFORM_AGENCY_ID }, archivedAt: null },
      });
    });

    it('returns no items past the end with the total intact and reads no limits', async () => {
      prisma.agency.count.mockResolvedValue(12);
      const res = await service.platformList(
        operator,
        q({ page: 5, pageSize: 10 }),
        NOW,
      );
      expect(res).toEqual({ items: [], total: 12, page: 5, pageSize: 10 });
      expect(limits.snapshot).not.toHaveBeenCalled();
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('builds each item from the snapshot and the active-people count', async () => {
      prisma.agency.findMany.mockResolvedValue([
        { id: AGENCY, code: 7, name: 'Deepa Staffing' },
        { id: OTHER_AGENCY, code: 12, name: 'Deepa Hiring' },
      ]);
      prisma.agency.count.mockResolvedValue(2);
      const res = await service.platformList(operator, q(), NOW);
      expect(limits.snapshot).toHaveBeenCalledTimes(2);
      expect(limits.snapshot).toHaveBeenCalledWith(AGENCY, NOW);
      expect(limits.snapshot).toHaveBeenCalledWith(OTHER_AGENCY, NOW);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
      expect(res.items).toEqual([
        {
          agencyId: AGENCY,
          agencyName: 'Deepa Staffing',
          agencyCode: 'AGY-0007',
          planCode: 'GROWTH',
          planName: 'Growth',
          limits: snapshot.limits,
          usage: snapshot.usage,
          activeInWindow: 3,
        },
        expect.objectContaining({
          agencyId: OTHER_AGENCY,
          agencyCode: 'AGY-0012',
          activeInWindow: 3,
        }),
      ]);
      expect(res.total).toBe(2);
    });
  });
});
