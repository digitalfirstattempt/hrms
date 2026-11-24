import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DEDUCTION_COMPONENTS_MAX, DEDUCTION_VERSIONS_MAX } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DeductionComponentsService } from './deduction-components.service.js';
import type { CreateDeductionComponentDto } from './dto/create-deduction-component.dto.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'BOSS' as const,
};
const UPDATED = new Date('2026-10-17T10:00:00Z');

const SERIES = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const row = {
  id: ID,
  seriesId: SERIES,
  version: 1,
  effectiveFrom: new Date('2000-01-01'),
  appliesToDepartments: [] as string[],
  name: 'Provident fund',
  kind: 'PERCENT_OF_GROSS' as const,
  value: 1200,
  capPaise: 180_000,
  yearlyCapPaise: null,
  category: 'OTHER' as const,
  appliesToRoles: [],
  appliesToEmployeeTypes: [],
  active: true,
  sortOrder: 0,
  updatedAt: UPDATED,
};
const FIELDS = {
  name: 'Provident fund',
  kind: 'PERCENT_OF_GROSS',
  value: 1200,
  capPaise: 180_000,
  yearlyCapPaise: null,
  category: 'OTHER',
  appliesToRoles: [],
  appliesToEmployeeTypes: [],
  appliesToDepartments: [],
  active: true,
  sortOrder: 0,
};
const AUDIT = { ...FIELDS, effectiveFrom: '2000-01-01' };

describe('DeductionComponentsService', () => {
  let prisma: {
    deductionComponent: Record<
      | 'findMany'
      | 'count'
      | 'findFirst'
      | 'create'
      | 'update'
      | 'updateMany'
      | 'groupBy',
      ReturnType<typeof vi.fn>
    >;
    deductionComponentChange: Record<
      'create' | 'findMany' | 'count',
      ReturnType<typeof vi.fn>
    >;
    $executeRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: DeductionComponentsService;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-24T06:00:00Z'));
    prisma = {
      deductionComponent: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(row),
        create: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockResolvedValue(row),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        groupBy: vi.fn().mockResolvedValue([]),
      },
      deductionComponentChange: {
        create: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $executeRaw: vi.fn(),
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new DeductionComponentsService(
      prisma as unknown as PrismaService,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const create = (over: Partial<CreateDeductionComponentDto> = {}) =>
    service.create(caller, {
      name: 'Provident fund',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: 180_000,
      ...over,
    });

  describe('list', () => {
    it('pages the components not archived, in payslip order', async () => {
      const page = await service.list(caller, { page: 2, pageSize: 5 });
      expect(prisma.deductionComponent.findMany).toHaveBeenCalledWith({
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
            ...row,
            effectiveFrom: '2000-01-01',
            inForce: false,
            updatedAt: UPDATED.toISOString(),
          },
        ],
        total: 1,
        page: 2,
        pageSize: 5,
      });
    });
  });

  describe('list in-force flag (T-2337)', () => {
    it('marks the latest version that has started, not a later one', async () => {
      const started = { ...row, id: 'v1', version: 1 };
      const scheduled = {
        ...row,
        id: 'v2',
        version: 2,
        effectiveFrom: new Date('2026-12-01'),
      };
      prisma.deductionComponent.findMany.mockResolvedValue([
        scheduled,
        started,
      ]);
      prisma.deductionComponent.groupBy.mockResolvedValue([
        { seriesId: SERIES, _max: { effectiveFrom: started.effectiveFrom } },
      ]);
      const page = await service.list(caller, { page: 1, pageSize: 10 });
      expect(page.items.map((i) => [i.version, i.inForce])).toEqual([
        [2, false],
        [1, true],
      ]);
      expect(prisma.deductionComponent.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            effectiveFrom: { lte: new Date('2026-11-24') },
          }),
        }),
      );
    });
  });

  describe('create', () => {
    beforeEach(() => {
      prisma.deductionComponent.findFirst.mockResolvedValue(null);
    });

    it('is 409 when another series already uses the name', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue({ id: 'other' });
      await expect(create({ effectiveFrom: '2027-01-01' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
    });

    it('writes the component and its audit row in one transaction', async () => {
      await create();
      const data = prisma.deductionComponent.create.mock.calls[0][0].data;
      expect(data).toEqual({
        ...FIELDS,
        id: expect.any(String),
        seriesId: data.id,
        version: 1,
        effectiveFrom: new Date('2000-01-01'),
        agencyId: caller.agencyId,
        createdById: ME,
      });
      expect(prisma.deductionComponentChange.create).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'CREATED',
          toValue: AUDIT,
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
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
    });

    it('keeps department scope as unique lower-case keys', async () => {
      await create({
        appliesToDepartments: ['Sales', ' sales  ', 'Field  Ops'],
        effectiveFrom: '2026-12-01',
      });
      expect(prisma.deductionComponent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            appliesToDepartments: ['sales', 'field ops'],
            effectiveFrom: new Date('2026-12-01'),
          }),
        }),
      );
    });

    it('is 400 for a date that is not real', async () => {
      await expect(create({ effectiveFrom: '2026-02-30' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('is 422 at the limit of components (a component counts once, whatever its versions), 409 for a name and day already used', async () => {
      prisma.deductionComponent.groupBy.mockResolvedValue(
        Array.from({ length: DEDUCTION_COMPONENTS_MAX }, (_, i) => ({
          seriesId: `s${i}`,
        })),
      );
      await expect(create()).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
      prisma.deductionComponent.groupBy.mockResolvedValue([]);
      prisma.deductionComponent.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('x', {
          code: 'P2002',
          clientVersion: '7',
        }),
      );
      await expect(create()).rejects.toThrow(
        new ConflictException(
          'A deduction with this name and effective date already exists.',
        ),
      );
    });
  });

  describe('update (T-2337)', () => {
    const NEW_ID = '7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a';

    it('writes a new version for the first day of next month and keeps the old one', async () => {
      prisma.deductionComponent.create.mockResolvedValue({
        ...row,
        id: NEW_ID,
        version: 2,
        value: 1250,
        effectiveFrom: new Date('2026-12-01'),
      });
      const result = await service.update(caller, ID, { value: 1250 });
      expect(result).toMatchObject({
        id: NEW_ID,
        version: 2,
        value: 1250,
        effectiveFrom: '2026-12-01',
        inForce: false,
      });
      expect(prisma.deductionComponent.update).not.toHaveBeenCalled();
      expect(prisma.deductionComponent.create).toHaveBeenCalledWith({
        data: {
          ...FIELDS,
          value: 1250,
          seriesId: SERIES,
          version: 2,
          effectiveFrom: new Date('2026-12-01'),
          agencyId: caller.agencyId,
          createdById: ME,
        },
        select: expect.any(Object),
      });
      expect(prisma.deductionComponentChange.create).toHaveBeenCalledWith({
        data: {
          componentId: NEW_ID,
          action: 'UPDATED',
          fromValue: AUDIT,
          toValue: expect.objectContaining({
            value: 1250,
            effectiveFrom: '2026-12-01',
          }),
          agencyId: caller.agencyId,
          changedById: ME,
        },
      });
    });

    it('edits the latest version of the series whichever version the id names', async () => {
      const latest = { ...row, id: NEW_ID, version: 3, value: 900 };
      prisma.deductionComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce(latest);
      prisma.deductionComponent.create.mockResolvedValue({
        ...latest,
        version: 4,
        effectiveFrom: new Date('2027-01-01'),
      });
      await service.update(caller, ID, {
        value: 1000,
        effectiveFrom: '2027-01-01',
      });
      expect(prisma.deductionComponent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            version: 4,
            value: 1000,
            seriesId: SERIES,
          }),
        }),
      );
    });

    it('changes the department scope as a new version', async () => {
      prisma.deductionComponent.create.mockResolvedValue({
        ...row,
        version: 2,
        appliesToDepartments: ['sales'],
        effectiveFrom: new Date('2026-12-01'),
      });
      await service.update(caller, ID, { appliesToDepartments: ['Sales'] });
      expect(prisma.deductionComponent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ appliesToDepartments: ['sales'] }),
        }),
      );
    });

    it('replaces the latest version when the edit is for the day it starts', async () => {
      const scheduled = { ...row, effectiveFrom: new Date('2026-12-01') };
      prisma.deductionComponent.findFirst.mockResolvedValue(scheduled);
      prisma.deductionComponent.update.mockResolvedValue({
        ...scheduled,
        value: 1300,
      });
      await service.update(caller, ID, { value: 1300 });
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
      expect(prisma.deductionComponent.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: ID } }),
      );
      expect(prisma.deductionComponentChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ componentId: ID, action: 'UPDATED' }),
      });
    });

    it('is 400 for a date in the past and 409 for a date before the latest version', async () => {
      await expect(
        service.update(caller, ID, { value: 1, effectiveFrom: '2026-11-23' }),
      ).rejects.toThrow(BadRequestException);
      prisma.deductionComponent.findFirst.mockResolvedValue({
        ...row,
        effectiveFrom: new Date('2027-03-01'),
      });
      await expect(
        service.update(caller, ID, { value: 1, effectiveFrom: '2027-02-01' }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
    });

    it('is 409 when a version of that name already starts that day', async () => {
      prisma.deductionComponent.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('x', {
          code: 'P2002',
          clientVersion: '7',
        }),
      );
      await expect(
        service.update(caller, ID, { value: 1250 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('writes nothing when nothing changes', async () => {
      await service.update(caller, ID, { name: 'Provident fund', value: 1200 });
      expect(prisma.deductionComponent.update).not.toHaveBeenCalled();
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
      expect(prisma.deductionComponentChange.create).not.toHaveBeenCalled();
    });

    it('is 422 at the version limit', async () => {
      prisma.deductionComponent.count.mockResolvedValue(DEDUCTION_VERSIONS_MAX);
      await expect(
        service.update(caller, ID, { value: 1250 }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('removes a cap with null, and refuses to keep one on a flat amount', async () => {
      prisma.deductionComponent.create.mockResolvedValue({
        ...row,
        capPaise: null,
        effectiveFrom: new Date('2026-12-01'),
      });
      await service.update(caller, ID, { capPaise: null });
      expect(prisma.deductionComponent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ capPaise: null }),
        }),
      );
      await expect(
        service.update(caller, ID, { kind: 'FLAT_PAISE', value: 5000 }),
      ).rejects.toThrow('A cap only applies to a percentage.');
    });

    it('is 404 when missing or archived', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue(null);
      await expect(
        service.update(caller, ID, { value: 5 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('archive', () => {
    it('archives every version of the series and writes the audit row', async () => {
      await service.archive(caller, ID);
      expect(prisma.deductionComponent.updateMany).toHaveBeenCalledWith({
        where: {
          seriesId: SERIES,
          agencyId: caller.agencyId,
          archivedAt: null,
        },
        data: { archivedAt: expect.any(Date) },
      });
      expect(prisma.deductionComponentChange.create).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'ARCHIVED',
          fromValue: AUDIT,
          toValue: AUDIT,
          agencyId: caller.agencyId,
          changedById: ME,
        },
      });
    });

    it('is 404 when already archived', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('changes (T-753)', () => {
    it('pages the log newest first and reads rows from before the yearly ceiling as having none', async () => {
      const { yearlyCapPaise: _omit, ...oldFields } = FIELDS;
      prisma.deductionComponentChange.findMany.mockResolvedValue([
        {
          id: 'ch-2',
          action: 'UPDATED',
          fromValue: oldFields,
          toValue: { ...FIELDS, yearlyCapPaise: 250_000 },
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
        {
          id: 'ch-1',
          action: 'CREATED',
          fromValue: null,
          toValue: oldFields,
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
      ]);
      prisma.deductionComponentChange.count.mockResolvedValue(2);
      const page = await service.changes(caller, { page: 1, pageSize: 10 });
      expect(prisma.deductionComponentChange.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { agencyId: caller.agencyId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: 0,
          take: 10,
        }),
      );
      expect(prisma.deductionComponentChange.count).toHaveBeenCalledWith({
        where: { agencyId: caller.agencyId },
      });
      expect(page.total).toBe(2);
      expect(page.items[0]).toMatchObject({
        id: 'ch-2',
        from: { yearlyCapPaise: null },
        to: { yearlyCapPaise: 250_000 },
        createdAt: UPDATED.toISOString(),
      });
      expect(page.items[1]).toMatchObject({ action: 'CREATED', from: null });
    });
  });
});
