import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EMPLOYER_CONTRIBUTION_COMPONENTS_MAX } from '@fa/shared';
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
});
