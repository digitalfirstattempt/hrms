import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  DEDUCTION_COMPONENTS_MAX,
  DEDUCTION_FROM_THE_START,
  DEDUCTION_VERSIONS_MAX,
} from '@fa/shared';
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

    it('writes nothing when the lists are sent in another order', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue({
        ...row,
        appliesToRoles: ['RECRUITER', 'MANAGER'],
        appliesToEmployeeTypes: ['FULL_TIME', 'INTERN'],
        appliesToDepartments: ['sales', 'ops'],
      });
      await service.update(caller, ID, {
        appliesToRoles: ['MANAGER', 'RECRUITER'],
        appliesToEmployeeTypes: ['INTERN', 'FULL_TIME'],
        appliesToDepartments: ['Ops', 'Sales'],
      });
      expect(prisma.deductionComponent.update).not.toHaveBeenCalled();
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
      expect(prisma.deductionComponentChange.create).not.toHaveBeenCalled();
    });

    it('still writes when a role is really added', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue({
        ...row,
        appliesToRoles: ['RECRUITER'],
      });
      await service.update(caller, ID, {
        appliesToRoles: ['MANAGER', 'RECRUITER'],
      });
      expect(prisma.deductionComponent.create).toHaveBeenCalled();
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

describe('DeductionComponentsService more rules', () => {
  type Fn = ReturnType<typeof vi.fn>;
  let prisma: {
    deductionComponent: Record<
      | 'findMany'
      | 'count'
      | 'findFirst'
      | 'create'
      | 'update'
      | 'updateMany'
      | 'groupBy',
      Fn
    >;
    deductionComponentChange: Record<'create' | 'findMany' | 'count', Fn>;
    $executeRaw: Fn;
    $transaction: Fn;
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
    it('returns nothing for an empty page, still asking for the in-force days of no series', async () => {
      prisma.deductionComponent.findMany.mockResolvedValue([]);
      prisma.deductionComponent.count.mockResolvedValue(0);
      const page = await service.list(caller, { page: 1, pageSize: 10 });
      expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 10 });
      expect(prisma.deductionComponent.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ seriesId: { in: [] } }),
        }),
      );
    });

    it('a series whose versions all start later is not in force', async () => {
      prisma.deductionComponent.findMany.mockResolvedValue([
        { ...row, effectiveFrom: new Date('2027-01-01') },
      ]);
      prisma.deductionComponent.groupBy.mockResolvedValue([]);
      const page = await service.list(caller, { page: 1, pageSize: 10 });
      expect(page.items[0]?.inForce).toBe(false);
    });

    it('filters the agency and live rows in rows, count and the in-force query', async () => {
      await service.list(caller, { page: 1, pageSize: 10 });
      const where = { agencyId: caller.agencyId, archivedAt: null };
      expect(prisma.deductionComponent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(prisma.deductionComponent.count).toHaveBeenCalledWith({ where });
      expect(prisma.deductionComponent.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          by: ['seriesId'],
          where: expect.objectContaining(where),
        }),
      );
    });

    it('uses the India business day: 20:00 UTC is already the next day', async () => {
      vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
      prisma.deductionComponent.findMany.mockResolvedValue([
        { ...row, effectiveFrom: new Date('2026-12-06') },
      ]);
      prisma.deductionComponent.groupBy.mockResolvedValue([
        { seriesId: SERIES, _max: { effectiveFrom: new Date('2026-12-06') } },
      ]);
      const page = await service.list(caller, { page: 1, pageSize: 10 });
      expect(page.items[0]?.inForce).toBe(true);
      expect(prisma.deductionComponent.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            effectiveFrom: { lte: new Date('2026-12-06') },
          }),
        }),
      );
    });
  });

  describe('changes', () => {
    it('reads a CREATED row with no from and defaults for the keys it lacks', async () => {
      prisma.deductionComponentChange.findMany.mockResolvedValue([
        {
          id: 'ch-1',
          action: 'CREATED',
          fromValue: null,
          toValue: { name: 'ESI', kind: 'FLAT_PAISE', value: 500 },
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
      ]);
      const page = await service.changes(caller, { page: 1, pageSize: 10 });
      expect(page.items[0]).toMatchObject({
        from: null,
        to: {
          name: 'ESI',
          capPaise: null,
          yearlyCapPaise: null,
          category: 'OTHER',
          appliesToRoles: [],
          appliesToEmployeeTypes: [],
          appliesToDepartments: [],
          effectiveFrom: null,
        },
      });
    });

    it('past the last page returns no items and keeps the total', async () => {
      prisma.deductionComponentChange.count.mockResolvedValue(12);
      const page = await service.changes(caller, { page: 9, pageSize: 10 });
      expect(page).toEqual({ items: [], total: 12, page: 9, pageSize: 10 });
    });
  });

  describe('create', () => {
    beforeEach(() => {
      prisma.deductionComponent.findFirst.mockResolvedValue(null);
    });

    it('refuses a cap on a flat amount before any transaction', async () => {
      await expect(create({ kind: 'FLAT_PAISE', value: 100 })).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('starts from the beginning of time when no date is given, so it is in force', async () => {
      prisma.deductionComponent.create.mockResolvedValue({
        ...row,
        effectiveFrom: new Date(DEDUCTION_FROM_THE_START),
      });
      const out = await create();
      expect(
        prisma.deductionComponent.create.mock.calls[0][0].data.effectiveFrom,
      ).toEqual(new Date(DEDUCTION_FROM_THE_START));
      expect(out.inForce).toBe(true);
    });

    it('says how to fix a date that does not exist, with no transaction', async () => {
      await expect(create({ effectiveFrom: '2026-02-30' })).rejects.toThrow(
        'Enter a real effective date as YYYY-MM-DD.',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is in force when the day is today in India and not when it is tomorrow', async () => {
      vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
      prisma.deductionComponent.create.mockResolvedValue({
        ...row,
        effectiveFrom: new Date('2026-12-06'),
      });
      expect((await create({ effectiveFrom: '2026-12-06' })).inForce).toBe(
        true,
      );
      prisma.deductionComponent.create.mockResolvedValue({
        ...row,
        effectiveFrom: new Date('2026-12-07'),
      });
      expect((await create({ effectiveFrom: '2026-12-07' })).inForce).toBe(
        false,
      );
    });

    it('rethrows an error that is not a unique clash unchanged', async () => {
      const boom = new Error('connection lost');
      prisma.deductionComponent.create.mockRejectedValue(boom);
      await expect(create()).rejects.toBe(boom);
    });

    it('allows one below the limit of components and checks only live ones of the agency', async () => {
      prisma.deductionComponent.groupBy.mockResolvedValue(
        Array.from({ length: DEDUCTION_COMPONENTS_MAX - 1 }, (_, i) => ({
          seriesId: `s${i}`,
        })),
      );
      await expect(create()).resolves.toBeDefined();
      expect(prisma.deductionComponent.groupBy).toHaveBeenCalledWith({
        by: ['seriesId'],
        where: { agencyId: caller.agencyId, archivedAt: null },
      });
    });

    it('says the limit in the 422 message', async () => {
      prisma.deductionComponent.groupBy.mockResolvedValue(
        Array.from({ length: DEDUCTION_COMPONENTS_MAX }, (_, i) => ({
          seriesId: `s${i}`,
        })),
      );
      await expect(create()).rejects.toThrow(
        `You can have at most ${DEDUCTION_COMPONENTS_MAX} deductions. Archive one you no longer use first.`,
      );
    });

    it('checks the name against live series of the agency only, so an archived name is free', async () => {
      await create();
      expect(prisma.deductionComponent.findFirst).toHaveBeenCalledWith({
        where: {
          agencyId: caller.agencyId,
          name: 'Provident fund',
          archivedAt: null,
        },
        select: { id: true },
      });
      expect(prisma.deductionComponent.create).toHaveBeenCalled();
    });

    it('takes the advisory lock first', async () => {
      await create();
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const [strings, key, agency] = prisma.$executeRaw.mock.calls[0] as [
        string[],
        string,
        string,
      ];
      expect(strings.join('?')).toContain('pg_advisory_xact_lock');
      expect(key).toBe('deduction_components');
      expect(agency).toBe(caller.agencyId);
    });
  });

  describe('update', () => {
    const NEW_ID = '7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a';
    const created = (over: Record<string, unknown> = {}) => ({
      ...row,
      id: NEW_ID,
      version: 2,
      effectiveFrom: new Date('2026-12-01'),
      ...over,
    });

    it('keeps the stored cap when none is sent', async () => {
      prisma.deductionComponent.create.mockResolvedValue(created());
      await service.update(caller, ID, { value: 1250 });
      expect(
        prisma.deductionComponent.create.mock.calls[0][0].data.capPaise,
      ).toBe(180_000);
    });

    it('keeps a yearly ceiling of 0 as 0, not as absent', async () => {
      prisma.deductionComponent.create.mockResolvedValue(created());
      await service.update(caller, ID, { yearlyCapPaise: 0 });
      expect(
        prisma.deductionComponent.create.mock.calls[0][0].data.yearlyCapPaise,
      ).toBe(0);
    });

    it('is 409 when the default date (next month) is before a later version, and names that day', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue({
        ...row,
        effectiveFrom: new Date('2027-03-01'),
      });
      await expect(service.update(caller, ID, { value: 1250 })).rejects.toThrow(
        /A later version already starts on .*Mar.*2027/,
      );
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
    });

    it('accepts today and refuses yesterday, by the India day', async () => {
      vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
      prisma.deductionComponent.create.mockResolvedValue(
        created({ effectiveFrom: new Date('2026-12-06') }),
      );
      const out = await service.update(caller, ID, {
        value: 1250,
        effectiveFrom: '2026-12-06',
      });
      expect(out.inForce).toBe(true);
      await expect(
        service.update(caller, ID, {
          value: 1250,
          effectiveFrom: '2026-12-05',
        }),
      ).rejects.toThrow(/in the past/);
    });

    it('refuses a date that does not exist', async () => {
      await expect(
        service.update(caller, ID, {
          value: 1250,
          effectiveFrom: '2026-13-01',
        }),
      ).rejects.toThrow('Enter a real effective date as YYYY-MM-DD.');
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
    });

    it('clears the department scope with an empty list, as a new version', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue({
        ...row,
        appliesToDepartments: ['finance'],
      });
      prisma.deductionComponent.create.mockResolvedValue(created());
      await service.update(caller, ID, { appliesToDepartments: [] });
      expect(
        prisma.deductionComponent.create.mock.calls[0][0].data
          .appliesToDepartments,
      ).toEqual([]);
    });

    it('is 409 for a name another live series uses, and the check leaves its own series out', async () => {
      prisma.deductionComponent.findFirst.mockImplementation(
        async (args: { where: { name?: string } }) =>
          args.where.name ? { id: 'other' } : row,
      );
      await expect(service.update(caller, ID, { name: 'ESI' })).rejects.toThrow(
        'A deduction with this name and effective date already exists.',
      );
      const nameCall = prisma.deductionComponent.findFirst.mock.calls.find(
        (c) => c[0].where.name,
      );
      expect(nameCall?.[0].where).toEqual({
        agencyId: caller.agencyId,
        name: 'ESI',
        archivedAt: null,
        seriesId: { not: SERIES },
      });
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
    });

    it('does not look for a name clash when the name is the same', async () => {
      prisma.deductionComponent.create.mockResolvedValue(created());
      await service.update(caller, ID, { value: 1250 });
      expect(
        prisma.deductionComponent.findFirst.mock.calls.some(
          (c) => c[0].where.name !== undefined,
        ),
      ).toBe(false);
    });

    it('returns the current row with inForce and writes nothing when nothing changes', async () => {
      const out = await service.update(caller, ID, { name: 'Provident fund' });
      expect(out).toMatchObject({ id: ID, inForce: true });
      expect(prisma.deductionComponent.update).not.toHaveBeenCalled();
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
    });

    it('rethrows a non-unique error unchanged', async () => {
      const boom = new Error('connection lost');
      prisma.deductionComponent.create.mockRejectedValue(boom);
      await expect(service.update(caller, ID, { value: 1250 })).rejects.toBe(
        boom,
      );
    });

    it('looks the id up in the agency and live rows, after taking the lock', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue(null);
      await expect(service.update(caller, ID, { value: 5 })).rejects.toThrow(
        'This deduction was not found.',
      );
      expect(prisma.deductionComponent.findFirst).toHaveBeenCalledWith({
        where: { id: ID, agencyId: caller.agencyId, archivedAt: null },
        select: { seriesId: true },
      });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('reads the latest version of the series in the agency, live rows only', async () => {
      prisma.deductionComponent.create.mockResolvedValue(created());
      await service.update(caller, ID, { value: 1250 });
      expect(prisma.deductionComponent.findFirst).toHaveBeenLastCalledWith({
        where: {
          seriesId: SERIES,
          agencyId: caller.agencyId,
          archivedAt: null,
        },
        orderBy: { version: 'desc' },
        select: expect.any(Object),
      });
    });
  });

  describe('archive', () => {
    it('reports inForce from the latest version day', async () => {
      expect((await service.archive(caller, ID)).inForce).toBe(true);
      prisma.deductionComponent.findFirst.mockResolvedValue({
        ...row,
        effectiveFrom: new Date('2026-12-01'),
      });
      expect((await service.archive(caller, ID)).inForce).toBe(false);
    });

    it('looks the id up in the agency and live rows and archives nothing when missing', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, ID)).rejects.toThrow(
        'This deduction was not found.',
      );
      expect(prisma.deductionComponent.findFirst).toHaveBeenCalledWith({
        where: { id: ID, agencyId: caller.agencyId, archivedAt: null },
        select: { seriesId: true },
      });
      expect(prisma.deductionComponent.updateMany).not.toHaveBeenCalled();
      expect(prisma.deductionComponentChange.create).not.toHaveBeenCalled();
    });
  });
});

describe('DeductionComponentsService extra rules (r2-22)', () => {
  type Fn = ReturnType<typeof vi.fn>;
  let prisma: {
    deductionComponent: Record<
      | 'findMany'
      | 'count'
      | 'findFirst'
      | 'create'
      | 'update'
      | 'updateMany'
      | 'groupBy',
      Fn
    >;
    deductionComponentChange: Record<'create' | 'findMany' | 'count', Fn>;
    $executeRaw: Fn;
    $transaction: Fn;
  };
  let service: DeductionComponentsService;
  const created = (over: Record<string, unknown> = {}) => ({
    ...row,
    id: '7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a',
    version: 2,
    effectiveFrom: new Date('2026-12-01'),
    ...over,
  });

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

  describe('update dates and versions', () => {
    it('defaults to the first of the next month across a year end, by the India day', async () => {
      // 20:00 UTC on 31 Dec is already 1 Jan in India, so the default is 1 Feb
      vi.setSystemTime(new Date('2026-12-31T20:00:00Z'));
      prisma.deductionComponent.create.mockResolvedValue(
        created({ effectiveFrom: new Date('2027-02-01') }),
      );
      await service.update(caller, ID, { value: 1250 });
      expect(
        prisma.deductionComponent.create.mock.calls[0][0].data.effectiveFrom,
      ).toEqual(new Date('2027-02-01'));
    });

    it('defaults to 1 January when the edit is made in December (UTC day equals India day)', async () => {
      vi.setSystemTime(new Date('2026-12-06T06:00:00Z'));
      prisma.deductionComponent.create.mockResolvedValue(
        created({ effectiveFrom: new Date('2027-01-01') }),
      );
      await service.update(caller, ID, { value: 1250 });
      expect(
        prisma.deductionComponent.create.mock.calls[0][0].data.effectiveFrom,
      ).toEqual(new Date('2027-01-01'));
    });

    it('edits the latest version in place when the date equals its start, with a from and to audit and no new version', async () => {
      const scheduled = { ...row, effectiveFrom: new Date('2026-12-01') };
      prisma.deductionComponent.findFirst.mockResolvedValue(scheduled);
      prisma.deductionComponent.update.mockResolvedValue({
        ...scheduled,
        value: 1300,
      });
      const out = await service.update(caller, ID, {
        value: 1300,
        effectiveFrom: '2026-12-01',
      });
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
      expect(prisma.deductionComponent.count).not.toHaveBeenCalled();
      expect(prisma.deductionComponent.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { ...FIELDS, value: 1300 },
        select: expect.any(Object),
      });
      expect(prisma.deductionComponentChange.create).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'UPDATED',
          fromValue: { ...AUDIT, effectiveFrom: '2026-12-01' },
          toValue: { ...AUDIT, value: 1300, effectiveFrom: '2026-12-01' },
          agencyId: caller.agencyId,
          changedById: ME,
        },
      });
      expect(out).toMatchObject({ value: 1300, inForce: false });
    });

    it('accepts one version below the version limit and refuses at it', async () => {
      prisma.deductionComponent.create.mockResolvedValue(created());
      prisma.deductionComponent.count.mockResolvedValue(
        DEDUCTION_VERSIONS_MAX - 1,
      );
      await service.update(caller, ID, { value: 1250 });
      expect(prisma.deductionComponent.create).toHaveBeenCalledTimes(1);
      expect(prisma.deductionComponent.count).toHaveBeenCalledWith({
        where: { seriesId: SERIES, archivedAt: null },
      });
      prisma.deductionComponent.count.mockResolvedValue(DEDUCTION_VERSIONS_MAX);
      await expect(
        service.update(caller, ID, { value: 1260 }),
      ).rejects.toMatchObject({
        message: `A deduction can have at most ${DEDUCTION_VERSIONS_MAX} versions.`,
      });
      expect(prisma.deductionComponent.create).toHaveBeenCalledTimes(1);
    });

    it('writes the audit row for a new version with the old version as from and the new one as to', async () => {
      const next = created({ value: 1250 });
      prisma.deductionComponent.create.mockResolvedValue(next);
      await service.update(caller, ID, { value: 1250 });
      expect(prisma.deductionComponentChange.create).toHaveBeenCalledWith({
        data: {
          componentId: next.id,
          action: 'UPDATED',
          fromValue: AUDIT,
          toValue: { ...AUDIT, value: 1250, effectiveFrom: '2026-12-01' },
          agencyId: caller.agencyId,
          changedById: ME,
        },
      });
    });

    it('stores the department scope as unique lower-case keys on an edit', async () => {
      prisma.deductionComponent.create.mockResolvedValue(created());
      await service.update(caller, ID, {
        appliesToDepartments: ['  Sales ', 'sales', 'Field   Ops', ' '],
      });
      expect(
        prisma.deductionComponent.create.mock.calls[0][0].data
          .appliesToDepartments,
      ).toEqual(['sales', 'field ops']);
    });

    it('does not read a department list sent as the same keys as a change', async () => {
      prisma.deductionComponent.findFirst.mockResolvedValue({
        ...row,
        appliesToDepartments: ['sales'],
      });
      await service.update(caller, ID, { appliesToDepartments: [' SALES '] });
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
      expect(prisma.deductionComponent.update).not.toHaveBeenCalled();
      expect(prisma.deductionComponentChange.create).not.toHaveBeenCalled();
    });

    it('is 404 when the series has no live version left after the id was found', async () => {
      prisma.deductionComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce(null);
      await expect(service.update(caller, ID, { value: 1 })).rejects.toThrow(
        'This deduction was not found.',
      );
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
      expect(prisma.deductionComponent.update).not.toHaveBeenCalled();
    });

    it('is 404 on archive when the series has no live version left after the id was found', async () => {
      prisma.deductionComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce(null);
      await expect(service.archive(caller, ID)).rejects.toThrow(
        'This deduction was not found.',
      );
      expect(prisma.deductionComponent.updateMany).not.toHaveBeenCalled();
      expect(prisma.deductionComponentChange.create).not.toHaveBeenCalled();
    });

    it('is 400 for a bad kind and value combination on an edit, with no write', async () => {
      await expect(
        service.update(caller, ID, { kind: 'PERCENT_OF_GROSS', value: 10_001 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.deductionComponent.create).not.toHaveBeenCalled();
      expect(prisma.deductionComponent.update).not.toHaveBeenCalled();
    });
  });

  describe('changes mapping', () => {
    it('maps from to null when there was no earlier version and parses it when there was', async () => {
      prisma.deductionComponentChange.findMany.mockResolvedValue([
        {
          id: 'ch-2',
          action: 'UPDATED',
          fromValue: { ...AUDIT },
          toValue: { ...AUDIT, value: 1300, effectiveFrom: '2026-12-01' },
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
        {
          id: 'ch-1',
          action: 'CREATED',
          fromValue: null,
          toValue: { ...AUDIT },
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
      ]);
      prisma.deductionComponentChange.count.mockResolvedValue(2);
      const page = await service.changes(caller, { page: 1, pageSize: 10 });
      expect(page.items[0]?.from).toMatchObject({
        value: 1200,
        effectiveFrom: '2000-01-01',
      });
      expect(page.items[0]?.to).toMatchObject({
        value: 1300,
        effectiveFrom: '2026-12-01',
      });
      expect(page.items[1]?.from).toBeNull();
    });

    it('gives a null effective date for an audit row written before versions existed', async () => {
      prisma.deductionComponentChange.findMany.mockResolvedValue([
        {
          id: 'ch-0',
          action: 'CREATED',
          fromValue: null,
          toValue: { ...FIELDS },
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
      ]);
      const page = await service.changes(caller, { page: 1, pageSize: 10 });
      expect(page.items[0]?.to.effectiveFrom).toBeNull();
    });

    it('defaults a category, scope lists and ceiling that an old audit row lacks', async () => {
      const bare = {
        name: 'Old',
        kind: 'FIXED',
        value: 500,
        capPaise: null,
        active: true,
        sortOrder: 0,
      };
      prisma.deductionComponentChange.findMany.mockResolvedValue([
        {
          id: 'ch-0',
          action: 'CREATED',
          fromValue: null,
          toValue: bare,
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
      ]);
      const page = await service.changes(caller, { page: 1, pageSize: 10 });
      expect(page.items[0]?.to).toMatchObject({
        category: 'OTHER',
        appliesToRoles: [],
        appliesToEmployeeTypes: [],
        appliesToDepartments: [],
        yearlyCapPaise: null,
      });
    });
  });
});
