import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DeductionOverridesService } from './deduction-overrides.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const PERSON = '7a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'BOSS' as const,
};
const UPDATED = new Date('2026-10-17T10:00:00Z');
/** The tenant filter every read and write carries (D-600): the override's person is in the caller's agency. */
const OF_AGENCY = { user: { agencyId: caller.agencyId } };

const row = {
  id: ID,
  exempt: false,
  kind: 'PERCENT_OF_GROSS' as const,
  value: 500,
  capPaise: null,
  updatedAt: UPDATED,
  user: { id: PERSON, name: 'Deepa' },
  component: { id: 'c1', name: 'Provident fund' },
};

describe('DeductionOverridesService', () => {
  let prisma: {
    deductionOverride: Record<
      'findMany' | 'count' | 'findFirst' | 'update' | 'create',
      ReturnType<typeof vi.fn>
    >;
    user: { findFirst: ReturnType<typeof vi.fn> };
    deductionComponent: { findFirst: ReturnType<typeof vi.fn> };
    deductionOverrideChange: Record<
      'create' | 'findMany' | 'count',
      ReturnType<typeof vi.fn>
    >;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: DeductionOverridesService;

  beforeEach(() => {
    prisma = {
      deductionOverride: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockResolvedValue({ ...row, value: 700 }),
        create: vi.fn().mockResolvedValue(row),
      },
      user: { findFirst: vi.fn().mockResolvedValue({ id: PERSON }) },
      deductionComponent: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ id: 'c1', seriesId: 'series-1' }),
      },
      deductionOverrideChange: {
        create: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new DeductionOverridesService(prisma as unknown as PrismaService);
  });

  describe('list', () => {
    it('pages only the overrides of people in the caller’s agency', async () => {
      const page = await service.list(caller, {
        page: 1,
        pageSize: 10,
        userId: PERSON,
      });
      const where = { ...OF_AGENCY, archivedAt: null, userId: PERSON };
      expect(prisma.deductionOverride.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where, skip: 0, take: 10 }),
      );
      expect(prisma.deductionOverride.count).toHaveBeenCalledWith({ where });
      expect(page.items).toEqual([
        { ...row, updatedAt: UPDATED.toISOString() },
      ]);
    });
  });

  describe('changes', () => {
    it('pages and counts only the log of the caller’s agency’s overrides', async () => {
      await service.changes(caller, { page: 1, pageSize: 10 });
      const where = { override: OF_AGENCY };
      expect(prisma.deductionOverrideChange.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(prisma.deductionOverrideChange.count).toHaveBeenCalledWith({
        where,
      });
    });
  });

  describe('update', () => {
    it('finds the row inside the caller’s agency, in the transaction', async () => {
      await service.update(caller, ID, { value: 700 });
      expect(prisma.deductionOverride.findFirst).toHaveBeenCalledWith({
        where: { id: ID, ...OF_AGENCY, archivedAt: null },
        select: expect.any(Object),
      });
      expect(prisma.deductionOverride.update).toHaveBeenCalledTimes(1);
      expect(prisma.deductionOverrideChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ overrideId: ID, action: 'UPDATED' }),
      });
    });

    it('is 404 for another agency’s override and writes nothing', async () => {
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await expect(service.update(caller, ID, { value: 700 })).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.deductionOverride.update).not.toHaveBeenCalled();
      expect(prisma.deductionOverrideChange.create).not.toHaveBeenCalled();
    });
  });

  describe('archive', () => {
    it('finds the row inside the caller’s agency, in the transaction', async () => {
      await service.archive(caller, ID);
      expect(prisma.deductionOverride.findFirst).toHaveBeenCalledWith({
        where: { id: ID, ...OF_AGENCY, archivedAt: null },
        select: expect.any(Object),
      });
      expect(prisma.deductionOverride.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it('is 404 for another agency’s override and writes nothing', async () => {
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, ID)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.deductionOverride.update).not.toHaveBeenCalled();
      expect(prisma.deductionOverrideChange.create).not.toHaveBeenCalled();
    });
  });

  describe('create across versions (T-2337)', () => {
    const dto = {
      userId: PERSON,
      componentId: 'c1-v2',
      exempt: true,
    };

    it('refuses a second exception for another version of the same component', async () => {
      // An exception already follows the series (it was made on version 1).
      prisma.deductionOverride.findFirst.mockResolvedValue({ id: ID });
      await expect(service.create(caller, dto)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.deductionOverride.findFirst).toHaveBeenCalledWith({
        where: {
          userId: PERSON,
          archivedAt: null,
          component: { seriesId: 'series-1' },
        },
        select: { id: true },
      });
      expect(prisma.deductionOverride.create).not.toHaveBeenCalled();
    });

    it('writes it when the series has none', async () => {
      prisma.deductionOverride.findFirst.mockResolvedValue(null);
      await service.create(caller, dto);
      expect(prisma.deductionOverride.create).toHaveBeenCalledTimes(1);
    });
  });
});
