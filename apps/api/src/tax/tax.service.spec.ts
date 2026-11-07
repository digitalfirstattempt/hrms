import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { UpdateTaxRegimeDto } from './dto/update-tax-regime.dto.js';
import { TaxService } from './tax.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PERSON = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'BOSS' as const,
};

const RULES = {
  standardDeductionPaise: 5_000_000,
  rebateLimitPaise: 50_000_000,
  rebateMaxPaise: 1_250_000,
  cessBasisPoints: 400,
  slabs: [
    { fromPaise: 0, rateBasisPoints: 0 },
    { fromPaise: 30_000_000, rateBasisPoints: 500 },
  ],
};
const ROW = { regime: 'NEW' as const, ...RULES };
const DTO: UpdateTaxRegimeDto = RULES;

describe('TaxService', () => {
  let prisma: {
    taxRegimeConfig: Record<
      'findMany' | 'findUnique' | 'findUniqueOrThrow' | 'upsert',
      ReturnType<typeof vi.fn>
    >;
    taxSlab: Record<'deleteMany' | 'createMany', ReturnType<typeof vi.fn>>;
    taxChange: Record<
      'create' | 'findMany' | 'count',
      ReturnType<typeof vi.fn>
    >;
    user: Record<
      'findMany' | 'count' | 'findFirst' | 'update',
      ReturnType<typeof vi.fn>
    >;
    $executeRaw: ReturnType<typeof vi.fn>;
    $queryRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: TaxService;

  beforeEach(() => {
    prisma = {
      taxRegimeConfig: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue(null),
        findUniqueOrThrow: vi.fn().mockResolvedValue(ROW),
        upsert: vi.fn().mockResolvedValue({ id: 'cfg' }),
      },
      taxSlab: { deleteMany: vi.fn(), createMany: vi.fn() },
      taxChange: {
        create: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        findFirst: vi.fn(),
        update: vi.fn(),
      },
      $executeRaw: vi.fn(),
      $queryRaw: vi.fn(),
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new TaxService(prisma as unknown as PrismaService);
  });

  describe('config', () => {
    it('answers both regimes, the new one first, as not configured until the Owner enters them', async () => {
      const { regimes } = await service.config(caller);
      expect(regimes.map((r) => [r.regime, r.configured, r.slabs])).toEqual([
        ['NEW', false, []],
        ['OLD', false, []],
      ]);
    });

    it('answers a regime the Owner entered with its rules', async () => {
      prisma.taxRegimeConfig.findMany.mockResolvedValue([ROW]);
      const { regimes } = await service.config(caller);
      expect(regimes[0]).toEqual({ ...ROW, configured: true });
      expect(regimes[1]?.configured).toBe(false);
    });
  });

  describe('setConfig', () => {
    it('writes the first rules, replaces the slabs and logs a change from nothing', async () => {
      const result = await service.setConfig(caller, 'NEW', DTO);
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(prisma.taxRegimeConfig.upsert).toHaveBeenCalledWith({
        where: {
          agencyId_regime: { agencyId: caller.agencyId, regime: 'NEW' },
        },
        create: {
          regime: 'NEW',
          agencyId: caller.agencyId,
          standardDeductionPaise: 5_000_000,
          rebateLimitPaise: 50_000_000,
          rebateMaxPaise: 1_250_000,
          cessBasisPoints: 400,
        },
        update: {
          standardDeductionPaise: 5_000_000,
          rebateLimitPaise: 50_000_000,
          rebateMaxPaise: 1_250_000,
          cessBasisPoints: 400,
        },
        select: { id: true },
      });
      expect(prisma.taxSlab.deleteMany).toHaveBeenCalledWith({
        where: { configId: 'cfg' },
      });
      expect(prisma.taxSlab.createMany).toHaveBeenCalledWith({
        data: RULES.slabs.map((slab) => ({ configId: 'cfg', ...slab })),
      });
      expect(prisma.taxChange.create).toHaveBeenCalledWith({
        data: {
          kind: 'CONFIG',
          regime: 'NEW',
          fromValue: undefined,
          toValue: RULES,
          changedById: ME,
        },
      });
      expect(result).toEqual({ ...ROW, configured: true });
    });

    it('logs the rules before and after an edit', async () => {
      prisma.taxRegimeConfig.findUnique.mockResolvedValue(ROW);
      await service.setConfig(caller, 'NEW', { ...DTO, cessBasisPoints: 300 });
      expect(prisma.taxChange.create).toHaveBeenCalledWith({
        data: {
          kind: 'CONFIG',
          regime: 'NEW',
          fromValue: RULES,
          toValue: { ...RULES, cessBasisPoints: 300 },
          changedById: ME,
        },
      });
    });

    it('writes nothing for an edit that changes nothing', async () => {
      prisma.taxRegimeConfig.findUnique.mockResolvedValue(ROW);
      const result = await service.setConfig(caller, 'NEW', DTO);
      expect(prisma.taxRegimeConfig.upsert).not.toHaveBeenCalled();
      expect(prisma.taxChange.create).not.toHaveBeenCalled();
      expect(result.configured).toBe(true);
    });

    it('sorts the slabs before it checks and stores them', async () => {
      await service.setConfig(caller, 'NEW', {
        ...DTO,
        slabs: [...RULES.slabs].reverse(),
      });
      expect(prisma.taxSlab.createMany).toHaveBeenCalledWith({
        data: RULES.slabs.map((slab) => ({ configId: 'cfg', ...slab })),
      });
    });

    it('refuses rules that cannot work with a 400 and writes nothing', async () => {
      await expect(
        service.setConfig(caller, 'NEW', {
          ...DTO,
          slabs: [{ fromPaise: 10, rateBasisPoints: 0 }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('people', () => {
    it('pages active people by name with their regime, filtered by search and regime', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: PERSON, name: 'Deepa' }]);
      prisma.user.count.mockResolvedValue(1);
      const page = await service.people(caller, {
        page: 2,
        pageSize: 5,
        q: 'dee',
        regime: 'OLD',
      });
      const where = {
        agencyId: caller.agencyId,
        archivedAt: null,
        taxRegime: 'OLD',
        OR: [
          { name: { contains: 'dee', mode: 'insensitive' } },
          { email: { contains: 'dee', mode: 'insensitive' } },
        ],
      };
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where, skip: 5, take: 5 }),
      );
      expect(prisma.user.count).toHaveBeenCalledWith({ where });
      expect(page).toMatchObject({ total: 1, page: 2, pageSize: 5 });
    });
  });

  describe('setPersonRegime', () => {
    const current = {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: PERSON,
      name: 'Deepa',
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      taxRegime: 'NEW',
    };

    it('changes the regime, logs it from and to, and answers the person', async () => {
      prisma.user.findFirst.mockResolvedValue(current);
      const result = await service.setPersonRegime(caller, PERSON, {
        regime: 'OLD',
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: PERSON },
        data: { taxRegime: 'OLD' },
        select: { id: true },
      });
      expect(prisma.taxChange.create).toHaveBeenCalledWith({
        data: {
          kind: 'PERSON_REGIME',
          userId: PERSON,
          fromValue: { regime: 'NEW' },
          toValue: { regime: 'OLD' },
          changedById: ME,
        },
      });
      expect(result.taxRegime).toBe('OLD');
    });

    it('writes nothing when the regime is already that one', async () => {
      prisma.user.findFirst.mockResolvedValue(current);
      await service.setPersonRegime(caller, PERSON, { regime: 'NEW' });
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.taxChange.create).not.toHaveBeenCalled();
    });

    it('is a 404 for an unknown or archived person', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(
        service.setPersonRegime(caller, PERSON, { regime: 'OLD' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('changes', () => {
    it('maps a rules row and a regime row', async () => {
      const at = new Date('2026-11-01T06:00:00Z');
      const by = { id: ME, name: 'Deepa' };
      prisma.taxChange.findMany.mockResolvedValue([
        {
          id: 'c1',
          kind: 'CONFIG',
          regime: 'NEW',
          fromValue: null,
          toValue: RULES,
          createdAt: at,
          changedBy: by,
          user: null,
        },
        {
          id: 'c2',
          kind: 'PERSON_REGIME',
          regime: null,
          fromValue: { regime: 'NEW' },
          toValue: { regime: 'OLD' },
          createdAt: at,
          changedBy: by,
          user: { id: PERSON, name: 'Deepa' },
        },
      ]);
      prisma.taxChange.count.mockResolvedValue(2);
      const page = await service.changes(caller, { page: 1, pageSize: 20 });
      expect(page.items).toEqual([
        {
          id: 'c1',
          kind: 'CONFIG',
          regime: 'NEW',
          user: null,
          fromRules: null,
          toRules: RULES,
          fromRegime: null,
          toRegime: null,
          changedBy: by,
          createdAt: at.toISOString(),
        },
        {
          id: 'c2',
          kind: 'PERSON_REGIME',
          regime: null,
          user: { id: PERSON, name: 'Deepa' },
          fromRules: null,
          toRules: null,
          fromRegime: 'NEW',
          toRegime: 'OLD',
          changedBy: by,
          createdAt: at.toISOString(),
        },
      ]);
      expect(page.total).toBe(2);
    });
  });
});
