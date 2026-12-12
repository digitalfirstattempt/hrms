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
      expect(prisma.$executeRaw.mock.calls[0]?.slice(1)).toEqual([
        caller.agencyId,
      ]);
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

  describe('scope, branches and edges (T-r2-24)', () => {
    const OTHER_AGENCY = '00000000-0000-4000-8000-000000000002';
    const callerB = { ...caller, agencyId: OTHER_AGENCY };
    const AT = new Date('2026-11-01T06:00:00Z');
    const BY = { id: ME, name: 'Deepa' };
    const changeRow = (extra: Record<string, unknown>) => ({
      id: 'c1',
      kind: 'CONFIG',
      regime: 'NEW',
      fromValue: null,
      toValue: RULES,
      createdAt: AT,
      changedBy: BY,
      user: null,
      ...extra,
    });

    it('lists everyone active when no search and no regime are sent', async () => {
      await service.people(caller, { page: 1, pageSize: 20 });
      const where = { agencyId: caller.agencyId, archivedAt: null };
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where,
        select: {
          id: true,
          name: true,
          role: true,
          employeeType: true,
          taxRegime: true,
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
      });
      expect(prisma.user.count).toHaveBeenCalledWith({ where });
    });

    it('filters by regime alone, with no search clause', async () => {
      await service.people(caller, { page: 1, pageSize: 20, regime: 'NEW' });
      const where = {
        agencyId: caller.agencyId,
        archivedAt: null,
        taxRegime: 'NEW',
      };
      expect(prisma.user.findMany.mock.calls[0]?.[0].where).toEqual(where);
      expect(prisma.user.count).toHaveBeenCalledWith({ where });
    });

    it('adds no search clause for an empty or null search', async () => {
      await service.people(caller, { page: 1, pageSize: 20, q: '' });
      await service.people(caller, {
        page: 1,
        pageSize: 20,
        q: null as unknown as string,
      });
      for (const call of prisma.user.count.mock.calls) {
        expect(call[0].where).toEqual({
          agencyId: caller.agencyId,
          archivedAt: null,
        });
      }
    });

    it('pages past the end as an empty page, not an error', async () => {
      const page = await service.people(caller, { page: 50, pageSize: 20 });
      expect(prisma.user.findMany.mock.calls[0]?.[0]).toMatchObject({
        skip: 980,
        take: 20,
      });
      expect(page).toEqual({ items: [], total: 0, page: 50, pageSize: 20 });
    });

    it('reads only the rules of the callers agency', async () => {
      await service.config(callerB);
      expect(prisma.taxRegimeConfig.findMany.mock.calls[0]?.[0].where).toEqual({
        agencyId: OTHER_AGENCY,
      });
    });

    it('reads, writes and logs rules under the callers agency only', async () => {
      await service.setConfig(callerB, 'OLD', DTO);
      const key = {
        agencyId_regime: { agencyId: OTHER_AGENCY, regime: 'OLD' },
      };
      expect(
        prisma.taxRegimeConfig.findUnique.mock.calls[0]?.[0].where,
      ).toEqual(key);
      expect(prisma.taxRegimeConfig.upsert.mock.calls[0]?.[0]).toMatchObject({
        where: key,
        create: { agencyId: OTHER_AGENCY, regime: 'OLD' },
      });
      expect(
        prisma.taxRegimeConfig.findUniqueOrThrow.mock.calls[0]?.[0].where,
      ).toEqual(key);
    });

    it('lists a rules edit with the rules it replaced', async () => {
      const from = { ...RULES, cessBasisPoints: 400 };
      const to = { ...RULES, cessBasisPoints: 500 };
      prisma.taxChange.findMany.mockResolvedValue([
        changeRow({ fromValue: from, toValue: to }),
      ]);
      const page = await service.changes(caller, { page: 1, pageSize: 20 });
      expect(page.items[0]).toMatchObject({
        kind: 'CONFIG',
        fromRules: from,
        toRules: to,
        fromRegime: null,
        toRegime: null,
      });
    });

    it('lists a regime change with no from value as null', async () => {
      prisma.taxChange.findMany.mockResolvedValue([
        changeRow({
          kind: 'PERSON_REGIME',
          regime: null,
          fromValue: null,
          toValue: { regime: 'OLD' },
          user: { id: PERSON, name: 'Deepa' },
        }),
      ]);
      const page = await service.changes(caller, { page: 1, pageSize: 20 });
      expect(page.items[0]).toMatchObject({
        fromRegime: null,
        toRegime: 'OLD',
        fromRules: null,
        toRules: null,
      });
    });

    it('lists a regime change stored without a regime key as null, without throwing', async () => {
      prisma.taxChange.findMany.mockResolvedValue([
        changeRow({
          kind: 'PERSON_REGIME',
          regime: null,
          fromValue: {},
          toValue: {},
        }),
      ]);
      const page = await service.changes(caller, { page: 1, pageSize: 20 });
      expect(page.items[0]).toMatchObject({ fromRegime: null, toRegime: null });
    });

    it('lists only the changes made by people of the callers agency, newest first', async () => {
      await service.changes(callerB, { page: 3, pageSize: 10 });
      const where = { changedBy: { agencyId: OTHER_AGENCY } };
      expect(prisma.taxChange.findMany.mock.calls[0]?.[0]).toMatchObject({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 20,
        take: 10,
      });
      expect(prisma.taxChange.count).toHaveBeenCalledWith({ where });
    });

    it('is a 404 for a person of another agency and writes nothing', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(
        service.setPersonRegime(callerB, PERSON, { regime: 'OLD' }),
      ).rejects.toThrow('This person was not found.');
      expect(prisma.user.findFirst.mock.calls[0]?.[0].where).toEqual({
        id: PERSON,
        agencyId: OTHER_AGENCY,
        archivedAt: null,
      });
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.taxChange.create).not.toHaveBeenCalled();
    });

    it('locks only a row of the callers agency before it reads the person', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(
        service.setPersonRegime(callerB, PERSON, { regime: 'OLD' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      const [strings, ...values] = prisma.$queryRaw.mock.calls[0] as [
        string[],
        ...unknown[],
      ];
      const sql = strings.join('?');
      expect(sql).toMatch(/FROM\s+"?users"?/);
      expect(sql).toMatch(/FOR UPDATE/);
      expect(sql).toMatch(/"?agencyId"?\s*=/);
      expect(values).toEqual([PERSON, OTHER_AGENCY]);
    });

    it('updates the person only after the scoped read found them', async () => {
      const order: string[] = [];
      prisma.$queryRaw.mockImplementation(() => order.push('lock'));
      prisma.user.findFirst.mockImplementation(() => {
        order.push('read');
        return Promise.resolve({
          id: PERSON,
          name: 'Deepa',
          role: 'RECRUITER',
          employeeType: 'FULL_TIME',
          taxRegime: 'NEW',
        });
      });
      prisma.user.update.mockImplementation(() => order.push('update'));
      prisma.taxChange.create.mockImplementation(() => order.push('log'));
      await service.setPersonRegime(caller, PERSON, { regime: 'OLD' });
      expect(order).toEqual(['lock', 'read', 'update', 'log']);
    });

    it('writes nothing when the same rules come in a different slab order', async () => {
      prisma.taxRegimeConfig.findUnique.mockResolvedValue(ROW);
      const result = await service.setConfig(caller, 'NEW', {
        ...DTO,
        slabs: [...RULES.slabs].reverse(),
      });
      expect(prisma.taxRegimeConfig.upsert).not.toHaveBeenCalled();
      expect(prisma.taxSlab.deleteMany).not.toHaveBeenCalled();
      expect(prisma.taxSlab.createMany).not.toHaveBeenCalled();
      expect(prisma.taxChange.create).not.toHaveBeenCalled();
      expect(result).toEqual({ ...ROW, configured: true });
    });

    it('keeps money as integer paise at the edges (0 and 1)', async () => {
      const rules = {
        standardDeductionPaise: 0,
        rebateLimitPaise: 1,
        rebateMaxPaise: 1,
        cessBasisPoints: 0,
        slabs: [{ fromPaise: 0, rateBasisPoints: 0 }],
      };
      await service.setConfig(caller, 'NEW', rules);
      expect(prisma.taxRegimeConfig.upsert.mock.calls[0]?.[0].create).toEqual({
        regime: 'NEW',
        agencyId: caller.agencyId,
        standardDeductionPaise: 0,
        rebateLimitPaise: 1,
        rebateMaxPaise: 1,
        cessBasisPoints: 0,
      });
      expect(prisma.taxChange.create.mock.calls[0]?.[0].data.toValue).toEqual(
        rules,
      );
      for (const value of Object.values(rules).flat()) {
        if (typeof value === 'number')
          expect(Number.isInteger(value)).toBe(true);
      }
    });

    it('refuses a rebate with a limit and no amount (or the reverse) with a 400 and takes no lock', async () => {
      for (const odd of [
        { rebateLimitPaise: 1, rebateMaxPaise: 0 },
        { rebateLimitPaise: 0, rebateMaxPaise: 1 },
      ]) {
        await expect(
          service.setConfig(caller, 'NEW', { ...DTO, ...odd }),
        ).rejects.toThrow('Enter both the rebate');
      }
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});
