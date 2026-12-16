import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EARNING_COMPONENTS_MAX } from '@fa/shared';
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

const row = {
  id: ID,
  name: 'Conveyance allowance',
  kind: 'PERCENT_OF_GROSS' as const,
  value: 1200,
  capPaise: 180_000,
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

describe('EarningComponentsService', () => {
  let prisma: {
    earningComponent: Record<
      'findMany' | 'count' | 'findFirst' | 'create' | 'update',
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
    prisma = {
      earningComponent: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(row),
        create: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockResolvedValue(row),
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
    it('pages the components not archived, in payslip order', async () => {
      const page = await service.list(caller, { page: 2, pageSize: 5 });
      expect(prisma.earningComponent.findMany).toHaveBeenCalledWith({
        where: { agencyId: caller.agencyId, archivedAt: null },
        select: expect.any(Object),
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        skip: 5,
        take: 5,
      });
      expect(page).toEqual({
        items: [{ ...row, updatedAt: UPDATED.toISOString() }],
        total: 1,
        page: 2,
        pageSize: 5,
      });
    });
  });

  describe('create', () => {
    it('writes the component and its audit row in one transaction', async () => {
      await create();
      expect(prisma.earningComponent.create).toHaveBeenCalledWith({
        data: { ...FIELDS, agencyId: caller.agencyId, createdById: ME },
        select: expect.any(Object),
      });
      expect(prisma.earningComponentChange.create).toHaveBeenCalledWith({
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
      expect(prisma.earningComponent.create).not.toHaveBeenCalled();
    });

    it('is 409 when the unique index rejects the insert, and writes no audit row', async () => {
      prisma.earningComponent.create.mockRejectedValue(uniqueError());
      await expect(create()).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.earningComponentChange.create).not.toHaveBeenCalled();
    });

    it('rethrows an error that is not a unique violation', async () => {
      const boom = new Error('connection lost');
      prisma.earningComponent.create.mockRejectedValue(boom);
      await expect(create()).rejects.toBe(boom);
    });

    it('counts live rows of the agency for the limit', async () => {
      await create();
      expect(prisma.earningComponent.count).toHaveBeenCalledWith({
        where: { agencyId: caller.agencyId, archivedAt: null },
      });
    });

    it('is 422 at the limit, 409 for a name already used', async () => {
      prisma.earningComponent.count.mockResolvedValue(EARNING_COMPONENTS_MAX);
      await expect(create()).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
      prisma.earningComponent.count.mockResolvedValue(0);
      prisma.earningComponent.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('x', {
          code: 'P2002',
          clientVersion: '7',
        }),
      );
      await expect(create()).rejects.toThrow(
        new ConflictException('An earning with this name already exists.'),
      );
    });
  });

  describe('update', () => {
    it('writes the change and an audit row with the fields before and after', async () => {
      prisma.earningComponent.update.mockResolvedValue({
        ...row,
        value: 1250,
      });
      const result = await service.update(caller, ID, { value: 1250 });
      expect(result.value).toBe(1250);
      expect(prisma.earningComponentChange.create).toHaveBeenCalledWith({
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
      expect(prisma.earningComponent.update).not.toHaveBeenCalled();
      expect(prisma.earningComponentChange.create).not.toHaveBeenCalled();
    });

    it('removes a cap with null, and refuses to keep one on a flat amount', async () => {
      prisma.earningComponent.update.mockResolvedValue({
        ...row,
        capPaise: null,
      });
      await service.update(caller, ID, { capPaise: null });
      expect(prisma.earningComponent.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ capPaise: null }),
        }),
      );
      await expect(
        service.update(caller, ID, { kind: 'FLAT_PAISE', value: 5000 }),
      ).rejects.toThrow('A cap only applies to a percentage.');
    });

    it('is 404 when missing or archived, looking in the agency and live rows', async () => {
      prisma.earningComponent.findFirst.mockResolvedValue(null);
      await expect(
        service.update(caller, ID, { value: 5 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.earningComponent.findFirst).toHaveBeenCalledWith({
        where: { id: ID, agencyId: caller.agencyId, archivedAt: null },
        select: expect.any(Object),
      });
      expect(prisma.earningComponent.update).not.toHaveBeenCalled();
    });

    it('is 409 on a rename to a taken name (unique race) and writes no audit row', async () => {
      prisma.earningComponent.update.mockRejectedValue(uniqueError());
      await expect(
        service.update(caller, ID, { name: 'Taken' }),
      ).rejects.toThrow(
        new ConflictException('An earning with this name already exists.'),
      );
      expect(prisma.earningComponentChange.create).not.toHaveBeenCalled();
    });

    it('rethrows an error that is not a unique violation', async () => {
      const boom = new Error('connection lost');
      prisma.earningComponent.update.mockRejectedValue(boom);
      await expect(service.update(caller, ID, { value: 5 })).rejects.toBe(boom);
    });

    it('updates by id after the agency-scoped lookup', async () => {
      await service.update(caller, ID, { sortOrder: 3 });
      expect(prisma.earningComponent.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { ...FIELDS, sortOrder: 3 },
        select: expect.any(Object),
      });
    });
  });

  describe('archive', () => {
    it('sets archivedAt and writes the audit row', async () => {
      await service.archive(caller, ID);
      expect(prisma.earningComponent.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { archivedAt: expect.any(Date) },
      });
      expect(prisma.earningComponentChange.create).toHaveBeenCalledWith({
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

    it('is 404 when already archived, looking in the agency and live rows', async () => {
      prisma.earningComponent.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.earningComponent.findFirst).toHaveBeenCalledWith({
        where: { id: ID, agencyId: caller.agencyId, archivedAt: null },
        select: expect.any(Object),
      });
      expect(prisma.earningComponent.update).not.toHaveBeenCalled();
      expect(prisma.earningComponentChange.create).not.toHaveBeenCalled();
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
    });
  });
});
