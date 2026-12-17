import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EARNING_COMPONENTS_MAX, EARNING_VERSIONS_MAX } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EarningComponentsService } from './earning-components.service.js';
import type { CreateEarningComponentDto } from './dto/create-earning-component.dto.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'BOSS' as const,
};
const UPDATED = new Date('2026-10-17T10:00:00Z');

const SERIES = '9a1b2c3d-0000-4000-8000-00000000aaaa';
const row = {
  id: ID,
  name: 'Conveyance allowance',
  kind: 'PERCENT_OF_GROSS' as const,
  value: 1200,
  capPaise: 180_000,
  seriesId: ID,
  version: 1,
  effectiveFrom: new Date('2000-01-01T00:00:00Z'),
  active: true,
  sortOrder: 0,
  updatedAt: UPDATED,
};
const FIELDS = {
  name: 'Conveyance allowance',
  kind: 'PERCENT_OF_GROSS',
  value: 1200,
  capPaise: 180_000,
  active: true,
  sortOrder: 0,
};
const AUDIT = { ...FIELDS, effectiveFrom: '2000-01-01' };
const DUPLICATE_TEXT =
  'An earning with this name and effective date already exists.';

describe('EarningComponentsService', () => {
  let prisma: {
    earningComponent: Record<
      | 'findMany'
      | 'count'
      | 'findFirst'
      | 'create'
      | 'update'
      | 'updateMany'
      | 'groupBy',
      ReturnType<typeof vi.fn>
    >;
    earningComponentChange: Record<
      'create' | 'findMany' | 'count',
      ReturnType<typeof vi.fn>
    >;
    $executeRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: EarningComponentsService;

  beforeEach(() => {
    // 17 Oct 2026, 15:30 in India: the next month starts on 2026-11-01.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-17T10:00:00Z'));
    prisma = {
      earningComponent: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(row),
        create: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockResolvedValue(row),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        groupBy: vi.fn().mockResolvedValue([]),
      },
      earningComponentChange: {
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
    service = new EarningComponentsService(prisma as unknown as PrismaService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const uniqueError = () =>
    new Prisma.PrismaClientKnownRequestError('x', {
      code: 'P2002',
      clientVersion: '7',
    });

  const create = (over: Partial<CreateEarningComponentDto> = {}) =>
    service.create(caller, {
      name: 'Conveyance allowance',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: 180_000,
      ...over,
    });

  describe('list', () => {
    it('pages every version not archived, in payslip order, and marks the one in force', async () => {
      const later = {
        ...row,
        id: 'v2',
        version: 2,
        effectiveFrom: new Date('2026-12-01T00:00:00Z'),
      };
      prisma.earningComponent.findMany.mockResolvedValue([later, row]);
      prisma.earningComponent.count.mockResolvedValue(2);
      prisma.earningComponent.groupBy.mockResolvedValue([
        { seriesId: ID, _max: { effectiveFrom: row.effectiveFrom } },
      ]);
      const page = await service.list(caller, { page: 2, pageSize: 5 });
      expect(prisma.earningComponent.findMany).toHaveBeenCalledWith({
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
      expect(prisma.earningComponent.groupBy).toHaveBeenCalledWith({
        by: ['seriesId'],
        where: {
          agencyId: caller.agencyId,
          archivedAt: null,
          seriesId: { in: [ID] },
          effectiveFrom: { lte: new Date('2026-10-17T00:00:00Z') },
        },
        _max: { effectiveFrom: true },
      });
      expect(page.total).toBe(2);
      expect(page.items.map((i) => [i.version, i.inForce])).toEqual([
        [2, false],
        [1, true],
      ]);
      expect(page.items[1]).toMatchObject({
        effectiveFrom: '2000-01-01',
        seriesId: ID,
        updatedAt: UPDATED.toISOString(),
      });
    });

    it('marks nothing in force when no version has started yet', async () => {
      prisma.earningComponent.findMany.mockResolvedValue([
        { ...row, effectiveFrom: new Date('2026-12-01T00:00:00Z') },
      ]);
      const page = await service.list(caller, { page: 1, pageSize: 5 });
      expect(page.items[0].inForce).toBe(false);
    });
  });

  describe('create', () => {
    beforeEach(() => {
      prisma.earningComponent.findFirst.mockResolvedValue(null);
    });

    it('writes version 1 of its own series from the start and its audit row in one transaction', async () => {
      const result = await create();
      const data = prisma.earningComponent.create.mock.calls[0][0].data;
      expect(data).toEqual({
        ...FIELDS,
        id: expect.any(String),
        seriesId: data.id,
        version: 1,
        effectiveFrom: new Date('2000-01-01T00:00:00Z'),
        agencyId: caller.agencyId,
        createdById: ME,
      });
      expect(prisma.earningComponentChange.create).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'CREATED',
          toValue: AUDIT,
          agencyId: caller.agencyId,
          changedById: ME,
        },
      });
      expect(result.inForce).toBe(true);
    });

    it('takes an effective date, in force only once it has started', async () => {
      prisma.earningComponent.create.mockResolvedValue({
        ...row,
        effectiveFrom: new Date('2026-12-01T00:00:00Z'),
      });
      const result = await create({ effectiveFrom: '2026-12-01' });
      expect(
        prisma.earningComponent.create.mock.calls[0][0].data.effectiveFrom,
      ).toEqual(new Date('2026-12-01T00:00:00Z'));
      expect(result.inForce).toBe(false);
    });

    it('is 400 for a day that does not exist', async () => {
      await expect(create({ effectiveFrom: '2026-02-30' })).rejects.toThrow(
        new BadRequestException('Enter a real effective date as YYYY-MM-DD.'),
      );
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
    });

    it('is 400 for a percentage above 100% and for a cap on a flat amount', async () => {
      await expect(create({ value: 10_001 })).rejects.toThrow(
        new BadRequestException('A percentage can be at most 100%.'),
      );
      await expect(create({ kind: 'FLAT_PAISE', value: 100 })).rejects.toThrow(
        new BadRequestException('A cap only applies to a percentage.'),
      );
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
    });

    it('is 409 when the unique index rejects the insert, and writes no audit row', async () => {
      prisma.earningComponent.create.mockRejectedValue(uniqueError());
      await expect(create()).rejects.toThrow(
        new ConflictException(DUPLICATE_TEXT),
      );
      expect(prisma.earningComponentChange.create).not.toHaveBeenCalled();
    });

    it('is 409 when a live component of the agency already has the name', async () => {
      prisma.earningComponent.findFirst.mockResolvedValue({ id: 'other' });
      await expect(create()).rejects.toThrow(
        new ConflictException(DUPLICATE_TEXT),
      );
      expect(prisma.earningComponent.findFirst).toHaveBeenCalledWith({
        where: {
          agencyId: caller.agencyId,
          name: 'Conveyance allowance',
          archivedAt: null,
        },
        select: { id: true },
      });
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
    });

    it('rethrows an error that is not a unique violation', async () => {
      const boom = new Error('connection lost');
      prisma.earningComponent.create.mockRejectedValue(boom);
      await expect(create()).rejects.toBe(boom);
    });

    it('counts live series of the agency for the limit', async () => {
      await create();
      expect(prisma.earningComponent.groupBy).toHaveBeenCalledWith({
        by: ['seriesId'],
        where: { agencyId: caller.agencyId, archivedAt: null },
      });
    });

    it('is 422 at the limit of series, versions do not count', async () => {
      prisma.earningComponent.groupBy.mockResolvedValue(
        Array.from({ length: EARNING_COMPONENTS_MAX }, (_, i) => ({
          seriesId: `s${i}`,
        })),
      );
      await expect(create()).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
      prisma.earningComponent.groupBy.mockResolvedValue(
        Array.from({ length: EARNING_COMPONENTS_MAX - 1 }, (_, i) => ({
          seriesId: `s${i}`,
        })),
      );
      await expect(create()).resolves.toBeDefined();
    });
  });

  describe('update', () => {
    const v1 = { ...row, id: ID, seriesId: SERIES, version: 1 };

    beforeEach(() => {
      // First lookup: the version asked for; second: the latest of its series.
      prisma.earningComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce(v1);
    });

    it('makes a change after the effective month a new version from next month', async () => {
      const v2 = {
        ...v1,
        id: 'v2',
        version: 2,
        value: 1250,
        effectiveFrom: new Date('2026-11-01T00:00:00Z'),
      };
      prisma.earningComponent.create.mockResolvedValue(v2);
      const result = await service.update(caller, ID, { value: 1250 });
      expect(prisma.earningComponent.update).not.toHaveBeenCalled();
      expect(prisma.earningComponent.create).toHaveBeenCalledWith({
        data: {
          ...FIELDS,
          value: 1250,
          seriesId: SERIES,
          version: 2,
          effectiveFrom: new Date('2026-11-01T00:00:00Z'),
          agencyId: caller.agencyId,
          createdById: ME,
        },
        select: expect.any(Object),
      });
      expect(prisma.earningComponentChange.create).toHaveBeenCalledWith({
        data: {
          componentId: 'v2',
          action: 'UPDATED',
          fromValue: AUDIT,
          toValue: { ...FIELDS, value: 1250, effectiveFrom: '2026-11-01' },
          agencyId: caller.agencyId,
          changedById: ME,
        },
      });
      expect(result).toMatchObject({
        version: 2,
        effectiveFrom: '2026-11-01',
        inForce: false,
      });
    });

    it('takes an explicit effective date today or later', async () => {
      prisma.earningComponent.create.mockResolvedValue({
        ...v1,
        version: 2,
        effectiveFrom: new Date('2026-10-17T00:00:00Z'),
      });
      const result = await service.update(caller, ID, {
        value: 1250,
        effectiveFrom: '2026-10-17',
      });
      expect(
        prisma.earningComponent.create.mock.calls[0][0].data.effectiveFrom,
      ).toEqual(new Date('2026-10-17T00:00:00Z'));
      expect(result.inForce).toBe(true);
    });

    it('edits the latest version in place when its day is the effective day', async () => {
      const startsNov = {
        ...v1,
        effectiveFrom: new Date('2026-11-01T00:00:00Z'),
      };
      prisma.earningComponent.findFirst.mockReset();
      prisma.earningComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce(startsNov);
      prisma.earningComponent.update.mockResolvedValue({
        ...startsNov,
        value: 1250,
      });
      await service.update(caller, ID, { value: 1250 });
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
      expect(prisma.earningComponent.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { ...FIELDS, value: 1250 },
        select: expect.any(Object),
      });
      expect(prisma.earningComponentChange.create).toHaveBeenCalledWith({
        data: {
          componentId: ID,
          action: 'UPDATED',
          fromValue: { ...FIELDS, effectiveFrom: '2026-11-01' },
          toValue: { ...FIELDS, value: 1250, effectiveFrom: '2026-11-01' },
          agencyId: caller.agencyId,
          changedById: ME,
        },
      });
    });

    it('edits in place when the effective day is the latest version day given explicitly', async () => {
      const startsToday = {
        ...v1,
        effectiveFrom: new Date('2026-10-17T00:00:00Z'),
      };
      prisma.earningComponent.findFirst.mockReset();
      prisma.earningComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce(startsToday);
      prisma.earningComponent.update.mockResolvedValue(startsToday);
      await service.update(caller, ID, {
        value: 5,
        effectiveFrom: '2026-10-17',
      });
      expect(prisma.earningComponent.update).toHaveBeenCalledTimes(1);
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
    });

    it('is 400 for an effective date in the past', async () => {
      await expect(
        service.update(caller, ID, { value: 5, effectiveFrom: '2026-10-16' }),
      ).rejects.toThrow(
        new BadRequestException(
          'The effective date can’t be in the past: payroll already run keeps the rule it used.',
        ),
      );
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
      expect(prisma.earningComponentChange.create).not.toHaveBeenCalled();
    });

    it('is 400 for a day that does not exist', async () => {
      await expect(
        service.update(caller, ID, { value: 5, effectiveFrom: '2026-13-01' }),
      ).rejects.toThrow('Enter a real effective date as YYYY-MM-DD.');
    });

    it('is 409 when a later version already starts after the effective date', async () => {
      prisma.earningComponent.findFirst.mockReset();
      prisma.earningComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce({
          ...v1,
          version: 2,
          effectiveFrom: new Date('2026-12-01T00:00:00Z'),
        });
      await expect(service.update(caller, ID, { value: 5 })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
    });

    it('is 422 at the version limit', async () => {
      prisma.earningComponent.count.mockResolvedValue(EARNING_VERSIONS_MAX);
      await expect(service.update(caller, ID, { value: 5 })).rejects.toThrow(
        UnprocessableEntityException,
      );
      expect(prisma.earningComponent.count).toHaveBeenCalledWith({
        where: { seriesId: SERIES, archivedAt: null },
      });
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
    });

    it('writes nothing when nothing changes, even with an effective date', async () => {
      const result = await service.update(caller, ID, {
        name: 'Conveyance allowance',
        value: 1200,
        effectiveFrom: '2020-01-01',
      });
      expect(prisma.earningComponent.update).not.toHaveBeenCalled();
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
      expect(prisma.earningComponentChange.create).not.toHaveBeenCalled();
      expect(result.version).toBe(1);
    });

    it('removes a cap with null, and refuses to keep one on a flat amount', async () => {
      prisma.earningComponent.create.mockResolvedValue({
        ...v1,
        version: 2,
        capPaise: null,
      });
      await service.update(caller, ID, { capPaise: null });
      expect(prisma.earningComponent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ capPaise: null }),
        }),
      );
      prisma.earningComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce(v1);
      await expect(
        service.update(caller, ID, { kind: 'FLAT_PAISE', value: 5000 }),
      ).rejects.toThrow('A cap only applies to a percentage.');
    });

    it('is 404 when missing, archived or of another agency', async () => {
      prisma.earningComponent.findFirst.mockReset();
      prisma.earningComponent.findFirst.mockResolvedValue(null);
      await expect(
        service.update(caller, ID, { value: 5 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.earningComponent.findFirst).toHaveBeenCalledWith({
        where: { id: ID, agencyId: caller.agencyId, archivedAt: null },
        select: { seriesId: true },
      });
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
    });

    it('is 404 when the series has no live version left', async () => {
      prisma.earningComponent.findFirst.mockReset();
      prisma.earningComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce(null);
      await expect(
        service.update(caller, ID, { value: 5 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('looks up the latest version of the series inside the agency', async () => {
      prisma.earningComponent.create.mockResolvedValue(v1);
      await service.update(caller, ID, { value: 5 });
      expect(prisma.earningComponent.findFirst).toHaveBeenNthCalledWith(2, {
        where: {
          seriesId: SERIES,
          agencyId: caller.agencyId,
          archivedAt: null,
        },
        orderBy: { version: 'desc' },
        select: expect.any(Object),
      });
    });

    it('is 409 on a rename to a name another component uses, ignoring its own series', async () => {
      prisma.earningComponent.findFirst.mockReset();
      prisma.earningComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce(v1)
        .mockResolvedValueOnce({ id: 'other' });
      await expect(
        service.update(caller, ID, { name: 'Taken' }),
      ).rejects.toThrow(new ConflictException(DUPLICATE_TEXT));
      expect(prisma.earningComponent.findFirst).toHaveBeenNthCalledWith(3, {
        where: {
          agencyId: caller.agencyId,
          name: 'Taken',
          archivedAt: null,
          seriesId: { not: SERIES },
        },
        select: { id: true },
      });
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
      expect(prisma.earningComponentChange.create).not.toHaveBeenCalled();
    });

    it('does not check the name when it is not renamed', async () => {
      prisma.earningComponent.create.mockResolvedValue(v1);
      await service.update(caller, ID, { value: 5 });
      expect(prisma.earningComponent.findFirst).toHaveBeenCalledTimes(2);
    });

    it('is 409 when the unique index rejects the write (race), without an audit row', async () => {
      prisma.earningComponent.create.mockRejectedValue(uniqueError());
      await expect(
        service.update(caller, ID, { name: 'Taken' }),
      ).rejects.toThrow(new ConflictException(DUPLICATE_TEXT));
      expect(prisma.earningComponentChange.create).not.toHaveBeenCalled();
    });

    it('rethrows an error that is not a unique violation', async () => {
      const boom = new Error('connection lost');
      prisma.earningComponent.create.mockRejectedValue(boom);
      await expect(service.update(caller, ID, { value: 5 })).rejects.toBe(boom);
    });
  });

  describe('archive', () => {
    beforeEach(() => {
      prisma.earningComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce({ ...row, seriesId: SERIES, version: 3 });
    });

    it('archives every live version of the series and writes one audit row', async () => {
      await service.archive(caller, ID);
      expect(prisma.earningComponent.updateMany).toHaveBeenCalledWith({
        where: {
          seriesId: SERIES,
          agencyId: caller.agencyId,
          archivedAt: null,
        },
        data: { archivedAt: expect.any(Date) },
      });
      expect(prisma.earningComponentChange.create).toHaveBeenCalledWith({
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

    it('is 404 when already archived or of another agency, looking in the agency and live rows', async () => {
      prisma.earningComponent.findFirst.mockReset();
      prisma.earningComponent.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.earningComponent.findFirst).toHaveBeenCalledWith({
        where: { id: ID, agencyId: caller.agencyId, archivedAt: null },
        select: { seriesId: true },
      });
      expect(prisma.earningComponent.updateMany).not.toHaveBeenCalled();
      expect(prisma.earningComponentChange.create).not.toHaveBeenCalled();
    });

    it('is 404 when the series has no live version left', async () => {
      prisma.earningComponent.findFirst.mockReset();
      prisma.earningComponent.findFirst
        .mockResolvedValueOnce({ seriesId: SERIES })
        .mockResolvedValueOnce(null);
      await expect(service.archive(caller, ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.earningComponent.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('changes', () => {
    it('pages the log newest first', async () => {
      prisma.earningComponentChange.findMany.mockResolvedValue([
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
      prisma.earningComponentChange.count.mockResolvedValue(2);
      const page = await service.changes(caller, { page: 1, pageSize: 10 });
      expect(prisma.earningComponentChange.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { agencyId: caller.agencyId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: 0,
          take: 10,
        }),
      );
      expect(prisma.earningComponentChange.count).toHaveBeenCalledWith({
        where: { agencyId: caller.agencyId },
      });
      expect(page.total).toBe(2);
      expect(page.items[0]).toMatchObject({
        id: 'ch-2',
        createdAt: UPDATED.toISOString(),
      });
      expect(page.items[1]).toMatchObject({ action: 'CREATED', from: null });
      expect(page.items[0].from?.effectiveFrom).toBeNull();
    });

    it('reads the effective date back from rows written with one', async () => {
      prisma.earningComponentChange.findMany.mockResolvedValue([
        {
          id: 'ch-3',
          action: 'UPDATED',
          fromValue: AUDIT,
          toValue: { ...AUDIT, value: 1500, effectiveFrom: '2026-11-01' },
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: UPDATED,
        },
      ]);
      const page = await service.changes(caller, { page: 1, pageSize: 10 });
      expect(page.items[0].from?.effectiveFrom).toBe('2000-01-01');
      expect(page.items[0].to.effectiveFrom).toBe('2026-11-01');
    });
  });
});
