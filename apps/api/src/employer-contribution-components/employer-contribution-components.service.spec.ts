import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  EMPLOYER_CONTRIBUTION_COMPONENTS_MAX,
  EMPLOYER_COST_EPOCH,
  EMPLOYER_COST_VERSIONS_MAX,
} from '@fa/shared';
import { employerCostInForce } from './in-force.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployerContributionComponentsService } from './employer-contribution-components.service.js';
import type { CreateEmployerContributionComponentDto } from './dto/create-employer-contribution-component.dto.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'BOSS' as const,
};
const UPDATED = new Date('2026-10-17T10:00:00Z');

const TERMS = {
  category: 'OTHER' as const,
  appliesToEmployeeTypes: [] as ('FULL_TIME' | 'INTERN')[],
  wageCeilingPaise: null,
  ceilingRule: 'CAP_BASE' as const,
  wageBase: 'GROSS' as const,
  rounding: 'PAISE_HALF_UP' as const,
};
const row = {
  id: ID,
  name: 'Conveyance allowance',
  kind: 'PERCENT_OF_GROSS' as const,
  value: 1200,
  capPaise: 180_000,
  ...TERMS,
  effectiveFrom: new Date('2000-01-01T00:00:00.000Z'),
  effectiveTo: null as Date | null,
  active: true,
  sortOrder: 0,
  updatedAt: UPDATED,
  _count: { lines: 0 },
};
const FIELDS = {
  name: 'Conveyance allowance',
  kind: 'PERCENT_OF_GROSS',
  value: 1200,
  capPaise: 180_000,
  ...TERMS,
  effectiveFrom: '2000-01-01',
  effectiveTo: null as string | null,
  active: true,
  sortOrder: 0,
};

describe('EmployerContributionComponentsService', () => {
  let prisma: {
    employerContributionComponent: Record<
      'findMany' | 'count' | 'findFirst' | 'create' | 'update' | 'groupBy',
      ReturnType<typeof vi.fn>
    >;
    employerContributionComponentChange: Record<
      'create' | 'findMany' | 'count',
      ReturnType<typeof vi.fn>
    >;
    payslipEmployerContribution: { findFirst: ReturnType<typeof vi.fn> };
    employerCostExemption: { findMany: ReturnType<typeof vi.fn> };
    $executeRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: EmployerContributionComponentsService;

  beforeEach(() => {
    prisma = {
      employerContributionComponent: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        // The component lookup selects `_count`; the overlap check selects only the id and finds nothing.
        findFirst: vi.fn((args: { select?: { _count?: unknown } }) =>
          Promise.resolve(args.select?._count ? row : null),
        ),
        create: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockResolvedValue(row),
        groupBy: vi.fn().mockResolvedValue([]),
      },
      employerContributionComponentChange: {
        create: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      // No payslip has used the version, unless a test says so.
      payslipEmployerContribution: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      employerCostExemption: { findMany: vi.fn().mockResolvedValue([]) },
      $executeRaw: vi.fn(),
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new EmployerContributionComponentsService(
      prisma as unknown as PrismaService,
    );
  });

  const create = (over: Partial<CreateEmployerContributionComponentDto> = {}) =>
    service.create(caller, {
      name: 'Conveyance allowance',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: 180_000,
      ...over,
    });

  describe('list', () => {
    it('pages the components not archived, in payslip order', async () => {
      const page = await service.list(caller, { page: 2, pageSize: 5 });
      expect(
        prisma.employerContributionComponent.findMany,
      ).toHaveBeenCalledWith({
        where: { agencyId: caller.agencyId, archivedAt: null },
        select: expect.any(Object),
        orderBy: [
          { sortOrder: 'asc' },
          { name: 'asc' },
          { effectiveFrom: 'desc' },
        ],
        skip: 5,
        take: 5,
      });
      expect(page).toEqual({
        items: [
          {
            id: ID,
            name: 'Conveyance allowance',
            kind: 'PERCENT_OF_GROSS',
            value: 1200,
            capPaise: 180_000,
            ...TERMS,
            effectiveFrom: '2000-01-01',
            effectiveTo: null,
            inUse: false,
            active: true,
            sortOrder: 0,
            updatedAt: UPDATED.toISOString(),
          },
        ],
        total: 1,
        page: 2,
        pageSize: 5,
      });
    });
  });

  describe('create', () => {
    it('writes the component and its audit row in one transaction', async () => {
      await create();
      expect(prisma.employerContributionComponent.create).toHaveBeenCalledWith({
        data: {
          ...FIELDS,
          effectiveFrom: new Date('2000-01-01T00:00:00.000Z'),
          effectiveTo: null,
          agencyId: caller.agencyId,
          createdById: ME,
        },
        select: expect.any(Object),
      });
      expect(
        prisma.employerContributionComponentChange.create,
      ).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'CREATED',
          toValue: FIELDS,
          agencyId: caller.agencyId,
          changedById: ME,
        },
      });
    });

    it('is 400 for a percentage above 100% and for a cap on a flat amount', async () => {
      await expect(create({ value: 10_001 })).rejects.toThrow(
        new BadRequestException('A percentage can be at most 100%.'),
      );
      await expect(create({ kind: 'FLAT_PAISE', value: 100 })).rejects.toThrow(
        new BadRequestException('A cap only applies to a percentage.'),
      );
      expect(
        prisma.employerContributionComponent.create,
      ).not.toHaveBeenCalled();
    });

    it('is 422 at the limit, 409 for a name already used', async () => {
      prisma.employerContributionComponent.groupBy.mockResolvedValue(
        Array.from(
          { length: EMPLOYER_CONTRIBUTION_COMPONENTS_MAX },
          (_, i) => ({
            name: `Other ${i}`,
          }),
        ),
      );
      await expect(create()).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
      prisma.employerContributionComponent.groupBy.mockResolvedValue([]);
      prisma.employerContributionComponent.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('x', {
          code: 'P2002',
          clientVersion: '7',
        }),
      );
      await expect(create()).rejects.toThrow(
        new ConflictException(
          'An employer contribution with this name already exists.',
        ),
      );
    });
  });

  describe('update', () => {
    it('writes the change and an audit row with the fields before and after', async () => {
      prisma.employerContributionComponent.update.mockResolvedValue({
        ...row,
        value: 1250,
      });
      const result = await service.update(caller, ID, { value: 1250 });
      expect(result.value).toBe(1250);
      expect(
        prisma.employerContributionComponentChange.create,
      ).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'UPDATED',
          fromValue: FIELDS,
          toValue: { ...FIELDS, value: 1250 },
          agencyId: caller.agencyId,
          changedById: ME,
        },
      });
    });

    it('writes nothing when nothing changes', async () => {
      await service.update(caller, ID, {
        name: 'Conveyance allowance',
        value: 1200,
      });
      expect(
        prisma.employerContributionComponent.update,
      ).not.toHaveBeenCalled();
      expect(
        prisma.employerContributionComponentChange.create,
      ).not.toHaveBeenCalled();
    });

    it('removes a cap with null, and refuses to keep one on a flat amount', async () => {
      prisma.employerContributionComponent.update.mockResolvedValue({
        ...row,
        capPaise: null,
      });
      await service.update(caller, ID, { capPaise: null });
      expect(prisma.employerContributionComponent.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ capPaise: null }),
        }),
      );
      await expect(
        service.update(caller, ID, { kind: 'FLAT_PAISE', value: 5000 }),
      ).rejects.toThrow('A cap only applies to a percentage.');
    });

    it('is 404 when missing or archived', async () => {
      prisma.employerContributionComponent.findFirst.mockResolvedValue(null);
      await expect(
        service.update(caller, ID, { value: 5 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('archive', () => {
    it('sets archivedAt and writes the audit row', async () => {
      await service.archive(caller, ID);
      expect(prisma.employerContributionComponent.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { archivedAt: expect.any(Date) },
      });
      expect(
        prisma.employerContributionComponentChange.create,
      ).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'ARCHIVED',
          fromValue: FIELDS,
          toValue: FIELDS,
          agencyId: caller.agencyId,
          changedById: ME,
        },
      });
    });

    it('is 404 when already archived', async () => {
      prisma.employerContributionComponent.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('changes', () => {
    it('pages the log newest first', async () => {
      prisma.employerContributionComponentChange.findMany.mockResolvedValue([
        {
          id: 'ch-2',
          action: 'UPDATED',
          fromValue: FIELDS,
          toValue: { ...FIELDS, value: 1500 },
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
        {
          id: 'ch-1',
          action: 'CREATED',
          fromValue: null,
          toValue: FIELDS,
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
      ]);
      prisma.employerContributionComponentChange.count.mockResolvedValue(2);
      const page = await service.changes(caller, { page: 1, pageSize: 10 });
      expect(
        prisma.employerContributionComponentChange.findMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { agencyId: caller.agencyId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: 0,
          take: 10,
        }),
      );
      expect(
        prisma.employerContributionComponentChange.count,
      ).toHaveBeenCalledWith({
        where: { agencyId: caller.agencyId },
      });
      expect(page.total).toBe(2);
      expect(page.items[0]).toMatchObject({
        id: 'ch-2',
        createdAt: UPDATED.toISOString(),
      });
      expect(page.items[1]).toMatchObject({ action: 'CREATED', from: null });
    });
  });

  describe('versions (T-900, D-357)', () => {
    const clash = { id: 'other' };

    it('stores the terms and refuses two versions of one name that share a day', async () => {
      await create({
        category: 'EMPLOYER_ESIC',
        effectiveFrom: '2026-04-01',
        wageCeilingPaise: 2_100_000,
        ceilingRule: 'EXEMPT_ABOVE',
        rounding: 'RUPEE_UP',
        appliesToEmployeeTypes: ['FULL_TIME'],
      });
      expect(prisma.employerContributionComponent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            category: 'EMPLOYER_ESIC',
            effectiveFrom: new Date('2026-04-01T00:00:00.000Z'),
            wageCeilingPaise: 2_100_000,
            ceilingRule: 'EXEMPT_ABOVE',
            rounding: 'RUPEE_UP',
            appliesToEmployeeTypes: ['FULL_TIME'],
          }),
        }),
      );
      prisma.employerContributionComponent.findFirst.mockResolvedValue(clash);
      await expect(
        create({ effectiveFrom: '2026-04-01' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('is 400 for an end before the start, a false day, and a flat amount whose ceiling would cap the base', async () => {
      await expect(
        create({ effectiveFrom: '2026-04-01', effectiveTo: '2026-03-31' }),
      ).rejects.toThrow('The end day cannot be before the start day.');
      await expect(create({ effectiveFrom: '2026-02-30' })).rejects.toThrow(
        'Enter a real start day.',
      );
      await expect(
        create({
          kind: 'FLAT_PAISE',
          value: 100,
          capPaise: null,
          wageCeilingPaise: 100,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('keeps the terms of a version a payslip used; its end day, order and pause still change', async () => {
      prisma.employerContributionComponent.findFirst
        .mockResolvedValueOnce({ ...row, _count: { lines: 3 } })
        .mockResolvedValueOnce(null);
      await expect(service.update(caller, ID, { value: 1300 })).rejects.toThrow(
        'A payslip already used this version',
      );
      prisma.employerContributionComponent.findFirst
        .mockReset()
        .mockResolvedValueOnce({ ...row, _count: { lines: 3 } })
        .mockResolvedValue(null);
      prisma.employerContributionComponent.update.mockResolvedValue({
        ...row,
        effectiveTo: new Date('2026-12-31T00:00:00.000Z'),
      });
      await service.update(caller, ID, { effectiveTo: '2026-12-31' });
      expect(prisma.employerContributionComponent.update).toHaveBeenCalled();
    });

    it('keeps a version that payslips used from ending before its last month (PATCH and a new version)', async () => {
      const used = { payslip: { month: new Date('2026-10-01T00:00:00.000Z') } };
      prisma.payslipEmployerContribution.findFirst.mockResolvedValue(used);
      prisma.employerContributionComponent.findFirst.mockImplementation(
        (args: { select?: { _count?: unknown } }) =>
          Promise.resolve(
            args.select?._count
              ? {
                  ...row,
                  effectiveFrom: new Date('2026-04-01T00:00:00.000Z'),
                  _count: { lines: 4 },
                }
              : null,
          ),
      );
      await expect(
        service.update(caller, ID, { effectiveTo: '2026-10-30' }),
      ).rejects.toThrow('up to 2026-10-31');
      await expect(
        service.revise(caller, ID, { effectiveFrom: '2026-10-15' }),
      ).rejects.toBeInstanceOf(ConflictException);
      // Ending it on the last used day, or starting the next on the day after, is fine.
      await service.update(caller, ID, { effectiveTo: '2026-10-31' });
      await service.revise(caller, ID, { effectiveFrom: '2026-11-01' });
    });

    it('a rename cannot push the distinct names past the limit', async () => {
      prisma.employerContributionComponent.findMany.mockResolvedValue(
        Array.from(
          { length: EMPLOYER_CONTRIBUTION_COMPONENTS_MAX },
          (_, i) => ({
            name: `Other ${i}`,
          }),
        ),
      );
      await expect(
        service.update(caller, ID, { name: 'A new name' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      // A name another version already carries adds none.
      await service.update(caller, ID, { name: 'Other 3' });
    });

    it('a new version ends the one before the day earlier and logs both', async () => {
      prisma.employerContributionComponent.findFirst
        .mockResolvedValueOnce({
          ...row,
          effectiveFrom: new Date('2026-04-01T00:00:00.000Z'),
        })
        .mockResolvedValue(null);
      prisma.employerContributionComponent.create.mockResolvedValue({
        ...row,
        id: 'new-id',
        value: 1100,
        effectiveFrom: new Date('2026-10-01T00:00:00.000Z'),
      });
      const created = await service.revise(caller, ID, {
        effectiveFrom: '2026-10-01',
        value: 1100,
      });
      expect(created).toMatchObject({
        id: 'new-id',
        effectiveFrom: '2026-10-01',
        value: 1100,
      });
      expect(prisma.employerContributionComponent.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { effectiveTo: new Date('2026-09-30T00:00:00.000Z') },
      });
      const actions =
        prisma.employerContributionComponentChange.create.mock.calls.map(
          ([arg]) => (arg as { data: { action: string } }).data.action,
        );
      expect(actions).toEqual(['UPDATED', 'REVISED']);
      for (const [arg] of prisma.employerContributionComponentChange.create.mock
        .calls) {
        expect((arg as { data: { agencyId: string } }).data.agencyId).toBe(
          caller.agencyId,
        );
      }
    });

    it('refuses a new version that does not start after the old one, or follows one that has an end', async () => {
      prisma.employerContributionComponent.findFirst.mockResolvedValue({
        ...row,
        effectiveFrom: new Date('2026-04-01T00:00:00.000Z'),
      });
      await expect(
        service.revise(caller, ID, { effectiveFrom: '2026-04-01' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      prisma.employerContributionComponent.findFirst.mockResolvedValue({
        ...row,
        effectiveTo: new Date('2026-12-31T00:00:00.000Z'),
      });
      await expect(
        service.revise(caller, ID, { effectiveFrom: '2026-10-01' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('preview (T-900)', () => {
    it('works the versions in force with the payroll function, naming why one is nothing', async () => {
      const user = {
        id: ME,
        name: 'Deepa',
        employeeType: 'FULL_TIME' as const,
        salaryPaise: 2_500_000,
        paymentFrequency: 'MONTHLY' as const,
      };
      Object.assign(prisma, {
        user: { findFirst: vi.fn().mockResolvedValue(user) },
      });
      prisma.employerContributionComponent.findMany.mockResolvedValue([
        {
          ...row,
          name: 'Employer PF',
          wageCeilingPaise: 1_500_000,
          rounding: 'RUPEE_NEAREST' as const,
        },
        {
          ...row,
          id: 'esic',
          name: 'Employer ESIC',
          value: 325,
          capPaise: null,
          wageCeilingPaise: 2_100_000,
          ceilingRule: 'EXEMPT_ABOVE' as const,
        },
      ]);
      const preview = await service.preview(
        { id: ME, role: 'BOSS', agencyId: 'a' },
        { userId: ME, month: '2026-10' },
      );
      expect(
        prisma.employerContributionComponent.findMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            effectiveFrom: { lte: new Date('2026-10-31T00:00:00.000Z') },
          }),
        }),
      );
      expect(preview.grossPaise).toBe(2_500_000);
      expect(
        preview.lines.map((l) => [
          l.name,
          l.basePaise,
          l.amountPaise,
          l.skipped,
        ]),
      ).toEqual([
        ['Employer PF', 1_500_000, 180_000, null],
        ['Employer ESIC', 2_500_000, 0, 'ABOVE_CEILING'],
      ]);
      expect(preview.totalPaise).toBe(180_000);
    });

    it('is 404 for an unknown person and 422 without a salary', async () => {
      const findFirst = vi.fn().mockResolvedValue(null);
      Object.assign(prisma, { user: { findFirst } });
      await expect(
        service.preview(
          { id: ME, role: 'BOSS', agencyId: 'a' },
          { userId: ME, month: '2026-10' },
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      findFirst.mockResolvedValue({ id: ME, salaryPaise: null });
      await expect(
        service.preview(
          { id: ME, role: 'BOSS', agencyId: 'a' },
          { userId: ME, month: '2026-10' },
        ),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });
  });
  describe('branches (r2-20)', () => {
    type Mock = ReturnType<typeof vi.fn>;
    const comp = () => prisma.employerContributionComponent;
    /** The component lookup (it selects `_count`) finds `over` applied to `row`; the overlap lookup finds `clash`. */
    const found = (
      over: Record<string, unknown> = {},
      clash: { id: string } | null = null,
    ) =>
      comp().findFirst.mockImplementation(
        (args: { select?: { _count?: unknown } }) =>
          Promise.resolve(args.select?._count ? { ...row, ...over } : clash),
      );
    const overlapCalls = () =>
      comp().findFirst.mock.calls.filter(
        ([arg]) => !(arg as { select: { _count?: unknown } }).select._count,
      );
    const written = () =>
      (comp().update as Mock).mock.calls[0][0].data as Record<string, unknown>;
    const withUser = (user: Record<string, unknown> | null) => {
      const findFirst = vi.fn().mockResolvedValue(user);
      Object.assign(prisma, { user: { findFirst } });
      return findFirst;
    };
    const person = {
      id: ME,
      name: 'Deepa',
      employeeType: 'FULL_TIME' as const,
      salaryPaise: 500_000,
      basicSalaryPaise: 200_000 as number | null,
      paymentFrequency: 'MONTHLY' as 'MONTHLY' | 'WEEKLY',
    };

    describe('changes', () => {
      it('fills defaults for every key an old audit row lacks, and keeps keys it has', async () => {
        const changedBy = { id: ME, name: 'Deepa' };
        prisma.employerContributionComponentChange.findMany.mockResolvedValue([
          {
            id: 'old',
            action: 'UPDATED',
            fromValue: null,
            toValue: {
              name: 'Old PF',
              kind: 'PERCENT_OF_GROSS',
              value: 1200,
              capPaise: null,
              active: false,
              sortOrder: 4,
            },
            changedBy,
            createdAt: UPDATED,
          },
          {
            id: 'new',
            action: 'UPDATED',
            fromValue: {
              ...FIELDS,
              category: 'EMPLOYER_ESIC',
              effectiveFrom: '2026-04-01',
              effectiveTo: '2026-09-30',
              appliesToEmployeeTypes: ['INTERN'],
              wageCeilingPaise: 2_100_000,
              ceilingRule: 'EXEMPT_ABOVE',
              wageBase: 'BASIC',
              rounding: 'RUPEE_UP',
            },
            toValue: FIELDS,
            changedBy,
            createdAt: UPDATED,
          },
        ]);
        const page = await service.changes(caller, { page: 1, pageSize: 10 });
        expect(page.items[0].from).toBeNull();
        expect(page.items[0].to).toEqual({
          name: 'Old PF',
          kind: 'PERCENT_OF_GROSS',
          value: 1200,
          capPaise: null,
          active: false,
          sortOrder: 4,
          category: 'OTHER',
          effectiveFrom: EMPLOYER_COST_EPOCH,
          effectiveTo: null,
          appliesToEmployeeTypes: [],
          wageCeilingPaise: null,
          ceilingRule: 'CAP_BASE',
          wageBase: 'GROSS',
          rounding: 'PAISE_HALF_UP',
        });
        expect(page.items[1].from).toMatchObject({
          category: 'EMPLOYER_ESIC',
          effectiveFrom: '2026-04-01',
          effectiveTo: '2026-09-30',
          appliesToEmployeeTypes: ['INTERN'],
          wageCeilingPaise: 2_100_000,
          ceilingRule: 'EXEMPT_ABOVE',
          wageBase: 'BASIC',
          rounding: 'RUPEE_UP',
        });
      });
    });

    describe('list', () => {
      it('marks a version a payslip used as inUse and keeps its end day', async () => {
        comp().findMany.mockResolvedValue([
          {
            ...row,
            _count: { lines: 2 },
            effectiveTo: new Date('2026-09-30T00:00:00.000Z'),
          },
        ]);
        const page = await service.list(caller, { page: 1, pageSize: 5 });
        expect(page.items[0]).toMatchObject({
          inUse: true,
          effectiveTo: '2026-09-30',
        });
        expect(page.items[0]).not.toHaveProperty('_count');
        expect(comp().count).toHaveBeenCalledWith({
          where: { agencyId: caller.agencyId, archivedAt: null },
        });
      });
    });

    describe('preview', () => {
      const run = (month = '2026-11') =>
        service.preview(caller, { userId: ME, month });
      const pfVersion = {
        ...row,
        name: 'Employer PF',
        capPaise: null,
        value: 1200,
      };

      it('multiplies a weekly wage by the Mondays of the month, in integer paise', async () => {
        withUser({ ...person, paymentFrequency: 'WEEKLY' });
        comp().findMany.mockResolvedValue([]);
        const preview = await run('2026-11'); // Mondays: 2, 9, 16, 23, 30
        expect(preview.grossPaise).toBe(2_500_000);
        expect(preview.basicPaise).toBe(1_000_000);
        const december = await run('2026-12'); // Mondays: 7, 14, 21, 28
        expect(december.grossPaise).toBe(2_000_000);
        expect(december.basicPaise).toBe(800_000);
      });

      it('keeps a monthly wage as it is', async () => {
        withUser(person);
        comp().findMany.mockResolvedValue([]);
        const preview = await run();
        expect(preview).toMatchObject({
          grossPaise: 500_000,
          basicPaise: 200_000,
          month: '2026-11',
          totalPaise: 0,
          lines: [],
        });
      });

      it('has no basic when none is set, even for a weekly wage', async () => {
        withUser({
          ...person,
          basicSalaryPaise: null,
          paymentFrequency: 'WEEKLY',
        });
        comp().findMany.mockResolvedValue([]);
        const preview = await run();
        expect(preview.basicPaise).toBeNull();
        expect(preview.grossPaise).toBe(2_500_000);
      });

      it('shows an exempt cost as skipped with no amount, and totals only the rest', async () => {
        withUser({ ...person, salaryPaise: 2_000_000 });
        comp().findMany.mockResolvedValue([
          pfVersion,
          { ...pfVersion, id: 'esic', name: 'Employer ESIC', value: 325 },
        ]);
        prisma.employerCostExemption.findMany.mockResolvedValue([
          { componentName: 'Employer ESIC' },
        ]);
        const preview = await run();
        expect(prisma.employerCostExemption.findMany).toHaveBeenCalledWith({
          where: { agencyId: caller.agencyId, userId: ME, archivedAt: null },
          select: { componentName: true },
          take: EMPLOYER_CONTRIBUTION_COMPONENTS_MAX,
        });
        expect(
          preview.lines.map((l) => [
            l.name,
            l.basePaise,
            l.amountPaise,
            l.skipped,
          ]),
        ).toEqual([
          ['Employer PF', 2_000_000, 240_000, null],
          ['Employer ESIC', 2_000_000, 0, 'EXEMPT'],
        ]);
        expect(preview.totalPaise).toBe(240_000);
      });

      it('reads the versions in force on the last day of the month, capped, for the caller’s agency', async () => {
        withUser(person);
        comp().findMany.mockResolvedValue([]);
        await run('2026-02');
        expect(comp().findMany).toHaveBeenCalledWith({
          where: employerCostInForce(caller.agencyId, '2026-02-28'),
          select: expect.any(Object),
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          take: EMPLOYER_CONTRIBUTION_COMPONENTS_MAX,
        });
      });

      it('finds the person in the caller’s agency and not archived, else 404', async () => {
        const findFirst = withUser(null);
        await expect(run()).rejects.toThrow(
          new NotFoundException('This person was not found.'),
        );
        expect(findFirst.mock.calls[0][0].where).toEqual({
          id: ME,
          agencyId: caller.agencyId,
          archivedAt: null,
        });
        expect(comp().findMany).not.toHaveBeenCalled();
      });

      it.each([0, null])(
        'is 422 when the salary is %s',
        async (salaryPaise) => {
          withUser({ ...person, salaryPaise });
          await expect(run()).rejects.toThrow(
            new UnprocessableEntityException(
              'This person has no salary yet, so there is no cost to preview.',
            ),
          );
        },
      );

      it.each(['2026-13', '2026-00'])(
        'is 400 for the month %s',
        async (month) => {
          const findFirst = withUser(person);
          await expect(run(month)).rejects.toThrow(
            new BadRequestException('Enter a real month as YYYY-MM.'),
          );
          expect(findFirst).not.toHaveBeenCalled();
        },
      );

      it('accepts February', async () => {
        withUser(person);
        comp().findMany.mockResolvedValue([]);
        await expect(run('2026-02')).resolves.toMatchObject({
          month: '2026-02',
        });
      });
    });

    describe('create', () => {
      it('applies every default when the optional fields are left out', async () => {
        await service.create(caller, {
          name: 'Gratuity',
          kind: 'PERCENT_OF_GROSS',
          value: 481,
        });
        expect(comp().create.mock.calls[0][0].data).toEqual({
          name: 'Gratuity',
          kind: 'PERCENT_OF_GROSS',
          value: 481,
          capPaise: null,
          category: 'OTHER',
          effectiveFrom: new Date(`${EMPLOYER_COST_EPOCH}T00:00:00.000Z`),
          effectiveTo: null,
          appliesToEmployeeTypes: [],
          wageCeilingPaise: null,
          ceilingRule: 'CAP_BASE',
          wageBase: 'GROSS',
          rounding: 'PAISE_HALF_UP',
          active: true,
          sortOrder: 0,
          agencyId: caller.agencyId,
          createdById: ME,
        });
        expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      });

      it('counts distinct names of this agency, and lets a name already there pass at the limit', async () => {
        const names = Array.from(
          { length: EMPLOYER_CONTRIBUTION_COMPONENTS_MAX },
          (_, i) => ({ name: `Other ${i}` }),
        );
        comp().groupBy.mockResolvedValue(names);
        await expect(create({ name: 'Brand new' })).rejects.toThrow(
          new UnprocessableEntityException(
            `You can have at most ${EMPLOYER_CONTRIBUTION_COMPONENTS_MAX} employer contributions. Archive one you no longer use first.`,
          ),
        );
        expect(comp().groupBy).toHaveBeenCalledWith({
          by: ['name'],
          where: { agencyId: caller.agencyId, archivedAt: null },
        });
        expect(comp().create).not.toHaveBeenCalled();
        await create({ name: 'Other 3' }); // a new version of an existing name
        expect(comp().create).toHaveBeenCalledTimes(1);
      });

      it('allows the last name below the limit', async () => {
        comp().groupBy.mockResolvedValue(
          Array.from(
            { length: EMPLOYER_CONTRIBUTION_COMPONENTS_MAX - 1 },
            (_, i) => ({
              name: `Other ${i}`,
            }),
          ),
        );
        await create({ name: 'Brand new' });
        expect(comp().create).toHaveBeenCalledTimes(1);
      });

      it('is 422 at the version limit and fine one below it', async () => {
        comp().count.mockResolvedValue(EMPLOYER_COST_VERSIONS_MAX);
        await expect(create()).rejects.toThrow(
          new UnprocessableEntityException(
            `At most ${EMPLOYER_COST_VERSIONS_MAX} versions can exist. Archive old ones first.`,
          ),
        );
        expect(comp().create).not.toHaveBeenCalled();
        expect(comp().count).toHaveBeenCalledWith({
          where: { agencyId: caller.agencyId, archivedAt: null },
        });
        comp().count.mockResolvedValue(EMPLOYER_COST_VERSIONS_MAX - 1);
        await create();
        expect(comp().create).toHaveBeenCalledTimes(1);
      });

      it('refuses a ceiling that would cap a flat amount, but not one that exempts above it', async () => {
        const flat = {
          kind: 'FLAT_PAISE' as const,
          value: 5000,
          capPaise: null,
          wageCeilingPaise: 1_500_000,
        };
        await expect(
          create({ ...flat, ceilingRule: 'CAP_BASE' }),
        ).rejects.toThrow(
          new BadRequestException(
            'A flat amount has no wage to cap: choose "Nothing owed above the ceiling", or remove the ceiling.',
          ),
        );
        await create({ ...flat, ceilingRule: 'EXEMPT_ABOVE' });
        expect(comp().create).toHaveBeenCalledTimes(1);
      });

      it('is 400 for a day that is not real, and accepts an end on the start day', async () => {
        await expect(create({ effectiveTo: '2026-02-31' })).rejects.toThrow(
          new BadRequestException('Enter a real end day.'),
        );
        expect(comp().create).not.toHaveBeenCalled();
        await create({
          effectiveFrom: '2026-04-01',
          effectiveTo: '2026-04-01',
        });
        expect(comp().create).toHaveBeenCalledTimes(1);
      });

      it('rethrows an error that is not a unique violation', async () => {
        const boom = new Error('connection lost');
        comp().create.mockRejectedValue(boom);
        await expect(create()).rejects.toBe(boom);
      });

      it('checks the overlap for the agency and name, inclusive of the shared day', async () => {
        await create({
          effectiveFrom: '2026-04-01',
          effectiveTo: '2026-06-30',
        });
        expect(overlapCalls()).toHaveLength(1);
        expect(overlapCalls()[0][0]).toEqual({
          where: {
            agencyId: caller.agencyId,
            archivedAt: null,
            name: 'Conveyance allowance',
            effectiveFrom: { lte: new Date('2026-06-30T00:00:00.000Z') },
            OR: [
              { effectiveTo: null },
              { effectiveTo: { gte: new Date('2026-04-01T00:00:00.000Z') } },
            ],
          },
          select: { id: true },
        });
      });

      it('treats an open-ended version as ending on 9999-12-31 for the overlap', async () => {
        await create({ effectiveFrom: '2026-04-01' });
        expect(overlapCalls()[0][0].where.effectiveFrom).toEqual({
          lte: new Date('9999-12-31T00:00:00.000Z'),
        });
      });

      it('is 409 when another version of the name is in force on a shared day, and writes nothing', async () => {
        found({}, { id: 'other' });
        await expect(create({ effectiveFrom: '2026-03-31' })).rejects.toThrow(
          /cannot overlap/,
        );
        expect(comp().create).not.toHaveBeenCalled();
        expect(
          prisma.employerContributionComponentChange.create,
        ).not.toHaveBeenCalled();
      });
    });

    describe('update', () => {
      it('keeps a field left out, and clears the cap, ceiling and end day with null', async () => {
        found({
          wageCeilingPaise: 1_500_000,
          ceilingRule: 'EXEMPT_ABOVE',
          effectiveTo: new Date('2026-12-31T00:00:00.000Z'),
        });
        await service.update(caller, ID, {
          capPaise: null,
          wageCeilingPaise: null,
          effectiveTo: null,
        });
        expect(written()).toMatchObject({
          capPaise: null,
          wageCeilingPaise: null,
          effectiveTo: null,
          value: 1200,
          name: 'Conveyance allowance',
        });
        // Clearing the end day skips the payslip-month check.
        expect(
          prisma.payslipEmployerContribution.findFirst,
        ).not.toHaveBeenCalled();
      });

      it('keeps the cap and the end day when they are undefined', async () => {
        found({ effectiveTo: new Date('2026-12-31T00:00:00.000Z') });
        await service.update(caller, ID, { value: 1300 });
        expect(written()).toMatchObject({
          capPaise: 180_000,
          effectiveTo: new Date('2026-12-31T00:00:00.000Z'),
          value: 1300,
        });
        expect(
          prisma.payslipEmployerContribution.findFirst,
        ).toHaveBeenCalledTimes(1);
      });

      it('looks the version up in the caller’s agency, not archived', async () => {
        found();
        await service.update(caller, ID, { value: 1300 });
        expect(comp().findFirst.mock.calls[0][0].where).toEqual({
          id: ID,
          agencyId: caller.agencyId,
          archivedAt: null,
        });
        expect(comp().update).toHaveBeenCalledWith({
          where: { id: ID },
          data: expect.any(Object),
          select: expect.any(Object),
        });
      });

      it('is 404 with the not-found sentence and writes nothing', async () => {
        found();
        comp().findFirst.mockResolvedValue(null);
        await expect(service.update(caller, ID, { value: 5 })).rejects.toThrow(
          new NotFoundException('This employer contribution was not found.'),
        );
        expect(
          prisma.employerContributionComponentChange.create,
        ).not.toHaveBeenCalled();
      });

      it('returns the current row and writes nothing when the fields given equal the stored ones', async () => {
        found({ _count: { lines: 2 } });
        const result = await service.update(caller, ID, {});
        expect(result).toMatchObject({ id: ID, inUse: true, value: 1200 });
        expect(comp().update).not.toHaveBeenCalled();
        expect(
          prisma.employerContributionComponentChange.create,
        ).not.toHaveBeenCalled();
      });

      it('is 409 when a used version changes a locked term, with the in-use sentence', async () => {
        found({ _count: { lines: 2 } });
        await expect(
          service.update(caller, ID, { value: 1300 }),
        ).rejects.toThrow(
          new ConflictException(
            'A payslip already used this version, so its rates, dates and name are fixed. Add a new version from a date instead.',
          ),
        );
        expect(comp().update).not.toHaveBeenCalled();
      });

      it.each([
        ['sort order', { sortOrder: 5 }],
        ['pause', { active: false }],
        ['end day', { effectiveTo: '2026-12-31' }],
      ])('lets a used version change only its %s', async (_n, dto) => {
        found({ _count: { lines: 2 } });
        await service.update(caller, ID, dto);
        expect(written()).toMatchObject({
          ...dto,
          effectiveTo:
            'effectiveTo' in dto ? new Date('2026-12-31T00:00:00.000Z') : null,
        });
        expect(
          prisma.employerContributionComponentChange.create.mock.calls[0][0]
            .data,
        ).toMatchObject({
          action: 'UPDATED',
          fromValue: FIELDS,
          toValue: { ...FIELDS, ...dto },
          componentId: ID,
        });
      });

      it('writes an unused version’s sort order without the in-use check', async () => {
        found();
        await service.update(caller, ID, { sortOrder: 5 });
        expect(written()).toMatchObject({ sortOrder: 5 });
      });

      it('checks the name room only when the name changes, excluding the version itself', async () => {
        found();
        await service.update(caller, ID, { value: 1300 });
        expect(comp().findMany).not.toHaveBeenCalled();
        await service.update(caller, ID, { name: 'Renamed' });
        expect(comp().findMany).toHaveBeenCalledWith({
          where: {
            agencyId: caller.agencyId,
            archivedAt: null,
            id: { not: ID },
          },
          select: { name: true },
          distinct: ['name'],
        });
      });

      it('checks the overlap with the version itself left out', async () => {
        found();
        await service.update(caller, ID, {
          effectiveFrom: '2026-04-01',
          effectiveTo: '2026-06-30',
        });
        expect(overlapCalls()[0][0].where).toMatchObject({
          name: 'Conveyance allowance',
          id: { not: ID },
          effectiveFrom: { lte: new Date('2026-06-30T00:00:00.000Z') },
        });
      });

      it('is 409 for an overlap with another version of the same name', async () => {
        found({}, { id: 'other' });
        await expect(
          service.update(caller, ID, { effectiveFrom: '2026-04-01' }),
        ).rejects.toThrow(/cannot overlap/);
        expect(comp().update).not.toHaveBeenCalled();
      });

      it('is 409 when ended before the last payslip month, fine on the last day, and no payslip means no limit', async () => {
        found();
        prisma.payslipEmployerContribution.findFirst.mockResolvedValue({
          payslip: { month: new Date('2026-11-01T00:00:00.000Z') },
        });
        await expect(
          service.update(caller, ID, { effectiveTo: '2026-11-29' }),
        ).rejects.toThrow(
          new ConflictException(
            'A payslip already used this version up to 2026-11-30, so it cannot end before then.',
          ),
        );
        expect(comp().update).not.toHaveBeenCalled();
        await service.update(caller, ID, { effectiveTo: '2026-11-30' });
        expect(comp().update).toHaveBeenCalledTimes(1);
        expect(
          prisma.payslipEmployerContribution.findFirst,
        ).toHaveBeenCalledWith({
          where: { componentId: ID },
          orderBy: { payslip: { month: 'desc' } },
          select: { payslip: { select: { month: true } } },
        });
        prisma.payslipEmployerContribution.findFirst.mockResolvedValue(null);
        await service.update(caller, ID, {
          effectiveTo: '2020-01-01',
          effectiveFrom: '2019-01-01',
        });
        expect(comp().update).toHaveBeenCalledTimes(2);
      });

      it('rethrows an error that is not a unique violation, and maps P2002 to 409', async () => {
        found();
        const boom = new Error('connection lost');
        comp().update.mockRejectedValue(boom);
        await expect(service.update(caller, ID, { value: 1300 })).rejects.toBe(
          boom,
        );
        comp().update.mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('x', {
            code: 'P2002',
            clientVersion: '7',
          }),
        );
        await expect(
          service.update(caller, ID, { value: 1300 }),
        ).rejects.toThrow(
          'An employer contribution with this name already exists.',
        );
      });
    });

    describe('revise', () => {
      const revise = (over: Record<string, unknown> = {}) =>
        service.revise(caller, ID, { effectiveFrom: '2027-04-01', ...over });
      const started = { effectiveFrom: new Date('2026-04-01T00:00:00.000Z') };

      it('is 404 when the followed version is missing', async () => {
        found();
        comp().findFirst.mockResolvedValue(null);
        await expect(revise()).rejects.toThrow(
          new NotFoundException('This employer contribution was not found.'),
        );
      });

      it('is 400 for a start day that is not real', async () => {
        found(started);
        await expect(revise({ effectiveFrom: '2027-02-31' })).rejects.toThrow(
          new BadRequestException('Enter a real start day.'),
        );
      });

      it('must start after the followed version, one day later is fine', async () => {
        found(started);
        await expect(revise({ effectiveFrom: '2026-04-01' })).rejects.toThrow(
          new BadRequestException(
            'The new version must start after 2026-04-01, the day the version it follows starts.',
          ),
        );
        await revise({ effectiveFrom: '2026-04-02' });
        expect(comp().update).toHaveBeenCalledWith({
          where: { id: ID },
          data: { effectiveTo: new Date('2026-04-01T00:00:00.000Z') },
        });
      });

      it('is 409 when the followed version already has an end day', async () => {
        found({
          ...started,
          effectiveTo: new Date('2026-12-31T00:00:00.000Z'),
        });
        await expect(revise()).rejects.toThrow(
          new ConflictException(
            'This version already has an end day. Add the new version to the latest version of this contribution.',
          ),
        );
        expect(comp().update).not.toHaveBeenCalled();
      });

      it('writes the three rows: ends the old one, creates the new, logs UPDATED and REVISED', async () => {
        found(started);
        comp().create.mockResolvedValue({
          ...row,
          id: 'new-id',
          effectiveFrom: new Date('2027-04-01T00:00:00.000Z'),
        });
        await revise({ value: 1100, effectiveTo: '2027-12-31' });
        const created = comp().create.mock.calls[0][0].data;
        expect(created).toMatchObject({
          value: 1100,
          name: 'Conveyance allowance',
          effectiveFrom: new Date('2027-04-01T00:00:00.000Z'),
          effectiveTo: new Date('2027-12-31T00:00:00.000Z'),
          agencyId: caller.agencyId,
          createdById: ME,
        });
        const [ended, revised] =
          prisma.employerContributionComponentChange.create.mock.calls.map(
            ([a]) => (a as { data: Record<string, unknown> }).data,
          );
        expect(ended).toMatchObject({
          action: 'UPDATED',
          componentId: ID,
          toValue: {
            ...FIELDS,
            effectiveFrom: '2026-04-01',
            effectiveTo: '2027-03-31',
          },
        });
        expect(revised).toMatchObject({
          action: 'REVISED',
          componentId: 'new-id',
          fromValue: {
            ...FIELDS,
            effectiveFrom: '2026-04-01',
            effectiveTo: '2027-03-31',
          },
          toValue: { ...FIELDS, effectiveFrom: '2027-04-01' },
        });
      });

      it('leaves the new version open-ended when no end day is given', async () => {
        found(started);
        await revise();
        expect(comp().create.mock.calls[0][0].data.effectiveTo).toBeNull();
      });

      it('is 400 for fields that cannot work together, before any write', async () => {
        found(started);
        await expect(revise({ effectiveTo: '2027-03-31' })).rejects.toThrow(
          'The end day cannot be before the start day.',
        );
        expect(comp().update).not.toHaveBeenCalled();
      });

      it('is 409 when the ended version clashes, and writes nothing', async () => {
        let calls = 0;
        comp().findFirst.mockImplementation(
          (args: { select?: { _count?: unknown } }) =>
            Promise.resolve(
              args.select?._count
                ? { ...row, ...started }
                : ++calls === 1
                  ? { id: 'other' }
                  : null,
            ),
        );
        await expect(revise()).rejects.toThrow(/cannot overlap/);
        expect(overlapCalls()).toHaveLength(1);
        expect(comp().update).not.toHaveBeenCalled();
        expect(comp().create).not.toHaveBeenCalled();
      });

      it('is 409 when the new version clashes, and writes nothing', async () => {
        let calls = 0;
        comp().findFirst.mockImplementation(
          (args: { select?: { _count?: unknown } }) =>
            Promise.resolve(
              args.select?._count
                ? { ...row, ...started }
                : ++calls === 2
                  ? { id: 'other' }
                  : null,
            ),
        );
        await expect(revise()).rejects.toThrow(/cannot overlap/);
        expect(overlapCalls()).toHaveLength(2);
        expect(comp().update).not.toHaveBeenCalled();
        expect(comp().create).not.toHaveBeenCalled();
      });

      it('is 422 at the version limit before any write, fine one below', async () => {
        found(started);
        comp().count.mockResolvedValue(EMPLOYER_COST_VERSIONS_MAX);
        await expect(revise()).rejects.toBeInstanceOf(
          UnprocessableEntityException,
        );
        expect(comp().update).not.toHaveBeenCalled();
        comp().count.mockResolvedValue(EMPLOYER_COST_VERSIONS_MAX - 1);
        await revise();
        expect(comp().create).toHaveBeenCalledTimes(1);
      });

      it('maps a unique violation to 409 and rethrows other errors', async () => {
        found(started);
        const boom = new Error('connection lost');
        comp().create.mockRejectedValue(boom);
        await expect(revise()).rejects.toBe(boom);
        comp().create.mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('x', {
            code: 'P2002',
            clientVersion: '7',
          }),
        );
        await expect(revise()).rejects.toThrow(
          'An employer contribution with this name already exists.',
        );
      });
    });

    describe('archive', () => {
      it('looks the version up in the caller’s agency and returns its response', async () => {
        found();
        const result = await service.archive(caller, ID);
        expect(comp().findFirst.mock.calls[0][0].where).toEqual({
          id: ID,
          agencyId: caller.agencyId,
          archivedAt: null,
        });
        expect(result).toMatchObject({ id: ID, effectiveTo: null });
      });

      it('is 404 with the not-found sentence and writes nothing', async () => {
        comp().findFirst.mockResolvedValue(null);
        await expect(service.archive(caller, ID)).rejects.toThrow(
          new NotFoundException('This employer contribution was not found.'),
        );
        expect(comp().update).not.toHaveBeenCalled();
        expect(
          prisma.employerContributionComponentChange.create,
        ).not.toHaveBeenCalled();
      });
    });
  });
});
